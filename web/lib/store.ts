// lib/store.ts: the cook session. The screen and the voice agent both call these methods,
// so they always agree. Every action returns a plain sentence: that's what the agent reads out.
"use client";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import * as api from "./api";
import { allergensIn } from "./guardrails";
import { notify, speak } from "./notify";
import { addNote, findSaved as findSavedLocal, getRecipe, loadAllergies, saveAllergies, saveDinner as saveDinnerLocal, saveRecipe, type RecipeMeta } from "./saved";
import { clockTime } from "./schedule";
import { clock, inMinutes, parseDinnerTime } from "./time";
import type { CookSession, Ingredient, Recipe, ScheduledStep } from "./types";
import { sayAmount, scaleRecipe } from "./units";

export type Timer = { id: string; label: string; endsAt: number; stepId?: string };
export type Change = { slug: string; before: Recipe; say: string };

type State = CookSession & {
  meta: Record<string, RecipeMeta>;
  running: Record<string, number>; // waiting step id -> ends at (ms)
  timers: Timer[];
  announced: string[];             // step ids whose "start now" callout already fired
  lastChange: Change | null;       // for 1-tap undo of an AI change
  cooking: boolean;
  busy: string | null;             // "Rewriting the recipe…"
  said: string;                    // last sentence, shown on screen
};

type Actions = {
  addRecipe: (r: Recipe, meta?: RecipeMeta) => string;
  removeRecipe: (slug: string) => string;
  setDinner: (time: string) => Promise<string>;
  startCooking: () => Promise<string>;
  stopCooking: () => void;
  current: () => string;
  next: () => Promise<string>;
  prev: () => Promise<string>;
  stepDone: () => Promise<string>;
  behind: () => Promise<string>;
  amount: (ingredient: string) => string;
  startTimer: (label: string, minutes: number) => string;
  cancelTimer: (id: string) => void;
  rewrite: (problem: string) => Promise<string>;
  undoChange: () => Promise<string>;
  findSaved: (query: string) => Promise<string>;
  saveDinner: (name: string) => string;
  setAllergies: (a: string[]) => void;
  scale: (slug: string, servings: number) => string;
  finishDinner: (rating: number, note: string) => void;
  tick: () => void;
  reset: () => void;
};

export type CookStore = State & Actions;

// The voice component registers the agent here so app-started callouts can be spoken.
let announcer: ((text: string) => void) | null = null;
export const setAnnouncer = (fn: ((text: string) => void) | null) => { announcer = fn; };
export const voiceConnected = () => announcer != null;
const callout = (text: string) => (announcer ? announcer(`Tell the cook now: ${text}`) : speak(text));

const initial: State = {
  recipes: [], dinnerAt: "", timeline: [], currentIndex: 0, doneIds: [], allergies: [],
  meta: {}, running: {}, timers: [], announced: [], lastChange: null, cooking: false, busy: null, said: "",
};

/** Give a recipe a new slug, renaming its step ids so they stay unique across dishes. */
function reslug(r: Recipe, slug: string): Recipe {
  const map = new Map(r.steps.map((s, i) => [s.id, `${slug}-${i + 1}`]));
  return { ...r, slug, steps: r.steps.map(s => ({ ...s, id: map.get(s.id)!, dish: slug, after: s.after.map(a => map.get(a) ?? a) })) };
}

const metaOf = (r: RecipeMeta): RecipeMeta => ({ rating: r.rating, ratingCount: r.ratingCount, site: r.site, modified: r.modified });

const firstOpen = (t: ScheduledStep[], done: string[], running: Record<string, number>) => {
  const i = t.findIndex(s => !done.includes(s.id) && !(s.id in running));
  return i < 0 ? t.length : i;
};

export const useCook = create<CookStore>()(persist((set, get) => {
  const title = (slug: string) => get().recipes.find(r => r.slug === slug)?.title ?? slug;
  const say = (s: string) => { set({ said: s }); return s; };

  /** Re-run the scheduler on everything not done yet, from now. Returns how many minutes dinner moved. */
  async function plan(): Promise<number> {
    const s = get();
    const now = new Date();
    const steps = s.recipes.flatMap(r => r.steps);
    const dinner = s.dinnerAt ? new Date(s.dinnerAt) : now;
    const running = Object.fromEntries(Object.entries(s.running).map(([id, end]) => [id, Math.max(0, (end - now.getTime()) / 60_000)]));
    const doneIds = s.doneIds.filter(id => steps.some(st => st.id === id));
    let r;
    try { r = await api.replan(steps, dinner, now, doneIds, running); }
    catch (e) { say(`I couldn't plan that: ${(e as Error).message}`); return 0; }
    const shift = r.movedMinutes;
    const kept = s.timeline.filter(t => doneIds.includes(t.id)).map(t => ({ ...t, start: t.start - shift, end: t.end - shift }));
    // a running step's timing comes from its timer; keep its original slot so the screen doesn't jump
    const timeline = [...kept, ...r.timeline.map(t => {
      if (!(t.id in s.running)) return t;
      const old = s.timeline.find(o => o.id === t.id);
      return old ? { ...t, start: old.start - shift, end: old.end - shift, minutes: old.minutes } : t;
    })].sort((a, b) => a.start - b.start || a.end - b.end);
    set({ timeline, doneIds, dinnerAt: r.dinnerAt.toISOString(), currentIndex: firstOpen(timeline, doneIds, s.running) });
    return shift;
  }

  function describe(st: ScheduledStep | undefined): string {
    if (!st) return "That's everything. Dinner's ready!";
    const s = get();
    const at = clockTime(new Date(s.dinnerAt), st.start);
    const wait = at.getTime() - Date.now();
    const when = wait > 90_000 ? `At ${clock(at)}, ${inMinutes(wait)}: ` : "";
    const how = st.active ? `${st.minutes} min` : `${st.minutes} min, hands free`;
    const tip = st.id.endsWith("-1") ? getRecipe(st.dish)?.notes?.filter(n => !n.startsWith("rated ")).at(-1) : undefined;
    return `${when}${title(st.dish)}. ${st.text} (${how})${tip ? `. Last time you noted: ${tip}` : ""}`;
  }

  const currentStep = () => { const s = get(); return s.timeline[s.currentIndex]; };

  async function advance(): Promise<string> {
    const s = get();
    const st = currentStep();
    if (!st) return say("That's everything. Dinner's ready!");
    let started = "";
    if (st.active) set({ doneIds: [...s.doneIds, st.id] });
    else {
      // a waiting step starts now and finishes on its own timer
      const endsAt = Date.now() + st.minutes * 60_000;
      set({ running: { ...s.running, [st.id]: endsAt }, timers: [...s.timers, { id: crypto.randomUUID(), label: st.text, endsAt, stepId: st.id }] });
      started = `Timer set for ${st.minutes} minutes. `;
    }
    const moved = await plan();
    return say(`${started}${moved ? `Dinner moves to ${clock(new Date(get().dinnerAt))}. ` : ""}Next: ${describe(currentStep())}`);
  }

  return {
    ...initial,

    addRecipe(r, meta = {}) {
      const s = get();
      let slug = r.slug;
      for (let n = 2; s.recipes.some(x => x.slug === slug); n++) slug = `${r.slug}-${n}`;
      const recipe = slug === r.slug ? r : reslug(r, slug);
      set({ recipes: [...s.recipes, recipe], meta: { ...s.meta, [slug]: meta } });
      void plan();
      const warn = allergensIn(recipe, s.allergies);
      return say(`Added ${recipe.title}.${warn.length ? ` Careful: it has ${warn.join(", ")}, which is on your allergy list.` : ""} Want another dish, or should I plan it?`);
    },

    removeRecipe(slug) {
      const s = get();
      set({ recipes: s.recipes.filter(r => r.slug !== slug), timeline: s.timeline.filter(t => t.dish !== slug) });
      void plan();
      return say(`Removed ${title(slug)}.`);
    },

    async setDinner(time) {
      const d = parseDinnerTime(time);
      if (!d) return say(`I didn't catch the time "${time}". Try something like 7 pm.`);
      set({ dinnerAt: d.toISOString(), announced: [] });
      const moved = await plan();
      const s = get();
      if (!s.timeline.length) return say(`Dinner at ${clock(d)}. Add a recipe and I'll plan it.`);
      const dinner = new Date(s.dinnerAt);
      const first = s.timeline.find(t => !s.doneIds.includes(t.id))!;
      const start = clockTime(dinner, first.start);
      const late = moved ? `The earliest you can eat is ${clock(dinner)}. ` : `Dinner at ${clock(dinner)}. `;
      return say(`${late}Start at ${clock(start)} with: ${first.text}`);
    },

    async startCooking() {
      set({ cooking: true });
      if (!get().dinnerAt) await get().setDinner("asap");
      else await plan();
      return say(describe(currentStep()));
    },

    stopCooking() { set({ cooking: false }); },

    current: () => say(describe(currentStep())),

    next: () => advance(),
    stepDone: () => advance(),

    async prev() {
      const s = get();
      // the last step finished (or started) before the current one
      const back = [...s.timeline.slice(0, s.currentIndex)].reverse().find(t => s.doneIds.includes(t.id) || t.id in s.running);
      if (!back) return say(`This is the first step. ${describe(currentStep())}`);
      const running = { ...s.running }; delete running[back.id];
      set({ doneIds: s.doneIds.filter(id => id !== back.id), running, timers: s.timers.filter(t => t.stepId !== back.id) });
      await plan();
      const i = get().timeline.findIndex(t => t.id === back.id);
      if (i >= 0) set({ currentIndex: i });
      return say(`Back to: ${describe(get().timeline[i])}`);
    },

    async behind() {
      const before = get().dinnerAt;
      const moved = await plan();
      const d = clock(new Date(get().dinnerAt));
      return say(moved ? `No problem. I moved dinner to ${d}. Next: ${describe(currentStep())}`
        : `You're still on track for ${d || clock(new Date(before))}. ${describe(currentStep())}`);
    },

    amount(ingredient) {
      const q = ingredient.toLowerCase().replace(/^(the|some)\s+/, "").trim();
      const all = get().recipes.flatMap(r => r.ingredients.map(i => [r, i, i.name.toLowerCase()] as const));
      // best tier wins: exact name, then whole phrase ("soy sauce" in "low sodium soy sauce"), then any word
      const tiers = [
        (n: string) => n === q,
        (n: string) => n.includes(q) || q.includes(n),
        (n: string) => q.split(/\s+/).some(w => w.length > 2 && n.includes(w.replace(/s$/, ""))),
      ];
      let hits: [Recipe, Ingredient][] = [];
      for (const t of tiers) { hits = all.filter(([, , n]) => t(n)).map(([r, i]) => [r, i]); if (hits.length) break; }
      if (!hits.length) return say(`${ingredient} isn't in tonight's recipes.`);
      if (hits.length === 1) return say(sayAmount(hits[0][1]));
      return say(hits.map(([r, i]) => `${sayAmount(i)} for the ${r.title}`).join(", and "));
    },

    startTimer(label, minutes) {
      const m = Number(minutes);
      if (!(m > 0)) return say("How many minutes?");
      set({ timers: [...get().timers, { id: crypto.randomUUID(), label: label || "Timer", endsAt: Date.now() + m * 60_000 }] });
      return say(`Timer set for ${m} minute${m === 1 ? "" : "s"}${label ? `: ${label}` : ""}.`);
    },

    cancelTimer(id) { set({ timers: get().timers.filter(t => t.id !== id) }); },

    async rewrite(problem) {
      const s = get();
      const st = currentStep();
      const p = problem.toLowerCase();
      // the dish the problem is about: one whose ingredient is named, else the current step's dish
      const target = s.recipes.find(r => r.ingredients.some(i => i.name.toLowerCase().split(/\s+/).some(w => w.length > 2 && p.includes(w.replace(/s$/, "")))))
        ?? s.recipes.find(r => r.slug === st?.dish) ?? s.recipes[0];
      if (!target) return say("There's no recipe loaded yet.");
      set({ busy: "Fixing the recipe…" });
      const res = await api.rewrite({
        recipe: target, doneIds: s.doneIds.filter(id => target.steps.some(x => x.id === id)),
        currentStepId: st?.dish === target.slug ? st.id : undefined, problem, allergies: s.allergies,
      });
      set({ busy: null });
      if (!res.ok || !res.recipe) return say(res.say);
      const after = res.recipe;
      set({
        recipes: get().recipes.map(r => (r.slug === target.slug ? after : r)),
        meta: { ...get().meta, [target.slug]: { ...get().meta[target.slug], modified: true } },
        lastChange: { slug: target.slug, before: target, say: res.say },
      });
      await plan();
      return say(`${res.say} Next: ${describe(currentStep())}`);
    },

    async undoChange() {
      const c = get().lastChange;
      if (!c) return say("There's nothing to undo.");
      const wasModified = getRecipe(c.slug)?.modified ?? false;
      set({
        recipes: get().recipes.map(r => (r.slug === c.slug ? c.before : r)),
        meta: { ...get().meta, [c.slug]: { ...get().meta[c.slug], modified: wasModified } },
        lastChange: null,
      });
      await plan();
      return say(`Back to the original ${c.before.title}.`);
    },

    async findSaved(query) {
      const { recipe, dinner } = findSavedLocal(query);
      if (dinner) {
        const rs = dinner.recipeSlugs.map(getRecipe).filter((r): r is NonNullable<typeof r> => !!r);
        for (const r of rs) if (!get().recipes.some(x => x.slug === r.slug)) get().addRecipe(r, metaOf(r));
        return say(`Loaded ${dinner.name}: ${rs.map(r => r.title).join(", ")}. What time is dinner?`);
      }
      if (recipe) {
        if (!get().recipes.some(x => x.slug === recipe.slug)) get().addRecipe(recipe, metaOf(recipe));
        const last = recipe.lastCooked ? ` You last made it ${new Date(recipe.lastCooked).toLocaleDateString()}.` : "";
        return say(`Found ${recipe.title}.${last} Want another dish, or should I plan it?`);
      }
      return say(`I couldn't find "${query}" in your saved recipes.`);
    },

    saveDinner(name) {
      const s = get();
      if (!s.recipes.length) return say("Add some dishes first.");
      for (const r of s.recipes) saveRecipe(r, s.meta[r.slug]);
      saveDinnerLocal({ id: crypto.randomUUID(), name: name || s.recipes.map(r => r.title).join(" + "), recipeSlugs: s.recipes.map(r => r.slug) });
      return say(`Saved ${name || "this dinner"}.`);
    },

    scale(slug, servings) {
      const r = get().recipes.find(x => x.slug === slug);
      if (!r) return say("That dish isn't loaded.");
      if (!r.servings) return say(`${r.title} doesn't say how many it serves, so I can't scale it.`);
      const { recipe, warnings } = scaleRecipe(r, servings);
      set({ recipes: get().recipes.map(x => (x.slug === slug ? recipe : x)) });
      return say(`${r.title} now makes ${servings}. ${warnings.join(" ")}`.trim());
    },

    finishDinner(rating, note) {
      const s = get();
      const today = new Date().toISOString();
      for (const r of s.recipes) {
        saveRecipe(r, { ...s.meta[r.slug], lastCooked: today });
        if (note.trim()) addNote(r.slug, note.trim());
        if (rating) addNote(r.slug, `rated ${rating}/5 on ${new Date().toLocaleDateString()}`);
      }
      set({ cooking: false });
    },

    setAllergies(a) { saveAllergies(a); set({ allergies: loadAllergies() }); },

    tick() {
      const s = get();
      const now = Date.now();
      // timers that ran out
      const ended = s.timers.filter(t => t.endsAt <= now);
      if (ended.length) {
        const running = { ...s.running };
        const doneIds = [...s.doneIds];
        for (const t of ended) {
          if (t.stepId && t.stepId in running) { delete running[t.stepId]; doneIds.push(t.stepId); }
          void notify("Timer done", t.label);
        }
        callout(`time's up: ${ended.map(t => t.label).join(", and ")}`);
        set({ timers: s.timers.filter(t => t.endsAt > now), running, doneIds });
      }
      // "start the rice now" callouts, once per step
      if (!s.cooking || !s.dinnerAt) return;
      const dinner = new Date(s.dinnerAt);
      const due = s.timeline.filter(t => !s.announced.includes(t.id) && !s.doneIds.includes(t.id) && !(t.id in s.running)
        && clockTime(dinner, t.start).getTime() <= now);
      if (due.length) {
        set({ announced: [...s.announced, ...due.map(t => t.id)] });
        for (const t of due) void notify(`Start now: ${title(t.dish)}`, t.text);
        callout(due.map(t => `start ${title(t.dish)}: ${t.text}`).join(" Also, "));
      }
    },

    reset() { set({ ...initial, allergies: get().allergies }); },
  };
}, {
  name: "cook.session.v1",
  storage: createJSONStorage(() => window.localStorage), // throws on the server, so persist stays client-only
  // survive a reload mid-cook; skip the transient UI fields
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  partialize: ({ busy, said, ...rest }) => rest,
}));

/** Load allergies from storage on the client (call once after mount). */
export const hydrateAllergies = () => useCook.setState({ allergies: loadAllergies() });

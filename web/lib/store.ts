// lib/store.ts: the cook session. The screen and the voice agent both call these methods,
// so they always agree. Every action returns a plain sentence: that's what the agent reads out.
"use client";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import * as api from "./api";
import { allergensIn } from "./guardrails";
import { notificationPlan, syncNative } from "./nativeNotify";
import { beep, keepAwake, notify, silence, speak } from "./notify";
import { addNote, findSaved as findSavedLocal, getRecipe, saveDinner as saveDinnerLocal, saveRecipe, type RecipeMeta } from "./saved";
import { allergyKey, loadAllergyList, migrateAllergies, restoreAllergy, saveAllergyList, withAllergy, withoutAllergy } from "./allergies";
import { clockTime } from "./schedule";
import { inMinutes, parseDinnerTime, spokenWhen, toLocalISO } from "./time";
import type { CookSession, Ingredient, Recipe, ScheduledStep } from "./types";
import { timelineMinutesLabel } from "./stepTimes";
import { sayAmount, scaleRecipe } from "./units";
import { firstSteps, planWhen, plannedStart, startPings, totalMinutes, type When } from "./when";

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
  dinnerSet: boolean;              // the cook picked a dinner time (not just "as soon as possible" from adding a dish)
  when: When | null;               // a scheduled start (Start at / Ready by): waiting until then, then cooking starts itself
  pinged: string[];                // start pings already fired (lib/when.ts startPings keys)
  handsFree: boolean;              // on: move to each step when its time comes; off: announce and wait for Done
  pausedStepId: string | null;     // hands-free paused on this step after going back, until Resume or Next
};

type Actions = {
  addRecipe: (r: Recipe, meta?: RecipeMeta) => string;
  removeRecipe: (slug: string) => string;
  setDinner: (time: string | Date) => Promise<string>;
  startCooking: () => Promise<string>;
  /** Start at / Ready by: plan backwards or forwards from `at` and wait. Doesn't check "too soon": see planWhen. */
  scheduleStart: (mode: "at" | "by", at: Date) => Promise<string>;
  /** Start now (also Start early): dinner becomes now + cook time, then cooking starts. */
  startNow: () => Promise<string>;
  /** Start cooking the way the button does: keep the screen on, then startCooking. Used by the auto start too. */
  beginCooking: () => Promise<string>;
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
  /** Add 1 allergy (newest first; duplicates and blanks ignored). Says which loaded dishes now hit it. */
  addAllergy: (name: string) => string;
  /** Remove 1 allergy. Returns where it was, for Undo (-1 if it wasn't there). */
  removeAllergy: (name: string) => number;
  undoRemoveAllergy: (name: string, index: number) => void;
  setHandsFree: (on: boolean) => string;
  /** Hands-free after going back: start moving on by itself again. */
  resume: () => string;
  /** The countertop timer's button: hands-free on silences the beeps, off acts as Done. */
  counterButton: () => Promise<string>;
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
  meta: {}, running: {}, timers: [], announced: [], lastChange: null, cooking: false, busy: null, said: "", dinnerSet: false,
  when: null, pinged: [], handsFree: true, pausedStepId: null,
};

const HANDS_FREE_KEY = "cook.handsFree.v1";
export function loadHandsFree(): boolean {
  try { return localStorage.getItem(HANDS_FREE_KEY) !== "false"; } catch { return true; } // on by default
}
function saveHandsFree(on: boolean) {
  try { localStorage.setItem(HANDS_FREE_KEY, String(on)); } catch { /* blocked: works until reload */ }
}
let advancing = false; // 1 automatic step at a time (advance() is async)

/** Give a recipe a new slug, renaming its step ids so they stay unique across dishes. */
function reslug(r: Recipe, slug: string): Recipe {
  const map = new Map(r.steps.map((s, i) => [s.id, `${slug}-${i + 1}`]));
  return { ...r, slug, steps: r.steps.map(s => ({ ...s, id: map.get(s.id)!, dish: slug, after: s.after.map(a => map.get(a) ?? a) })) };
}

const metaOf = (r: RecipeMeta): RecipeMeta => ({ rating: r.rating, ratingCount: r.ratingCount, site: r.site, modified: r.modified, photo: r.photo });

/** "at 7:00 PM" today, "is tomorrow at 7:00 PM" / "Saturday at 6:00 PM" otherwise. */
const atWhen = (d: Date, verb = "is ") => { const w = spokenWhen(d); return w.includes(" at ") ? `${verb}${w}` : `at ${w}`; };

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
    // "Start at": the start is fixed, so dinner follows the dishes (adding one makes dinner later, not the start earlier)
    const dinner = s.when?.mode === "at" && !s.cooking
      ? clockTime(new Date(s.when.at), totalMinutes(steps.filter(st => !s.doneIds.includes(st.id))))
      : s.dinnerAt ? new Date(s.dinnerAt) : now;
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
    set({ timeline, doneIds, dinnerAt: toLocalISO(r.dinnerAt), currentIndex: firstOpen(timeline, doneIds, s.running) });
    return shift;
  }

  function describe(st: ScheduledStep | undefined): string {
    if (!st) return "That's everything. Dinner's ready!";
    const s = get();
    const at = clockTime(new Date(s.dinnerAt), st.start);
    const wait = at.getTime() - Date.now();
    const when = wait > 90_000 ? `At ${spokenWhen(at)}, ${inMinutes(wait)}: ` : "";
    const mins = timelineMinutesLabel(st, s.recipes);
    const how = st.active ? mins : `${mins}, hands free`;
    const tip = st.id.endsWith("-1") ? getRecipe(st.dish)?.notes?.filter(n => !n.startsWith("rated ")).at(-1) : undefined;
    return `${when}${title(st.dish)}. ${st.text} (${how})${tip ? `. Last time you noted: ${tip}` : ""}`;
  }

  const currentStep = () => { const s = get(); return s.timeline[s.currentIndex]; };

  async function advance(): Promise<string> {
    const s = get();
    const st = currentStep();
    if (s.pausedStepId) set({ pausedStepId: null }); // Next also resumes hands-free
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
    return say(`${started}${moved ? `Dinner moves to ${spokenWhen(new Date(get().dinnerAt))}. ` : ""}Next: ${describe(currentStep())}`);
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
      const d = time instanceof Date ? (isNaN(time.getTime()) ? null : time) : parseDinnerTime(time);
      if (!d) return say(`I didn't catch the time "${String(time)}". Try something like 7 pm, or tomorrow at 7.`);
      set({ dinnerAt: toLocalISO(d), announced: [], dinnerSet: true, when: null });
      const moved = await plan();
      // a dinner time that works is a "Ready by": wait, then start on time (one that's too soon stays a plain plan)
      if (!get().cooking && !moved && get().timeline.length) set({ when: { mode: "by", at: toLocalISO(d) }, pinged: [] });
      const s = get();
      if (!s.timeline.length) return say(`Dinner ${atWhen(d)}. Add a recipe and I'll plan it.`);
      const dinner = new Date(s.dinnerAt);
      const first = s.timeline.find(t => !s.doneIds.includes(t.id))!;
      const start = clockTime(dinner, first.start);
      const late = moved ? `The earliest you can eat is ${spokenWhen(dinner)}. ` : `Dinner ${atWhen(dinner)}. `;
      return say(`${late}Start ${atWhen(start, "")} with: ${first.text}`);
    },

    async startCooking() {
      set({ cooking: true, when: null });
      if (!get().dinnerAt) await get().setDinner("asap");
      else await plan();
      return say(describe(currentStep()));
    },

    async scheduleStart(mode, at) {
      const s = get();
      const total = totalMinutes(s.recipes.flatMap(r => r.steps));
      if (!total) return say("Add a recipe first.");
      const p = planWhen(mode, at, total, new Date());
      if (p.tooSoon) return say(`That's too soon: the cooking takes ${total} minutes, so the earliest dinner is ${spokenWhen(p.earliestReady)}.`);
      set({ when: { mode, at: toLocalISO(at) }, dinnerSet: true, dinnerAt: toLocalISO(p.readyAt), announced: [], pinged: [] });
      await plan();
      const start = plannedStart(get());
      if (!start) return say("Add a recipe first.");
      // less than 5 minutes to go: the "starts in 5 min" ping would only repeat what's on screen
      const pings = startPings(get());
      if (start.getTime() - Date.now() <= 5 * 60_000) set({ pinged: pings.filter(x => x.kind === "soon").map(x => x.key) });
      return say(`Cooking starts ${atWhen(start, "")}, and dinner is ready ${atWhen(new Date(get().dinnerAt), "")}. First: ${firstSteps(get().timeline)[0].text}`);
    },

    async startNow() {
      const s = get();
      const total = totalMinutes(s.recipes.flatMap(r => r.steps).filter(st => !s.doneIds.includes(st.id)));
      set({ when: null, dinnerSet: true, dinnerAt: toLocalISO(new Date(Date.now() + total * 60_000)), announced: [], pinged: [] });
      return get().beginCooking();
    },

    async beginCooking() {
      if (typeof document !== "undefined") await keepAwake();
      return get().startCooking();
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
      // hands-free would jump straight forward again (that step's time has passed), so it waits for Resume
      if (i >= 0) set({ currentIndex: i, pausedStepId: get().handsFree ? back.id : null });
      return say(`Back to: ${describe(get().timeline[i])}${get().handsFree ? " Hands-free is paused here: say resume or tap Resume when you're ready." : ""}`);
    },

    async behind() {
      const before = get().dinnerAt;
      const moved = await plan();
      const d = spokenWhen(new Date(get().dinnerAt));
      return say(moved ? `No problem. I moved dinner to ${d}. Next: ${describe(currentStep())}`
        : `You're still on track for ${d || spokenWhen(new Date(before))}. ${describe(currentStep())}`);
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

    setAllergies(a) { const list = migrateAllergies(a); saveAllergyList(list); set({ allergies: list }); },

    addAllergy(name) {
      const s = get();
      const list = withAllergy(s.allergies, name);
      if (list === s.allergies) return say(name.trim() ? `${name.trim()} is already on your list.` : "Type an allergy first.");
      saveAllergyList(list);
      set({ allergies: list });
      // re-check tonight's dishes against the new entry straight away
      const hits = s.recipes.map(r => [r.title, allergensIn(r, [list[0]])] as const).filter(([, h]) => h.length);
      return say(`Added ${list[0]}.${hits.length ? ` Careful: ${hits.map(([t, h]) => `${t} has ${h.join(", ")}`).join("; ")}.` : ""}`);
    },

    removeAllergy(name) {
      const s = get();
      const index = s.allergies.findIndex(a => allergyKey(a) === allergyKey(name));
      if (index < 0) return -1;
      const list = withoutAllergy(s.allergies, name);
      saveAllergyList(list);
      set({ allergies: list });
      return index;
    },

    undoRemoveAllergy(name, index) {
      const list = restoreAllergy(get().allergies, name, index);
      saveAllergyList(list);
      set({ allergies: list });
    },

    tick() {
      // an automatic step is still re-planning: wait for it (1 tick), or its older plan would overwrite a timer
      // that runs out meanwhile
      if (advancing) return;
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
      // a scheduled start: "starts in 5 min" ping, then at the start time cooking starts by itself
      if (!s.cooking && s.when) {
        const start = plannedStart(s);
        const due = startPings(s).filter(p => !s.pinged.includes(p.key) && p.at.getTime() <= now);
        if (start && due.length) {
          set({ pinged: [...s.pinged, ...due.map(p => p.key)] });
          const go = due.find(p => p.kind === "go");
          const soon = due.find(p => p.kind === "soon");
          if (go) {
            beep(3);
            void notify(go.title, go.body);
            announcer?.(`Tell the cook now: ${go.title}`);
            // the first steps' own "start now" callouts would repeat this one
            set({ announced: [...s.announced, ...firstSteps(s.timeline).map(t => t.id)] });
            void get().beginCooking();
          } else if (soon && now < start.getTime()) {
            beep(3);
            void notify(soon.title, soon.body);
            announcer?.(`Tell the cook now: ${soon.title}`); // out loud only when voice mode is on
          }
        }
        return;
      }
      // a step's time has come: beep and say it, once per step. Hands-free off says "Up next" and waits for Done.
      if (!s.cooking || !s.dinnerAt) return;
      const dinner = new Date(s.dinnerAt);
      const startOf = (t: ScheduledStep) => clockTime(dinner, t.start).getTime();
      const open = (t: ScheduledStep) => !s.doneIds.includes(t.id) && !(t.id in s.running);
      const due = s.timeline.filter(t => !s.announced.includes(t.id) && open(t) && startOf(t) <= now);
      if (due.length) {
        set({ announced: [...s.announced, ...due.map(t => t.id)] });
        beep(3);
        if (s.handsFree) {
          for (const t of due) void notify(`Start now: ${title(t.dish)}`, t.text);
          callout(due.map(t => `start ${title(t.dish)}: ${t.text}`).join(" Also, "));
        } else {
          for (const t of due) void notify(`Up next: ${title(t.dish)}`, t.text);
          callout(`Up next: ${due.map(t => `${title(t.dish)}: ${t.text}`).join(" Also, ")} Say next or tap Done when you're ready.`);
        }
      }
      // hands-free: move on by itself. A waiting step starts its timer when its time comes; a hands-on step
      // is done once the step after it is due. Not while paused after going back.
      const cur = s.timeline[s.currentIndex];
      if (!s.handsFree || !cur || advancing || s.pausedStepId === cur.id) return;
      const after = s.timeline.slice(s.currentIndex + 1).find(open);
      const time = (!cur.active && startOf(cur) <= now) || (!!after && startOf(after) <= now);
      if (time) {
        advancing = true;
        void advance().finally(() => { advancing = false; });
      }
    },

    setHandsFree(on) {
      saveHandsFree(on);
      set({ handsFree: on, pausedStepId: null });
      return say(on ? "Hands-free is on: I'll move to each step when its time comes."
        : "Hands-free is off: I'll tell you what's next, and you say next or tap Done.");
    },

    resume() {
      if (!get().pausedStepId) return say(get().handsFree ? "Hands-free is already running." : "Hands-free is off. Say hands-free on to turn it on.");
      set({ pausedStepId: null });
      return say(`Resumed. ${describe(currentStep())}`);
    },

    async counterButton() {
      if (get().handsFree) { silence(); return say("Silenced."); }
      return advance();
    },

    reset() { set({ ...initial, allergies: get().allergies, handsFree: get().handsFree }); },
  };
}, {
  name: "cook.session.v1",
  storage: createJSONStorage(() => window.localStorage), // throws on the server, so persist stays client-only
  // survive a reload mid-cook; skip the transient UI fields
  // allergies have their own key (lib/allergies.ts), so they're kept even when the session is cleared
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  partialize: ({ busy, said, allergies, handsFree, ...rest }) => rest,
}));

/** Load allergies from storage on the client (call once after mount). */
export const hydrateAllergies = () => {
  const list = loadAllergyList(); // migrates any older format
  saveAllergyList(list);
  useCook.setState({ allergies: list, handsFree: loadHandsFree() });
};

/** In the native app, keep the OS's scheduled notifications in step with the plan and timers. Returns unsubscribe. */
export function syncNotifications() {
  void syncNative(notificationPlan(useCook.getState()));
  return useCook.subscribe(s => void syncNative(notificationPlan(s)));
}

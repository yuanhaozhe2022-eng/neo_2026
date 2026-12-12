// lib/when.ts: the "When?" step before cooking. Pure functions, shared by the store, the native
// notification plan and the screen, so the start time, the pings and the warnings always agree.
//   Start now:      start = now,        ready = now + cook time
//   Start at T:     start = T,          ready = T + cook time
//   Ready by D:     start = D - cook time (the scheduler works backwards from D), ready = D
// "Cook time" is the length of the scheduler's own plan for the dishes, so the math matches it exactly.
import { clockTime, schedule } from "./schedule";
import type { Recipe, ScheduledStep, Step } from "./types";

export type WhenMode = "now" | "at" | "by";
export type When = { mode: "at" | "by"; at: string }; // saved with the dinner; "now" starts right away

const MIN = 60_000;
const GRACE = MIN; // a time less than a minute in the past still counts as "now"

/** Minutes from the first step's start to dinner, as the scheduler plans it. */
export function totalMinutes(steps: Step[]): number {
  if (!steps.length) return 0;
  return -Math.min(...schedule(steps).map(s => s.start));
}

export type WhenPlan = { startAt: Date; readyAt: Date; tooSoon: boolean; earliestReady: Date };

export function planWhen(mode: WhenMode, at: Date | null, total: number, now: Date): WhenPlan {
  const earliestReady = new Date(now.getTime() + total * MIN);
  if (mode === "now" || !at) return { startAt: now, readyAt: earliestReady, tooSoon: mode !== "now", earliestReady };
  const startAt = mode === "at" ? at : new Date(at.getTime() - total * MIN);
  const readyAt = mode === "at" ? new Date(at.getTime() + total * MIN) : at;
  return { startAt, readyAt, tooSoon: startAt.getTime() < now.getTime() - GRACE, earliestReady };
}

/** The next :00 or :30 that leaves at least the whole cook time. */
export function defaultReadyBy(now: Date, total: number): Date {
  const half = 30 * MIN;
  return new Date(Math.ceil((now.getTime() + total * MIN) / half) * half);
}

/** When cooking starts: the first planned step. */
export function plannedStart(s: { timeline: ScheduledStep[]; dinnerAt: string }): Date | null {
  if (!s.timeline.length || !s.dinnerAt) return null;
  return clockTime(new Date(s.dinnerAt), Math.min(...s.timeline.map(t => t.start)));
}

export const firstSteps = (timeline: ScheduledStep[]) => {
  if (!timeline.length) return [];
  const first = Math.min(...timeline.map(t => t.start));
  return timeline.filter(t => t.start === first);
};

// what the step text says you'll need, in the order you'd reach for it
const TOOLS: [RegExp, string][] = [
  [/\b(simmer|boil|blanch|poach)/i, "pot"],
  [/\bstir[- ]?fr|\bwok\b/i, "wok or large pan"],
  [/\b(skillet|fry|sear|saut[eé]|frying pan)/i, "pan"],
  [/\b(steam)/i, "steamer basket"],
  [/\b(bake|roast)\b/i, "baking sheet"],
  [/\b(drain|colander)\b/i, "colander"],
  [/\b(rinse|sieve|strainer)\b/i, "sieve"],
  [/\b(chop|slice|dice|mince|cut)\b/i, "knife and board"],
  [/\bbowl\b/i, "bowl"],
  [/\bwhisk\b/i, "whisk"],
  [/\b\d+(\.\d+)?\s*cups?\b/i, "measuring cup"],
];

const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2).map(w => w.replace(/(es|s)$/, ""));

/** What to get out before cooking: the first steps' ingredients, then the tools their dishes need. */
export function getOut(recipes: Recipe[], timeline: ScheduledStep[]): { ingredients: string[]; tools: string[] } {
  const ingredients: string[] = [];
  const tools: string[] = [];
  for (const step of firstSteps(timeline)) {
    const recipe = recipes.find(r => r.slug === step.dish);
    const said = new Set(words(step.text));
    for (const i of recipe?.ingredients ?? []) {
      if (/^(water|ice|cold water|hot water|boiling water)$/i.test(i.name.trim())) continue; // from the tap, not the cupboard
      const hit = words(i.name).find(w => said.has(w));
      if (!hit) continue;
      // "long grain white rice" is just "rice" on a shopping-style list
      const name = i.name.trim().split(/\s+/).length <= 2 ? i.name.trim().toLowerCase() : i.name.toLowerCase().split(/\s+/).find(w => w.replace(/(es|s)$/, "") === hit) ?? hit;
      if (!ingredients.includes(name)) ingredients.push(name);
    }
    const text = (recipe?.steps ?? [step]).map(s => s.text).join(" ");
    for (const [re, tool] of TOOLS) if (re.test(text) && !tools.includes(tool)) tools.push(tool);
  }
  return { ingredients, tools };
}

const listOf = (items: string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** "the rice and a pot": the first ingredient or two and the first tool, short enough for a notification. */
export function getOutSentence(g: { ingredients: string[]; tools: string[] }): string {
  return listOf([...g.ingredients.slice(0, 2).map(i => `the ${i}`), ...g.tools.slice(0, 1).map(t => `a ${t}`)]);
}

export type Ping = { key: string; kind: "soon" | "go"; at: Date; title: string; body: string };

type PingSource = { recipes: Recipe[]; timeline: ScheduledStep[]; dinnerAt: string; when: When | null; cooking: boolean };

const sentence = (t: string) => t.trim().replace(/[.!]+$/, "").replace(/^\w/, c => c.toLowerCase());

/** The 2 pings of a scheduled dinner: 5 minutes before the start, and at the start. Keyed by the start
 * time, so changing the time makes new pings and the old ones never fire. */
export function startPings(s: PingSource): Ping[] {
  const start = plannedStart(s);
  if (!start || s.cooking || !s.when) return [];
  const first = firstSteps(s.timeline);
  const dishes = [...new Set(first.map(t => s.recipes.find(r => r.slug === t.dish)?.title ?? t.dish))].join(", ");
  const things = getOutSentence(getOut(s.recipes, s.timeline));
  const iso = start.toISOString();
  return [
    { key: `soon:${iso}`, kind: "soon", at: new Date(start.getTime() - 5 * MIN),
      title: `Cooking starts in 5 min${things ? `: get out ${things}` : ""}`, body: dishes },
    { key: `go:${iso}`, kind: "go", at: start, title: `Time to start: ${sentence(first[0].text)}`, body: dishes },
  ];
}

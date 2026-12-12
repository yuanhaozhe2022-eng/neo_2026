// lib/stepTimes.ts: step times the AI left out are filled in here, in code, instead of making the model guess.
//
// 1. A time written in the step text wins: "Simmer 10 minutes" -> 10, "5-7 min" -> 7 (the upper number),
//    "1 hour 15 minutes" -> 75, "30 sec" -> 1.
// 2. Otherwise a default: waiting steps (simmer, bake, rest, boil, marinate, chill, ...) 10 min, hands-on 2 min.
// Filled-in times are marked estimated: true, and the screen and the voice say "about".
// lib/types.ts stays as written, so `estimated` rides along as an extra field on the step object.
import type { Step } from "./types";

export type EstimatedStep = Step & { estimated?: boolean };

export const HANDS_ON_DEFAULT = 2;
export const WAITING_DEFAULT = 10;

// "rest" only as cooking, not "the rest of the oil"
const WAITING = /\b(simmer\w*|bak(?:e|es|ed|ing)|roast\w*|boil\w*|marinat\w*|chill\w*|refrigerat\w*|soak\w*|thaw\w*|brin(?:e|ing)|braise\w*|proof\w*|rise|rising|cool(?:s|ing)?)\b|\blet\b[^.]*\brest\b|\brest(?:ing)?\s+(?:for|until|in|on|at|\d)|^rest\b/i;

const NUM = String.raw`(\d+(?:\.\d+)?)`;
const TIME = new RegExp(String.raw`${NUM}(?:\s*(?:-|–|—|to)\s*${NUM})?\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b`, "gi");

/** The time written in a step, in whole minutes (rounded up), or null if there isn't one. */
export function minutesInText(text: string): number | null {
  const matches = [...text.matchAll(TIME)];
  if (!matches.length) return null;
  let total = 0;
  let prevEnd = -1;
  for (const m of matches) {
    // add up a run like "1 hour 15 minutes" or "1 hour and 15 minutes"; stop at the next separate time
    if (prevEnd >= 0 && !/^\s*(?:,|and)?\s*$/i.test(text.slice(prevEnd, m.index))) break;
    const n = Math.max(Number(m[1]), Number(m[2] ?? 0)); // "5-7 min" -> 7
    const unit = m[3].toLowerCase();
    total += unit.startsWith("h") ? n * 60 : unit.startsWith("s") ? n / 60 : n;
    prevEnd = m.index + m[0].length;
  }
  return total > 0 ? Math.max(1, Math.ceil(total)) : null;
}

export const isWaitingText = (text: string) => WAITING.test(text);

type MaybeTimed = Omit<Step, "minutes"> & { minutes?: number | null };

/** Fill in every missing `minutes`. Steps that already have a time are left alone. */
export function fillMinutes<T extends MaybeTimed>(steps: T[]): (Omit<T, "minutes"> & EstimatedStep)[] {
  return steps.map(s => {
    if (typeof s.minutes === "number" && Number.isFinite(s.minutes)) return s as Omit<T, "minutes"> & EstimatedStep;
    const minutes = minutesInText(s.text) ?? (isWaitingText(s.text) ? WAITING_DEFAULT : HANDS_ON_DEFAULT);
    return { ...s, minutes, estimated: true };
  });
}

export const isEstimated = (s: Step | undefined) => (s as EstimatedStep | undefined)?.estimated === true;

/** "about 10 min" for an estimated step, "10 min" otherwise. */
export const minutesLabel = (s: Step) => `${isEstimated(s) ? "about " : ""}${s.minutes} min`;

/**
 * Whether a timeline step's time was estimated. Looks the flag up on the recipe's own step, because the
 * timeline can come back from the Python backend, which only returns the standard step fields.
 */
export const estimatedIn = (recipes: { steps: Step[] }[], stepId: string) =>
  recipes.some(r => r.steps.some(s => s.id === stepId && isEstimated(s)));

/** minutesLabel for a timeline step: its current minutes, "about" if the recipe step was estimated. */
export const timelineMinutesLabel = (step: Step, recipes: { steps: Step[] }[]) =>
  `${estimatedIn(recipes, step.id) ? "about " : ""}${step.minutes} min`;

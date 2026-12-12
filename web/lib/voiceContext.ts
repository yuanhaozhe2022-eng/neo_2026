// lib/voiceContext.ts: everything the voice agent needs to answer without looking anything up, as compact
// plain text. It goes to ElevenLabs as dynamic variables when a session starts ({{recipe}}, {{schedule}},
// {{current_step}}, {{allergies}} in lib/voicePrompt.md), then as contextual updates whenever the plan changes.
import { clockTime } from "./schedule";
import { minutesLabel } from "./stepTimes";
import { clock, clockDay } from "./time";
import type { Recipe, ScheduledStep } from "./types";
import { showAmount } from "./units";
import { plannedStart } from "./when";

export type VoiceSource = {
  recipes: Recipe[];
  timeline: ScheduledStep[];
  dinnerAt: string;
  doneIds: string[];
  running: Record<string, number>;
  currentIndex: number;
  allergies: string[];
  cooking: boolean;
  handsFree?: boolean;
  pausedStepId?: string | null;
};

const kind = (active: boolean) => (active ? "hands-on" : "waiting");
const stepNo = (recipes: Recipe[], t: { id: string; dish: string }) =>
  (recipes.find(r => r.slug === t.dish)?.steps.findIndex(s => s.id === t.id) ?? -1) + 1;
const titleOf = (recipes: Recipe[], slug: string) => recipes.find(r => r.slug === slug)?.title ?? slug;

/** Every dish: title, servings, ingredients with amounts, numbered steps with time and hands-on/waiting. */
export function recipeText(recipes: Recipe[]): string {
  return recipes.map(r => [
    `${r.title}${r.servings ? ` (serves ${r.servings})` : ""}`,
    `Ingredients: ${r.ingredients.map(i => `${showAmount(i)}${i.note ? ` (${i.note})` : ""}`).join("; ")}`,
    ...r.steps.map((s, n) => `${n + 1}. ${r.title}: ${s.text} (${minutesLabel(s)}, ${kind(s.active)})`),
  ].join("\n")).join("\n\n");
}

/** "6:26 PM Stovetop white rice step 1: Rinse the rice (3 min, hands-on)", one line per step, done ones marked. */
export function scheduleText(s: Pick<VoiceSource, "recipes" | "timeline" | "dinnerAt" | "doneIds" | "running">): string {
  if (!s.timeline.length || !s.dinnerAt) return "No plan yet.";
  const dinner = new Date(s.dinnerAt);
  const lines = [...s.timeline].sort((a, b) => a.start - b.start || a.end - b.end).map(t => {
    const status = s.doneIds.includes(t.id) ? ", done" : t.id in s.running ? ", running now" : "";
    return `${clock(clockTime(dinner, t.start))} ${titleOf(s.recipes, t.dish)} step ${stepNo(s.recipes, t)}: ${t.text} (${minutesLabel(t)}, ${kind(t.active)}${status})`;
  });
  return [...lines, `${clock(dinner)} Dinner is ready.`].join("\n");
}

/** The step the cook is on, or what's coming if cooking hasn't started. */
export function currentStepText(s: VoiceSource, now = new Date()): string {
  if (!s.timeline.length) return "No dishes loaded yet.";
  const t = s.timeline[s.currentIndex];
  const dinner = s.dinnerAt ? new Date(s.dinnerAt) : null;
  if (!t) return `All steps are done${dinner ? `; dinner is at ${clock(dinner)}` : ""}.`;
  const step = `${titleOf(s.recipes, t.dish)} step ${stepNo(s.recipes, t)}: ${t.text} (${minutesLabel(t)}, ${kind(t.active)})`;
  if (!s.cooking) {
    const start = plannedStart(s);
    return `Not cooking yet${start ? `; cooking starts at ${clockDay(start, now)}` : ""}. First: ${step}`;
  }
  const running = Object.keys(s.running).map(id => s.timeline.find(x => x.id === id)).filter(x => !!x)
    .map(x => `${titleOf(s.recipes, x.dish)}: ${x.text} (${Math.max(0, Math.ceil((s.running[x.id] - now.getTime()) / 60_000))} min left)`);
  const at = dinner ? `, planned for ${clock(clockTime(dinner, t.start))}` : "";
  return `${step}${at}${running.length ? `. Also running: ${running.join("; ")}` : ""}`;
}

export const allergiesText = (a: string[]) => (a.filter(x => x.trim()).length ? a.filter(x => x.trim()).join(", ") : "none");

/** startSession({ dynamicVariables }) */
export function voiceVariables(s: VoiceSource, now = new Date()) {
  // ElevenLabs drops empty variables and the prompt would show a bare {{recipe}}: never send an empty one
  const or = (text: string, fallback: string) => (text.trim() ? text : fallback);
  return {
    recipe: or(recipeText(s.recipes), "No recipe loaded."),
    schedule: or(scheduleText(s), "No plan yet."),
    current_step: or(currentStepText(s, now), "Not started."),
    allergies: or(allergiesText(s.allergies), "none"),
  };
}

/** How the app moves between steps right now, so the agent can explain it. */
export function modeText(s: Pick<VoiceSource, "handsFree" | "pausedStepId">): string {
  if (s.handsFree === false) return "off: the app announces each step when its time comes and waits for the cook to say next or tap Done.";
  if (s.pausedStepId) return "on but paused after going back: it waits until the cook says resume or next.";
  return "on: the app moves to each step by itself when its time comes.";
}

export const CONTEXT_INTRO = "Here is the recipe the user is cooking right now. Use it to answer every question:";

/** The whole picture in 1 contextual update: sent when the session connects and after every change. */
export function fullContext(s: VoiceSource, now = new Date()): string {
  const v = voiceVariables(s, now);
  return [CONTEXT_INTRO, `Recipe:\n${v.recipe}`, `Schedule:\n${v.schedule}`, `Now: ${v.current_step}`, `Allergies: ${v.allergies}`, `Hands-free: ${modeText(s)}`].join("\n\n");
}

/** Voice only starts with a recipe loaded, so no dynamic variable is ever empty. */
export const voiceReady = (s: Pick<VoiceSource, "recipes">) => s.recipes.some(r => r.steps.length > 0) && recipeText(s.recipes).trim().length > 0;

/** "Stovetop white rice, Spicy chicken stir fry and Steamed broccoli, step 3 of 8": what the agent was last told. */
export function voiceKnows(s: VoiceSource): string {
  const titles = s.recipes.map(r => r.title);
  const names = titles.length <= 1 ? titles.join("") : `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}`;
  const total = s.timeline.length;
  const step = !total ? "no plan yet" : s.currentIndex >= total ? `all ${total} steps done` : `step ${s.currentIndex + 1} of ${total}`;
  return `${names}, ${step}`;
}

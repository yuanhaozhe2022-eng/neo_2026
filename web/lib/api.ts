// lib/api.ts: client calls. Uses the Python backend (main.py) when NEXT_PUBLIC_API_URL is set,
// and the TypeScript versions in this app otherwise or when the backend doesn't answer.
import type { RawRecipe } from "./jsonld";
import { replan as localReplan, type ReplanResult } from "./schedule";
import { toLocalISO } from "./time";
import type { Recipe, ScheduledStep, Step } from "./types";

const PY = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");

export class ApiError extends Error {
  constructor(message: string, public fallback?: "paste") { super(message); }
}

async function post<T>(url: string, body: unknown, timeoutMs = 60000): Promise<T> {
  const res = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data.detail ?? data; // FastAPI wraps errors in "detail"
    throw new ApiError(typeof d === "string" ? d : d.error ?? d.say ?? `request failed (${res.status})`, d.fallback);
  }
  return data as T;
}

type ImportResult =
  | { source: "jsonld"; recipe: RawRecipe; sourceUrl: string }
  | { source: "needs_llm"; text: string; image?: string | null; sourceUrl: string }
  | { source: "cached"; recipe: Recipe; raw: RawRecipe; sourceUrl: string };

/**
 * Link -> clean raw recipe. JSON-LD first, the LLM reader only when the page has none.
 * Always goes through this app's /api/import, which keeps the demo safety cache: if the site is down,
 * a recipe that imported before comes back already timed (`ready`), so the AI step is skipped.
 */
export async function importLink(url: string): Promise<{ raw: RawRecipe; sourceUrl: string; ready?: Recipe }> {
  const r = await post<ImportResult>("/api/import", { url }, 20000);
  if (r.source === "cached") return { raw: r.raw, sourceUrl: r.sourceUrl, ready: r.recipe };
  if (r.source === "jsonld") return { raw: r.recipe, sourceUrl: r.sourceUrl };
  const { recipe } = await post<{ recipe: RawRecipe }>("/api/extract", { text: r.text });
  return { raw: { ...recipe, image: r.image ?? null }, sourceUrl: r.sourceUrl };
}

export const extractText = (text: string) => post<{ recipe: RawRecipe }>("/api/extract", { text }).then(r => r.recipe);

export const annotate = (raw: RawRecipe, sourceUrl?: string, slug?: string) =>
  post<{ recipe: Recipe }>("/api/annotate", { raw, sourceUrl, slug }).then(r => r.recipe);

export type RewriteResult = { ok: boolean; say: string; recipe?: Recipe; problems?: string[] };
export const rewrite = (body: { recipe: Recipe; doneIds: string[]; currentStepId?: string; problem: string; allergies: string[] }) =>
  post<RewriteResult>("/api/rewrite", body).catch(e => ({ ok: false, say: e instanceof ApiError ? e.message : "Sorry, I couldn't reach the app's server. Try again." }) as RewriteResult);

/** Re-plan: Python backend if configured (2 s budget), else the identical local scheduler. */
export async function replan(steps: Step[], dinnerAt: Date, now: Date, doneIds: string[], running: Record<string, number>): Promise<ReplanResult> {
  if (PY) {
    try {
      const r = await post<{ timeline: ScheduledStep[]; dinnerAt: string; movedMinutes: number }>(
        `${PY}/replan`, { steps, dinner_at: toLocalISO(dinnerAt), now: toLocalISO(now), doneIds, running }, 2000);
      return { timeline: r.timeline.map(({ id, dish, text, minutes, active, after, start, end }) => ({ id, dish, text, minutes, active, after, start, end })),
        dinnerAt: new Date(r.dinnerAt), movedMinutes: r.movedMinutes };
    } catch { /* backend asleep or down: same answer locally */ }
  }
  return localReplan(steps, dinnerAt, now, doneIds, running);
}

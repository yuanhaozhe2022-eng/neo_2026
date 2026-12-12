// lib/schedule.ts
import type { Step, ScheduledStep } from "./types";

export function schedule(steps: Step[]): ScheduledStep[] {
  const succ = new Map<string, string[]>(steps.map(s => [s.id, []]));
  for (const s of steps) for (const p of s.after) {
    if (!succ.has(p)) throw new Error(`unknown dependency ${p} in ${s.id}`);
    succ.get(p)!.push(s.id);
  }
  const done = new Map<string, ScheduledStep>();
  const busy: [number, number][] = []; // hands-on intervals already placed
  const latest = (s: Step) => Math.min(0, ...succ.get(s.id)!.map(id => done.get(id)!.start));

  while (done.size < steps.length) {
    const ready = steps.filter(s => !done.has(s.id) && succ.get(s.id)!.every(id => done.has(id)));
    if (!ready.length) throw new Error("cycle in step dependencies");
    ready.sort((a, b) => latest(b) - latest(a) || Number(b.active) - Number(a.active));
    const s = ready[0];
    let end = latest(s);
    if (s.active) {
      let moved = true;
      while (moved) {
        moved = false;
        for (const [bs, be] of busy) {
          if (end - s.minutes < be && end > bs) { end = bs; moved = true; }
        }
      }
      busy.push([end - s.minutes, end]);
    }
    done.set(s.id, { ...s, start: end - s.minutes, end });
  }
  return [...done.values()].sort((a, b) => a.start - b.start || a.end - b.end);
}

// minutes-before-dinner -> real clock time
export const clockTime = (dinnerAt: Date, offsetMin: number) =>
  new Date(dinnerAt.getTime() + offsetMin * 60_000);

export type ReplanResult = { timeline: ScheduledStep[]; dinnerAt: Date; movedMinutes: number };

/**
 * Re-plan the steps that aren't done, starting no earlier than `now`. Same logic as `replan` in main.py.
 * `running` = { step id: minutes left } for waiting steps already under way (rice simmering): they are
 * treated as starting now with only their remaining minutes, so whatever comes after them can't start
 * before they really finish. If the first step would start in the past, dinner moves later.
 * Returns the timeline of the remaining steps only (done steps aren't in it).
 */
export function replan(
  steps: Step[], dinnerAt: Date, now: Date, doneIds: string[] = [], running: Record<string, number> = {},
): ReplanResult {
  const done = new Set(doneIds);
  const remaining: Step[] = steps
    .filter(s => !done.has(s.id))
    .map(s => s.id in running
      ? { ...s, minutes: Math.max(1, Math.ceil(running[s.id])), after: [] }
      : { ...s, after: s.after.filter(p => !done.has(p)) });
  if (!remaining.length) return { timeline: [], dinnerAt, movedMinutes: 0 };

  const timeline = schedule(remaining);
  const nowOffset = (now.getTime() - dinnerAt.getTime()) / 60_000; // negative while dinner is in the future
  const earliest = Math.min(...timeline.map(t => t.start));
  const movedMinutes = Math.max(0, Math.ceil(nowOffset - earliest));
  return { timeline, dinnerAt: clockTime(dinnerAt, movedMinutes), movedMinutes };
}

/** Make LLM-annotated steps safe for the scheduler: unique ids, known deps, sane times, no cycles. */
export function sanitizeSteps(steps: Step[], dish: string): Step[] {
  const ids = new Set<string>();
  const clean = steps.map((s, i) => {
    let id = s.id || `${dish}-${i + 1}`;
    if (ids.has(id)) id = `${dish}-${i + 1}-${ids.size}`;
    ids.add(id);
    const minutes = Math.max(1, Math.round(Number(s.minutes) || 1));
    return { ...s, id, dish, minutes: s.active ? Math.min(minutes, 20) : Math.min(minutes, 10080) /* up to 7 days: thawing, brining, curing */ };
  });
  for (const s of clean) s.after = (s.after ?? []).filter(p => ids.has(p) && p !== s.id);
  try { schedule(clean); return clean; } catch {
    // cycle: fall back to a plain chain in recipe order
    return clean.map((s, i) => ({ ...s, after: i ? [clean[i - 1].id] : [] }));
  }
}

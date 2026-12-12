// lib/nativeNotify.ts: schedule OS notifications ahead of time when running inside the Capacitor app.
// The web tab can only notify while it's open (tick() in the store does that). The native app hands
// every future step start and timer end to the OS, so "Fri 8:00 PM: start thawing the turkey" fires
// even if the app is closed for days.
import { clockTime } from "./schedule";
import type { Recipe, ScheduledStep } from "./types";
import { startPings, type When } from "./when";

export type Planned = { id: number; title: string; body: string; at: Date };

type Source = {
  recipes: Recipe[];
  dinnerAt: string;
  timeline: ScheduledStep[];
  doneIds: string[];
  running: Record<string, number>;
  timers: { id: string; label: string; endsAt: number }[];
  dinnerSet: boolean;
  when?: When | null;
  cooking?: boolean;
};

/** iOS keeps at most 64 pending local notifications per app; leave a little room. */
export const MAX_PENDING = 60;

/** Stable positive 31-bit id from a string (FNV-1a), so the same step keeps the same notification id. */
export function notificationId(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 1) || 1;
}

/** Everything that should still fire after `now`, soonest first, capped at MAX_PENDING. */
export function notificationPlan(s: Source, now = new Date()): Planned[] {
  const out: Planned[] = [];
  const soon = now.getTime() + 5_000; // anything due in the next few seconds is handled in-app
  const title = (slug: string) => s.recipes.find(r => r.slug === slug)?.title ?? slug;
  // a scheduled start: "starts in 5 min" and "time to start" (it replaces the first steps' own notification)
  const pings = startPings({ ...s, when: s.when ?? null, cooking: !!s.cooking });
  for (const p of pings) if (p.at.getTime() > soon) out.push({ id: notificationId(p.key), title: p.title, body: p.body, at: p.at });
  const go = pings.find(p => p.kind === "go")?.at.getTime();
  if (s.dinnerSet && s.dinnerAt) {
    const dinner = new Date(s.dinnerAt);
    for (const t of s.timeline) {
      if (s.doneIds.includes(t.id) || t.id in s.running) continue;
      const at = clockTime(dinner, t.start);
      if (at.getTime() === go) continue;
      if (at.getTime() > soon) out.push({ id: notificationId(`step:${t.id}`), title: `Start now: ${title(t.dish)}`, body: t.text, at });
    }
  }
  for (const t of s.timers) {
    if (t.endsAt > soon) out.push({ id: notificationId(`timer:${t.id}`), title: "Timer done", body: t.label, at: new Date(t.endsAt) });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, MAX_PENDING);
}

type CapWindow = { Capacitor?: { isNativePlatform?: () => boolean } };
export const isNative = () => typeof window !== "undefined" && !!(window as CapWindow).Capacitor?.isNativePlatform?.();

let last = "";
let queue: Promise<void> = Promise.resolve();

/** Replace whatever this app had pending with `plan`. No-op on the web and when nothing changed. */
export function syncNative(plan: Planned[]): Promise<void> {
  if (!isNative()) return Promise.resolve();
  const sig = JSON.stringify(plan.map(p => [p.id, p.at.getTime(), p.body]));
  if (sig === last) return queue;
  last = sig;
  // run one sync at a time so a fast cancel/schedule pair can't interleave with the next one
  queue = queue.then(async () => {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== "granted" && (await LocalNotifications.requestPermissions()).display !== "granted") return;
    const { notifications: pending } = await LocalNotifications.getPending();
    if (pending.length) await LocalNotifications.cancel({ notifications: pending.map(p => ({ id: p.id })) });
    if (plan.length) {
      await LocalNotifications.schedule({
        notifications: plan.map(p => ({ id: p.id, title: p.title, body: p.body, schedule: { at: p.at, allowWhileIdle: true } })),
      });
    }
  }).catch(() => { last = ""; }); // try again on the next change
  return queue;
}

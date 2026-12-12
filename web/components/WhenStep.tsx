"use client";
// The "When?" step between loading dishes and cooking, and the waiting card once a start is scheduled.
import { useState } from "react";
import { askNotificationPermission, unlockAudio } from "@/lib/notify";
import { useCook } from "@/lib/store";
import { clockDay, fromPicker, pickerDate, pickerTime } from "@/lib/time";
import { defaultReadyBy, firstSteps, getOut, plannedStart, planWhen, totalMinutes, type WhenMode } from "@/lib/when";
import { useNow } from "./hooks";
import { TimerRing } from "./TimerRing";
import { dishColor, dishIndex } from "@/lib/dishColor";

const MODES: [WhenMode, string][] = [["now", "Start now"], ["at", "Start at"], ["by", "Ready by"]];

/** Pick Start now / Start at / Ready by. `onDone` runs after a start is scheduled or cooking began. */
export function WhenPicker({ onDone, onCancel }: { onDone?: () => void; onCancel?: () => void }) {
  const s = useCook();
  const now = useNow(1000);
  const total = totalMinutes(s.recipes.flatMap(r => r.steps));
  const saved = s.when ? new Date(s.when.at) : null;
  const [mode, setMode] = useState<WhenMode>(s.when?.mode ?? "by");
  // until the cook edits it, the time follows the dishes: adding one moves the default later
  const [picked, setPicked] = useState<{ date: string; time: string } | null>(saved ? { date: pickerDate(saved), time: pickerTime(saved) } : null);
  const fallback = defaultReadyBy(new Date(now), total);
  const date = picked?.date ?? pickerDate(fallback);
  const time = picked?.time ?? pickerTime(fallback);
  const [said, setSaid] = useState("");
  if (!total) return null;

  const at = fromPicker(date, time);
  const plan = planWhen(mode, at, total, new Date(now));
  const ref = new Date(now);

  async function go(m: WhenMode) {
    unlockAudio(); // the pings can only beep if the page got a tap first
    void askNotificationPermission();
    if (m === "now") await s.startNow();
    else if (at) setSaid(await s.scheduleStart(m, at));
    if (m === "now" || !planWhen(m, at, total, new Date()).tooSoon) onDone?.();
  }

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm" aria-labelledby="when-h">
      <h2 id="when-h" className="font-semibold">When?</h2>
      <div role="radiogroup" aria-label="When to cook" className="grid grid-cols-3 rounded-xl border-[1.5px] border-outline p-1 text-sm">
        {MODES.map(([m, label]) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
            className={`rounded-lg py-2 font-semibold ${mode === m ? "btn-secondary" : "text-quiet"}`}>{label}</button>
        ))}
      </div>

      {mode !== "now" && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="when-d">Date</label>
          <input id="when-d" type="date" required value={date} onChange={e => setPicked({ date: e.target.value, time })} className="rounded-xl border px-3 py-2" />
          <label className="sr-only" htmlFor="when-t">Time</label>
          <input id="when-t" type="time" required value={time} onChange={e => setPicked({ date, time: e.target.value })} className="rounded-xl border px-3 py-2" />
        </div>
      )}

      {plan.tooSoon && mode !== "now" ? (
        <div className="rounded-xl bg-amber-50 p-3 text-sm" role="alert">
          <p>{mode === "at" ? "That time has already passed." : `That's too soon: cooking takes ${total} minutes.`}</p>
          <button type="button" onClick={() => go("now")} className="btn-primary mt-2 w-full rounded-xl py-3.5 text-lg">
            Start now, ready at {clockDay(plan.earliestReady, ref)}
          </button>
        </div>
      ) : (
        <>
          <p className="text-sm text-stone-600">
            {mode === "by" ? <>Start at <b>{clockDay(plan.startAt, ref)}</b>. Cooking takes {total} minutes.</>
              : <>Ready at <b>{clockDay(plan.readyAt, ref)}</b>. Cooking takes {total} minutes.</>}
          </p>
          <button type="button" disabled={mode !== "now" && !at} onClick={() => go(mode)}
            className="btn-primary w-full rounded-xl py-4 text-xl disabled:opacity-40">
            {mode === "now" ? "Start cooking" : "Schedule"}
          </button>
        </>
      )}
      {said && <p className="text-sm text-stone-600">{said}</p>}
      {onCancel && <button type="button" onClick={onCancel} className="link-quiet w-full text-sm">Keep the current time</button>}
    </section>
  );
}

/** Scheduled, not started yet: the countdown is in the ring's centre; this card says what comes first. */
export function Waiting({ onChange }: { onChange: () => void }) {
  const s = useCook();
  const now = useNow(1000);
  const start = plannedStart(s);
  if (!start) return null;
  const first = firstSteps(s.timeline);
  const { ingredients, tools } = getOut(s.recipes, s.timeline);
  const things = [...ingredients, ...tools];
  const title = (slug: string) => s.recipes.find(r => r.slug === slug)?.title ?? slug;
  return (
    <>
    <TimerRing now={now} />
    <section className="space-y-2 rounded-2xl border-l-[6px] bg-card p-5 shadow-sm" style={{ borderLeftColor: first[0] ? dishColor(dishIndex(s.recipes, first[0].dish)) : undefined }}>
      <p className="text-sm font-medium text-accent">
        Starts at {clockDay(start, new Date(now))}, dinner at {clockDay(new Date(s.dinnerAt), new Date(now))}
      </p>
      {first.map(t => <p key={t.id} className="text-xl font-semibold leading-snug">{title(t.dish)}: {t.text}</p>)}
      {things.length > 0 && <p className="text-stone-700"><b>Get out:</b> {things.join(", ")}</p>}
      <p className="text-xs text-stone-500">You&apos;ll get a ping 5 minutes before, and cooking starts by itself on time.</p>
      <div className="grid grid-cols-2 gap-2 pt-1">
        <button onClick={() => { unlockAudio(); void s.startNow(); }} className="btn-primary rounded-xl py-3.5 text-lg">Start early</button>
        <button onClick={onChange} className="btn-secondary rounded-xl py-3.5">Change time</button>
      </div>
    </section>
    </>
  );
}

/** Picker until a start is scheduled, then the waiting card (with Change time back to the picker). */
export function WhenStep({ onDone }: { onDone?: () => void }) {
  const { when, cooking } = useCook();
  const [changing, setChanging] = useState(false);
  if (cooking) return null;
  if (when && !changing) return <Waiting onChange={() => setChanging(true)} />;
  return <WhenPicker onDone={() => { setChanging(false); onDone?.(); }} onCancel={when ? () => setChanging(false) : undefined} />;
}

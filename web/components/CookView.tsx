"use client";
import { Repeat, SkipBack, SkipForward, Timer } from "./Icons";
import { useState } from "react";
import { releaseAwake, speak } from "@/lib/notify";
import { clockTime } from "@/lib/schedule";
import { useCook, voiceConnected } from "@/lib/store";
import { timelineMinutesLabel } from "@/lib/stepTimes";
import { clockDay, countdown, inMinutes, sameDay } from "@/lib/time";
import type { Ingredient } from "@/lib/types";
import { showAmount } from "@/lib/units";
import { CookVoice } from "./CookVoice";
import { TimerRing } from "./TimerRing";
import { dishColor, dishIndex } from "@/lib/dishColor";
import { WhenStep } from "./WhenStep";
import { useNow } from "./hooks";

function ChangeBanner() {
  const { lastChange, recipes, undoChange } = useCook();
  if (!lastChange) return null;
  const now = recipes.find(r => r.slug === lastChange.slug);
  if (!now) return null;
  const key = (i: Ingredient) => i.name.toLowerCase();
  const before = new Map(lastChange.before.ingredients.map(i => [key(i), i]));
  const after = new Map(now.ingredients.map(i => [key(i), i]));
  const removed = [...before.values()].filter(i => !after.has(key(i)));
  const added = [...after.values()].filter(i => !before.has(key(i)));
  const changed = [...after.values()].filter(i => before.has(key(i)) && showAmount(before.get(key(i))!) !== showAmount(i));
  return (
    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <p><b>Changed:</b> {lastChange.say} <span className="text-amber-700">(Modified, not tested yet)</span></p>
        <button onClick={undoChange} className="btn-secondary shrink-0 rounded-lg px-3 py-1">Undo</button>
      </div>
      <ul className="mt-2 space-y-0.5">
        {removed.map(i => <li key={"r" + key(i)} className="text-red-700 line-through">{showAmount(i)}</li>)}
        {changed.map(i => <li key={"c" + key(i)}><span className="line-through opacity-60">{showAmount(before.get(key(i))!)}</span> → {showAmount(i)}</li>)}
        {added.map(i => <li key={"a" + key(i)} className="text-green-700">+ {showAmount(i)}</li>)}
      </ul>
    </div>
  );
}

function Feedback() {
  const finishDinner = useCook(s => s.finishDinner);
  const [stars, setStars] = useState(0);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  if (sent) return <p className="text-center text-stone-600">Saved. I&apos;ll read your note back next time you cook this.</p>;
  return (
    <div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      <p className="font-semibold">Dinner&apos;s ready! How did it turn out?</p>
      <div className="flex gap-1 text-2xl">{[1, 2, 3, 4, 5].map(n => <button key={n} onClick={() => setStars(n)}>{n <= stars ? "★" : "☆"}</button>)}</div>
      <input value={note} onChange={e => setNote(e.target.value)} placeholder="Note for next time (needed more garlic)" className="w-full rounded-xl border px-3 py-2" />
      <button onClick={() => { finishDinner(stars, note); void releaseAwake(); setSent(true); }} className="btn-secondary w-full rounded-xl py-2.5">Save</button>
    </div>
  );
}

/** Hands-free on: the app moves to each step when its time comes. Off: it says what's next and waits for Done. */
function HandsFreeSwitch() {
  const { handsFree, setHandsFree } = useCook();
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3 shadow-sm">
      <div className="min-w-0">
        <p id="hf-label" className="font-semibold">Hands-free</p>
        <p className="text-xs text-stone-500">{handsFree ? "Moves to each step when its time comes." : "Says what's next, then waits for you to tap Done."}</p>
      </div>
      <button type="button" role="switch" aria-checked={handsFree} aria-labelledby="hf-label" onClick={() => setHandsFree(!handsFree)}
        className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${handsFree ? "bg-teal" : "bg-stone-300"}`}>
        <span className={`absolute top-1 left-1 h-6 w-6 rounded-full bg-white shadow transition-transform motion-reduce:transition-none ${handsFree ? "translate-x-6" : ""}`} />
      </button>
    </div>
  );
}

export function CookView() {
  const s = useCook();
  const now = useNow(1000);
  const [ask, setAsk] = useState("");
  const [problem, setProblem] = useState("");
  const step = s.timeline[s.currentIndex];
  const allDone = s.timeline.length > 0 && !step && !Object.keys(s.running).length;

  // read the answer out loud only when the voice agent isn't on (it would talk over it)
  const act = async (fn: () => string | Promise<string>) => { const t = await fn(); if (s.cooking && !voiceConnected()) speak(t); };

  if (!s.recipes.length) return <p className="p-6 text-center text-stone-500">Add a recipe on the Dinner tab first.</p>;

  const waiting = !s.cooking && !!s.when; // scheduled, not started: the When step shows the ring and first step

  const startAt = step && s.dinnerAt ? clockTime(new Date(s.dinnerAt), step.start) : null;
  const waitMs = startAt ? startAt.getTime() - now : 0;

  return (
    <div className="space-y-3">
      <HandsFreeSwitch />
      {s.cooking ? <CookVoice /> : <WhenStep />}

      <ChangeBanner />

      {!allDone && !waiting && <TimerRing now={now} />}

      {allDone ? <Feedback /> : step && !waiting && (
        <section className="rounded-2xl border-l-[6px] bg-card p-5 shadow-sm" style={{ borderLeftColor: dishColor(dishIndex(s.recipes, step.dish)) }}>
          <p className="text-sm font-medium text-accent">
            {s.recipes.find(r => r.slug === step.dish)?.title} · {step.active ? "hands-on" : "waiting step"} · {timelineMinutesLabel(step, s.recipes)}
          </p>
          <p className="mt-2 text-2xl font-semibold leading-snug">{step.text}</p>
          {s.handsFree && s.pausedStepId === step.id && (
            <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-3 py-2" role="status">
              <span className="text-sm font-semibold">Paused, tap Resume</span>
              <button onClick={() => act(s.resume)} className="btn-primary rounded-lg px-4 py-1.5">Resume</button>
            </div>
          )}
          {startAt && waitMs > 60_000 && <p className="mt-2 text-stone-600">Starts {sameDay(startAt, new Date(now)) ? "at " : ""}{clockDay(startAt, new Date(now))} ({waitMs < 86_400_000 ? `in ${countdown(waitMs)}` : inMinutes(waitMs)})</p>}
          {startAt && waitMs < -60_000 && <p className="mt-2 text-red-600">Planned for {clockDay(startAt)}, you&apos;re a bit behind.</p>}
        </section>
      )}
      {s.busy && <p className="motion-safe:animate-pulse text-center text-stone-600">{s.busy}</p>}
      {s.said && <p className="rounded-xl bg-stone-100 p-3 text-sm text-stone-700">“{s.said}”</p>}

      {!waiting && <div className="grid grid-cols-2 gap-2">
        <button onClick={() => act(s.prev)} className="btn-quiet rounded-2xl py-5 text-lg"><span className="inline-flex items-center gap-2"><SkipBack />Back</span></button>
        <button onClick={() => act(s.next)} className="btn-primary rounded-2xl py-5 text-xl"><span className="inline-flex items-center gap-2">{step?.active === false ? "Start" : "Done"}<SkipForward /></span></button>
        <button onClick={() => act(s.current)} className="btn-quiet rounded-2xl py-4"><span className="inline-flex items-center gap-2"><Repeat />Repeat</span></button>
        <button onClick={() => act(s.behind)} className="btn-quiet rounded-2xl py-4">I&apos;m behind</button>
      </div>}

      {s.timers.length > 0 && (
        <section className="space-y-1 rounded-2xl bg-card p-3 shadow-sm">
          {s.timers.map(t => (
            <div key={t.id} className="flex items-center justify-between gap-2">
              <span className="truncate text-sm">{t.label}</span>
              <span className="flex items-center gap-2 text-lg font-semibold tabular-nums">{countdown(t.endsAt - now)}
                <button onClick={() => s.cancelTimer(t.id)} className="text-sm text-stone-400">✕</button></span>
            </div>
          ))}
        </section>
      )}

      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (ask.trim()) { void act(() => s.amount(ask)); setAsk(""); } }}>
        <input value={ask} onChange={e => setAsk(e.target.value)} placeholder="How much… (soy sauce)" className="min-w-0 flex-1 rounded-xl border px-3 py-3" />
        <button className="btn-secondary rounded-xl px-4">Ask</button>
      </form>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (problem.trim()) { void act(() => s.rewrite(problem)); setProblem(""); } }}>
        <input value={problem} onChange={e => setProblem(e.target.value)} placeholder="Problem? (I'm out of eggs)" className="min-w-0 flex-1 rounded-xl border px-3 py-3" />
        <button disabled={!!s.busy} className="btn-secondary rounded-xl px-4 disabled:opacity-50">Fix</button>
      </form>
      <div className="flex gap-2 text-sm">
        {[1, 5, 10].map(m => <button key={m} onClick={() => act(() => s.startTimer(`${m} min timer`, m))} className="btn-quiet flex-1 rounded-xl py-2"><span className="inline-flex items-center gap-1.5"><Timer className="h-4 w-4" />{m} min</span></button>)}
      </div>
      {s.cooking && <button onClick={() => { s.stopCooking(); void releaseAwake(); }} className="link-quiet w-full py-2 text-sm">Stop cooking</button>}
    </div>
  );
}

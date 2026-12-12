"use client";
import { useState } from "react";
import { askNotificationPermission, keepAwake, releaseAwake, speak, wakeLockSupported } from "@/lib/notify";
import { clockTime } from "@/lib/schedule";
import { useCook, voiceConnected } from "@/lib/store";
import { clock, countdown } from "@/lib/time";
import type { Ingredient } from "@/lib/types";
import { showAmount } from "@/lib/units";
import { CookVoice } from "./CookVoice";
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
        <button onClick={undoChange} className="shrink-0 rounded-lg bg-white px-3 py-1 font-semibold shadow-sm">Undo</button>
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
  if (sent) return <p className="text-center text-stone-600">Saved. Next time I&apos;ll remind you.</p>;
  return (
    <div className="space-y-2 rounded-2xl bg-white p-4 shadow-sm">
      <p className="font-semibold">Dinner&apos;s ready! How did it turn out?</p>
      <div className="flex gap-1 text-2xl">{[1, 2, 3, 4, 5].map(n => <button key={n} onClick={() => setStars(n)}>{n <= stars ? "★" : "☆"}</button>)}</div>
      <input value={note} onChange={e => setNote(e.target.value)} placeholder="Note for next time (needed more garlic)" className="w-full rounded-xl border px-3 py-2" />
      <button onClick={() => { finishDinner(stars, note); void releaseAwake(); setSent(true); }} className="w-full rounded-xl bg-stone-900 py-2 text-white">Save</button>
    </div>
  );
}

export function CookView() {
  const s = useCook();
  const now = useNow(1000);
  const [ask, setAsk] = useState("");
  const [problem, setProblem] = useState("");
  const [awake, setAwake] = useState<string | null>(null);
  const step = s.timeline[s.currentIndex];
  const allDone = s.timeline.length > 0 && !step && !Object.keys(s.running).length;

  // read the answer out loud only when the voice agent isn't on (it would talk over it)
  const act = async (fn: () => string | Promise<string>) => { const t = await fn(); if (s.cooking && !voiceConnected()) speak(t); };

  async function start() {
    const perm = await askNotificationPermission();
    await keepAwake();
    setAwake(wakeLockSupported() ? "Screen stays on while you cook." : "This browser can't keep the screen on: turn auto-lock off.");
    if (perm === "denied") setAwake(a => `${a} Notifications are blocked, so alerts only play out loud.`);
    await s.startCooking();
  }

  if (!s.recipes.length) return <p className="p-6 text-center text-stone-500">Add a recipe on the Dinner tab first.</p>;

  const startAt = step && s.dinnerAt ? clockTime(new Date(s.dinnerAt), step.start) : null;
  const waitMs = startAt ? startAt.getTime() - now : 0;

  return (
    <div className="space-y-3">
      {!s.cooking ? (
        <button onClick={start} className="w-full rounded-2xl bg-orange-500 py-5 text-xl font-bold text-white shadow">Start cooking</button>
      ) : (
        <CookVoice />
      )}
      {awake && <p className="text-center text-xs text-stone-500">{awake}</p>}

      <ChangeBanner />

      {allDone ? <Feedback /> : step && (
        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <p className="text-sm font-medium uppercase tracking-wide text-orange-600">
            {s.recipes.find(r => r.slug === step.dish)?.title} · {step.active ? "hands-on" : "waiting step"} · {step.minutes} min
          </p>
          <p className="mt-2 text-2xl font-semibold leading-snug">{step.text}</p>
          {startAt && waitMs > 60_000 && <p className="mt-2 text-stone-600">Starts at {clock(startAt)} (in {countdown(waitMs)})</p>}
          {startAt && waitMs < -60_000 && <p className="mt-2 text-red-600">Planned for {clock(startAt)}, you&apos;re a bit behind.</p>}
        </section>
      )}
      {s.busy && <p className="animate-pulse text-center text-stone-600">{s.busy}</p>}
      {s.said && <p className="rounded-xl bg-stone-100 p-3 text-sm text-stone-700">“{s.said}”</p>}

      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => act(s.prev)} className="rounded-2xl bg-white py-5 text-lg font-semibold shadow-sm">◀ Back</button>
        <button onClick={() => act(s.next)} className="rounded-2xl bg-stone-900 py-5 text-lg font-semibold text-white shadow-sm">{step?.active === false ? "Start ▶" : "Done ▶"}</button>
        <button onClick={() => act(s.current)} className="rounded-2xl bg-white py-4 font-semibold shadow-sm">🔁 Repeat</button>
        <button onClick={() => act(s.behind)} className="rounded-2xl bg-white py-4 font-semibold shadow-sm">🐢 I&apos;m behind</button>
      </div>

      {s.timers.length > 0 && (
        <section className="space-y-1 rounded-2xl bg-white p-3 shadow-sm">
          {s.timers.map(t => (
            <div key={t.id} className="flex items-center justify-between gap-2">
              <span className="truncate text-sm">{t.label}</span>
              <span className="flex items-center gap-2 font-mono text-lg tabular-nums">{countdown(t.endsAt - now)}
                <button onClick={() => s.cancelTimer(t.id)} className="text-sm text-stone-400">✕</button></span>
            </div>
          ))}
        </section>
      )}

      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (ask.trim()) { void act(() => s.amount(ask)); setAsk(""); } }}>
        <input value={ask} onChange={e => setAsk(e.target.value)} placeholder="How much… (soy sauce)" className="min-w-0 flex-1 rounded-xl border px-3 py-3" />
        <button className="rounded-xl bg-white px-4 shadow-sm">Ask</button>
      </form>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (problem.trim()) { void act(() => s.rewrite(problem)); setProblem(""); } }}>
        <input value={problem} onChange={e => setProblem(e.target.value)} placeholder="Problem? (I'm out of eggs)" className="min-w-0 flex-1 rounded-xl border px-3 py-3" />
        <button disabled={!!s.busy} className="rounded-xl bg-amber-500 px-4 font-semibold text-white disabled:opacity-50">Fix</button>
      </form>
      <div className="flex gap-2 text-sm">
        {[1, 5, 10].map(m => <button key={m} onClick={() => act(() => s.startTimer(`${m} min timer`, m))} className="flex-1 rounded-xl bg-white py-2 shadow-sm">⏱ {m} min</button>)}
      </div>
      {s.cooking && <button onClick={() => { s.stopCooking(); void releaseAwake(); }} className="w-full py-2 text-sm text-stone-500 underline">Stop cooking</button>}
    </div>
  );
}

"use client";
import { useEffect, useState } from "react";
import { CookView } from "@/components/CookView";
import { useMounted } from "@/components/hooks";
import { ImportPanel } from "@/components/ImportPanel";
import { Library } from "@/components/Library";
import { RecipeCard } from "@/components/RecipeCard";
import { Settings } from "@/components/Settings";
import { Timeline } from "@/components/Timeline";
import { registerServiceWorker } from "@/lib/notify";
import { hydrateAllergies, useCook } from "@/lib/store";
import { clock } from "@/lib/time";

type Tab = "dinner" | "cook" | "library" | "settings";
const TABS: [Tab, string][] = [["dinner", "🍽 Dinner"], ["cook", "🔥 Cook"], ["library", "📚 Saved"], ["settings", "⚙ Allergies"]];

function DinnerTab({ onCook }: { onCook: () => void }) {
  const { recipes, dinnerAt, setDinner, said, reset } = useCook();
  const [time, setTime] = useState("7pm");
  return (
    <div className="space-y-3">
      <ImportPanel />
      {recipes.map(r => <RecipeCard key={r.slug} recipe={r} />)}
      {recipes.length > 0 && (
        <section className="rounded-2xl bg-white p-4 shadow-sm">
          <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); void setDinner(time); }}>
            <label className="font-semibold" htmlFor="t">Dinner at</label>
            <input id="t" value={time} onChange={e => setTime(e.target.value)} placeholder="7pm" className="w-28 rounded-xl border px-3 py-2" />
            <button className="rounded-xl bg-stone-900 px-4 py-2 text-white">Plan it</button>
          </form>
          {dinnerAt && said && <p className="mt-2 text-sm text-stone-600">{said}</p>}
        </section>
      )}
      <Timeline />
      {recipes.length > 0 && (
        <div className="flex gap-2">
          <button onClick={onCook} className="flex-1 rounded-2xl bg-orange-500 py-4 text-lg font-bold text-white">
            Cook{dinnerAt ? ` for ${clock(new Date(dinnerAt))}` : ""} →
          </button>
          <button onClick={reset} className="rounded-2xl bg-white px-4 text-sm text-stone-500 shadow-sm">Clear</button>
        </div>
      )}
    </div>
  );
}

export default function Home() {
  const mounted = useMounted();
  const [tab, setTab] = useState<Tab>("dinner");
  const tick = useCook(s => s.tick);

  useEffect(() => {
    registerServiceWorker();
    hydrateAllergies();
    const t = setInterval(tick, 1000); // timers + "start now" callouts
    return () => clearInterval(t);
  }, [tick]);

  if (!mounted) return null; // the session lives in localStorage, so render on the client only

  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col">
      <header className="flex items-center justify-between px-4 pt-4 pb-2">
        <h1 className="text-2xl font-black tracking-tight">Quick<span className="text-orange-500">Cook</span></h1>
        <p className="text-xs text-stone-500">Real recipes. AI sous chef.</p>
      </header>
      <main className="flex-1 px-4 pb-28">
        {tab === "dinner" && <DinnerTab onCook={() => setTab("cook")} />}
        {tab === "cook" && <CookView />}
        {tab === "library" && <Library onCook={() => setTab("dinner")} />}
        {tab === "settings" && <Settings />}
      </main>
      <nav className="fixed inset-x-0 bottom-0 border-t border-stone-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto flex max-w-xl">
          {TABS.map(([t, label]) => (
            <button key={t} onClick={() => setTab(t)} className={`flex-1 py-3 text-sm ${tab === t ? "font-bold text-orange-600" : "text-stone-500"}`}>{label}</button>
          ))}
        </div>
      </nav>
    </div>
  );
}

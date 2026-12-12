"use client";
import { Bookmark, Hob, Restaurant, WarningOutline } from "@/components/Icons";
import { useEffect, useState } from "react";
import { CookView } from "@/components/CookView";
import { useMounted } from "@/components/hooks";
import { ImportPanel } from "@/components/ImportPanel";
import { Library } from "@/components/Library";
import { RecipeCard } from "@/components/RecipeCard";
import { Settings } from "@/components/Settings";
import { Timeline } from "@/components/Timeline";
import { WhenStep } from "@/components/WhenStep";
import { registerServiceWorker } from "@/lib/notify";
import { hydrateAllergies, syncNotifications, useCook } from "@/lib/store";
import { clockDay } from "@/lib/time";

/** The Quick Cut logo (web/public/logo.png). The name sits next to it as text, so the image itself is decorative. */
function Logo({ className }: { className: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a plain transparent PNG, no resizing needed
  return <img src="/logo.png" alt="" className={`${className} object-contain`} />;
}

type Tab = "dinner" | "cook" | "library" | "settings";
const TABS: [Tab, string, typeof Hob][] = [["dinner", "Dinner", Restaurant], ["cook", "Cook", Hob], ["library", "Saved", Bookmark], ["settings", "Allergies", WarningOutline]];

function DinnerTab({ onCook, onAllergies }: { onCook: () => void; onAllergies: () => void }) {
  const { recipes, dinnerAt, reset, allergies } = useCook();
  return (
    <div className="space-y-3">
      {!recipes.length && (
        <div className="flex flex-col items-center pt-4 pb-2 text-center">
          <Logo className="h-28 w-28" />
          <p className="mt-2 text-lg font-semibold">Quick Cut</p>
          <p className="text-sm text-stone-500">Add the recipes for tonight, pick a dinner time, and it plans when to start each dish.</p>
        </div>
      )}
      <ImportPanel />
      {recipes.length > 0 && (
        <p className="flex flex-wrap items-baseline gap-x-2 px-1 text-sm text-stone-600">
          <span>{allergies.length ? <>Avoiding: <b>{allergies.join(", ")}</b></> : "No allergies added."}</span>
          <button onClick={onAllergies} className="link-quiet">{allergies.length ? "Edit allergies" : "Add allergies"}</button>
        </p>
      )}
      {recipes.map((r, i) => <RecipeCard key={r.slug} recipe={r} index={i} />)}
      {recipes.length > 0 && <WhenStep onDone={onCook} />}
      <Timeline />
      {recipes.length > 0 && (
        <div className="flex gap-2">
          <button onClick={onCook} className="btn-secondary flex-1 rounded-2xl py-4 text-lg">
            Cook{dinnerAt ? ` for ${clockDay(new Date(dinnerAt))}` : ""} →
          </button>
          <button onClick={reset} className="btn-quiet rounded-2xl px-4 text-sm">Clear</button>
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
    const t = setInterval(tick, 1000); // timers + "start now" callouts while the tab is open
    const stopSync = syncNotifications(); // native app only: hand future ones to the OS
    return () => { clearInterval(t); stopSync(); };
  }, [tick]);

  if (!mounted) return null; // the session lives in localStorage, so render on the client only

  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col">
      <header className="flex items-center justify-between px-4 pt-4 pb-2">
        <div className="flex items-center gap-2">
          <Logo className="h-10 w-10" />
          <h1 className="text-xl font-bold">Quick Cut</h1>
        </div>
        <p className="text-xs text-stone-500">Real recipes, AI sous chef</p>
      </header>
      <main className="flex-1 px-4 pb-28">
        {tab === "dinner" && <DinnerTab onCook={() => setTab("cook")} onAllergies={() => setTab("settings")} />}
        {tab === "cook" && <CookView />}
        {tab === "library" && <Library onCook={() => setTab("dinner")} />}
        {tab === "settings" && <Settings />}
      </main>
      <nav className="fixed inset-x-0 bottom-0 border-t border-stone-200 bg-card pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex max-w-xl">
          {TABS.map(([t, label, Icon]) => (
            <button key={t} onClick={() => setTab(t)} className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-xs ${tab === t ? "font-bold text-teal dark:text-quiet" : "text-stone-500"}`}><Icon className="h-6 w-6" />{label}</button>
          ))}
        </div>
      </nav>
    </div>
  );
}

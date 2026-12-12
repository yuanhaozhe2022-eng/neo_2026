"use client";
import { clockTime } from "@/lib/schedule";
import { useCook } from "@/lib/store";
import { clock } from "@/lib/time";
import { useNow } from "./hooks";

const COLORS = ["bg-orange-500", "bg-sky-500", "bg-emerald-500", "bg-fuchsia-500", "bg-amber-500"];

/** All dishes merged into 1 timeline. Solid bars need your hands, striped bars are waiting. */
export function Timeline() {
  const { timeline, recipes, dinnerAt, doneIds, running, currentIndex } = useCook();
  const now = useNow(15000);
  if (!timeline.length || !dinnerAt) return null;
  const dinner = new Date(dinnerAt);
  const first = Math.min(...timeline.map(t => t.start));
  const span = Math.max(1, -first);
  const color = (dish: string) => COLORS[Math.max(0, recipes.findIndex(r => r.slug === dish)) % COLORS.length];
  const nowOff = (now - dinner.getTime()) / 60_000;

  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="font-semibold">Timeline</h2>
        <p className="text-sm text-stone-500">Start {clock(clockTime(dinner, first))} · Dinner <b className="text-stone-900">{clock(dinner)}</b></p>
      </div>
      <div className="relative space-y-1">
        {nowOff > first && nowOff < 0 && (
          <div className="pointer-events-none absolute inset-y-0 z-10 w-px bg-red-500" style={{ left: `calc(5.5rem + (100% - 5.5rem) * ${(nowOff - first) / span})` }} />
        )}
        {timeline.map((t, i) => {
          const done = doneIds.includes(t.id), run = t.id in running, cur = i === currentIndex;
          return (
            <div key={t.id} className={`flex items-center gap-2 text-xs ${done ? "opacity-40" : ""}`}>
              <span className={`w-20 shrink-0 tabular-nums ${cur ? "font-bold text-orange-600" : "text-stone-500"}`}>
                {clock(clockTime(dinner, t.start))}{run ? " ⏳" : done ? " ✓" : ""}
              </span>
              <div className="relative h-6 flex-1">
                <div title={t.text}
                  className={`absolute h-6 truncate rounded px-1 leading-6 text-white ${color(t.dish)} ${t.active ? "" : "bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,rgba(255,255,255,.35)_4px,rgba(255,255,255,.35)_8px)]"} ${cur ? "ring-2 ring-stone-900" : ""}`}
                  style={{ left: `${((t.start - first) / span) * 100}%`, width: `${Math.max(2, (t.minutes / span) * 100)}%` }}>
                  {t.active ? "✋ " : ""}{t.text}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-stone-500">✋ solid = hands-on (never 2 at once) · striped = waiting, runs alongside</p>
    </section>
  );
}

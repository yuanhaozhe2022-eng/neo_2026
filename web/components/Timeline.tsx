"use client";
import { Timer } from "./Icons";
import { clockTime } from "@/lib/schedule";
import { useCook } from "@/lib/store";
import { clockDay, sameDay } from "@/lib/time";
import { useNow } from "./hooks";
import { dishClass, dishIndex } from "@/lib/dishColor";


/** All dishes merged into 1 timeline. Solid bars need your hands, striped bars are waiting. */
export function Timeline() {
  const { timeline, recipes, dinnerAt, doneIds, running, currentIndex } = useCook();
  const now = useNow(15000);
  if (!timeline.length || !dinnerAt) return null;
  const dinner = new Date(dinnerAt);
  const first = Math.min(...timeline.map(t => t.start));
  const span = Math.max(1, -first);
  const color = (dish: string) => dishClass(dishIndex(recipes, dish)); // same colour as the ring and the cards
  const nowOff = (now - dinner.getTime()) / 60_000;
  // when the plan crosses midnight (thaw the turkey on Friday, eat on Saturday), every time gets its day
  const multiDay = timeline.some(t => !sameDay(clockTime(dinner, t.start), dinner));
  const at = (d: Date) => clockDay(d, new Date(now), multiDay);
  const col = multiDay ? "7.5rem" : "5.5rem";

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="font-semibold">Timeline</h2>
        <p className="text-sm text-stone-500">Start {at(clockTime(dinner, first))} · Dinner <b className="text-stone-900">{at(dinner)}</b></p>
      </div>
      <div className="relative space-y-1">
        {nowOff > first && nowOff < 0 && (
          <div className="pointer-events-none absolute inset-y-0 z-10 w-px bg-red-500" style={{ left: `calc(${col} + (100% - ${col}) * ${(nowOff - first) / span})` }} />
        )}
        {timeline.map((t, i) => {
          const done = doneIds.includes(t.id), run = t.id in running, cur = i === currentIndex;
          return (
            <div key={t.id} className={`flex items-center gap-2 text-xs ${done ? "opacity-40" : ""}`}>
              <span className={`${multiDay ? "w-28" : "w-20"} shrink-0 tabular-nums ${cur ? "font-bold text-accent" : "text-stone-500"}`}>
                {at(clockTime(dinner, t.start))}{run ? <Timer className="ml-1 h-3.5 w-3.5 align-[-2px]" title="Running" /> : done ? " ✓" : ""}
              </span>
              <div className="relative h-6 flex-1">
                <div title={t.text}
                  className={`absolute h-6 truncate rounded px-1 leading-6 ${color(t.dish)} ${cur || run ? "animate-blink font-semibold outline-2 outline-offset-1 outline-stone-900" : ""} ${t.active ? "" : "bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,rgba(255,255,255,.45)_4px,rgba(255,255,255,.45)_8px)]"}`}
                  style={{ left: `${((t.start - first) / span) * 100}%`, width: `${Math.max(2, (t.minutes / span) * 100)}%` }}>
                  {t.text}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-stone-500">Solid bars need your hands and never overlap. Striped bars are waiting time and run alongside.</p>
    </section>
  );
}

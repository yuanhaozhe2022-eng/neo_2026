"use client";
// The Cook tab's clock face, with no hand, on its own dark panel. The plan runs clockwise from the top.
// Outer ring: time from the first step to dinner. The part already gone is gray, the part still to go is
// orange (so the orange shrinks), with a cream dot at "now". Before cooking starts it's an empty track.
// Inside: 1 ring per dish in that dish's colour, an arc per step with a 2° gap between steps. Solid =
// hands-on, faded and striped = waiting, gray with a tick = done (so the past reads gray), and the current
// step is full colour with a cream outline and a soft pulse. Every colour is a token in globals.css.
// Centre: the countdown to the next step over the current dish's photo (dimmed). The step and its dish sit just
// under the ring: at readable-across-the-counter sizes they don't fit inside it on a phone. Text sizes use
// container units (cqw), so they grow and shrink with the ring and never overflow.
import { dishColor, dishIndex, DISH_COLORS } from "@/lib/dishColor";
import { clockTime } from "@/lib/schedule";
import { useCook } from "@/lib/store";
import { clock, countdown } from "@/lib/time";
import type { Recipe, ScheduledStep } from "@/lib/types";
import { DishImage } from "./DishImage";

const W = 480, H = 458, X0 = -40, Y0 = -36; // viewBox
const C = 200;          // centre of the face
const GAP = 14;         // degrees left open at 12 o'clock, so start and dinner don't sit on top of each other
const STEP_GAP = 2;     // degrees between 2 steps on a dish ring
const OUTER = 172;      // progress ring radius
const OUTER_W = 10;
const LABEL = 199;      // time labels, clear of the ring
const MIN_INNER = 118;  // the centre keeps room for a 64px countdown on a phone, however many dishes

const v = (name: string) => `var(--ring-${name})`;

// Text sizes follow the ring (cqw = 1% of the panel's width): 64px countdown on a 390px phone, 88px on desktop.
const COUNTDOWN = "clamp(36px, 19cqw, 88px)";
const COUNTDOWN_LONG = "clamp(28px, 13cqw, 62px)"; // 1:05:00 has 2 more digits
// SVG text is in viewBox units, which shrink with the ring, so this goes the other way: 14px on screen on a
// phone, 16px on desktop.
const LABEL_SIZE = "clamp(16px, calc(27.5px - 2.37cqw), 21px)";

const polar = (r: number, deg: number) => {
  const a = (deg - 90) * Math.PI / 180;
  return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
};

function arc(r: number, from: number, to: number) {
  const [x1, y1] = polar(r, from);
  const [x2, y2] = polar(r, to);
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/** Steps of one dish that overlap in time go side by side in thinner lanes. */
function lanes(steps: ScheduledStep[]) {
  const ends: number[] = [];
  const lane = new Map<string, number>();
  for (const s of [...steps].sort((a, b) => a.start - b.start)) {
    let i = ends.findIndex(e => e <= s.start + 1e-9);
    if (i < 0) { i = ends.length; ends.push(s.end); } else ends[i] = s.end;
    lane.set(s.id, i);
  }
  return { lane, count: Math.max(1, ends.length) };
}

/** Clock labels: the start, every quarter hour in between (every half hour or hour on a long plan), dinner. */
function ticks(startMs: number, dinnerMs: number) {
  const span = (dinnerMs - startMs) / 60_000;
  const step = [15, 30, 60, 120].find(m => span / m <= 10) ?? 240;
  const out: number[] = [];
  const first = Math.ceil(startMs / (step * 60_000)) * step * 60_000;
  for (let t = first; t < dinnerMs; t += step * 60_000) out.push(t);
  return out;
}

export function TimerRing({ now }: { now: number }) {
  const { timeline, recipes, dinnerAt, doneIds, currentIndex, running, handsFree, pausedStepId } = useCook();
  if (!timeline.length || !dinnerAt) return null;

  const dinner = new Date(dinnerAt);
  const dinnerMs = dinner.getTime();
  const first = Math.min(...timeline.map(t => t.start));
  const startMs = clockTime(dinner, first).getTime();
  const total = dinnerMs - startMs || 1;
  const angle = (ms: number) => GAP / 2 + (360 - GAP) * Math.min(1, Math.max(0, (ms - startMs) / total));
  const at = (offsetMin: number) => clockTime(dinner, offsetMin).getTime();
  const nowDeg = angle(now);
  const started = now > startMs;
  const ARC0 = GAP / 2, ARC1 = 360 - GAP / 2;

  const dishes = recipes.filter(r => timeline.some(t => t.dish === r.slug)).slice(0, DISH_COLORS);
  const colorOf = (slug: string) => dishIndex(recipes, slug);
  const done = new Set(doneIds);

  // the arcs the "now" edge is on (one per dish at most), else the step the cook is on
  const touching = timeline.filter(t => !done.has(t.id) && at(t.start) <= now && now < at(t.end));
  const cookStep = timeline[currentIndex];
  const current = started ? (touching.find(t => t.id === cookStep?.id) ?? touching[0] ?? cookStep) : undefined;
  const next = timeline
    .filter(t => !done.has(t.id) && !(t.id in running) && at(t.start) > now)
    .sort((a, b) => a.start - b.start)[0];
  const photoDish: Recipe | undefined = recipes.find(r => r.slug === (current ?? next)?.dish);

  // ring widths shrink with more dishes so the centre always has room for the countdown
  const band = OUTER - OUTER_W / 2 - 9;               // outer edge of the first dish ring
  const ringGap = 3;
  const ringW = Math.min(14, (band - MIN_INNER - 4 - (dishes.length - 1) * ringGap) / Math.max(1, dishes.length));
  const inner = band - dishes.length * (ringW + ringGap) + ringGap - 4;

  const labels = ticks(startMs, dinnerMs).filter(t => {
    const d = angle(t);
    return d > ARC0 + 16 && d < ARC1 - 16; // keep clear of the start and dinner labels
  });

  const label = (ms: number, word?: string, strong = false) => {
    const d = angle(ms);
    const [x, y] = polar(LABEL, d);
    const side = Math.sin((d * Math.PI) / 180);
    const top = Math.cos((d * Math.PI) / 180) > 0.9;
    const anchor = top ? (d < 180 ? "start" : "end") : Math.abs(side) < 0.25 ? "middle" : side > 0 ? "start" : "end";
    const fill = strong ? v("label-strong") : v("label");
    // quarter-hour labels drop "PM": the start and dinner labels around them already say it
    const time = word ? clock(new Date(ms)) : clock(new Date(ms)).replace(/\s?[AP]M$/i, "");
    return (
      <g key={ms} style={{ fill, fontSize: LABEL_SIZE }}>
        {word && <text x={x} y={y} dy="-0.95em" textAnchor={anchor} style={{ fontSize: "0.8em" }}>{word}</text>}
        <text x={x} y={y} dy="0.35em" textAnchor={anchor} className={`tabular-nums ${word ? "font-semibold" : ""}`}>{time}</text>
      </g>
    );
  };

  const waitingFor = next ? at(next.start) - now : dinnerMs - now;
  const shown = countdown(waitingFor);
  const countdownColor = !started ? v("label") : waitingFor <= 60_000 ? v("soon") : v("countdown");
  const pct = (n: number, of: number) => `${(n / of) * 100}%`;

  return (
    <div className="mx-auto w-full max-w-[30rem]">
      <figure className="relative rounded-[2rem] p-2 [container-type:inline-size]" style={{ background: v("bg") }}>
        {handsFree && (
          <span className="absolute top-3 left-3 z-10 rounded-full bg-teal px-2.5 py-0.5 text-xs font-semibold text-cream"
            title="Hands-free: moves to each step by itself">{pausedStepId ? "Auto · paused" : "Auto"}</span>
        )}
        <div className="relative w-full" style={{ aspectRatio: `${W} / ${H}` }}>
          <svg viewBox={`${X0} ${Y0} ${W} ${H}`} className="absolute inset-0 h-full w-full overflow-visible" role="img"
            aria-label={`Cooking plan from ${clock(new Date(startMs))} to dinner at ${clock(dinner)}, one ring per dish.`}>
            <defs>
              {Array.from({ length: DISH_COLORS }, (_, i) => (
                <pattern key={i} id={`ring-stripe-${i}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect width="6" height="6" style={{ fill: dishColor(i), opacity: 0.55 }} />
                  <rect width="2" height="6" style={{ fill: v("bg"), opacity: 0.5 }} />
                </pattern>
              ))}
            </defs>

            {/* time from start to dinner: gray behind "now", orange ahead of it; an empty track before cooking */}
            <path d={arc(OUTER, ARC0, ARC1)} fill="none" strokeWidth={OUTER_W} strokeLinecap="round" style={{ stroke: v("track") }} />
            {started && <>
              <path d={arc(OUTER, ARC0, Math.max(nowDeg, ARC0 + 0.5))} fill="none" strokeWidth={OUTER_W} strokeLinecap="round" style={{ stroke: v("elapsed") }} />
              {nowDeg < ARC1 && <path d={arc(OUTER, nowDeg, ARC1)} fill="none" strokeWidth={OUTER_W} strokeLinecap="round" style={{ stroke: v("remaining") }} />}
              {nowDeg < ARC1 && (() => { const [x, y] = polar(OUTER, nowDeg); return <circle cx={x} cy={y} r={5.5} strokeWidth={2} style={{ fill: v("now"), stroke: v("bg") }} />; })()}
            </>}

            {dishes.map((r, ring) => {
              const steps = timeline.filter(t => t.dish === r.slug);
              const { lane, count } = lanes(steps);
              const outer = band - ring * (ringW + ringGap);
              const w = (ringW - (count - 1) * 2) / count;
              const color = colorOf(r.slug);
              return (
                <g key={r.slug}>
                  <title>{r.title}</title>
                  <path d={arc(outer - ringW / 2, ARC0, ARC1)} fill="none" strokeWidth={ringW} style={{ stroke: v("track") }} />
                  {steps.map(s => {
                    const a1 = angle(at(s.start)) + STEP_GAP / 2;
                    const a2 = Math.max(a1 + 0.5, angle(at(s.end)) - STEP_GAP / 2);
                    const r0 = outer - (lane.get(s.id) ?? 0) * (w + 2) - w / 2;
                    const isDone = done.has(s.id);
                    const isCurrent = !isDone && current?.id === s.id;
                    const stroke = isDone ? v("elapsed") : isCurrent || s.active ? dishColor(color) : `url(#ring-stripe-${color})`;
                    const tip = `${r.title}: ${s.text} (${clock(new Date(at(s.start)))} to ${clock(new Date(at(s.end)))}${isDone ? ", done" : s.active ? ", hands-on" : ", waiting"})`;
                    const [cx, cy] = polar(r0, (a1 + a2) / 2);
                    return (
                      <g key={s.id}>
                        {isCurrent && <path d={arc(r0, a1 - 0.5, a2 + 0.5)} fill="none" strokeWidth={w + 4} style={{ stroke: v("now") }} />}
                        <path d={arc(r0, a1, a2)} fill="none" strokeWidth={w} className={isCurrent ? "ring-pulse" : undefined} style={{ stroke }}>
                          <title>{tip}</title>
                        </path>
                        {isDone && a2 - a1 >= 7 && w >= 8 && (
                          <path d={`M ${cx - 3} ${cy} l 2 2.2 l 4 -4.4`} fill="none" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" style={{ stroke: v("check") }} />
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })}

            {label(startMs, "start")}
            {labels.map(t => label(t))}
            {label(dinnerMs, "dinner", true)}
          </svg>

          {/* centre: the photo sits dimmed behind the countdown */}
          <div className="absolute overflow-hidden rounded-full"
            style={{ width: pct(inner * 2, W), height: pct(inner * 2, H), left: pct(C - inner - X0, W), top: pct(C - inner - Y0, H) }}>
            {photoDish && <DishImage key={photoDish.slug} recipe={photoDish} decorative letterClass="text-[0px]" className="absolute inset-0 h-full w-full opacity-[0.18]" />}
            <div className="relative flex h-full flex-col items-center justify-center text-center">
              {now >= dinnerMs ? (
                <p className="font-bold" style={{ color: v("countdown"), fontSize: "clamp(24px, 9cqw, 44px)" }}>Dinner time</p>
              ) : (
                <>
                  <p style={{ color: v("label"), fontSize: "clamp(12px, 3.8cqw, 16px)" }}>{!started ? "Cooking starts in" : next ? "Next step in" : "Dinner in"}</p>
                  <p className="font-bold tabular-nums leading-none" style={{ color: countdownColor, fontSize: shown.length > 5 ? COUNTDOWN_LONG : COUNTDOWN }}>{shown}</p>
                </>
              )}
            </div>
          </div>
        </div>
        {next && now < dinnerMs && (
          <figcaption className="px-4 pb-3 pt-1 text-center">
            <p className="line-clamp-2 font-semibold leading-snug" style={{ color: v("text"), fontSize: "clamp(16px, 5.7cqw, 24px)" }}>{next.text}</p>
            <p className="truncate font-semibold" style={{ color: dishColor(colorOf(next.dish)), fontSize: "clamp(14px, 4.6cqw, 18px)" }}>
              {recipes.find(x => x.slug === next.dish)?.title ?? next.dish}</p>
          </figcaption>
        )}
      </figure>
      <ol className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-stone-600" aria-label="Rings from the outside in">
        {dishes.map(r => (
          <li key={r.slug} className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: dishColor(colorOf(r.slug)) }} />{r.title}
          </li>
        ))}
      </ol>
      <p className="mt-1 text-center text-xs text-stone-500">Outer ring first. Solid needs your hands, striped is waiting, gray is done.</p>
    </div>
  );
}

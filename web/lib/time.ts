// lib/time.ts: dinner date + time parsing, and day-aware labels.
// "7pm", "7:30 pm", "19:00", "in 45 minutes", "asap", "tomorrow at 7", "Saturday at 6", "next sat 6:30pm",
// "Dec 24 at 6", "2026-12-24 18:00" -> Date (local time)

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

const dayIndex = (w: string) => DAYS.findIndex(d => d.startsWith(w) && w.length >= 3);
const monthIndex = (w: string) => MONTHS.findIndex(m => m.startsWith(w) && w.length >= 3);

/** "7", "7:30", "7pm", "19:00", "noon" -> [hours, minutes], or null. No am/pm and 1-11 means evening: it's dinner. */
function parseClock(s: string): [number, number] | null {
  if (s === "noon") return [12, 0];
  if (s === "midnight") return [0, 0];
  const m = s.match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3];
  if (h > 23 || min > 59 || (ap && (h < 1 || h > 12))) return null;
  if (ap?.startsWith("p") && h < 12) h += 12;
  if (ap?.startsWith("a") && h === 12) h = 0;
  if (!ap && h >= 1 && h <= 11) h += 12;
  return [h, min];
}

/** Split off a leading day part. Returns the day (midnight, local) and whether it was said explicitly. */
type DayPart = { day: Date; rest: string; explicit: boolean; sameDay?: boolean };
function parseDay(s: string, now: Date): DayPart | null {
  const midnight = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const plus = (n: number) => { const x = midnight(now); x.setDate(x.getDate() + n); return x; };
  let m: RegExpMatchArray | null;

  if ((m = s.match(/^(today|tonight)\b(.*)$/))) return { day: plus(0), rest: m[2], explicit: true };
  if ((m = s.match(/^(tomorrow|tmrw|tmr)\b(.*)$/))) return { day: plus(1), rest: m[2], explicit: true };
  if ((m = s.match(/^(?:this\s+|next\s+)?([a-z]+)\b(.*)$/)) && dayIndex(m[1]) >= 0) {
    const isNext = s.startsWith("next ");
    let delta = (dayIndex(m[1]) - now.getDay() + 7) % 7;
    if (delta === 0 && isNext) delta = 7;
    return { day: plus(delta), rest: m[2], explicit: true, sameDay: delta === 0 };
  }
  // 2026-12-24
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:t|\b)(.*)$/))) {
    return { day: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])), rest: m[4], explicit: true };
  }
  // dec 24 / december 24th / 24 dec
  if ((m = s.match(/^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?\b(.*)$/)) && monthIndex(m[1]) >= 0) {
    return { day: nextDate(now, monthIndex(m[1]), Number(m[2])), rest: m[3], explicit: true };
  }
  if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\b(.*)$/)) && monthIndex(m[2]) >= 0) {
    return { day: nextDate(now, monthIndex(m[2]), Number(m[1])), rest: m[3], explicit: true };
  }
  return { day: plus(0), rest: s, explicit: false };
}

/** The next Dec 24 that isn't in the past (this year, or next year). */
function nextDate(now: Date, month: number, date: number): Date {
  const d = new Date(now.getFullYear(), month, date);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  if (d < today) d.setFullYear(d.getFullYear() + 1);
  return d;
}

export function parseDinnerTime(input: string, now = new Date()): Date | null {
  const s = input.trim().toLowerCase().replace(/\./g, "").replace(/,/g, " ").replace(/\s+/g, " ");
  if (!s || /^(asap|now|as soon as possible|soon)$/.test(s)) return new Date(now);

  const rel = s.match(/^in\s+(\d+(?:\.\d+)?)\s*(min|mins|minute|minutes|h|hr|hrs|hour|hours|day|days)$/);
  if (rel) {
    const unit = rel[2].startsWith("d") ? 1440 : rel[2].startsWith("h") ? 60 : 1;
    return new Date(now.getTime() + Number(rel[1]) * unit * 60_000);
  }

  const day = parseDay(s, now);
  if (!day) return null;
  const timeText = day.rest.replace(/^\s*(at|@|for|by)\s+/, "").replace(/^\s*(at|@)\s*/, "").trim();
  if (!timeText) return null; // "tomorrow" alone: ask for the time
  const clockPart = parseClock(timeText);
  if (!clockPart) return null;

  const d = new Date(day.day);
  d.setHours(clockPart[0], clockPart[1], 0, 0);
  if (!day.explicit) {
    // a bare time more than an hour ago means tomorrow
    if (d.getTime() < now.getTime() - 60 * 60_000) d.setDate(d.getDate() + 1);
  } else if (day.sameDay && d.getTime() < now.getTime() - 60 * 60_000) {
    d.setDate(d.getDate() + 7); // "Saturday at 6" said on Saturday at 9 pm: next Saturday
  }
  return d;
}

/** Date + time from the picker's <input type="date"> and <input type="time"> values, local time. */
export function fromPicker(date: string, time: string): Date | null {
  const m = date.match(/^(\d{4})-(\d{2})-(\d{2})$/), t = time.match(/^(\d{2}):(\d{2})/);
  if (!m || !t) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(t[1]), Number(t[2]));
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-12" for an <input type="date">, local. */
export const pickerDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** "19:00" for an <input type="time">, local. */
export const pickerTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Full ISO datetime with the local timezone offset: "2026-12-12T19:00:00-05:00". */
export function toLocalISO(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const a = Math.abs(off);
  return `${pickerDate(d)}T${pickerTime(d)}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

export const clock = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
export const sameDay = (a: Date, b: Date) => startOfDay(a) === startOfDay(b);
const daysBetween = (a: Date, b: Date) => Math.round((startOfDay(b) - startOfDay(a)) / 86_400_000);

/** Short day label for the screen: "Fri", or "Thu Dec 24" when it's a week or more away. */
export function dayLabel(d: Date, ref = new Date()): string {
  const far = Math.abs(daysBetween(ref, d)) >= 7;
  return d.toLocaleDateString([], far ? { weekday: "short", month: "short", day: "numeric" } : { weekday: "short" });
}

/** "8:00 PM" on the same day as `ref`, otherwise "Fri 8:00 PM". `always` forces the day. */
export const clockDay = (d: Date, ref = new Date(), always = false) =>
  always || !sameDay(d, ref) ? `${dayLabel(d, ref)} ${clock(d)}` : clock(d);

/** For the voice: "7:00 PM", "tomorrow at 7:00 PM", "Saturday at 6:00 PM", "Thursday, December 24 at 6:00 PM". */
export function spokenWhen(d: Date, now = new Date()): string {
  const n = daysBetween(now, d);
  if (n === 0) return clock(d);
  if (n === 1) return `tomorrow at ${clock(d)}`;
  if (n === -1) return `yesterday at ${clock(d)}`;
  if (n > 1 && n < 7) return `${d.toLocaleDateString([], { weekday: "long" })} at ${clock(d)}`;
  return `${d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })} at ${clock(d)}`;
}

export const inMinutes = (ms: number) => {
  const m = Math.round(ms / 60_000);
  if (m <= 0) return "now";
  if (m === 1) return "in 1 minute";
  if (m < 90) return `in ${m} minutes`;
  const h = Math.round(m / 60);
  if (h < 36) return `in about ${h} hours`;
  return `in about ${Math.round(h / 24)} days`;
};

export const countdown = (ms: number) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  if (t >= 3600) return `${Math.floor(t / 3600)}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`;
  return `${Math.floor(t / 60)}:${pad(t % 60)}`;
};

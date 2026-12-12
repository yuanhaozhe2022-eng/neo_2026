// lib/time.ts: "7pm", "7:30 pm", "19:00", "in 45 minutes", "asap" -> Date

export function parseDinnerTime(input: string, now = new Date()): Date | null {
  const s = input.trim().toLowerCase().replace(/\./g, "");
  if (!s || /^(asap|now|as soon as possible|soon)$/.test(s)) return new Date(now);

  const rel = s.match(/^in\s+(\d+(?:\.\d+)?)\s*(min|minute|minutes|h|hr|hour|hours)$/);
  if (rel) return new Date(now.getTime() + Number(rel[1]) * (rel[2].startsWith("h") ? 60 : 1) * 60_000);

  const m = s.match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3];
  if (h > 23 || min > 59) return null;
  if (ap?.startsWith("p") && h < 12) h += 12;
  if (ap?.startsWith("a") && h === 12) h = 0;
  // no am/pm and a small hour: people mean dinner, so the evening ("7" or "7:30" -> pm)
  if (!ap && h >= 1 && h <= 11) h += 12;
  const d = new Date(now);
  d.setHours(h, min, 0, 0);
  if (d.getTime() < now.getTime() - 60 * 60_000) d.setDate(d.getDate() + 1); // more than an hour ago -> tomorrow
  return d;
}

export const clock = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export const inMinutes = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m <= 0 ? "now" : m === 1 ? "in 1 minute" : `in ${m} minutes`;
};

export const countdown = (ms: number) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

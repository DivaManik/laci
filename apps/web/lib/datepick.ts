// Pure date/time maths for the invoice expiry picker (T-DUE-05). Browser time zone throughout; the value sent to the API is an absolute epoch in seconds.
export const DUE_MIN_SEC = 3600, DUE_MAX_SEC = 30 * 24 * 3600; // same window the server enforces: now+1h .. now+30d
export type Bounds = { min: number; max: number };
export type Ymd = { y: number; m: number; d: number }; // m is 0-11
export type Cell = Ymd & { out: boolean }; // out = belongs to the previous/next month

/** Earliest/latest pick, to the minute: min rounds up, max rounds down, so both are always inside the server window. */
export const dueBounds = (now: number): Bounds => ({ min: Math.ceil((now + DUE_MIN_SEC) / 60) * 60, max: Math.floor((now + DUE_MAX_SEC) / 60) * 60 });
/** Exact check with the server's rule, for a fresh clock reading at submit time. */
export const dueAtValid = (at: number | null, now: number): at is number => at !== null && Number.isInteger(at) && at >= now + DUE_MIN_SEC && at <= now + DUE_MAX_SEC;

export const toEpoch = (y: number, m: number, d: number, h = 0, mi = 0) => Math.floor(new Date(y, m, d, h, mi, 0, 0).getTime() / 1000);
export function parts(ep: number) { const t = new Date(ep * 1000); return { y: t.getFullYear(), m: t.getMonth(), d: t.getDate(), h: t.getHours(), mi: t.getMinutes() }; }
export const clampEpoch = (ep: number, b: Bounds) => Math.min(b.max, Math.max(b.min, ep));
export const inBounds = (ep: number, b: Bounds) => ep >= b.min && ep <= b.max;
export const sameDay = (a: Ymd, b: Ymd) => a.y === b.y && a.m === b.m && a.d === b.d;

/** A day can be picked when at least one minute of it falls inside the window. */
export const dayEnabled = ({ y, m, d }: Ymd, b: Bounds) => toEpoch(y, m, d + 1) - 1 >= b.min && toEpoch(y, m, d) <= b.max;
export const hourEnabled = ({ y, m, d }: Ymd, h: number, b: Bounds) => toEpoch(y, m, d, h, 59) >= b.min && toEpoch(y, m, d, h, 0) <= b.max;
export const minuteEnabled = ({ y, m, d }: Ymd, h: number, mi: number, b: Bounds) => inBounds(toEpoch(y, m, d, h, mi), b);
export const monthEnabled = (y: number, m: number, b: Bounds) => toEpoch(y, m + 1, 1) - 1 >= b.min && toEpoch(y, m, 1) <= b.max;

/** Always 6 weeks (Sunday first) so the popover keeps one height from month to month. */
export function monthGrid(y: number, m: number): Cell[][] {
  const lead = new Date(y, m, 1).getDay();
  return Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, c) => { const t = new Date(y, m, 1 - lead + w * 7 + c); return { y: t.getFullYear(), m: t.getMonth(), d: t.getDate(), out: t.getMonth() !== m }; }));
}
export const addDays = ({ y, m, d }: Ymd, n: number): Ymd => { const t = new Date(y, m, d + n); return { y: t.getFullYear(), m: t.getMonth(), d: t.getDate() }; };
/** Same day number in another month, held at that month's last day (Jan 31 + 1 month = Feb 28/29). */
export function addMonths({ y, m, d }: Ymd, n: number): Ymd {
  const first = new Date(y, m + n, 1), last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return { y: first.getFullYear(), m: first.getMonth(), d: Math.min(d, last) };
}
export const monthLabel = (y: number, m: number) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(new Date(y, m, 1));

/** Picking a day keeps the time of day, then pulls it into the window (day = first/last allowed minute when the time is out of range). */
export const pickDay = (cur: number, day: Ymd, b: Bounds) => { const p = parts(cur); return clampEpoch(toEpoch(day.y, day.m, day.d, p.h, p.mi), b); };
export const pickHour = (cur: number, h: number, b: Bounds) => { const p = parts(cur); return clampEpoch(toEpoch(p.y, p.m, p.d, h, p.mi), b); };
export const pickMinute = (cur: number, mi: number, b: Bounds) => { const p = parts(cur); return clampEpoch(toEpoch(p.y, p.m, p.d, p.h, mi), b); };
/** Where the picker starts when nothing is chosen: tomorrow, same time, up to the next half hour. */
export const defaultDue = (now: number, b: Bounds) => clampEpoch(Math.ceil((now + 86400) / 1800) * 1800, b);

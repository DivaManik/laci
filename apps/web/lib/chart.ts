// Dashboard chart + yield maths (display only; the exact money stays in stroops strings).
import type { YieldView } from "./api";
import { dayLabel, dayStart } from "./format";

export interface DayPoint { label: string; op: number | null; vault: number | null; opS: string | null; vaultS: string | null }
const usdc = (s: string) => Number(BigInt(s)) / 1e7;
const DAY = 86_400;

/** One point per day for the last `range` days (today last). A day takes the last snapshot at or before its end; today uses the live balances. Days before the first snapshot have no data (null), never an invented 0. */
export function dayPoints(range: 7 | 30, snaps: YieldView["series"], live: { op: string; vault: string }, nowTs: number): DayPoint[] {
  const today = dayStart(nowTs);
  const out: DayPoint[] = [];
  for (let i = range - 1; i >= 0; i--) {
    const d0 = today - i * DAY, end = d0 + DAY - 1;
    let snap: YieldView["series"][number] | undefined;
    for (const s of snaps) { if (s.ts <= end) snap = s; else break; }
    if (i === 0) out.push({ label: dayLabel(d0), op: usdc(live.op), vault: usdc(live.vault), opS: live.op, vaultS: live.vault });
    else if (snap) out.push({ label: dayLabel(d0), op: usdc(snap.op), vault: usdc(snap.vault_value), opS: snap.op, vaultS: snap.vault_value });
    else out.push({ label: dayLabel(d0), op: null, vault: null, opS: null, vaultS: null });
  }
  return out;
}

/** Grid maximum: four even steps, 400 minimum (mockup rule). */
export const gridMax = (hi: number) => (hi <= 400 ? 400 : Math.ceil(hi / 4 / 100) * 400);

export interface YieldDay { t: number; value: string; net: string; earned: string }
/** Daily vault history for the Yield panel: last snapshot per day, ending with the live value. */
export function yieldDays(snaps: YieldView["series"], vaultNow: string, putInNow: string, nowTs: number): YieldDay[] {
  if (!snaps.length) return [];
  const byDay = new Map<number, YieldView["series"][number]>();
  for (const s of snaps) byDay.set(dayStart(s.ts), s);
  const days = [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([t, s]) => ({ t, value: s.vault_value, net: s.put_in, earned: s.earned }));
  const today = dayStart(nowTs);
  const live = { t: today, value: vaultNow, net: putInNow, earned: (BigInt(vaultNow) - BigInt(putInNow)).toString() };
  if (days[days.length - 1].t === today) days[days.length - 1] = live; else days.push(live);
  return days;
}
export const earnedOf = (d: YieldDay) => { const e = BigInt(d.earned); return e < 0n ? 0n : e; };
/** Earned in the last 7 days: now minus the value 7 days back (or since the first day when history is shorter). */
export function weekEarned(days: YieldDay[]): bigint {
  if (!days.length) return 0n;
  const last = days[days.length - 1]; const ref = days.length > 7 ? days[days.length - 8] : days[0];
  const w = earnedOf(last) - (ref === last ? 0n : earnedOf(ref));
  return w < 0n ? 0n : w;
}
export const niceTicks = (lo: number, hi: number) => {
  const rough = Math.max(hi - lo, 0.01) / 3, mag = 10 ** Math.floor(Math.log10(rough)), f = rough / mag;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step - 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
};
export const yFmt = (v: number) => Number(v.toFixed(2)).toLocaleString("en-US");
/** "6.412" -> "6.4" (display of a percentage string; not money). */
export const apyShort = (p: string) => (Math.round(Number(p) * 10) / 10).toFixed(1);

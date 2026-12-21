// Report periods in the browser's time zone. A period is [from, to): `from` inclusive, `to` exclusive (epoch seconds), whole local days.
import { dateLabel } from "./format";

export type PeriodKey = "7d" | "30d" | "month" | "prev" | "custom";
export const PERIOD_OPTIONS: readonly { value: PeriodKey; label: string }[] = [
  { value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }, { value: "month", label: "This month" }, { value: "prev", label: "Last month" }, { value: "custom", label: "Custom" },
];
export const CUSTOM_MAX_DAYS = 366;
export const REPORT_PAGE = 25;

const dayStart = (y: number, m: number, d: number) => Math.floor(new Date(y, m, d).getTime() / 1000);
export const tzName = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** `custom` holds the first and last day (each as the epoch of its local midnight); the last day is included. null = not decided yet or not valid. */
export function periodRange(key: PeriodKey, now: number, custom: { from: number | null; to: number | null } = { from: null, to: null }): { from: number; to: number } | null {
  const t = new Date(now * 1000), y = t.getFullYear(), m = t.getMonth(), d = t.getDate();
  switch (key) {
    case "7d": return { from: dayStart(y, m, d - 6), to: dayStart(y, m, d + 1) };
    case "30d": return { from: dayStart(y, m, d - 29), to: dayStart(y, m, d + 1) };
    case "month": return { from: dayStart(y, m, 1), to: dayStart(y, m + 1, 1) };
    case "prev": return { from: dayStart(y, m - 1, 1), to: dayStart(y, m, 1) };
    case "custom": {
      if (custom.from === null || custom.to === null || customError(custom.from, custom.to)) return null;
      const e = new Date(custom.to * 1000);
      return { from: custom.from, to: dayStart(e.getFullYear(), e.getMonth(), e.getDate() + 1) };
    }
  }
}
/** Short message when the custom days cannot be used; null when fine. */
export function customError(from: number | null, to: number | null): string | null {
  if (from === null || to === null) return null;
  if (to < from) return "The end date is before the start date.";
  if ((to - from) / 86400 > CUSTOM_MAX_DAYS - 1 + 1 / 24) return `Pick at most ${CUSTOM_MAX_DAYS} days.`; // 1/24 day of slack for a daylight-saving change
  return null;
}
/** Custom dates: from 3 years ago up to today. */
export const customBounds = (now: number) => { const t = new Date(now * 1000); return { min: Math.floor(dayStart(t.getFullYear() - 3, t.getMonth(), t.getDate()) / 60) * 60, max: Math.floor(now / 60) * 60 }; };
/** "Jan 9, 2027 – Jan 15, 2027" (the last day shown is the one before the exclusive `to`). */
export const periodText = (from: number, to: number) => { const a = dateLabel(from), b = dateLabel(to - 1); return a === b ? a : `${a} – ${b}`; };

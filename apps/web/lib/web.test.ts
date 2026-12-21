// Web unit tests (no browser): money/format helpers, activity rows, chart days, cash-rule maths, business-name rules, page helpers.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { presetParams } from "@laci/shared";
import { fmt, fmtNum, short } from "./format";
import { activityRows } from "./activity";
import { dayPoints, gridMax } from "./chart";
import { matchPreset, parseCustom, rulesOf, summary, toParams, whatIf, zoneFor } from "./rules";
import { cleanName, nameError } from "./shop-name";
import { DUE_DEFAULT_HOURS, DUE_PRESETS, remaining, timelineOf, nextActionText } from "./view";
import { CUSTOM_MAX_DAYS, customBounds, customError, periodRange, periodText } from "./reports";
import { addDays, addMonths, clampEpoch, dayEnabled, defaultDue, dueAtValid, dueBounds, hourEnabled, minuteEnabled, monthEnabled, monthGrid, parts, pickDay, pickHour, pickMinute, toEpoch } from "./datepick";
import type { ActivityItem, InvoiceDetail, TreasuryView } from "./api";
import { StatusBadge } from "../components/ui";

const U = 10_000_000n; // 1 USDC in stroops
const item = (p: Partial<ActivityItem>): ActivityItem => ({ source: "treasury", id: "1", ts: 1_766_000_000, tx_hash: "ab".repeat(32), amount: null, detail: "", reason: null, ref: null, data_json: null, ledger: 100, from_addr: null, ...p });

describe("format (money never goes through floats)", () => {
  it("fmt groups thousands, truncates instead of rounding, keeps big values exact", () => {
    expect(fmt(12_5000000n)).toBe("12.50");
    expect(fmt((1234n * U + 9999999n).toString())).toBe("1,234.99");
    expect(fmt("0")).toBe("0.00");
    expect(fmt(-(5n * U))).toBe("-5.00");
    expect(fmt(123_456_789_012_345n * U + 1n)).toBe("123,456,789,012,345.00");
  });
  it("fmtNum drops the decimals of whole numbers only", () => { expect(fmtNum(500n * U)).toBe("500"); expect(fmtNum(12_5000000n)).toBe("12.50"); });
  it("short keeps head and tail", () => { expect(short("GABCDEFGHIJKLMNOP", 4, 4)).toBe("GABC…MNOP"); expect(short("GAB", 4, 4)).toBe("GAB"); });
});

describe("activity rows", () => {
  it("builds English rows from chain data and skips old unmatched rows/keeper/unknown items", () => {
    const rows = activityRows([
      item({ source: "payment", id: "p1", amount: (400n * U).toString(), detail: "matched", ref: "1001", from_addr: "GPAYER" }),
      item({ source: "payment", id: "p2", amount: "5", detail: "unmatched" }),
      item({ source: "treasury", id: "t1", detail: "swept", amount: (150n * U).toString(), data_json: JSON.stringify({ op_before: (550n * U).toString() }) }),
      item({ source: "treasury", id: "t2", detail: "withdraw", amount: (399_99n * U / 100n).toString(), data_json: JSON.stringify({ to: "GDEST" }) }),
      item({ source: "treasury", id: "t3", detail: "name_set" }),
      item({ source: "keeper", id: "k1", detail: "hold", reason: "tidak ada aksi" }),
    ]);
    expect(rows.map((r) => r.type)).toEqual(["Payment", "Sweep", "Withdraw"]);
    expect(rows[0]).toMatchObject({ amt: 400n * U, detail: "Payment for invoice #1001", from: "GPAYER" });
    expect(rows[1].amt).toBe(-150n * U);
    expect(rows[1].reason).toContain("550.00 USDC");
    expect(rows[1].reason).not.toMatch(/tidak|dipindah/i); // no Indonesian reasons in the English UI
    expect(rows[2].to).toBe("GDEST");
  });
});

describe("chart days", () => {
  const now = Date.UTC(2026, 11, 20, 12) / 1000;
  it("days before the first snapshot have no value (never an invented 0); today uses the live balances", () => {
    const pts = dayPoints(7, [{ ts: now - 3600, ledger: 1, vault_shares: "0", vault_value: (10n * U).toString(), op: (20n * U).toString(), put_in: "0", earned: "0" }], { op: (30n * U).toString(), vault: (11n * U).toString() }, now);
    expect(pts).toHaveLength(7);
    expect(pts.slice(0, 6).every((p) => p.op === null && p.vault === null)).toBe(true);
    expect(pts[6]).toMatchObject({ op: 30, vault: 11, opS: (30n * U).toString() });
  });
  it("gridMax steps up in round numbers", () => { expect(gridMax(10)).toBe(400); expect(gridMax(401)).toBe(800); });
});

describe("cash rules (spec 7.10)", () => {
  const W = 500n * U;
  it("presets are balanced=500/250/750, conservative=1000/500/1500, aggressive=250/125/375 for W=500", () => {
    expect(rulesOf("balanced", W, {} as never).params).toMatchObject({ target_op: 500n * U, refill_below: 250n * U, sweep_above: 750n * U });
    expect(rulesOf("conservative", W, {} as never).params).toMatchObject({ target_op: 1000n * U, sweep_above: 1500n * U });
    expect(rulesOf("aggressive", W, {} as never).params).toMatchObject({ target_op: 250n * U, refill_below: 125n * U });
    expect(matchPreset(presetParams("aggressive", W), W)).toBe("aggressive");
    expect(matchPreset({ ...presetParams("aggressive", W), min_action: 1n }, W)).toBe("custom");
  });
  it("custom values are validated: refill < target < sweep", () => {
    const f = { target_op: "100", refill_below: "200", sweep_above: "300", min_action: "5", max_in_vault: "0" };
    expect(parseCustom(f).params).toBeNull(); expect(parseCustom(f).error).toMatch(/must be under/i);
    expect(parseCustom({ ...f, refill_below: "50" }).params).toMatchObject({ target_op: 100n * U, refill_below: 50n * U, sweep_above: 300n * U, max_in_vault: 0n });
  });
  it("zones, summary text and what-if sentences", () => {
    const p = presetParams("aggressive", W);
    expect(zoneFor(0n, p)).toBe("refill"); expect(zoneFor(300n * U, p)).toBe("hold"); expect(zoneFor(400n * U, p)).toBe("sweep");
    expect(summary(p)).toBe("Cash kept near 250. Above 375 goes to the vault, below 125 comes back.");
    expect(whatIf(0n, p).title).toBe("Refill 250 USDC from the vault");
    expect(whatIf(302n * U, p).title).toBe("No action needed");
    expect(toParams({ target_op: "1", refill_below: "2", sweep_above: "3", min_action: "4", max_in_vault: "0" }).sweep_above).toBe(3n);
  });
});

describe("business name rules (2–50 characters)", () => {
  it("collapses spaces and validates length", () => {
    expect(cleanName("  Warung   Sari ")).toBe("Warung Sari");
    expect(nameError("")).toBe("Enter your business name."); expect(nameError(" a ")).toBe("Use at least 2 characters.");
    expect(nameError("ab")).toBe(""); expect(nameError("x".repeat(50))).toBe(""); expect(nameError("x".repeat(51))).toBe("Use 50 characters or fewer.");
  });
});

describe("page helpers", () => {
  it("remaining() formats days, hours, minutes", () => { expect(remaining(0)).toBe("00:00"); expect(remaining(14 * 60 + 32)).toBe("14:32"); expect(remaining(5 * 3600 + 12 * 60 + 9)).toBe("05:12:09"); expect(remaining(2 * 86400 + 3 * 3600)).toBe("2d 3h"); });
  const params = presetParams("aggressive", 500n * U);
  const tv = (p: Partial<TreasuryView> & { op: bigint; vault: bigint; paused?: boolean }) => ({ balances: { op: p.op.toString(), vault_value: p.vault.toString() }, config: { paused: !!p.paused, params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v.toString()])) }, preview: p.preview ?? ["None", null] }) as unknown as TreasuryView;
  it("nextActionText covers paused, empty, sweep, refill and idle", () => {
    expect(nextActionText(tv({ op: 0n, vault: 0n, paused: true }), true)).toMatch(/paused/);
    expect(nextActionText(tv({ op: 0n, vault: 0n }), true)).toMatch(/treasury is empty/);
    expect(nextActionText(tv({ op: 500n * U, vault: 0n, preview: ["Sweep", (250n * U).toString()] }), false)).toMatch(/Sweep due.*250.00 USDC/);
    expect(nextActionText(tv({ op: 50n * U, vault: 0n }), false)).toMatch(/vault is empty/);
    expect(nextActionText(tv({ op: 300n * U, vault: 0n }), false)).toMatch(/No sweep needed yet/);
  });
  it("timelineOf shows creation, payments and the open state", () => {
    const inv = { id: 1001, status: "pending", amount_due: (12n * U).toString(), paid_total: "0", created_at: 1_766_000_000, due_at: 1_766_086_400, payments: [], refund: null } as unknown as InvoiceDetail;
    expect(timelineOf(inv).map((t) => t.title)).toEqual(["Invoice created", "Waiting for payment"]);
  });
  it("StatusBadge: needs_review reuses the warning style, labels come from one table", () => {
    expect(renderToStaticMarkup(createElement(StatusBadge, { status: "needs_review" }))).toContain('class="badge warn"');
    expect(renderToStaticMarkup(createElement(StatusBadge, { status: "overpaid" }))).toContain(">Overpaid<");
  });
});

describe("T-DUE-01 invoice duration picker", () => {
  it("quick picks are 1h/6h/24h/3d/7d/30d, default 24h, all inside the backend limit (0 < h <= 720)", () => {
    expect(DUE_PRESETS.map((o) => o.h)).toEqual([1, 6, 24, 72, 168, 720]); expect(DUE_DEFAULT_HOURS).toBe(24);
    expect(DUE_PRESETS.every((o) => o.h > 0 && o.h <= 720)).toBe(true);
  });
  it("remaining() shows long lifetimes as days (what the pay page prints for 7 and 30 day invoices)", () => {
    expect(remaining(7 * 86400)).toBe("7d 0h"); expect(remaining(30 * 86400 - 60)).toBe("29d 23h"); expect(remaining(3600)).toBe("01:00:00");
  });
});

describe("T-DUE-05 expiry date & time picker maths (fixed clock: 20 Dec 2026 14:37:25 local)", () => {
  const NOW = toEpoch(2026, 11, 20, 14, 37) + 25, B = dueBounds(NOW);
  it("window is now+1h .. now+30d, rounded inward to the minute", () => {
    expect(B.min).toBe(toEpoch(2026, 11, 20, 15, 38)); expect(B.max).toBe(Math.floor((NOW + 30 * 86400) / 60) * 60);
    expect(B.min).toBeGreaterThanOrEqual(NOW + 3600); expect(B.max).toBeLessThanOrEqual(NOW + 30 * 86400);
    expect(dueBounds(1_800_000_000)).toEqual({ min: 1_800_003_600, max: 1_802_592_000 }); // exact minutes stay as they are
  });
  it("dueAtValid is the server rule: >= now+3600 and <= now+30d, integers only", () => {
    expect(dueAtValid(NOW + 3600, NOW)).toBe(true); expect(dueAtValid(NOW + 3599, NOW)).toBe(false);
    expect(dueAtValid(NOW + 30 * 86400, NOW)).toBe(true); expect(dueAtValid(NOW + 30 * 86400 + 1, NOW)).toBe(false);
    expect(dueAtValid(null, NOW)).toBe(false); expect(dueAtValid(NOW + 7200.5, NOW)).toBe(false); expect(dueAtValid(NOW - 60, NOW)).toBe(false);
  });
  it("days: today is open only for its late hours, the day 30 days out only for its early hours, yesterday and day 31 are off", () => {
    expect(dayEnabled({ y: 2026, m: 11, d: 19 }, B)).toBe(false); expect(dayEnabled({ y: 2026, m: 11, d: 20 }, B)).toBe(true);
    expect(dayEnabled({ y: 2027, m: 0, d: 18 }, B)).toBe(true); expect(dayEnabled({ y: 2027, m: 0, d: 19 }, B)).toBe(true); expect(dayEnabled({ y: 2027, m: 0, d: 20 }, B)).toBe(false);
    expect(monthEnabled(2026, 10, B)).toBe(false); expect(monthEnabled(2026, 11, B)).toBe(true); expect(monthEnabled(2027, 0, B)).toBe(true); expect(monthEnabled(2027, 1, B)).toBe(false);
  });
  it("hours and minutes outside the window are off on the boundary days only", () => {
    const today = { y: 2026, m: 11, d: 20 };
    expect(hourEnabled(today, 14, B)).toBe(false); expect(hourEnabled(today, 15, B)).toBe(true); expect(hourEnabled(today, 23, B)).toBe(true);
    expect(minuteEnabled(today, 15, 37, B)).toBe(false); expect(minuteEnabled(today, 15, 38, B)).toBe(true); expect(minuteEnabled(today, 16, 0, B)).toBe(true);
    const last = parts(B.max); const lastDay = { y: last.y, m: last.m, d: last.d };
    expect(minuteEnabled(lastDay, last.h, last.mi, B)).toBe(true); expect(minuteEnabled(lastDay, last.h, last.mi + 1, B)).toBe(false); expect(hourEnabled(lastDay, last.h + 1, B)).toBe(false);
    expect(hourEnabled({ y: 2026, m: 11, d: 25 }, 0, B)).toBe(true);
  });
  it("picking a day keeps the time and clamps it into the window; hour and minute picks clamp too", () => {
    const at = (d: number, h: number, mi: number) => toEpoch(2026, 11, d, h, mi);
    expect(pickDay(at(25, 9, 15), { y: 2026, m: 11, d: 20 }, B)).toBe(B.min);                       // 09:15 today is too early -> first allowed minute
    expect(pickDay(at(25, 18, 5), { y: 2026, m: 11, d: 20 }, B)).toBe(at(20, 18, 5));               // fits -> untouched
    expect(pickDay(at(25, 23, 59), { y: 2027, m: 0, d: 19 }, B)).toBe(B.max);                       // too late on the last day -> last allowed minute
    expect(pickDay(at(21, 0, 0), { y: 2026, m: 11, d: 19 }, B)).toBe(B.min);                        // a disabled day can never go below the window
    expect(pickHour(at(20, 18, 5), 15, B)).toBe(at(20, 15, 38)); expect(pickHour(at(20, 18, 50), 15, B)).toBe(at(20, 15, 50)); expect(pickMinute(at(20, 15, 50), 10, B)).toBe(B.min);
    expect(clampEpoch(B.min - 1, B)).toBe(B.min); expect(clampEpoch(B.max + 1, B)).toBe(B.max);
  });
  it("month grid: 6 Sunday-first weeks, padded with neighbouring days (Dec 2026 starts on a Tuesday, Feb 2026 on a Sunday)", () => {
    const g = monthGrid(2026, 11); expect(g).toHaveLength(6); g.forEach((w) => expect(w).toHaveLength(7));
    expect(g[0].map((c) => `${c.m}/${c.d}`)).toEqual(["10/29", "10/30", "11/1", "11/2", "11/3", "11/4", "11/5"]); expect(g[0].map((c) => c.out)).toEqual([true, true, false, false, false, false, false]);
    expect(g.flat().filter((c) => !c.out)).toHaveLength(31); expect(g[5][6]).toMatchObject({ y: 2027, m: 0, d: 9, out: true });
    expect(monthGrid(2026, 1)[0][0]).toMatchObject({ m: 1, d: 1, out: false }); expect(monthGrid(2028, 1).flat().filter((c) => !c.out)).toHaveLength(29); // leap year
  });
  it("moving by days/months holds the day inside short months and rolls the year", () => {
    expect(addMonths({ y: 2027, m: 0, d: 31 }, 1)).toEqual({ y: 2027, m: 1, d: 28 }); expect(addMonths({ y: 2028, m: 0, d: 31 }, 1)).toEqual({ y: 2028, m: 1, d: 29 });
    expect(addMonths({ y: 2026, m: 11, d: 15 }, 1)).toEqual({ y: 2027, m: 0, d: 15 }); expect(addMonths({ y: 2027, m: 0, d: 15 }, -1)).toEqual({ y: 2026, m: 11, d: 15 });
    expect(addDays({ y: 2026, m: 11, d: 31 }, 1)).toEqual({ y: 2027, m: 0, d: 1 }); expect(addDays({ y: 2027, m: 0, d: 1 }, -7)).toEqual({ y: 2026, m: 11, d: 25 });
  });
  it("epoch conversion: a local wall time becomes absolute seconds and back; default pick is tomorrow on a half hour", () => {
    const e = toEpoch(2026, 11, 28, 17, 30); expect(Number.isInteger(e)).toBe(true); expect(parts(e)).toEqual({ y: 2026, m: 11, d: 28, h: 17, mi: 30 }); expect(e % 60).toBe(0);
    const d = defaultDue(NOW, B); expect(d).toBeGreaterThanOrEqual(NOW + 86400); expect(d - (NOW + 86400)).toBeLessThan(1800); expect(d % 1800).toBe(0); expect(dueAtValid(d, NOW)).toBe(true);
  });
});

describe("report periods (browser time zone, [from, to) whole local days)", () => {
  const at = (y: number, m: number, d: number, h = 12) => Math.floor(new Date(y, m, d, h).getTime() / 1000);
  const day = (y: number, m: number, d: number) => Math.floor(new Date(y, m, d).getTime() / 1000);
  const now = at(2026, 11, 21, 15); // Dec 21, 2026 15:00
  it("last 7 / 30 days end after today and start 6 / 29 days back", () => {
    expect(periodRange("7d", now)).toEqual({ from: day(2026, 11, 15), to: day(2026, 11, 22) });
    expect(periodRange("30d", now)).toEqual({ from: day(2026, 10, 22), to: day(2026, 11, 22) });
  });
  it("this month / last month, also across a year change", () => {
    expect(periodRange("month", now)).toEqual({ from: day(2026, 11, 1), to: day(2027, 0, 1) });
    expect(periodRange("prev", now)).toEqual({ from: day(2026, 10, 1), to: day(2026, 11, 1) });
    expect(periodRange("prev", at(2027, 0, 5))).toEqual({ from: day(2026, 11, 1), to: day(2027, 0, 1) });
  });
  it("custom includes the last day; unset or bad ranges give null", () => {
    expect(periodRange("custom", now, { from: day(2026, 11, 1), to: day(2026, 11, 3) })).toEqual({ from: day(2026, 11, 1), to: day(2026, 11, 4) });
    expect(periodRange("custom", now, { from: day(2026, 11, 3), to: day(2026, 11, 3) })).toEqual({ from: day(2026, 11, 3), to: day(2026, 11, 4) });
    expect(periodRange("custom", now, { from: null, to: day(2026, 11, 3) })).toBeNull();
    expect(periodRange("custom", now, { from: day(2026, 11, 4), to: day(2026, 11, 3) })).toBeNull();
  });
  it("custom errors: end before start, more than 366 days; exactly 366 days is fine", () => {
    expect(customError(day(2026, 11, 4), day(2026, 11, 3))).toMatch(/before/);
    expect(customError(day(2025, 0, 1), day(2026, 0, 2))).toMatch(new RegExp(String(CUSTOM_MAX_DAYS)));   // 367 days
    expect(customError(day(2025, 0, 1), day(2026, 0, 1))).toBeNull();   // 366 days
    expect(customError(day(2024, 0, 1), day(2024, 11, 31))).toBeNull();   // 366 days (leap year)
    expect(customError(null, null)).toBeNull();
  });
  it("labels the first and the last included day; custom bounds are 3 years back to now", () => {
    expect(periodText(day(2026, 11, 15), day(2026, 11, 22))).toBe("Dec 15, 2026 – Dec 21, 2026");
    expect(periodText(day(2026, 11, 21), day(2026, 11, 22))).toBe("Dec 21, 2026");
    const b = customBounds(now); expect(b.max).toBe(Math.floor(now / 60) * 60); expect(b.min).toBeLessThan(day(2023, 11, 22) + 1);
  });
});

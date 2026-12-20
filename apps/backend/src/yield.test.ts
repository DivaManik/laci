import { describe, expect, it } from "vitest";
import { MIN_APY_WINDOW_SEC, apyEstimate, earnedSeries, flowsOf, putIn, type FlowAction } from "./yield.js";
import type { SnapshotRow } from "./db/repo.js";

const U = 10_000_000n;
const act = (kind: string, ledger: number, amount: bigint | null, data: object = {}): FlowAction => ({ kind, ledger, amount: amount === null ? null : amount.toString(), data_json: JSON.stringify(data) });
const snap = (ts: number, ledger: number, shares: bigint, value: bigint, op = 0n): SnapshotRow => ({ id: ledger, merchant_id: 1, ts, ledger, vault_shares: shares.toString(), vault_value: value.toString(), op: op.toString() });

describe("T-API-03 yield maths (pure)", () => {
  it("put_in = swept - refilled - pulled (withdraw/refund pulled_from_vault + exit); earned = vault_value - put_in", () => {
    const actions = [
      act("swept", 10, 1000n * U), act("swept", 20, 500n * U), act("refilled", 30, 400n * U),
      act("withdraw", 40, 300n * U, { pulled_from_vault: (100n * U).toString() }), act("refund", 41, 20n * U, { pulled_from_vault: "0" }),
      act("params", 42, null),
    ];
    const f = flowsOf(actions);
    expect(f).toEqual({ swept: 1500n * U, refilled: 400n * U, pulled: 100n * U });
    expect(putIn(f)).toBe(1000n * U);
    // vault now holds 1012.5 -> earned 12.5 USDC
    expect(1_012_5000000n - putIn(f)).toBe(125_000_000n);
    expect(putIn(flowsOf([...actions, act("exit", 50, 1010n * U)]))).toBe(-10n * U); // full exit above principal: negative put_in = realised yield
  });
  it("series: earned per snapshot only counts actions up to that ledger", () => {
    const s = earnedSeries([snap(100, 15, 1000n * U, 1000n * U), snap(200, 35, 1000n * U, 1003n * U), snap(300, 45, 600n * U, 604n * U)],
      [act("swept", 10, 1000n * U), act("refilled", 30, 400n * U)]);
    expect(s.map((x) => [x.put_in, x.earned])).toEqual([[(1000n * U).toString(), "0"], [(600n * U).toString(), (403n * U).toString()], [(600n * U).toString(), (4n * U).toString()]]);
    // (2nd point: the refill at ledger 30 is counted but the snapshot value is still the pre-refill 1003 -> shows why snapshots are taken after each event)
  });
  it("APY: null with <2 usable snapshots, window < 1h, or no shares", () => {
    expect(apyEstimate([])).toBeNull();
    expect(apyEstimate([snap(0, 1, 100n * U, 100n * U)])).toBeNull();
    expect(apyEstimate([snap(0, 1, 100n * U, 100n * U), snap(3599, 2, 100n * U, 101n * U)])).toBeNull();
    expect(apyEstimate([snap(0, 1, 0n, 0n), snap(86_400, 2, 0n, 0n)])).toBeNull();
    expect(apyEstimate([snap(0, 1, 0n, 0n), snap(86_400, 2, 100n * U, 100n * U)])).toBeNull(); // only one snapshot holds shares
  });
  it("APY: from share price (deposits/withdrawals do not move it); linear annualisation, exact bigint maths", () => {
    // price 1.000000 -> 1.000100 in one day => 0.01% / day => 3.65% linear APY
    const a = apyEstimate([snap(1000, 1, 1000n * U, 1000n * U), snap(1000 + 43_200, 2, 2000n * U, 2000n * U + 1_000_000n /* +0.1 */ * 1n), snap(1000 + 86_400, 3, 500n * U, 500n * U + 250_000n)])!;
    // last: price = (500e7 + 250000)/(500e7) = 1.00005 -> after 1 day: 0.005% -> 1.825%
    expect(a.window_seconds).toBe(86_400); expect(a.apy_percent).toBe("1.825"); expect(a.method).toBe("share_price_linear_annualized");
    expect(apyEstimate([snap(0, 1, 100n * U, 100n * U), snap(86_400, 2, 100n * U, 99n * U)])!.apy_percent).toMatch(/^-/); // losses are reported, not hidden
    expect(apyEstimate([snap(0, 1, 100n * U, 100n * U), snap(86_400, 2, 50n * U, 50n * U)])!.apy_percent).toBe("0.000"); // pure withdrawal: price flat
  });
});

describe("T-APY-WIN-01 APY_MIN_WINDOW_SEC", () => {
  const two = (dt: number) => [snap(0, 1, 100n * U, 100n * U), snap(dt, 2, 100n * U, 101n * U)];
  it("default stays 3600: 3599 s -> null, 3600 s -> a number", () => {
    expect(MIN_APY_WINDOW_SEC).toBe(3600);
    expect(apyEstimate(two(3599))).toBeNull(); expect(apyEstimate(two(3600))).not.toBeNull();
  });
  it("a smaller window shows APY earlier; a larger one hides it longer; still null with <2 snapshots", () => {
    expect(apyEstimate(two(600), 300)).toMatchObject({ window_seconds: 600 });
    expect(apyEstimate(two(600), 601)).toBeNull();
    expect(apyEstimate(two(86_400), 172_800)).toBeNull();
    expect(apyEstimate([snap(0, 1, 100n * U, 100n * U)], 60)).toBeNull();
  });
});

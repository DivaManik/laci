import { describe, expect, it } from "vitest";
import { opSeries } from "./series";
import type { ActivityItem } from "./api";

const U = 10_000_000n;
const it_ = (o: Partial<ActivityItem> & { source: ActivityItem["source"]; id: string; ts: number; detail: string }): ActivityItem => ({ tx_hash: null, amount: null, reason: null, ref: null, data_json: null, ...o });

describe("opSeries (dashboard chart data)", () => {
  it("replays payments, sweep, withdraw-with-pull and refill into the operating balance", () => {
    const items = [
      it_({ source: "payment", id: "p1", ts: 10, detail: "matched", amount: String(1500n * U) }),
      it_({ source: "treasury", id: "s1", ts: 20, detail: "swept", amount: String(1000n * U), data_json: JSON.stringify({ op_before: String(1500n * U), op_after: String(500n * U) }) }),
      it_({ source: "treasury", id: "w1", ts: 30, detail: "withdraw", amount: String(700n * U), data_json: JSON.stringify({ pulled_from_vault: String(200n * U) }) }),
      it_({ source: "treasury", id: "r1", ts: 40, detail: "refilled", amount: String(500n * U), data_json: JSON.stringify({ op_after: String(500n * U) }) }),
      it_({ source: "keeper", id: "k1", ts: 25, detail: "sweep" }),
    ];
    expect(opSeries(items.reverse()).map((p) => p.op)).toEqual([1500n * U, 500n * U, 0n, 500n * U]); // sorted by time, keeper rows ignored
  });
  it("late and unmatched payments still count: the USDC is in the treasury", () => {
    const p = opSeries([it_({ source: "payment", id: "a", ts: 1, detail: "late", amount: "5" }), it_({ source: "payment", id: "b", ts: 2, detail: "unmatched", amount: "7" })]);
    expect(p.map((x) => x.op)).toEqual([5n, 12n]);
  });
});

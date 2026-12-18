// Reconstruct the operating-balance line from the activity feed (spec 9.1 chart). Pure, tested in series.test.ts.
import type { ActivityItem } from "./api";

export interface Point { ts: number; op: bigint; label: string }

export function opSeries(items: ActivityItem[]): Point[] {
  const asc = [...items].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  const pts: Point[] = []; let op = 0n;
  for (const it of asc) {
    const amt = it.amount ? BigInt(it.amount) : 0n;
    if (it.source === "payment") { op += amt; pts.push({ ts: it.ts, op, label: "pembayaran" }); continue; } // matched, late and unmatched payments all put real USDC into the treasury
    if (it.source !== "treasury") continue;
    const d = it.data_json ? JSON.parse(it.data_json) : {};
    if (it.detail === "swept" || it.detail === "refilled") { op = BigInt(d.op_after); pts.push({ ts: it.ts, op, label: it.detail }); }
    else if (it.detail === "withdraw" || it.detail === "refund") { op = op - amt + BigInt(d.pulled_from_vault ?? "0"); pts.push({ ts: it.ts, op, label: it.detail }); }
    else if (it.detail === "exit") { op += amt; pts.push({ ts: it.ts, op, label: "exit" }); }
  }
  return pts;
}

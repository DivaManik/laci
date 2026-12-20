// Yield maths (spec 8.6.1). Pure + bigint only: no floats for money. APY is a ratio, computed with fixed-point bigint too.
import type { SnapshotRow } from "./db/repo.js";

export interface FlowAction { kind: string; amount: string | null; data_json: string; ledger: number }
export interface Flows { swept: bigint; refilled: bigint; pulled: bigint }

/** put_in = swept - refilled - pulled, where pulled = withdraw/refund `pulled_from_vault` + exit amounts. */
export function flowsOf(actions: FlowAction[]): Flows {
  const f: Flows = { swept: 0n, refilled: 0n, pulled: 0n };
  for (const a of actions) {
    const amount = BigInt(a.amount ?? "0");
    if (a.kind === "swept") f.swept += amount;
    else if (a.kind === "refilled") f.refilled += amount;
    else if (a.kind === "exit") f.pulled += amount;
    else if (a.kind === "withdraw" || a.kind === "refund") f.pulled += BigInt(String((JSON.parse(a.data_json) as Record<string, unknown>).pulled_from_vault ?? "0"));
  }
  return f;
}
export const putIn = (f: Flows) => f.swept - f.refilled - f.pulled;

/** Per-snapshot earned = vault_value - put_in(actions up to that ledger). `actions` must be ordered by ledger. */
export function earnedSeries(snaps: SnapshotRow[], actions: FlowAction[]) {
  let i = 0; const acc: FlowAction[] = [];
  return snaps.map((s) => {
    while (i < actions.length && actions[i].ledger <= s.ledger) acc.push(actions[i++]);
    const pi = putIn(flowsOf(acc));
    return { ts: s.ts, ledger: s.ledger, vault_shares: s.vault_shares, vault_value: s.vault_value, op: s.op, put_in: pi.toString(), earned: (BigInt(s.vault_value) - pi).toString() };
  });
}

export const MIN_APY_WINDOW_SEC = 3600;
const SCALE = 1_000_000_000_000n; // 1e12 fixed point
const YEAR_SEC = 31_536_000n;

export interface ApyEstimate { apy_percent: string; from_ts: number; to_ts: number; window_seconds: number; method: "share_price_linear_annualized" }

/**
 * Share price = vault_value / vault_shares (only snapshots that hold shares). APY (linear, not compounded) = (p1/p0 - 1) * year / window.
 * Returns null when it cannot be estimated honestly: < 2 usable snapshots, window < `minWindowSec` (default 1 h, env APY_MIN_WINDOW_SEC), or a zero starting price.
 */
export function apyEstimate(snaps: SnapshotRow[], minWindowSec: number = MIN_APY_WINDOW_SEC): ApyEstimate | null {
  const usable = snaps.filter((s) => BigInt(s.vault_shares) > 0n && BigInt(s.vault_value) > 0n);
  if (usable.length < 2) return null;
  const a = usable[0], b = usable[usable.length - 1];
  const window = b.ts - a.ts;
  if (window < minWindowSec) return null;
  const p0 = (BigInt(a.vault_value) * SCALE) / BigInt(a.vault_shares);
  const p1 = (BigInt(b.vault_value) * SCALE) / BigInt(b.vault_shares);
  if (p0 === 0n) return null;
  const apyScaled = ((p1 - p0) * YEAR_SEC * SCALE) / (p0 * BigInt(window)); // fraction * 1e12
  const milli = apyScaled / 10_000_000n; // percent * 1000 (3 decimals): fraction*1e12 / 1e7
  const neg = milli < 0n; const abs = neg ? -milli : milli;
  const apy_percent = `${neg ? "-" : ""}${abs / 1000n}.${(abs % 1000n).toString().padStart(3, "0")}`;
  return { apy_percent, from_ts: a.ts, to_ts: b.ts, window_seconds: window, method: "share_price_linear_annualized" };
}

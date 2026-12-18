// Presets fill the 5 numbers (spec 7.10). Not in the contract. W = weekly outflow in stroops.
import { STROOPS } from "./amount.js";

export type PresetName = "conservative" | "balanced" | "aggressive";
export interface Params { target_op: bigint; refill_below: bigint; sweep_above: bigint; min_action: bigint; max_in_vault: bigint }

const RATIOS: Record<PresetName, [number, number, number]> = {
  // [target, refill_below, sweep_above] as integer fractions of W, expressed in quarters: x/4 W
  conservative: [8, 4, 12], // 2W, 1W, 3W
  balanced: [4, 2, 6],      // 1W, 0.5W, 1.5W
  aggressive: [2, 1, 3],    // 0.5W, 0.25W, 0.75W
};

export function presetParams(name: PresetName, weeklyOutflow: bigint, maxInVault = 0n): Params {
  const [t, r, s] = RATIOS[name];
  const twoPct = (weeklyOutflow * 2n) / 100n;
  const floor10 = 10n * STROOPS;
  return {
    target_op: (weeklyOutflow * BigInt(t)) / 4n,
    refill_below: (weeklyOutflow * BigInt(r)) / 4n,
    sweep_above: (weeklyOutflow * BigInt(s)) / 4n,
    min_action: twoPct > floor10 ? twoPct : floor10,
    max_in_vault: maxInVault,
  };
}

/** Mirror of the contract's validation (params.rs). */
export function validateParams(p: Params): boolean {
  return p.refill_below >= 0n && p.refill_below < p.target_op && p.target_op < p.sweep_above && p.min_action > 0n && p.max_in_vault >= 0n;
}

/** Mirror of the contract's `decide` for UI previews / keeper tests (the contract is the source of truth). */
export type Action = { kind: "none" } | { kind: "sweep"; amount: bigint } | { kind: "refill"; amount: bigint };
export function decide(p: Params, op: bigint, v: bigint): Action {
  if (op > p.sweep_above) {
    let x = op - p.target_op;
    if (p.max_in_vault > 0n) { const room = p.max_in_vault > v ? p.max_in_vault - v : 0n; if (room < x) x = room; }
    return x >= p.min_action ? { kind: "sweep", amount: x } : { kind: "none" };
  }
  if (op < p.refill_below) {
    const need = p.target_op - op;
    const x = need < v ? need : v;
    return x >= p.min_action ? { kind: "refill", amount: x } : { kind: "none" };
  }
  return { kind: "none" };
}

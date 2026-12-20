// Cash-rules maths for the Settings screen (bigint stroops; presets come from @laci/shared so the UI and the keeper agree).
import { STROOPS, formatUsdc, parseUsdc, presetParams, validateParams, type Params as P, type PresetName } from "@laci/shared";
import type { Params as ApiParams } from "./api";
import { fmtNum } from "./format";

export type PresetKey = PresetName | "custom";
export const PRESET_KEYS: PresetKey[] = ["conservative", "balanced", "aggressive", "custom"];
export const PRESET_INFO: Record<PresetKey, { label: string; desc: string }> = {
  conservative: { label: "Conservative", desc: "Keeps a large cash cushion and sweeps only when surplus is abundant." },
  balanced: { label: "Balanced", desc: "Balances daily liquidity with steady yield." },
  aggressive: { label: "Aggressive", desc: "Keeps less idle cash and puts more of it to work in the vault." },
  custom: { label: "Custom", desc: "Set the five numbers yourself." },
};
export const RULE_FIELDS = [
  ["target_op", "Keep on hand", "The cash balance Laci tries to keep ready for daily spending."],
  ["refill_below", "Pull from vault below", "If cash falls below this, money is brought back from the vault."],
  ["sweep_above", "Save to vault above", "If cash goes above this, the extra is moved into the vault to earn yield."],
  ["min_action", "Smallest move", "Moves smaller than this are skipped."],
  ["max_in_vault", "Vault limit", "The most that can sit in the vault. 0 means no limit."],
] as const;
export type RuleKey = (typeof RULE_FIELDS)[number][0];
export const RULE_KEYS = RULE_FIELDS.map((f) => f[0]) as RuleKey[];

export const toParams = (p: ApiParams): P => ({ target_op: BigInt(p.target_op), refill_below: BigInt(p.refill_below), sweep_above: BigInt(p.sweep_above), min_action: BigInt(p.min_action), max_in_vault: BigInt(p.max_in_vault) });
export const sameParams = (a: P, b: P) => RULE_KEYS.every((k) => a[k] === b[k]);
/** Plain decimal text for an amount in stroops ("500", "12.5"). */
export const toText = (v: bigint) => formatUsdc(v).replace(/\.?0+$/, "") || "0";

/** Weekly spending text -> stroops, or null when it is not a positive amount. */
export function parseWeekly(s: string): bigint | null { try { return parseUsdc(s.replace(/,/g, "")); } catch { return null; } }

/** Custom text fields -> params (every field a number; max_in_vault may be 0), or an error sentence. */
export function parseCustom(f: Record<RuleKey, string>): { params: P | null; error: string } {
  const v = {} as P;
  for (const k of RULE_KEYS) {
    const raw = f[k].replace(/,/g, "").trim();
    if (k === "max_in_vault" || k === "refill_below") { if (/^0+(\.0+)?$/.test(raw)) { v[k] = 0n; continue; } }
    try { v[k] = parseUsdc(raw); } catch { return { params: null, error: "Enter a number in every field." }; }
  }
  if (!(v.refill_below < v.target_op && v.target_op < v.sweep_above)) return { params: null, error: "Pull from vault below must be under Keep on hand, and Keep on hand under Save to vault above." };
  if (!(v.min_action > 0n)) return { params: null, error: "Smallest move must be above 0." };
  if (!validateParams(v)) return { params: null, error: "These numbers are not valid together." };
  return { params: v, error: "" };
}
export const rulesOf = (preset: PresetKey, weekly: bigint | null, custom: Record<RuleKey, string>): { params: P | null; error: string } =>
  preset === "custom" ? parseCustom(custom) : weekly === null ? { params: null, error: "" } : { params: presetParams(preset, weekly), error: "" };

/** Which preset the on-chain numbers correspond to (for the given weekly spending), else "custom". */
export function matchPreset(on: P, weekly: bigint | null): PresetKey {
  if (weekly !== null) for (const k of ["conservative", "balanced", "aggressive"] as const) if (sameParams(presetParams(k, weekly), on)) return k;
  return "custom";
}
export const summary = (p: P) => `Cash kept near ${fmtNum(p.target_op)}. Above ${fmtNum(p.sweep_above)} goes to the vault, below ${fmtNum(p.refill_below)} comes back.`;
export type Zone = "sweep" | "refill" | "hold";
export const zoneFor = (v: bigint, p: P): Zone => (v > p.sweep_above ? "sweep" : v < p.refill_below ? "refill" : "hold");
export function whatIf(v: bigint, p: P): { z: Zone; title: string; body: string } {
  const z = zoneFor(v, p); const f = (x: bigint) => fmtNum(x);
  if (z === "sweep") return { z, title: `Sweep ${f(v - p.target_op)} USDC to the vault`, body: `Operating balance ${f(v)} is above the ${f(p.sweep_above)} sweep limit, so Laci brings it back to the ${f(p.target_op)} target.` };
  if (z === "refill") return { z, title: `Refill ${f(p.target_op - v)} USDC from the vault`, body: `Operating balance ${f(v)} is below the ${f(p.refill_below)} refill limit, so Laci tops it up to the ${f(p.target_op)} target.` };
  return { z, title: "No action needed", body: `${f(v)} USDC sits inside the working range of ${f(p.refill_below)} to ${f(p.sweep_above)} USDC.` };
}
export const WHOLE = STROOPS;

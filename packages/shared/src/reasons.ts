// Deterministic reason templates for the keeper (spec 8.5). NO LLM. Amounts: 2 decimals, truncated.
import { fmt2 } from "./amount.js";
import type { Params } from "./presets.js";

export function sweepReason(op: bigint, p: Params, x: bigint): string {
  return `Saldo operasional ${fmt2(op)} USDC > batas sweep ${fmt2(p.sweep_above)}. Menyimpan ${fmt2(x)} USDC ke vault agar saldo kembali ke target ${fmt2(p.target_op)}.`;
}
export function refillReason(op: bigint, p: Params, x: bigint, vaultValue: bigint): string {
  const base = `Saldo operasional ${fmt2(op)} USDC < batas refill ${fmt2(p.refill_below)}. Menarik ${fmt2(x)} USDC dari vault (nilai vault ${fmt2(vaultValue)}).`;
  return x >= vaultValue ? base.replace(/\.$/, "") + `; vault hanya ${fmt2(vaultValue)} USDC, ditarik semua.` : base;
}
export function noneReason(op: bigint, p: Params): string {
  return `Saldo ${fmt2(op)} USDC dalam rentang aman (${fmt2(p.refill_below)}–${fmt2(p.sweep_above)}). Tidak ada aksi.`;
}

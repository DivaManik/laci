// READ-ONLY reader for a DeFindex vault + the Blend pool behind it (testnet). Moves no funds, signs nothing.
// Everything a UI would need, derived from chain only:
//   - fetch_total_managed_funds  -> idle vs invested vs total
//   - share price                -> total_amount / total_supply   (1 share = price USDC; first deposit locks 1000 shares)
//   - get_asset_amounts_per_shares for an account's shares
//   - pool utilisation + borrow/supply APR from get_reserve + get_config (Blend interest-rate curve)
// Usage: tsx scripts/spike/defindex-vault-read.ts [VAULT_ID] [HOLDER_G_ADDRESS]
//   VAULT_ID defaults to DEFINDEX_VAULT_NEW, then DEFINDEX_VAULT. Pool via BLEND_POOL (default TestnetV2).
import "dotenv/config";
import { Address, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { simulateRead } from "../gates/_common.js";

export const POOL_DEFAULT = "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF";
export const USDC_DEFAULT = "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU";
const SECONDS_PER_YEAR = 31_536_000n;

/** Any funded public key works as simulation source. */
export function readSource(): string {
  const s = process.env.KEEPER_PUBLIC ?? process.env.OWNER_PUBLIC;
  if (!s) throw new Error("KEEPER_PUBLIC (or OWNER_PUBLIC) missing in .env");
  return s;
}
const A = (s: string) => new Address(s).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const sim = async (contract: string, fn: string, args = [] as ReturnType<typeof A>[]) => scValToNative((await simulateRead(readSource(), contract, fn, args))!);
export const bi = (_: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export interface VaultState {
  idle: bigint; invested: bigint; total: bigint; totalSupply: bigint;
  /** share price scaled 1e12 (USDC per share * 1e12; 1e7 is too coarse: 1 unit = 1e-7 = 0.00001%); null while no shares */
  priceE12: bigint | null;
  strategies: { address: string; amount: bigint; paused: boolean }[];
}

/** Idle vs invested split + share price for a single-asset vault. */
export async function readVault(vault: string): Promise<VaultState> {
  const funds = (await sim(vault, "fetch_total_managed_funds")) as any[];
  const f = funds[0];
  const totalSupply = (await sim(vault, "total_supply")) as bigint;
  const total = BigInt(f.total_amount);
  return {
    idle: BigInt(f.idle_amount), invested: BigInt(f.invested_amount), total, totalSupply,
    priceE12: totalSupply > 0n ? (total * 1_000_000_000_000n) / totalSupply : null,
    strategies: (f.strategy_allocations as any[]).map((s) => ({ address: s.strategy_address, amount: BigInt(s.amount), paused: !!s.paused })),
  };
}

export async function sharesOf(vault: string, holder: string): Promise<{ shares: bigint; usdc: bigint }> {
  const shares = (await sim(vault, "balance", [A(holder)])) as bigint;
  const usdc = shares > 0n ? ((await sim(vault, "get_asset_amounts_per_shares", [i128(shares)])) as bigint[])[0] : 0n;
  return { shares, usdc };
}

export interface PoolState {
  bSupply: bigint; dSupply: bigint; bRate: bigint; dRate: bigint; irMod: bigint; lastTime: bigint;
  utilization: number;      // 0..1  = (d_supply*d_rate) / (b_supply*b_rate)
  borrowApr: number;        // fraction/year, simple (not compounded)
  supplyApr: number;        // fraction/year to lenders after backstop take rate
  targetUtil: number;
  bstopRate: number;
}

const S7 = 10_000_000n; // ir_mod is 7-decimal on this pool (observed 25453296 = 2.545x; 9-decimal would give 0.025x < min 0.1x)
const ceilMul = (a: bigint, b: bigint, s: bigint) => (a * b + s - 1n) / s;
const ceilDiv = (a: bigint, b: bigint, s: bigint) => (a * s + b - 1n) / b;

/** Blend v2 interest-rate curve (3 slopes + ir_mod). All integer maths like the contract; result converted to Number only at the end. */
export function blendRates(cfg: { util: number; r_base: number; r_one: number; r_two: number; r_three: number }, data: { b_supply: bigint; d_supply: bigint; b_rate: bigint; d_rate: bigint; ir_mod: bigint }, bstopRate: number) {
  const supplied = (data.b_supply * data.b_rate) / 1_000_000_000_000n;
  const borrowed = (data.d_supply * data.d_rate) / 1_000_000_000_000n;
  const curUtil = supplied > 0n ? ceilDiv(borrowed, supplied, S7) : 0n; // scalar 7
  const target = BigInt(cfg.util), rBase = BigInt(cfg.r_base), r1 = BigInt(cfg.r_one), r2 = BigInt(cfg.r_two), r3 = BigInt(cfg.r_three);
  let ir: bigint; // scalar 7
  if (curUtil <= target) {
    const base = ceilMul(ceilDiv(curUtil, target, S7), r1, S7) + rBase;
    ir = ceilMul(base, data.ir_mod, S7);
  } else if (curUtil <= 9_500_000n) {
    const base = ceilMul(ceilDiv(curUtil - target, 9_500_000n - target, S7), r2, S7) + r1 + rBase;
    ir = ceilMul(base, data.ir_mod, S7);
  } else {
    const extra = ceilMul(ceilDiv(curUtil - 9_500_000n, 500_000n, S7), r3, S7);
    ir = extra + ceilMul(r2 + r1 + rBase, data.ir_mod, S7);
  }
  const borrowApr = Number(ir) / 1e7;
  const util = Number(curUtil) / 1e7;
  const supplyApr = borrowApr * util * (1 - bstopRate / 1e7);
  return { utilization: util, borrowApr, supplyApr, targetUtil: cfg.util / 1e7 };
}

export async function readPool(pool: string, asset: string): Promise<PoolState> {
  const r = (await sim(pool, "get_reserve", [A(asset)])) as any;
  const cfg = (await sim(pool, "get_config")) as any;
  const d = r.data;
  const data = { b_supply: BigInt(d.b_supply), d_supply: BigInt(d.d_supply), b_rate: BigInt(d.b_rate), d_rate: BigInt(d.d_rate), ir_mod: BigInt(d.ir_mod) };
  const rates = blendRates(r.config, data, Number(cfg.bstop_rate));
  return { bSupply: data.b_supply, dSupply: data.d_supply, bRate: data.b_rate, dRate: data.d_rate, irMod: data.ir_mod, lastTime: BigInt(d.last_time), ...rates, bstopRate: Number(cfg.bstop_rate) / 1e7 };
}

/** Linear annualised return between two share-price samples (price scaled 1e12, unix seconds). */
export function linearApy(p0E7: bigint, p1E7: bigint, t0: number, t1: number): number | null {
  if (t1 <= t0 || p0E7 <= 0n) return null;
  const growth = Number(p1E7 - p0E7) / Number(p0E7);
  return (growth * Number(SECONDS_PER_YEAR)) / (t1 - t0);
}

export const fmtUsdc = (s: bigint) => `${s / 10_000_000n}.${(s % 10_000_000n).toString().padStart(7, "0")}`;

export async function printStatus(vault: string, holder?: string) {
  const pool = process.env.BLEND_POOL || POOL_DEFAULT;
  const usdc = process.env.USDC_SAC || USDC_DEFAULT;
  const v = await readVault(vault);
  console.log(`vault ${vault}`);
  console.log(`  idle     ${fmtUsdc(v.idle)} USDC`);
  console.log(`  invested ${fmtUsdc(v.invested)} USDC  ${v.strategies.map((s) => `[${s.address.slice(0, 6)}… ${fmtUsdc(s.amount)}${s.paused ? " PAUSED" : ""}]`).join(" ")}`);
  console.log(`  total    ${fmtUsdc(v.total)} USDC   supply ${v.totalSupply} shares`);
  console.log(`  price    ${v.priceE12 === null ? "n/a" : (Number(v.total) / Number(v.totalSupply)).toFixed(9)} USDC/share`);
  if (holder) { const h = await sharesOf(vault, holder); console.log(`  holder ${holder.slice(0, 6)}…: ${h.shares} shares = ${fmtUsdc(h.usdc)} USDC`); }
  const p = await readPool(pool, usdc);
  console.log(`pool ${pool}`);
  console.log(`  utilisation ${(p.utilization * 100).toFixed(2)}% (target ${(p.targetUtil * 100).toFixed(0)}%), ir_mod ${Number(p.irMod) / 1e7}`);
  console.log(`  borrow APR ${(p.borrowApr * 100).toFixed(3)}%  supply APR (lender, after ${(p.bstopRate * 100).toFixed(0)}% backstop) ${(p.supplyApr * 100).toFixed(3)}%`);
  console.log(`  b_rate ${p.bRate}  d_rate ${p.dRate}  b_supply ${p.bSupply}  d_supply ${p.dSupply}  last_accrual ${new Date(Number(p.lastTime) * 1000).toISOString()}`);
}

const isMain = process.argv[1]?.replace(/\\/g, "/").endsWith("defindex-vault-read.ts");
if (isMain) await printStatus(process.argv[2] || process.env.DEFINDEX_VAULT_NEW || process.env.DEFINDEX_VAULT!, process.argv[3]);

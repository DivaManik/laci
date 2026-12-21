// READ-ONLY chain readers for a DeFindex vault and the Blend pool behind it. Nothing here signs or moves funds.
// Ported from scripts/spike/defindex-vault-read.ts (docs/defindex-vault-spike-2026-12-21.md section 7): the same maths, on top of the backend Chain interface.
//   vault: fetch_total_managed_funds -> idle vs invested (+ per strategy), total_supply -> share price
//   pool : get_reserve + get_config  -> utilisation, borrow APR (Blend v2 3-slope curve x ir_mod), lender APR (after the backstop take rate)
import { Address } from "@stellar/stellar-sdk";
import type { Chain } from "./chain.js";

/** Blend TestnetV2, the pool behind the DeFindex "USDC Blend Strategy" (verified in the strategy's instance storage, spike doc section 2). */
export const BLEND_POOL_DEFAULT = "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF";

export interface VaultFunds {
  idle: bigint; invested: bigint; total: bigint;
  strategies: { address: string; amount: bigint; paused: boolean }[];
}

/** Idle vs invested split of a single-asset DeFindex vault. */
export async function readVaultFunds(chain: Chain, vault: string): Promise<VaultFunds> {
  const funds = (await chain.read(vault, "fetch_total_managed_funds")) as any[];
  const f = funds?.[0];
  if (!f) throw new Error("vault reports no asset");
  return {
    idle: BigInt(f.idle_amount), invested: BigInt(f.invested_amount), total: BigInt(f.total_amount),
    strategies: ((f.strategy_allocations ?? []) as any[]).map((s) => ({ address: String(s.strategy_address), amount: BigInt(s.amount), paused: !!s.paused })),
  };
}

export interface ReserveConfig { util: number; r_base: number; r_one: number; r_two: number; r_three: number }
export interface ReserveData { b_supply: bigint; d_supply: bigint; b_rate: bigint; d_rate: bigint; ir_mod: bigint }
export interface PoolRates {
  /** 0..1 = (d_supply*d_rate) / (b_supply*b_rate) */
  utilization: number;
  /** fraction per year, simple (not compounded) */
  borrowApr: number;
  /** fraction per year paid to lenders after the backstop take rate */
  supplyApr: number;
  targetUtil: number;
}

const S7 = 10_000_000n; // ir_mod is 7-decimal on this pool (observed 25453296 = 2.545x; 9-decimal would give 0.025x, below the 0.1x minimum)
const ceilMul = (a: bigint, b: bigint, s: bigint) => (a * b + s - 1n) / s;
const ceilDiv = (a: bigint, b: bigint, s: bigint) => (a * s + b - 1n) / b;

/** Blend v2 interest-rate curve (3 slopes + ir_mod). Integer maths like the contract; converted to Number only at the end. `bstopRate` is 7-decimal (1_000_000 = 10%). */
export function blendRates(cfg: ReserveConfig, data: ReserveData, bstopRate: number): PoolRates {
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
  return { utilization: util, borrowApr, supplyApr: borrowApr * util * (1 - bstopRate / 1e7), targetUtil: cfg.util / 1e7 };
}

export interface PoolState extends PoolRates { bRate: bigint; bstopRate: number; lastTime: number }

export async function readPool(chain: Chain, pool: string, asset: string): Promise<PoolState> {
  const r = (await chain.read(pool, "get_reserve", [new Address(asset).toScVal()])) as any;
  const cfg = (await chain.read(pool, "get_config")) as any;
  const d = r.data;
  const data: ReserveData = { b_supply: BigInt(d.b_supply), d_supply: BigInt(d.d_supply), b_rate: BigInt(d.b_rate), d_rate: BigInt(d.d_rate), ir_mod: BigInt(d.ir_mod) };
  const bstop = Number(cfg.bstop_rate);
  return { ...blendRates(r.config, data, bstop), bRate: data.b_rate, bstopRate: bstop / 1e7, lastTime: Number(d.last_time) };
}

/** Short-lived cache for read-only calls (one key per vault / pool). Failures are not cached. */
export class TtlCache<T> {
  private m = new Map<string, { at: number; v: Promise<T> }>();
  constructor(private ttlSec: number, private now: () => number) {}
  get(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.m.get(key);
    if (hit && this.now() - hit.at < this.ttlSec) return hit.v;
    const v = load();
    this.m.set(key, { at: this.now(), v });
    v.catch(() => { if (this.m.get(key)?.v === v) this.m.delete(key); });
    return v;
  }
}

const pct = (x: number) => (x * 100).toFixed(2);

export interface YieldPoolView {
  vault: { id: string; idle: string; invested: string; total: string; strategies: { address: string; amount: string; paused: boolean }[] } | null;
  /** This shop's share of the vault, split by the vault's idle/invested ratio (the vault is shared by every shop deployed on it). */
  shop: { value: string; idle: string; in_blend: string } | null;
  /** Blend pool numbers right now (NOT a promise of what the shop earns: the shop's own APY comes from its share price). Percent strings, 2 decimals. */
  pool: { id: string; utilization_percent: string; lender_apr_percent: string; borrow_apr_percent: string } | null;
  as_of: number;
}

/** Read-only view for the Yield panel: vault idle vs invested + Blend pool rates, each cached for a short while. A part that cannot be read is null (never an error). */
export class YieldPoolReader {
  private vaults: TtlCache<VaultFunds>; private pools: TtlCache<PoolState>;
  constructor(private chain: Chain, private o: { pool: string; usdc: string; ttlSec: number; now: () => number }) {
    this.vaults = new TtlCache(o.ttlSec, o.now); this.pools = new TtlCache(o.ttlSec, o.now);
  }
  async view(vault: string | null, shopValue: bigint | null): Promise<YieldPoolView> {
    const [f, p] = await Promise.all([
      vault ? this.vaults.get(vault, () => readVaultFunds(this.chain, vault)).catch(() => null) : Promise.resolve(null),
      this.pools.get(this.o.pool, () => readPool(this.chain, this.o.pool, this.o.usdc)).catch(() => null),
    ]);
    let shop: YieldPoolView["shop"] = null;
    if (f && shopValue !== null) {
      const idle = f.total > 0n ? (shopValue * f.idle) / f.total : shopValue;
      shop = { value: shopValue.toString(), idle: idle.toString(), in_blend: (shopValue - idle).toString() };
    }
    return {
      vault: f && vault ? { id: vault, idle: f.idle.toString(), invested: f.invested.toString(), total: f.total.toString(), strategies: f.strategies.map((s) => ({ address: s.address, amount: s.amount.toString(), paused: s.paused })) } : null,
      shop,
      pool: p ? { id: this.o.pool, utilization_percent: pct(p.utilization), lender_apr_percent: pct(p.supplyApr), borrow_apr_percent: pct(p.borrowApr) } : null,
      as_of: this.o.now(),
    };
  }
}

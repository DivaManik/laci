import { describe, expect, it } from "vitest";
import { blendRates, readPool, readVaultFunds, TtlCache, YieldPoolReader } from "./vault-read.js";
import type { Chain } from "./chain.js";
import { U } from "./testkit.js";

// Numbers read from Blend TestnetV2 (USDC reserve) on 2026-12-21 with scripts/spike/defindex-vault-read.ts (docs/defindex-vault-spike-2026-12-21.md section 7):
// utilisation 79.01%, borrow APR 16.943%, lender APR 12.048%.
const CFG = { c_factor: 9500000, decimals: 7, enabled: true, index: 3, l_factor: 9500000, max_util: 9500000, r_base: 5000, r_one: 300000, r_three: 10000000, r_two: 1000000, reactivity: 20, util: 7000000 };
const DATA = { b_rate: 1081316994225n, b_supply: 1898474008611n, backstop_credit: 5719159161n, d_rate: 1102612072481n, d_supply: 1471024938780n, ir_mod: 25461979n, last_time: 1797816306n };
const BSTOP = 1000000;

describe("Blend interest-rate curve (pool reader)", () => {
  it("T-POOL-01 spike numbers: utilisation 79.01%, borrow 16.94%, lender 12.05%", () => {
    const r = blendRates(CFG, DATA, BSTOP);
    expect(r.utilization).toBeCloseTo(0.7901, 4);
    expect(r.borrowApr).toBeCloseTo(0.16943, 4);
    expect(r.supplyApr).toBeCloseTo(0.12048, 4);
    expect(r.targetUtil).toBe(0.7);
  });
  it("T-POOL-02 below the target utilisation the first slope applies; at zero supply everything is 0 utilisation", () => {
    const low = blendRates(CFG, { ...DATA, d_supply: DATA.d_supply / 3n }, BSTOP);
    expect(low.utilization).toBeLessThan(0.7);
    expect(low.borrowApr).toBeGreaterThan(0.0005 * 2.5);          // above r_base * ir_mod
    expect(low.borrowApr).toBeLessThan(blendRates(CFG, DATA, BSTOP).borrowApr);
    const none = blendRates(CFG, { ...DATA, b_supply: 0n }, BSTOP);
    expect(none.utilization).toBe(0); expect(none.supplyApr).toBe(0);
  });
  it("T-POOL-03 above 95% utilisation the steep third slope applies", () => {
    const hot = blendRates(CFG, { ...DATA, d_supply: (DATA.b_supply * DATA.b_rate * 97n) / (DATA.d_rate * 100n) }, BSTOP);
    expect(hot.utilization).toBeGreaterThan(0.95);
    expect(hot.borrowApr).toBeGreaterThan(blendRates(CFG, DATA, BSTOP).borrowApr * 2);
  });
});

class RChain implements Chain {
  reads: string[] = []; failPool = false; failVault = false;
  funds: unknown = [{ idle_amount: 100n * U, invested_amount: 300n * U, total_amount: 400n * U, strategy_allocations: [{ strategy_address: "CALLOM", amount: 300n * U, paused: false }] }];
  async read(c: string, fn: string): Promise<any> {
    this.reads.push(`${c}.${fn}`);
    if (fn === "fetch_total_managed_funds") { if (this.failVault) throw new Error("rpc"); return this.funds; }
    if (fn === "get_reserve") { if (this.failPool) throw new Error("rpc"); return { config: CFG, data: DATA }; }
    if (fn === "get_config") return { bstop_rate: BSTOP };
    throw new Error("unexpected " + fn);
  }
  async buildUnsigned(): Promise<string> { throw new Error("n/a"); }
  async submitSigned(): Promise<any> { throw new Error("n/a"); }
  async invokeSigned(): Promise<any> { throw new Error("n/a"); }
}
const POOL = "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF", USDC = "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU", VAULT = "CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN";

describe("chain readers", () => {
  it("T-POOL-04 readVaultFunds: idle / invested / total / strategies from fetch_total_managed_funds", async () => {
    const f = await readVaultFunds(new RChain(), VAULT);
    expect(f).toMatchObject({ idle: 100n * U, invested: 300n * U, total: 400n * U });
    expect(f.strategies).toEqual([{ address: "CALLOM", amount: 300n * U, paused: false }]);
  });
  it("T-POOL-05 readPool combines get_reserve + get_config", async () => {
    const p = await readPool(new RChain(), POOL, USDC);
    expect(p.supplyApr).toBeCloseTo(0.12048, 4); expect(p.bstopRate).toBeCloseTo(0.1, 6); expect(p.bRate).toBe(DATA.b_rate);
  });
  it("T-POOL-06 YieldPoolReader: the shop's value is split by the vault's idle/invested ratio (bigint, no float); pool percents are strings", async () => {
    const r = new YieldPoolReader(new RChain(), { pool: POOL, usdc: USDC, ttlSec: 30, now: () => 1000 });
    const v = await r.view(VAULT, 40n * U);   // vault is 25% idle -> 10 USDC idle, 30 USDC in Blend
    expect(v.shop).toEqual({ value: (40n * U).toString(), idle: (10n * U).toString(), in_blend: (30n * U).toString() });
    expect(v.vault).toMatchObject({ id: VAULT, idle: (100n * U).toString(), invested: (300n * U).toString() });
    expect(v.pool).toEqual({ id: POOL, utilization_percent: "79.01", lender_apr_percent: "12.05", borrow_apr_percent: "16.94" });
  });
  it("T-POOL-07 an old vault with nothing invested shows everything idle, 0 in Blend", async () => {
    const c = new RChain(); c.funds = [{ idle_amount: 5682n * U, invested_amount: 0n, total_amount: 5682n * U, strategy_allocations: [] }];
    const v = await new YieldPoolReader(c, { pool: POOL, usdc: USDC, ttlSec: 30, now: () => 1 }).view(VAULT, 100n * U);
    expect(v.shop).toEqual({ value: (100n * U).toString(), idle: (100n * U).toString(), in_blend: "0" });
  });
  it("T-POOL-08 a part that cannot be read is null, never an error; a failure is not cached", async () => {
    const c = new RChain(); c.failPool = true; let t = 1000;
    const r = new YieldPoolReader(c, { pool: POOL, usdc: USDC, ttlSec: 30, now: () => t });
    const a = await r.view(VAULT, 10n * U);
    expect(a.pool).toBeNull(); expect(a.vault).not.toBeNull();
    c.failPool = false; t += 1;
    expect((await r.view(VAULT, 10n * U)).pool).not.toBeNull();
    const none = await new YieldPoolReader(c, { pool: POOL, usdc: USDC, ttlSec: 30, now: () => 1 }).view(null, null);
    expect(none.vault).toBeNull(); expect(none.shop).toBeNull();
  });
  it("T-POOL-09 short cache: a second call within the TTL does not read the chain again; after the TTL it does", async () => {
    const c = new RChain(); let t = 1000;
    const r = new YieldPoolReader(c, { pool: POOL, usdc: USDC, ttlSec: 30, now: () => t });
    await r.view(VAULT, null); const n = c.reads.length; await r.view(VAULT, null);
    expect(c.reads.length).toBe(n);
    t += 31; await r.view(VAULT, null);
    expect(c.reads.length).toBeGreaterThan(n);
  });
  it("TtlCache returns the same promise within the TTL", async () => {
    let n = 0; const c = new TtlCache<number>(10, () => 5);
    expect(await c.get("k", async () => ++n)).toBe(1); expect(await c.get("k", async () => ++n)).toBe(1);
  });
});

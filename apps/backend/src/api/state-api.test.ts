import { describe, expect, it } from "vitest";
import { buildApp } from "./routes.js";
import { loadConfig } from "../config.js";
import { ingestEvents } from "../indexer/ingest.js";
import { StateRefresher } from "../indexer/state.js";
import { getMerchant, insertSnapshot } from "../db/repo.js";
import { FakeChain, freshDb, mkInvoice, nameEvent, refilledEvent, sweptEvent, withdrawEvent, testCfg, OWNER, OTHER, TREASURY, USDC, U, T0 } from "../testkit.js";

const H = { "x-api-key": "test-api-key-123" };
const cfgBase = { usdc: USDC, treasury: TREASURY };
async function setup(over: Parameters<typeof testCfg>[0] = {}) {
  const { db, merchant } = freshDb(); const chain = new FakeChain(); let now = T0;
  chain.reads.balances = { op: 500n * U, vault_shares: 1000n * U, vault_value: 1000n * U, total: 1500n * U };
  chain.reads.config = { owner: OWNER, usdc: USDC, vault: OTHER, params: { target_op: 500n * U, refill_below: 250n * U, sweep_above: 750n * U, min_action: 10n * U, max_in_vault: 0n }, paused: false };
  chain.reads.preview = ["None"]; chain.reads.name = "Brew & Co.";
  const state = new StateRefresher(db, chain, () => now);
  const app = await buildApp({ db, cfg: testCfg(over), chain, now: () => now, state, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 5, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) });
  return { app, db, merchant, chain, state, setNow: (n: number) => (now = n) };
}
const get = (app: any, url: string, headers: object = H) => app.inject({ method: "GET", url, headers });

describe("T-API-04 /treasury: cache first, chain fallback, same shape", () => {
  it("cold cache -> reads the chain once and fills the cache; fresh cache -> no chain read; shape = old fields + additive ones", async () => {
    const { app, chain, db, merchant } = await setup();
    const r1 = (await get(app, "/treasury")).json();
    expect(r1).toMatchObject({ treasury_id: TREASURY, preset: "balanced", weekly_outflow: "500", cached: false, stale: false, name: "Brew & Co.", name_source: "chain" });
    // the old contract of the endpoint (what web/lib/api.ts decodes)
    expect(r1.balances).toEqual({ op: (500n * U).toString(), vault_shares: (1000n * U).toString(), vault_value: (1000n * U).toString(), total: (1500n * U).toString() });
    expect(r1.config).toEqual({ owner: OWNER, usdc: USDC, vault: OTHER, paused: false, params: { target_op: (500n * U).toString(), refill_below: (250n * U).toString(), sweep_above: (750n * U).toString(), min_action: (10n * U).toString(), max_in_vault: "0" } });
    expect(r1.preview).toEqual(["None"]);
    const calls = chain.readCalls;
    const r2 = (await get(app, "/treasury")).json();
    expect(chain.readCalls).toBe(calls); expect(r2).toMatchObject({ cached: true, stale: false }); expect(r2.balances).toEqual(r1.balances);
    expect((db.prepare("SELECT COUNT(*) c FROM treasury_state WHERE merchant_id=?").get(merchant.id) as any).c).toBe(1);
  });
  it("cache older than TREASURY_CACHE_MAX_AGE_SEC -> chain is read again and the new value is served", async () => {
    const { app, chain, setNow } = await setup({ TREASURY_CACHE_MAX_AGE_SEC: 120 });
    await get(app, "/treasury");
    chain.reads.balances = { op: 100n * U, vault_shares: 1n, vault_value: 2n, total: 100n * U + 2n };
    setNow(T0 + 120); expect((await get(app, "/treasury")).json()).toMatchObject({ cached: true }); // exactly at the limit: still cached
    setNow(T0 + 121); const r = (await get(app, "/treasury")).json();
    expect(r).toMatchObject({ cached: false, stale: false }); expect(r.balances.op).toBe((100n * U).toString());
  });
  it("chain unreachable: a stale cache is served and flagged; with no cache at all it is an error", async () => {
    const { app, chain, setNow } = await setup();
    chain.failReads = true; expect((await get(app, "/treasury")).statusCode).toBeGreaterThanOrEqual(500);
    chain.failReads = false; await get(app, "/treasury");
    chain.failReads = true; setNow(T0 + 1000);
    expect((await get(app, "/treasury")).json()).toMatchObject({ cached: true, stale: true });
  });
  it("still requires the API key", async () => { const { app } = await setup(); expect((await get(app, "/treasury", {})).statusCode).toBe(401); expect((await get(app, "/yield", {})).statusCode).toBe(401); });
});

describe("T-API-05 name from the DB (chain-sourced) in /config and /pay/:id", () => {
  it("shows the configured name until the chain name is known, then the chain name", async () => {
    const { app, db, merchant } = await setup();
    mkInvoice(db, merchant, 100n * U);
    expect((await get(app, "/config", {})).json().merchant_name).toBe("Kopi Nusantara");
    expect((await get(app, "/pay/1001", {})).json().merchant_name).toBe("Kopi Nusantara");
    ingestEvents(db, [nameEvent(20, 1n, "Brew & Co.")], cfgBase, T0);
    expect((await get(app, "/config", {})).json().merchant_name).toBe("Brew & Co.");
    const pay = (await get(app, "/pay/1001", {})).json();
    expect(pay.merchant_name).toBe("Brew & Co.");
    expect(Object.keys(pay).sort()).toEqual(["amount_due", "due_at", "id", "merchant_name", "paid_total", "status", "usdc_sac", "w_address"]); // T-API-01 still: only public fields
    expect(getMerchant(db)!.name_source).toBe("chain");
  });
});

describe("T-API-03 GET /yield", () => {
  it("earned = vault_value - (swept - refilled - pulled); series from snapshots; APY null when data is thin", async () => {
    const { app, db, merchant, setNow } = await setup();
    ingestEvents(db, [sweptEvent(10, 1n, 1000n * U), sweptEvent(20, 2n, 500n * U), refilledEvent(30, 3n, 400n * U), withdrawEvent(40, 7n, 300n * U, 100n * U)], cfgBase, T0);
    const chainVault = 1012_5000000n; // 1012.5 USDC in the vault now
    // cold cache: /yield reads the chain through the refresher
    const r0 = await get(app, "/yield"); expect(r0.statusCode).toBe(200);
    const y0 = r0.json();
    expect(y0).toMatchObject({ swept_total: (1500n * U).toString(), refilled_total: (400n * U).toString(), pulled_total: (100n * U).toString(), put_in: (1000n * U).toString(), put_in_usdc: "1000.0000000" });
    expect(y0.vault_value).toBe((1000n * U).toString()); expect(y0.earned).toBe("0"); expect(y0.apy_estimate).toBeNull(); expect(y0.series).toHaveLength(1); // the cold-cache read stored the first snapshot (ledger 5000)
    expect(y0.series[0]).toMatchObject({ ledger: 5000, put_in: (1000n * U).toString(), earned: "0" });
    // a second snapshot a day later with a rising share price, then a fresh state
    insertSnapshot(db, { merchant_id: merchant.id, ts: T0 + 86_400, ledger: 22_000, vault_shares: (1000n * U).toString(), vault_value: (1000n * U + 1_000_000n).toString(), op: "0" });
    db.prepare("UPDATE treasury_state SET vault_value=?, updated_at=? WHERE merchant_id=?").run(chainVault.toString(), T0 + 86_400, merchant.id); setNow(T0 + 86_400);
    const y = (await get(app, "/yield")).json();
    expect(y).toMatchObject({ vault_value: chainVault.toString(), earned: (125_000_000n).toString(), earned_usdc: "12.5000000", cached: true });
    expect(y.series).toHaveLength(2); expect(y.series[1]).toMatchObject({ ledger: 22_000, vault_value: (1000n * U + 1_000_000n).toString() });
    expect(y.apy_estimate).toMatchObject({ apy_percent: "3.650", window_seconds: 86_400, method: "share_price_linear_annualized" }); // +0.01% in a day
    expect((await get(app, "/yield?window_hours=1")).json().series).toHaveLength(1); // only the newest snapshot is inside the last hour
    expect((await get(app, "/yield?limit=1")).json().series).toHaveLength(1);
    expect((await get(app, "/yield?limit=0")).statusCode).toBe(400);
  });
  it("no data at all: zeros, null APY, no invented numbers", async () => {
    const { app, chain } = await setup(); chain.failReads = true; // no cache and chain down
    const y = (await get(app, "/yield")).json();
    expect(y).toMatchObject({ swept_total: "0", refilled_total: "0", pulled_total: "0", put_in: "0", vault_value: null, earned: null, earned_usdc: null, apy_estimate: null, series: [] });
  });
});

describe("T-APY-WIN-02 GET /yield honours APY_MIN_WINDOW_SEC", () => {
  async function twoSnaps(over: Parameters<typeof testCfg>[0]) {
    const s = await setup(over);
    insertSnapshot(s.db, { merchant_id: s.merchant.id, ts: T0, ledger: 100, vault_shares: (1000n * U).toString(), vault_value: (1000n * U).toString(), op: "0" });
    insertSnapshot(s.db, { merchant_id: s.merchant.id, ts: T0 + 600, ledger: 200, vault_shares: (1000n * U).toString(), vault_value: (1000n * U + 1000n).toString(), op: "0" });
    s.setNow(T0 + 600); return s;
  }
  it("default (3600): a 10-minute span gives null; APY_MIN_WINDOW_SEC=300 gives a real number; 900 gives null again", async () => {
    expect((await get((await twoSnaps({})).app, "/yield?window_hours=1")).json().apy_estimate).toBeNull();
    const y = (await get((await twoSnaps({ APY_MIN_WINDOW_SEC: 300 })).app, "/yield?window_hours=1")).json();
    expect(y.apy_estimate).toMatchObject({ window_seconds: 600, method: "share_price_linear_annualized" });
    expect((await get((await twoSnaps({ APY_MIN_WINDOW_SEC: 900 })).app, "/yield?window_hours=1")).json().apy_estimate).toBeNull();
  });
});
describe("T-APY-WIN-03 env validation", () => {
  const base = { USDC_SAC: USDC, DEFINDEX_VAULT: OTHER, TREASURY_ID: TREASURY, OWNER_PUBLIC: OWNER, SESSION_SECRET: "x".repeat(32), INDEXER_START_LEDGER: "1" };
  it("unset = 3600; valid value is read; garbage / 0 / too small / too big are rejected", () => {
    expect(loadConfig(base).APY_MIN_WINDOW_SEC).toBe(3600);
    expect(loadConfig({ ...base, APY_MIN_WINDOW_SEC: "1800" }).APY_MIN_WINDOW_SEC).toBe(1800);
    for (const bad of ["0", "59", "-5", "abc", "1.5", "31536001"]) expect(() => loadConfig({ ...base, APY_MIN_WINDOW_SEC: bad }), bad).toThrow();
  });
});

describe("GET /yield/pool (read-only: idle vs in Blend + pool rates)", () => {
  const funds = [{ idle_amount: 100n * U, invested_amount: 300n * U, total_amount: 400n * U, strategy_allocations: [{ strategy_address: "CALLOM", amount: 300n * U, paused: false }] }];
  const reserve = { config: { c_factor: 9500000, decimals: 7, enabled: true, index: 3, l_factor: 9500000, max_util: 9500000, r_base: 5000, r_one: 300000, r_three: 10000000, r_two: 1000000, reactivity: 20, util: 7000000 },
    data: { b_rate: 1081316994225n, b_supply: 1898474008611n, backstop_credit: 0n, d_rate: 1102612072481n, d_supply: 1471024938780n, ir_mod: 25461979n, last_time: 1797816306n } };
  it("T-POOLAPI-01 shop split by the vault's ratio, pool percents as strings; needs a session; moves nothing", async () => {
    const { app, chain } = await setup();
    chain.reads.fetch_total_managed_funds = funds; chain.reads.get_reserve = reserve; chain.reads.get_config = { bstop_rate: 1000000 };
    expect((await app.inject({ method: "GET", url: "/yield/pool" })).statusCode).toBe(401);
    const r = (await get(app, "/yield/pool")).json();
    expect(r.vault).toMatchObject({ id: OTHER, idle: (100n * U).toString(), invested: (300n * U).toString() });
    expect(r.shop).toEqual({ value: (1000n * U).toString(), idle: (250n * U).toString(), in_blend: (750n * U).toString() });
    expect(r.pool).toMatchObject({ utilization_percent: "79.01", lender_apr_percent: "12.05", borrow_apr_percent: "16.94" });
    expect(chain.submitted).toEqual([]);
  });
  it("T-POOLAPI-02 pool or vault unreadable -> that part null, still 200", async () => {
    const { app } = await setup();   // FakeChain has no fetch_total_managed_funds / get_reserve data: reads give undefined
    const res = await get(app, "/yield/pool");
    expect(res.statusCode).toBe(200);
    const r = res.json(); expect(r.pool).toBeNull(); expect(r.vault).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { presetParams } from "@laci/shared";
import { KeeperSet, horizonXlmBalance } from "./set.js";
import { freshDb, TREASURY, OWNER, PAYER, U, T0 } from "../testkit.js";
import { upsertMerchant } from "../db/repo.js";
import type { Chain } from "../chain.js";
import { buildApp } from "../api/routes.js";
import { FakeChain, testCfg } from "../testkit.js";

const T2 = "CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN"; // second shop
const T3 = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const params = presetParams("balanced", 500n * U);

class MChain implements Chain {
  preview = new Map<string, unknown[]>(); failWith = new Map<string, string>(); calls: { t: string; fn: string }[] = [];
  inflight = 0; maxInflight = 0; reads: string[] = [];
  async read(c: string, fn: string): Promise<any> {
    if (fn === "preview") { this.reads.push(c); const p = this.preview.get(c) ?? ["None"]; if (p[0] === "THROW") throw new Error("rpc boom (preview)"); return p; }
    if (fn === "balances") return { op: 1500n * U, vault_shares: 0n, vault_value: 0n, total: 1500n * U };
    if (fn === "config") return { params };
    throw new Error("unexpected read " + fn);
  }
  async buildUnsigned(): Promise<string> { throw new Error("n/a"); }
  async submitSigned(): Promise<any> { throw new Error("n/a"); }
  async invokeSigned(_k: Keypair, c: string, fn: string): Promise<any> {
    this.inflight++; this.maxInflight = Math.max(this.maxInflight, this.inflight);
    try {
      await new Promise((r) => setTimeout(r, 15));
      const f = this.failWith.get(c); if (f) throw new Error(f);
      this.calls.push({ t: c, fn }); return { hash: String(this.calls.length).padStart(64, "c"), ledger: 1 };
    } finally { this.inflight--; }
  }
}
const mk = (opts: Partial<ConstructorParameters<typeof KeeperSet>[3]> = {}) => {
  const { db } = freshDb(); // shop #1 = TREASURY
  upsertMerchant(db, { name: "Toko dua", owner_pk: PAYER, treasury_id: T2, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
  const chain = new MChain(); let now = T0; const logs: string[] = [];
  const set = new KeeperSet(db, chain, Keypair.random(), { intervalMs: 1000, log: (m) => logs.push(m), ...opts }, () => now);
  return { db, chain, set, logs, adv: (s: number) => (now += s), setNow: (n: number) => (now = n) };
};
const runs = (db: any) => db.prepare("SELECT * FROM keeper_runs ORDER BY id").all() as any[];

describe("KeeperSet (all active shops, one signer)", () => {
  it("T-KEEP-MULTI-01 every active shop is watched, not only TREASURY_ID; each sweeps its own treasury", async () => {
    const { db, chain, set } = mk();
    chain.preview.set(TREASURY, ["Sweep", 1000n * U]); chain.preview.set(T2, ["Sweep", 1000n * U]);
    const r = await set.tick();
    expect([...r.values()]).toEqual(["sweep", "sweep"]);
    expect(chain.calls.map((c) => c.t).sort()).toEqual([TREASURY, T2].sort());
    expect(runs(db).map((x) => x.merchant_id)).toEqual([1, 2]);
    expect(set.status).toMatchObject({ state: "ok", failures: 0, shops: 2, failing: 0 });
  });

  it("T-KEEP-MULTI-02 a failing shop does not stop the others; it backs off alone; failures are counted per shop", async () => {
    const { db, chain, set, adv } = mk();
    chain.preview.set(TREASURY, ["Sweep", 1000n * U]); chain.preview.set(T2, ["Sweep", 1000n * U]);
    chain.failWith.set(TREASURY, "rpc boom");
    expect([...(await set.tick()).values()]).toEqual(["error", "sweep"]);          // shop 1 fails, shop 2 still swept
    expect(chain.calls).toEqual([{ t: T2, fn: "sweep" }]);
    expect(set.status).toMatchObject({ state: "ok", failures: 1, failing: 1 });
    expect([...(await set.tick()).values()]).toEqual(["skipped-backoff", "sweep"]); // shop 1 in backoff (no new attempt); shop 2 keeps going
    expect(chain.calls.filter((c) => c.t === TREASURY)).toHaveLength(0);
    adv(31); chain.failWith.delete(TREASURY);
    expect([...(await set.tick()).values()]).toEqual(["sweep", "sweep"]);          // recovered after the backoff window
    expect(set.status).toMatchObject({ failures: 0, failing: 0 });
    expect(runs(db).filter((x) => x.ok === 0 && x.merchant_id === 1)).toHaveLength(1);
    expect(runs(db).filter((x) => x.ok === 0 && x.merchant_id === 2)).toHaveLength(0);
  });

  it("T-KEEP-MULTI-02b an RPC error reading one shop's preview is isolated too", async () => {
    const { chain, set } = mk();
    chain.preview.set(TREASURY, ["THROW"]); chain.preview.set(T2, ["Sweep", 1000n * U]);
    expect([...(await set.tick()).values()]).toEqual(["error", "sweep"]);
  });

  it("T-KEEP-MULTI-03 a shop created while the backend runs is watched on the next pass (no restart); a retired shop stops", async () => {
    const { db, chain, set } = mk();
    await set.tick(); expect(set.status.shops).toBe(2);
    upsertMerchant(db, { name: "Toko tiga", owner_pk: OWNER + "x", treasury_id: T3, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
    chain.preview.set(T3, ["Sweep", 1000n * U]);
    await set.tick(); expect(set.status.shops).toBe(3); expect(chain.calls).toEqual([{ t: T3, fn: "sweep" }]);
    // owner of shop 2 creates a new treasury -> shop 2 retired (1 wallet = 1 shop)
    const T4 = "CCY3W4BTI4C625LIY7YNLXLLEBDOEWDMYDFIDF4CY2HVR3XVWCJZXCB3";
    upsertMerchant(db, { name: "Toko dua v2", owner_pk: PAYER, treasury_id: T4, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
    chain.reads.length = 0; await set.tick();
    expect(set.status.shops).toBe(3); expect(chain.reads).not.toContain(T2); expect(chain.reads).toContain(T4);
  });

  it("T-KEEP-MULTI-04 txs are serialized: never two keeper txs in flight (one account = one sequence), even with overlapping tick() calls", async () => {
    const { chain, set } = mk();
    upsertMerchant(freshDbOf(set), { name: "x", owner_pk: "G3", treasury_id: T3, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
    for (const t of [TREASURY, T2, T3]) chain.preview.set(t, ["Sweep", 1000n * U]);
    const [a, b] = await Promise.all([set.tick(), set.tick()]);
    expect(chain.maxInflight).toBe(1);
    expect(chain.calls).toHaveLength(3);                 // second overlapping call did nothing
    expect(a.size + b.size).toBe(3);
  });

  it("T-KEEP-MULTI-05 backoff is per shop and capped; logs stay short (a failing shop is logged once, not every pass)", async () => {
    const { chain, set, logs, adv } = mk();
    chain.preview.set(TREASURY, ["Sweep", 1000n * U]); chain.failWith.set(TREASURY, "boom");
    for (let i = 0; i < 5; i++) { await set.tick(); adv(31 * 2 ** i); }   // 5 failed attempts within 10 min -> 1 log line
    expect(logs.filter((l) => /shop #1: failed/.test(l))).toHaveLength(1);
    chain.failWith.delete(TREASURY); adv(601); await set.tick();
    expect(logs.filter((l) => /shop #1: recovered/.test(l))).toHaveLength(1);
  });

  it("T-KEEP-MULTI-06 low XLM -> warning in log + aggregate flag, no crash; lookup failure keeps running", async () => {
    let bal: bigint | null = 5n * U; let boom = false;
    const { set, logs, adv } = mk({ xlmBalance: async () => { if (boom) throw new Error("horizon down"); return bal; } });
    await set.tick(); expect(set.status.low_xlm).toBe(true); expect(logs.filter((l) => /WARNING.*5\.00 XLM/.test(l))).toHaveLength(1);
    adv(601); await set.tick(); expect(logs.filter((l) => /WARNING/.test(l))).toHaveLength(1); // not repeated
    bal = 100n * U; adv(601); await set.tick(); expect(set.status.low_xlm).toBe(false);
    boom = true; adv(601); await set.tick(); expect(set.status.low_xlm).toBe(false);          // failure: last known value, no throw
  });

  it("horizonXlmBalance parses stroops exactly, 404 = 0, error = null", async () => {
    const f = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await horizonXlmBalance("https://h", "G", f(200, { balances: [{ asset_type: "credit_alphanum4", balance: "9" }, { asset_type: "native", balance: "19.9999999" }] }))).toBe(199_999_999n);
    expect(await horizonXlmBalance("https://h", "G", f(404, {}))).toBe(0n);
    expect(await horizonXlmBalance("https://h", "G", f(500, {}))).toBeNull();
  });

  it("single shop: aggregate status equals that shop's Keeper status; /health adds aggregate numbers only", async () => {
    const { db } = freshDb(); const chain = new MChain(); let now = T0;
    chain.preview.set(TREASURY, ["Sweep", 1n]); chain.failWith.set(TREASURY, "x");
    const set = new KeeperSet(db, chain, Keypair.random(), { intervalMs: 1000, log: () => {} }, () => now);
    for (let i = 0; i < 5; i++) { await set.tick(); now += 700; }
    expect(set.status).toMatchObject({ state: "degraded", failures: 5, shops: 1, failing: 1, low_xlm: false });
    const app = await buildApp({ db, cfg: testCfg(), chain: new FakeChain(), now: () => T0, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 1, lag_ledgers: 0 }), keeperStatus: () => set.status });
    const h = (await app.inject({ method: "GET", url: "/health" })).json();
    expect(h).toMatchObject({ keeper_state: "degraded", keeper_shops: 1, keeper_failing: 1, keeper_low_xlm: false, last_keeper_run: { decision: "error", ok: false } });
    expect(JSON.stringify(h)).not.toContain(TREASURY);                              // no per-shop data on the public endpoint
  });
});
// helper: reach the db the KeeperSet was built with (tests only)
function freshDbOf(set: KeeperSet) { return (set as unknown as { db: Parameters<typeof upsertMerchant>[0] }).db; }

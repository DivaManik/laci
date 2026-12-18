import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { presetParams } from "@laci/shared";
import { Keeper } from "./loop.js";
import { freshDb, TREASURY, U, T0 } from "../testkit.js";
import type { Chain } from "../chain.js";
import { buildApp } from "../api/routes.js";
import { FakeChain, testCfg } from "../testkit.js";

const params = presetParams("balanced", 500n * U);
class KChain implements Chain {
  preview: unknown[] = ["None"]; op = 500n * U; vault = 0n; calls: string[] = []; failWith: string | null = null; delayMs = 0;
  async read(_c: string, fn: string): Promise<any> {
    if (fn === "preview") return this.preview;
    if (fn === "balances") return { op: this.op, vault_shares: 0n, vault_value: this.vault, total: this.op + this.vault };
    if (fn === "config") return { params };
    throw new Error("unexpected read " + fn);
  }
  async buildUnsigned(): Promise<string> { throw new Error("n/a"); }
  async submitSigned(): Promise<any> { throw new Error("n/a"); }
  async invokeSigned(_k: Keypair, _c: string, fn: string): Promise<any> {
    this.calls.push(fn);
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.failWith) throw new Error(this.failWith);
    return { hash: "ab".repeat(32), ledger: 1 };
  }
}
const mk = (over: Partial<ConstructorParameters<typeof Keeper>[3]> = {}) => {
  const { db } = freshDb(); const chain = new KChain(); let now = T0;
  const keeper = new Keeper(db, chain, Keypair.random(), { treasury: TREASURY, intervalMs: 1000, ...over }, () => now);
  return { db, chain, keeper, setNow: (n: number) => (now = n), adv: (s: number) => (now += s) };
};
const runs = (db: any) => db.prepare("SELECT * FROM keeper_runs ORDER BY id").all() as any[];

describe("keeper", () => {
  it("T-KEEP-01 preview None -> no tx; logs 'none' at most once per 10 min", async () => {
    const { db, chain, keeper, adv } = mk();
    for (let i = 0; i < 5; i++) { expect(await keeper.tick()).toBe("none"); adv(30); }
    expect(chain.calls).toEqual([]); expect(runs(db)).toHaveLength(1);
    expect(runs(db)[0].reason).toBe("Saldo 500.00 USDC dalam rentang aman (250.00–750.00). Tidak ada aksi.");
    adv(600); await keeper.tick(); expect(runs(db)).toHaveLength(2);
    expect(keeper.status).toEqual({ state: "ok", failures: 0 });
  });
  it("T-KEEP-02 preview Sweep -> exactly 1 tx, keeper_runs ok with template reason", async () => {
    const { db, chain, keeper } = mk(); chain.op = 1500n * U; chain.preview = ["Sweep", 1000n * U];
    expect(await keeper.tick()).toBe("sweep");
    expect(chain.calls).toEqual(["sweep"]);
    const r = runs(db); expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ decision: "sweep", ok: 1, amount: (1000n * U).toString(), tx_hash: "ab".repeat(32) });
    expect(r[0].reason).toBe("Saldo operasional 1500.00 USDC > batas sweep 750.00. Menyimpan 1000.00 USDC ke vault agar saldo kembali ke target 500.00.");
  });
  it("refill uses refill template incl. vault value", async () => {
    const { db, chain, keeper } = mk(); chain.op = 50n * U; chain.vault = 1000n * U; chain.preview = ["Refill", 450n * U];
    expect(await keeper.tick()).toBe("refill"); expect(chain.calls).toEqual(["refill"]);
    expect(runs(db)[0].reason).toBe("Saldo operasional 50.00 USDC < batas refill 250.00. Menarik 450.00 USDC dari vault (nilai vault 1000.00).");
  });
  it("T-KEEP-03 two simultaneous ticks -> only one tx in flight", async () => {
    const { chain, keeper } = mk(); chain.op = 1500n * U; chain.preview = ["Sweep", 1000n * U]; chain.delayMs = 50;
    const [a, b] = await Promise.all([keeper.tick(), keeper.tick()]);
    expect([a, b].sort()).toEqual(["skipped-inflight", "sweep"]); expect(chain.calls).toEqual(["sweep"]);
  });
  it("T-KEEP-04 failures -> exponential backoff, failures++, degraded after 5, recovers on success", async () => {
    const { db, chain, keeper, adv } = mk(); chain.op = 1500n * U; chain.preview = ["Sweep", 1000n * U]; chain.failWith = "rpc boom";
    const waits = [30, 60, 120, 240, 480];
    for (let i = 0; i < 5; i++) {
      expect(await keeper.tick()).toBe("error"); expect(keeper.failures).toBe(i + 1);
      expect(await keeper.tick()).toBe("skipped-backoff");           // inside backoff window: no new tx attempt
      adv(waits[i]);
    }
    expect(keeper.state).toBe("degraded"); expect(chain.calls).toHaveLength(5);
    expect(runs(db).filter((r) => r.ok === 0)).toHaveLength(5);
    chain.failWith = null; expect(await keeper.tick()).toBe("sweep");
    expect(keeper.status).toEqual({ state: "ok", failures: 0 });
  });
  it("backoff is capped at 10 minutes", async () => {
    const { chain, keeper, adv } = mk(); chain.preview = ["Sweep", 1n]; chain.failWith = "x";
    for (let i = 0; i < 8; i++) { await keeper.tick(); adv(601); }
    expect(await keeper.tick()).toBe("error"); expect(await keeper.tick()).toBe("skipped-backoff"); adv(600); expect(await keeper.tick()).toBe("error");
  });
  it("contract says NothingToDo/Paused (race) -> not counted as a failure", async () => {
    const { chain, keeper } = mk(); chain.preview = ["Sweep", 1000n * U]; chain.failWith = "HostError: Error(Contract, #4)";
    expect(await keeper.tick()).toBe("skipped-onchain"); expect(keeper.failures).toBe(0);
    chain.failWith = "HostError: Error(Contract, #3)"; expect(await keeper.tick()).toBe("skipped-onchain");
  });
  it("/health shows degraded keeper after 5 failures", async () => {
    const { db, chain, keeper, adv } = mk(); chain.preview = ["Sweep", 1n]; chain.failWith = "x";
    for (let i = 0; i < 5; i++) { await keeper.tick(); adv(700); }
    const app = await buildApp({ db, cfg: testCfg(), chain: new FakeChain(), now: () => T0, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 1, lag_ledgers: 0 }), keeperStatus: () => keeper.status });
    const h = (await app.inject({ method: "GET", url: "/health" })).json();
    expect(h.keeper_state).toBe("degraded"); expect(h.last_keeper_run).toMatchObject({ decision: "error", ok: false });
  });
});

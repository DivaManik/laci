import { describe, expect, it } from "vitest";
import { Address, Keypair, Transaction, nativeToScVal, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { buildApp } from "./routes.js";
import { COOKIE, signSession } from "./session.js";
import { StateRefresher } from "../indexer/state.js";
import { ingestEvents } from "../indexer/ingest.js";
import { openDb } from "../db/migrate.js";
import { upsertMerchant } from "../db/repo.js";
import { FakeChain, OTHER, TREASURY, USDC, U, T0, testCfg, treasuryEvent } from "../testkit.js";

const ORIGIN = "http://localhost:3000";
const PASS = "Test SDF Network ; September 2015";
const bal = (shares: bigint, value: bigint, op = 500n * U) => ({ op, vault_shares: shares, vault_value: value, total: op + value });

async function setup() {
  const db = openDb(":memory:"); const chain = new FakeChain(); const now = T0;
  const ownerA = Keypair.random(), ownerB = Keypair.random(), nobody = Keypair.random();
  upsertMerchant(db, { name: "Shop A", owner_pk: ownerA.publicKey(), treasury_id: TREASURY, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
  upsertMerchant(db, { name: "Shop B", owner_pk: ownerB.publicKey(), treasury_id: OTHER, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
  chain.reads.balances = bal(4500n * U, 4500n * U);
  chain.reads.config = { owner: ownerA.publicKey(), usdc: USDC, vault: OTHER, params: { target_op: 500n * U, refill_below: 250n * U, sweep_above: 750n * U, min_action: 10n * U, max_in_vault: 0n }, paused: false };
  chain.reads.preview = ["None"];
  const cfg = testCfg();
  const state = new StateRefresher(db, chain, () => now);
  const app = await buildApp({ db, cfg, chain, now: () => now, state, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 5, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) });
  const as = (kp: Keypair) => ({ cookie: `${COOKIE}=${signSession(cfg.SESSION_SECRET, kp.publicKey(), now, 3600)}`, origin: ORIGIN });
  const call = (kp: Keypair | null) => app.inject({ method: "POST", url: "/treasury/vault-withdraw", headers: kp ? as(kp) : {}, payload: {} });
  return { app, db, chain, ownerA, ownerB, nobody, as, call };
}
const decode = (x: string) => {
  const tx = new Transaction(x, PASS); const inv = (tx.operations[0] as any).func.invokeContract;
  return { source: tx.source, signatures: tx.signatures.length, contract: Address.fromScAddress(inv.contractAddress).toString(), fn: String(inv.functionName), args: inv.args.map((a: xdr.ScVal) => scValToNative(a)) };
};

describe("T-VAULT-01..05 POST /treasury/vault-withdraw (owner exit from the vault)", () => {
  it("T-VAULT-01 returns an UNSIGNED vault_withdraw_all() tx for the session shop's treasury, sourced by the session wallet", async () => {
    const { call, ownerA, ownerB } = await setup();
    const a = await call(ownerA);
    expect(a.statusCode).toBe(200); expect(a.json().vault_value).toBe((4500n * U).toString());
    expect(decode(a.json().xdr)).toEqual({ source: ownerA.publicKey(), signatures: 0, contract: TREASURY, fn: "vault_withdraw_all", args: [] });
    const b = await call(ownerB); // another wallet gets ITS treasury, never shop A's
    expect(decode(b.json().xdr)).toEqual({ source: ownerB.publicKey(), signatures: 0, contract: OTHER, fn: "vault_withdraw_all", args: [] });
  });
  it("T-VAULT-02 only a wallet session with a shop: no session 401, wallet without shop 403, foreign origin 403", async () => {
    const { app, call, nobody, ownerA, as } = await setup();
    expect((await call(null)).statusCode).toBe(401);
    const n = await call(nobody); expect(n.statusCode).toBe(403); expect(n.json().error).toBe("no_shop");
    const evil = await app.inject({ method: "POST", url: "/treasury/vault-withdraw", headers: { ...as(ownerA), origin: "https://evil.example" }, payload: {} });
    expect(evil.statusCode).toBe(403);
  });
  it("T-VAULT-03 empty vault (0 shares) -> 409 vault_empty with a clear message, no XDR", async () => {
    const { call, chain, ownerA } = await setup();
    chain.reads.balances = bal(0n, 0n);
    const r = await call(ownerA);
    expect(r.statusCode).toBe(409); expect(r.json()).toEqual({ error: "vault_empty", detail: "There is nothing in the vault to withdraw." });
  });
  it("T-VAULT-03b the check reads the chain, not a stale cache: cache says empty, chain has funds -> 200", async () => {
    const { call, chain, ownerA, app, as } = await setup();
    chain.reads.balances = bal(0n, 0n); expect((await call(ownerA)).statusCode).toBe(409);
    chain.reads.balances = bal(10n * U, 11n * U);
    const r = await call(ownerA); expect(r.statusCode).toBe(200); expect(r.json().vault_value).toBe((11n * U).toString());
    expect((await app.inject({ method: "GET", url: "/treasury", headers: as(ownerA) })).json().balances.vault_value).toBe((11n * U).toString()); // the cache was refreshed too
  });
  it("T-VAULT-04 chain unreadable -> the simulation decides: a failing simulation is 422, never a 500", async () => {
    const { call, chain, ownerA } = await setup();
    chain.failReads = true;
    expect((await call(ownerA)).statusCode).toBe(200);
    (chain as any).buildUnsigned = async () => { throw new Error("HostError: Error(Contract, #7)"); };
    const r = await call(ownerA); expect(r.statusCode).toBe(422); expect(r.json().error).toBe("simulation_failed");
  });
  it("T-VAULT-05 after /tx/submit the cached state is re-read (vault 0, cash up) and the indexed exit event shows in the history", async () => {
    const { app, db, chain, ownerA, as } = await setup();
    const get = async () => (await app.inject({ method: "GET", url: "/treasury", headers: as(ownerA) })).json();
    expect((await get()).balances.vault_value).toBe((4500n * U).toString());
    chain.reads.balances = bal(0n, 0n, 5000n * U); // what the chain holds once the tx landed
    const sub = await app.inject({ method: "POST", url: "/tx/submit", headers: as(ownerA), payload: { xdr: "x".repeat(20) } });
    expect(sub.statusCode).toBe(200);
    const t = await get();
    expect(t.balances).toEqual({ op: (5000n * U).toString(), vault_shares: "0", vault_value: "0", total: (5000n * U).toString() }); expect(t.cached).toBe(true);
    ingestEvents(db, [treasuryEvent({ ledger: 20, kind: "exit", topic1: 3n, data: [["amount", nativeToScVal(4500n * U, { type: "i128" })], ["shares_burned", nativeToScVal(4500n * U, { type: "i128" })]] })], { usdc: USDC, treasury: TREASURY }, T0 + 30);
    const act = (await app.inject({ method: "GET", url: "/activity", headers: as(ownerA) })).json();
    expect(act.items).toHaveLength(1); expect(act.items[0]).toMatchObject({ source: "treasury", detail: "exit", amount: (4500n * U).toString(), ledger: 20 });
  });
});

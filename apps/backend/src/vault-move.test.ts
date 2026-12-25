// T-MOVE-01..14: moving a shop to another DeFindex vault (spec 8.8.3) against a small fake world (treasuries, registry, wallet balances).
// The real testnet proof is scripts/e2e-vault-move.ts (docs/vault-integration-2026-12-21.md).
import { describe, expect, it } from "vitest";
import { Address, Keypair, StrKey, Transaction, nativeToScVal, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { predictContractId, treasurySalt, type Params } from "@laci/shared";
import { VaultMover, MoveError, sponsorRelease } from "./vault-move.js";
import { CreateError, TreasuryCreator } from "./sponsor/create.js";
import type { AccountInfo, CreateNet, DeployResult, OnChainTreasury, UsdcAsset } from "./sponsor/net.js";
import { xlmToStroops } from "./sponsor/net.js";
import { NameChecker, chainRegistryHolder } from "./names.js";
import { buildInvokeTx, type Chain } from "./chain.js";
import { openDb } from "./db/migrate.js";
import * as repo from "./db/repo.js";
import { buildApp } from "./api/routes.js";
import { COOKIE, signSession } from "./api/session.js";
import { ingestEvents } from "./indexer/ingest.js";
import { KeeperSet } from "./keeper/set.js";
import { T0, U, USDC, testCfg, transferEvent, treasuryEvent } from "./testkit.js";

const PASS = "Test SDF Network ; September 2015";
const ctr = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const OLD_VAULT = ctr(11), NEW_VAULT = ctr(12), OLD_T = ctr(13), REGISTRY = ctr(14);
const SPONSOR = Keypair.random();
const USDC_ASSET: UsdcAsset = { code: "USDC", issuer: Keypair.random().publicKey() };
const OLD_TREASURY_NAME = "Warung Sari";

interface T { owner: string; name: string; vault: string; op: bigint; shares: bigint; value: bigint; supports: boolean }

class World implements Chain {
  treasuries = new Map<string, T>(); registry = new Map<string, string>(); wallet = new Map<string, bigint>();
  submitted: string[] = []; releases: string[] = []; failReads = false; releaseFails = 0; deployFails = 0; readLog: string[] = [];
  async read(contract: string, fn: string, args: xdr.ScVal[] = []): Promise<unknown> {
    this.readLog.push(`${contract.slice(0, 4)}.${fn}`);
    if (this.failReads) throw new Error("rpc down");
    if (contract === REGISTRY && fn === "owner_of") return this.registry.get(String(scValToNative(args[0])).toLowerCase()) ?? null;
    if (contract === USDC && fn === "balance") return this.wallet.get(String(scValToNative(args[0]))) ?? 0n;
    const t = this.treasuries.get(contract); if (!t) throw new Error(`simulate: unknown contract ${contract}`);
    if (fn === "balances") return { op: t.op, vault_shares: t.shares, vault_value: t.value, total: t.op + t.value };
    if (fn === "config") return { owner: t.owner, usdc: USDC, vault: t.vault, params: {}, paused: false };
    if (fn === "name") return t.name;
    if (fn === "set_vault") { if (t.supports) throw new Error("simulate: HostError: Error(Contract, #4)"); throw new Error("simulate: HostError: Error(WasmVm, MissingValue) trying to invoke non-existent contract function"); }
    throw new Error("unexpected read " + fn);
  }
  async buildUnsigned(source: string, contract: string, fn: string, args: xdr.ScVal[]) { return buildInvokeTx(source, "100", contract, fn, args, PASS).toXDR(); }
  async submitSigned(x: string) { this.submitted.push(x); return { hash: "f".repeat(64) }; }
  async invokeSigned(): Promise<any> { throw new Error("not used"); }
  /** What the owner's signed transaction does on chain (only the calls the move produces). Throws like the contract would. */
  sign(x: string) {
    const tx = new Transaction(x, PASS); const inv = (tx.operations[0] as any).func.invokeContract;
    const c = Address.fromScAddress(inv.contractAddress).toString(), fn = String(inv.functionName), a = inv.args.map((v: xdr.ScVal) => scValToNative(v));
    if (c === USDC && fn === "transfer") { // [from, to, amount]
      if ((this.wallet.get(a[0]) ?? 0n) < a[2]) throw new Error("insufficient balance");
      this.wallet.set(a[0], (this.wallet.get(a[0]) ?? 0n) - a[2]); this.treasuries.get(a[1])!.op += a[2]; return { fn, a, source: tx.source };
    }
    const t = this.treasuries.get(c)!;
    if (tx.source !== t.owner) throw new Error("not the owner");
    if (fn === "vault_withdraw_all") { if (t.shares <= 0n) throw new Error("NothingToDo"); t.op += t.value; t.value = 0n; t.shares = 0n; }
    else if (fn === "withdraw") { if (t.op < a[1]) throw new Error("insufficient"); t.op -= a[1]; this.wallet.set(a[0], (this.wallet.get(a[0]) ?? 0n) + a[1]); }
    else if (fn === "set_vault") { if (t.shares > 0n) throw new Error("VaultNotEmpty"); t.vault = a[0]; }
    else throw new Error("unexpected call " + fn);
    return { fn, a, source: tx.source };
  }
}

class FakeNet implements CreateNet {
  sponsorAddress = SPONSOR.publicKey(); balance = xlmToStroops("1000"); deploys: { owner: string; generation: number; vault: string; name: string }[] = [];
  constructor(private w: World) {}
  async sponsorBalance() { return this.balance; }
  async usdcAsset() { return USDC_ASSET; }
  async account(): Promise<AccountInfo | null> { return { xlm: xlmToStroops("5"), hasUsdcTrust: true }; }
  async fundAccount(): Promise<{ hash: string }> { throw new Error("not expected: the wallet already exists"); }
  async trustlineXdr() { return ""; }
  async submitClassic(): Promise<{ hash: string }> { throw new Error("not expected"); }
  predictId(owner: string, generation = 0) { return predictContractId(this.sponsorAddress, treasurySalt(owner, generation), PASS); }
  async treasuryAt(id: string): Promise<OnChainTreasury | null> { const t = this.w.treasuries.get(id); return t && id !== OLD_T && t.owner ? { owner: t.owner, name: t.name, ledger: 900 } : id === OLD_T ? { owner: this.w.treasuries.get(OLD_T)!.owner, name: this.w.treasuries.get(OLD_T)!.name, ledger: 10 } : null; }
  async deploy(a: { owner: string; vault: string; params: Params; name: string; generation?: number }): Promise<DeployResult> {
    if (this.w.deployFails > 0) { this.w.deployFails--; throw new Error("rpc timeout"); }
    const id = this.predictId(a.owner, a.generation ?? 0);
    this.deploys.push({ owner: a.owner, generation: a.generation ?? 0, vault: a.vault, name: a.name });
    if (this.w.registry.has(a.name.toLowerCase())) throw new Error("Error(Contract, #10)");
    this.w.registry.set(a.name.toLowerCase(), id);
    this.w.treasuries.set(id, { owner: a.owner, name: a.name, vault: a.vault, op: 0n, shares: 0n, value: 0n, supports: true });
    return { contractId: id, hash: "d".repeat(64), ledger: 900 };
  }
  async latestLedger() { return 9999; }
  async release(name: string) { if (this.w.releaseFails > 0) { this.w.releaseFails--; throw new Error("rpc timeout on release"); } this.w.releases.push(name); this.w.registry.delete(name.toLowerCase()); return { hash: "e".repeat(64) }; }
}

interface Setup { supports?: boolean; shares?: bigint; value?: bigint; op?: bigint; wallet?: bigint }
function setup(o: Setup = {}) {
  const db = openDb(":memory:"); let now = T0; const w = new World(); const owner = Keypair.random(); const cfg = testCfg({ DEFINDEX_VAULT: NEW_VAULT, REGISTRY_ID: REGISTRY });
  const m = repo.upsertMerchant(db, { name: OLD_TREASURY_NAME, owner_pk: owner.publicKey(), treasury_id: OLD_T, weekly_outflow: "500", preset: "balanced", start_ledger: 1, vault_id: OLD_VAULT, now });
  const value = o.value ?? 400n * U, shares = o.shares ?? value;
  w.treasuries.set(OLD_T, { owner: owner.publicKey(), name: OLD_TREASURY_NAME, vault: OLD_VAULT, op: o.op ?? 100n * U, shares, value, supports: o.supports ?? false });
  w.registry.set(OLD_TREASURY_NAME.toLowerCase(), OLD_T); w.wallet.set(owner.publicKey(), o.wallet ?? 0n);
  const net = new FakeNet(w);
  const names = new NameChecker({ db, holder: chainRegistryHolder(w, REGISTRY) });
  const creator = new TreasuryCreator({ db, cfg, net, now: () => now, names });
  const mover = new VaultMover({ db, cfg, chain: w, now: () => now, creator, releaseName: sponsorRelease(net, cfg) });
  return { db, w, owner, cfg, m, net, creator, mover, advance: () => mover.advance(owner.publicKey()), tick: (s: number) => (now += s), now: () => now };
}
type S = ReturnType<typeof setup>;
/** The web's loop: ask, let the wallet "sign + submit" every xdr that comes back, ask again, until done. Returns every step that needed a signature. */
async function drive(s: S, max = 20) {
  const seen: { step: string; fn: string; a: unknown[] }[] = [];
  for (let i = 0; i < max; i++) {
    const r = await s.advance();
    if (r.status === "done") return { r, seen };
    const c = s.w.sign(r.xdr); seen.push({ step: r.step, fn: c.fn, a: c.a });
  }
  throw new Error("did not finish");
}

describe("T-MOVE-01 which way: none / set_vault / migrate", () => {
  it("same vault = nothing to do; new wasm = set_vault; first wasm = migrate; unknown = no guess", async () => {
    const s = setup({ supports: true });
    s.cfg.DEFINDEX_VAULT = OLD_VAULT;
    expect(await s.mover.info(s.owner.publicKey())).toMatchObject({ mode: "none", needed: false });
    expect(await s.advance()).toMatchObject({ status: "done", mode: "none" });
    s.cfg.DEFINDEX_VAULT = NEW_VAULT;
    expect(await s.mover.info(s.owner.publicKey())).toMatchObject({ mode: "set_vault", needed: true, current_vault: OLD_VAULT, target_vault: NEW_VAULT, can_move: true });
    const old = setup({ supports: false });
    expect(await old.mover.info(old.owner.publicKey())).toMatchObject({ mode: "migrate", needed: true, can_move: true });
    const down = setup({ supports: false }); down.w.treasuries.get(OLD_T)!.vault = OLD_VAULT;
    const origRead = down.w.read.bind(down.w);
    down.w.read = async (c, fn, a) => { if (fn === "set_vault") throw new Error("fetch failed"); return origRead(c, fn, a); };
    await expect(down.advance()).rejects.toMatchObject({ code: "support_unknown", status: 503 });
  });
  it("the answer 'no' is cached for a while, 'yes' for good (no simulation per page view)", async () => {
    const s = setup({ supports: false }); await s.mover.info(s.owner.publicKey()); await s.mover.info(s.owner.publicKey());
    expect(s.w.readLog.filter((x) => x.endsWith(".set_vault")).length).toBe(1);
    s.tick(301); await s.mover.info(s.owner.publicKey());
    expect(s.w.readLog.filter((x) => x.endsWith(".set_vault")).length).toBe(2);
  });
  it("a wallet without a shop and no move gets nothing; the sponsor missing makes migrate not available", async () => {
    const s = setup({ supports: false });
    expect(await s.mover.info(Keypair.random().publicKey())).toBeNull();
    const m2 = new VaultMover({ db: s.db, cfg: s.cfg, chain: s.w, now: s.now, creator: s.creator, releaseName: null });
    expect(await m2.info(s.owner.publicKey())).toMatchObject({ mode: "migrate", can_move: false });
    await expect(m2.advance(s.owner.publicKey())).rejects.toMatchObject({ code: "sponsor_disabled" });
  });
});

describe("T-MOVE-02..04 set_vault (new wasm): same treasury, other vault", () => {
  it("T-MOVE-02 shares in the old vault -> owner signs vault_withdraw_all, then set_vault(target); DB vault_id follows; the hold ends", async () => {
    const s = setup({ supports: true });
    const { r, seen } = await drive(s);
    expect(seen.map((x) => x.fn)).toEqual(["vault_withdraw_all", "set_vault"]);
    expect(seen[1].a).toEqual([NEW_VAULT]);
    expect(r).toMatchObject({ status: "done", mode: "set_vault" });
    expect(s.w.treasuries.get(OLD_T)!).toMatchObject({ vault: NEW_VAULT, shares: 0n, op: 500n * U });
    expect(repo.getMerchantByTreasury(s.db, OLD_T)!.vault_id).toBe(NEW_VAULT);
    expect(repo.isMoveHeld(s.db, s.m.id, s.now())).toBe(false);
    expect(repo.getActiveMerchantByOwner(s.db, s.owner.publicKey())!.treasury_id).toBe(OLD_T); // same shop, same address
  });
  it("T-MOVE-03 nothing in the vault -> straight to set_vault, unsigned and sourced by the owner; after it, done", async () => {
    const s = setup({ supports: true, shares: 0n, value: 0n });
    const r1 = await s.advance(); if (r1.status !== "needs_signature") throw new Error("expected a signature");
    expect(r1.step).toBe("set_vault");
    const tx = new Transaction(r1.xdr, PASS); expect(tx.source).toBe(s.owner.publicKey()); expect(tx.signatures.length).toBe(0);
    s.w.sign(r1.xdr);
    expect(await s.advance()).toMatchObject({ status: "done" });
  });
  it("T-MOVE-04 while the move is open the keeper leaves the shop alone, and only for 30 minutes", async () => {
    const s = setup({ supports: true });
    await s.advance(); // exit presented
    expect(repo.isMoveHeld(s.db, s.m.id, s.now())).toBe(true);
    expect(repo.isMoveHeld(s.db, s.m.id, s.now() + repo.MOVE_HOLD_SEC + 5)).toBe(false);
    class Spy { ticks = 0 }
    const spy = new Spy();
    const keeperSet = new KeeperSet(s.db, s.w, Keypair.random(), { intervalMs: 1000, minXlm: 0, xlmBalance: async () => 1000n }, s.now);
    (keeperSet as any).sync = () => new Map([[s.m.id, { tick: async () => { spy.ticks++; return "none"; }, state: "ok", failures: 0 }]]);
    (keeperSet as any).checkXlm = async () => undefined;
    await keeperSet.tick(); expect(spy.ticks).toBe(0);
    s.tick(repo.MOVE_HOLD_SEC + 10); await keeperSet.tick(); expect(spy.ticks).toBe(1);
  });
});

describe("T-MOVE-05..09 migrate (first wasm): exit -> empty -> release -> create -> fund", () => {
  it("T-MOVE-05 happy path: every owner step is unsigned+owner-sourced, the name is freed only when the old treasury is empty, the new treasury lands on the target vault with the next generation, the money arrives", async () => {
    const s = setup({ supports: false, value: 400n * U, op: 100n * U, wallet: 7n * U });
    const inv = repo.createInvoice(s.db, { merchant: s.m, amount_due: 50n * U, now: T0, due_hours: 48, startId: 1001 });
    const { r, seen } = await drive(s);
    expect(seen.map((x) => x.step)).toEqual(["exit", "empty", "fund"]);
    expect(seen[1]).toMatchObject({ fn: "withdraw", a: [s.owner.publicKey(), 500n * U, BigInt(repo.getOpenMigration(s.db, s.m.id)?.id ?? 1)] }); // everything in the treasury goes to the wallet, reference = migration id
    expect(s.w.releases).toEqual([OLD_TREASURY_NAME]); expect(s.w.treasuries.get(OLD_T)!).toMatchObject({ op: 0n, value: 0n, shares: 0n });
    expect(s.net.deploys).toEqual([{ owner: s.owner.publicKey(), generation: 1, vault: NEW_VAULT, name: OLD_TREASURY_NAME }]);
    if (r.status !== "done") throw new Error("not done");
    const nt = r.new_treasury!; expect(nt).not.toBe(OLD_T); expect(s.w.treasuries.get(nt)!.op).toBe(500n * U);
    expect(s.w.wallet.get(s.owner.publicKey())).toBe(7n * U); // the wallet's own USDC is untouched: only the 500 that came out went back in
    const old = repo.getMerchantByTreasury(s.db, OLD_T)!; expect(old.retired_at).not.toBeNull();
    const fresh = repo.getActiveMerchantByOwner(s.db, s.owner.publicKey())!; expect(fresh).toMatchObject({ treasury_id: nt, name: OLD_TREASURY_NAME, preset: "balanced", weekly_outflow: "500", vault_id: NEW_VAULT });
    expect(repo.getInvoice(s.db, inv.id)!.status).toBe("expired"); expect((s.db.prepare("SELECT COUNT(*) c FROM invoices").get() as any).c).toBe(1); // history stays
    expect(repo.getOpenMigrationByOwner(s.db, s.owner.publicKey())).toBeUndefined();
    expect(JSON.parse(repo.getMigration(s.db, 1)!.txs_json)).toMatchObject({ release: "e".repeat(64), deploy: "d".repeat(64) });
  });
  it("T-MOVE-06 nothing in the old treasury: no signature at all except none; shop is rebuilt and done", async () => {
    const s = setup({ supports: false, value: 0n, shares: 0n, op: 0n });
    const { r, seen } = await drive(s); expect(seen).toEqual([]); expect(r).toMatchObject({ status: "done", mode: "migrate" });
    expect(repo.getActiveMerchantByOwner(s.db, s.owner.publicKey())!.treasury_id).not.toBe(OLD_T);
  });
  it("T-MOVE-07 resume after a failure at EVERY step: the next call continues from the chain, nothing is done twice", async () => {
    // release fails once
    const a = setup({ supports: false }); a.w.releaseFails = 1;
    let r = await a.advance(); a.w.sign((r as any).xdr); r = await a.advance(); a.w.sign((r as any).xdr);
    await expect(a.advance()).rejects.toThrow(/rpc timeout on release/);
    expect(repo.getOpenMigrationByOwner(a.db, a.owner.publicKey())).toMatchObject({ step: "release" }); expect(repo.getOpenMigrationByOwner(a.db, a.owner.publicKey())!.error).toMatch(/release/);
    expect(a.w.treasuries.get(OLD_T)!.op).toBe(0n); // money is already in the wallet, nothing lost
    const d1 = await drive(a); expect(d1.r.status).toBe("done"); expect(a.w.releases.length).toBe(1);
    // deploy fails once (the name is already free, the old shop already retired)
    const b = setup({ supports: false }); b.w.deployFails = 1;
    r = await b.advance(); b.w.sign((r as any).xdr); r = await b.advance(); b.w.sign((r as any).xdr);
    await expect(b.advance()).rejects.toThrow();
    expect(repo.getOpenMigrationByOwner(b.db, b.owner.publicKey())).toMatchObject({ step: "create" });
    expect(repo.getActiveMerchantByOwner(b.db, b.owner.publicKey())).toBeUndefined(); expect(b.w.releases.length).toBe(1);
    const d2 = await drive(b); expect(d2.r.status).toBe("done"); expect(b.w.releases.length).toBe(1); expect(b.net.deploys.length).toBe(1);
    // the owner never signs the fund transfer: the same xdr comes back, then it completes
    const c = setup({ supports: false });
    for (let i = 0; i < 2; i++) { r = await c.advance(); c.w.sign((r as any).xdr); }
    const f1 = await c.advance(); const f2 = await c.advance();
    expect(f1).toMatchObject({ status: "needs_signature", step: "fund" }); expect(f2).toMatchObject({ status: "needs_signature", step: "fund", amount: (500n * U).toString() });
    expect(await c.advance().then((x) => (x as any).step)).toBe("fund");
    c.w.sign((f2 as any).xdr); expect(await c.advance()).toMatchObject({ status: "done" });
    // a second POST after done = done again, no new move starts
    expect(await c.advance()).toMatchObject({ status: "done", mode: "none" });
  });
  it("T-MOVE-08 the name is never freed while the old treasury holds money (a sweep into the vault, or a late payment, sends the move back)", async () => {
    const s = setup({ supports: false });
    let r = await s.advance(); s.w.sign((r as any).xdr);   // exit
    r = await s.advance();                                  // empty presented, owner has NOT signed yet
    const t = s.w.treasuries.get(OLD_T)!;
    t.op = 0n; // pretend the withdraw landed...
    s.w.wallet.set(s.owner.publicKey(), 500n * U);
    t.op = 25n * U; // ...and a late payment arrived afterwards
    r = await s.advance();
    expect(r).toMatchObject({ status: "needs_signature", step: "empty", amount: (25n * U).toString() });
    expect(s.w.releases).toEqual([]); expect(s.w.registry.get(OLD_TREASURY_NAME.toLowerCase())).toBe(OLD_T);
    // keeper-style sweep puts it back into the vault mid-move: exit is asked for again
    t.op = 0n; t.shares = 20n * U; t.value = 20n * U;
    expect(await s.advance()).toMatchObject({ status: "needs_signature", step: "exit" });
    expect(s.w.releases).toEqual([]);
  });
  it("T-MOVE-09 a name held by ANOTHER treasury is never released; a wallet short of USDC is told, not half-moved", async () => {
    const s = setup({ supports: false, value: 0n, shares: 0n, op: 0n }); s.w.registry.set(OLD_TREASURY_NAME.toLowerCase(), ctr(99));
    await expect(s.advance()).rejects.toMatchObject({ code: "name_holder_mismatch", status: 409 }); expect(s.w.releases).toEqual([]);
    const p = setup({ supports: false });
    let r = await p.advance(); p.w.sign((r as any).xdr); r = await p.advance(); p.w.sign((r as any).xdr);
    p.w.wallet.set(p.owner.publicKey(), 10n * U); // the owner spent most of it in between
    await expect(p.advance()).rejects.toMatchObject({ code: "wallet_balance_low", status: 409 });
    expect(repo.getOpenMigrationByOwner(p.db, p.owner.publicKey())).toMatchObject({ step: "fund" });
  });
  it("T-MOVE-10 the withdraw amount is counted once even if the owner is asked twice, and a half-done move blocks creating another shop with the same wallet", async () => {
    const s = setup({ supports: false, shares: 0n, value: 0n });
    const a = await s.advance(); const b = await s.advance();
    expect(a).toMatchObject({ step: "empty", amount: (100n * U).toString() }); expect(b).toMatchObject({ step: "empty" });
    expect(repo.getMigration(s.db, 1)!.amount).toBeNull(); expect(repo.getMigration(s.db, 1)!.pending).toBe((100n * U).toString());
    s.w.sign((b as any).xdr);
    const c = await s.advance(); expect(c).toMatchObject({ step: "fund", amount: (100n * U).toString() });
    expect((s.db.prepare("SELECT COUNT(*) c FROM vault_migrations").get() as any).c).toBe(1);
    await expect(s.creator.run(s.owner.publicKey(), { name: "Another" })).rejects.toMatchObject({ code: "move_in_progress", status: 409 });
  });
  it("T-MOVE-11 a second migration of the same wallet gets the next generation (new address again)", async () => {
    const s = setup({ supports: false, shares: 0n, value: 0n, op: 0n });
    const first = await drive(s); const n1 = (first.r as any).new_treasury as string;
    s.w.treasuries.get(n1)!.supports = false; s.w.treasuries.get(n1)!.vault = OLD_VAULT; // pretend that one is on an old vault again
    const m1 = repo.getActiveMerchantByOwner(s.db, s.owner.publicKey())!; repo.setMerchantVault(s.db, m1.id, OLD_VAULT);
    const second = await drive(s); expect((second.r as any).new_treasury).not.toBe(n1);
    expect(s.net.deploys.map((d) => d.generation)).toEqual([1, 2]);
  });
});

describe("T-MOVE-15 a restored shop is the ACTIVE treasury, and it is not offered a move when it already sits on the target vault", () => {
  it("OLD (first wasm, name held by NEW) + NEW (set_vault wasm, target vault): restore picks NEW; info/advance say none; no migration row, no release, no deploy", async () => {
    const s = setup({ supports: false }); const kp = Keypair.random(); const owner = kp.publicKey(); const NAME = "Toko Baja Ringan";
    const oldId = s.net.predictId(owner, 0), newId = s.net.predictId(owner, 1);
    s.w.treasuries.set(oldId, { owner, name: NAME, vault: OLD_VAULT, op: 0n, shares: 0n, value: 0n, supports: false });
    s.w.treasuries.set(newId, { owner, name: NAME, vault: NEW_VAULT, op: 5n * U, shares: 0n, value: 0n, supports: true });
    s.w.registry.set(NAME.toLowerCase(), newId);
    const r = (await s.creator.run(owner, { name: "anything" })) as any;
    expect(r.merchant.treasury_id).toBe(newId);
    expect(await s.mover.info(owner)).toMatchObject({ mode: "none", needed: false, can_move: false, current_vault: NEW_VAULT, target_vault: NEW_VAULT, migration: null });
    expect(await s.mover.advance(owner)).toMatchObject({ status: "done", mode: "none" });
    expect(repo.countMigrationsByOwner(s.db, owner)).toBe(0); expect(s.w.releases).toEqual([]); expect(s.net.deploys).toEqual([]);
    expect(repo.getMerchantByTreasury(s.db, oldId)).toBeUndefined();
    expect(repo.getActiveMerchantByOwner(s.db, owner)!.vault_id).toBe(NEW_VAULT);
  });
});

describe("T-MOVE-12 indexer: money coming back from a vault the treasury has left is not a customer payment", () => {
  it("VaultChanged is stored as an action; transfers from the old vault (same batch or later) are skipped, other senders count when they pay an invoice", () => {
    const db = openDb(":memory:");
    const m = repo.upsertMerchant(db, { name: "Kopi", owner_pk: Keypair.random().publicKey(), treasury_id: OLD_T, weekly_outflow: "500", preset: "balanced", start_ledger: 1, now: T0 });
    const cfg = { usdc: USDC, treasury: OLD_T, vault: NEW_VAULT, merchantId: m.id };
    const vc = treasuryEvent({ ledger: 31, kind: "vault", topic1: 3n, contract: OLD_T, data: [["new_vault", nativeToScVal(new Address(NEW_VAULT), { type: "address" })], ["old_vault", nativeToScVal(new Address(OLD_VAULT), { type: "address" })]] });
    const back = transferEvent({ ledger: 30, from: OLD_VAULT, to: OLD_T, amount: 400n * U });
    repo.createInvoice(db, { merchant: m, amount_due: 5n * U, now: T0, startId: 1001 });
    ingestEvents(db, [back, vc], cfg, T0); // same batch, the transfer comes first
    expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(0);
    expect((db.prepare("SELECT kind, reason FROM treasury_actions").get() as any).kind).toBe("vault");
    ingestEvents(db, [transferEvent({ ledger: 40, from: OLD_VAULT, to: OLD_T, amount: 1n * U, muxed: 1001n, n: 2 }), transferEvent({ ledger: 41, to: OLD_T, amount: 5n * U, muxed: 1001n })], cfg, T0); // a later batch
    expect((db.prepare("SELECT from_addr FROM payments").all() as any[]).length).toBe(1);
  });
});

describe("T-MOVE-13..14 HTTP: GET/POST /treasury/vault-change", () => {
  async function api(s: S) {
    const state = { refresh: async () => ({}) } as any;
    const app = await buildApp({ db: s.db, cfg: s.cfg, chain: s.w, now: s.now, state, creator: s.creator, mover: s.mover, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 1, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) } as any);
    const hdr = (kp: Keypair) => ({ cookie: `${COOKIE}=${signSession(s.cfg.SESSION_SECRET, kp.publicKey(), s.now(), 3600)}`, origin: "http://localhost:3000" });
    return { app, hdr };
  }
  it("T-MOVE-13 needs a wallet session; GET says what is needed; POST returns an UNSIGNED xdr for the session wallet; the whole move works over HTTP; /auth/me shows an open move", async () => {
    const s = setup({ supports: false, value: 0n, shares: 0n }); const { app, hdr } = await api(s);
    expect((await app.inject({ method: "GET", url: "/treasury/vault-change" })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/treasury/vault-change", headers: { "x-api-key": s.cfg.MERCHANT_API_KEY! } })).statusCode).toBe(403);
    const info = await app.inject({ method: "GET", url: "/treasury/vault-change", headers: hdr(s.owner) });
    expect(info.json()).toMatchObject({ mode: "migrate", needed: true, current_vault: OLD_VAULT, target_vault: NEW_VAULT });
    const stranger = await app.inject({ method: "GET", url: "/treasury/vault-change", headers: hdr(Keypair.random()) });
    expect(stranger.json()).toMatchObject({ mode: "none", needed: false });
    const p1 = await app.inject({ method: "POST", url: "/treasury/vault-change", headers: hdr(s.owner), payload: {} });
    expect(p1.statusCode).toBe(200); expect(p1.json()).toMatchObject({ status: "needs_signature", step: "empty" });
    const tx = new Transaction(p1.json().xdr, PASS); expect(tx.source).toBe(s.owner.publicKey()); expect(tx.signatures.length).toBe(0);
    const me = await app.inject({ method: "GET", url: "/auth/me", headers: hdr(s.owner) });
    expect(me.json().move).toMatchObject({ step: "empty", kind: "migrate" });
    s.w.sign(p1.json().xdr);
    const p2 = await app.inject({ method: "POST", url: "/treasury/vault-change", headers: hdr(s.owner), payload: {} });
    expect(p2.json()).toMatchObject({ status: "needs_signature", step: "fund" }); s.w.sign(p2.json().xdr);
    const p3 = await app.inject({ method: "POST", url: "/treasury/vault-change", headers: hdr(s.owner), payload: {} });
    expect(p3.json()).toMatchObject({ status: "done", mode: "migrate" });
    // the wallet now has a NEW active shop on the target vault; GET says nothing more to do
    expect((await app.inject({ method: "GET", url: "/treasury/vault-change", headers: hdr(s.owner) })).json()).toMatchObject({ mode: "none", needed: false });
  });
  it("T-MOVE-14 errors are mapped to a status + code; a wallet without a shop gets 403 no_shop; the route is rate limited", async () => {
    const s = setup({ supports: false }); const { app, hdr } = await api(s);
    const none = await app.inject({ method: "POST", url: "/treasury/vault-change", headers: hdr(Keypair.random()), payload: {} });
    expect(none.statusCode).toBe(403); expect(none.json().error).toBe("no_shop");
    s.w.failReads = true;
    const down = await app.inject({ method: "POST", url: "/treasury/vault-change", headers: hdr(s.owner), payload: {} });
    expect(down.statusCode).toBe(503); // cannot tell what the treasury supports: never guessed
    s.w.failReads = false;
    let last = 0; for (let i = 0; i < 35; i++) last = (await app.inject({ method: "POST", url: "/treasury/vault-change", headers: hdr(s.owner), payload: {} })).statusCode;
    expect(last).toBe(429);
  });
});

// keep the CreateError/MoveError classes referenced (instanceof mapping is exercised above)
describe("error classes", () => { it("carry code + status", () => { expect(new MoveError("x", 409).status).toBe(409); expect(new CreateError("y", 400).code).toBe("y"); }); });

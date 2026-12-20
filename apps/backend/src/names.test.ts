// T-NAME-10..15: store-name availability (spec 8.7): checker rules, GET /names/check, POST /treasury/create and /treasury/name refusing duplicates
// BEFORE any XLM is spent. The contract side (claim/rename/NameTaken) is cargo test -p registry -p treasury.
import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { NameCheckError, NameChecker, chainRegistryHolder, type RegistryHolder } from "./names.js";
import { openDb } from "./db/migrate.js";
import * as repo from "./db/repo.js";
import { buildApp } from "./api/routes.js";
import { COOKIE, signSession } from "./api/session.js";
import { TreasuryCreator } from "./sponsor/create.js";
import { FakeChain, T0, testCfg, OTHER, OWNER, TREASURY } from "./testkit.js";
import { Account, BASE_FEE, Asset, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { predictContractId, treasurySalt, type Params } from "@laci/shared";
import { xlmToStroops, type AccountInfo, type CreateNet, type DeployResult, type OnChainTreasury, type UsdcAsset } from "./sponsor/net.js";

const addShop = (db: ReturnType<typeof openDb>, name: string, treasury = Keypair.random().publicKey().replace(/^G/, "C"), owner = Keypair.random().publicKey()) =>
  repo.upsertMerchant(db, { name, owner_pk: owner, treasury_id: treasury, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });

describe("T-NAME-10 NameChecker: our own DB", () => {
  it("another active shop with the same normalized name -> unavailable (case, spaces, tabs); retired shops free their name; invalid names are not 'available'", async () => {
    const db = openDb(":memory:"); const c = new NameChecker({ db });
    const m = addShop(db, "Brew & Co.", TREASURY);
    for (const n of ["Brew & Co.", "BREW & CO.", "  brew   &\tco. "]) expect(await c.check(n), n).toEqual({ valid: true, available: false });
    expect(await c.check("Brew & Co")).toEqual({ valid: true, available: true });
    expect(await c.check("brew & co.", TREASURY), "the shop itself never conflicts with itself").toEqual({ valid: true, available: true });
    db.prepare("UPDATE merchants SET retired_at=? WHERE id=?").run(T0, m.id);
    expect(await c.check("Brew & Co.")).toEqual({ valid: true, available: true });
    for (const bad of ["", "a", "   ", "x".repeat(65)]) expect(await c.check(bad), bad).toEqual({ valid: false });
  });
});

describe("T-NAME-11 NameChecker: on-chain registry", () => {
  const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  it("holder = another treasury -> unavailable; = own treasury -> available; none -> available; the registry is asked with the name", async () => {
    const db = openDb(":memory:"); const asked: string[] = []; const held = new Map([["legacy shop", OTHER]]);
    const holder: RegistryHolder = async (n) => { asked.push(n); return held.get(key(n)) ?? null; };
    const c = new NameChecker({ db, holder });
    expect(await c.check("Legacy  SHOP")).toEqual({ valid: true, available: false });
    expect(await c.check("Legacy shop", OTHER)).toEqual({ valid: true, available: true });
    expect(await c.check("Legacy shop", TREASURY)).toEqual({ valid: true, available: false });
    expect(await c.check("Fresh Name")).toEqual({ valid: true, available: true });
    expect(asked.length).toBe(4);
    await c.check("a"); expect(asked.length, "invalid names never reach the chain").toBe(4);
  });
  it("registry unreadable -> NameCheckError (we never guess 'free')", async () => {
    const c = new NameChecker({ db: openDb(":memory:"), holder: async () => { throw new Error("rpc down"); } });
    await expect(c.check("Some Shop")).rejects.toBeInstanceOf(NameCheckError);
  });
  it("chainRegistryHolder calls owner_of on the registry and maps null/address", async () => {
    const chain = new FakeChain(); const calls: [string, string][] = [];
    const orig = chain.read.bind(chain); chain.read = async (id: string, fn: string, a?: any) => { calls.push([id, fn]); return (orig as (...x: unknown[]) => Promise<unknown>)(id, fn, a); };
    const h = chainRegistryHolder(chain, "CREG"); chain.reads.owner_of = null; expect(await h("x y")).toBeNull();
    chain.reads.owner_of = OTHER; expect(await h("x y")).toBe(OTHER); expect(calls[0]).toEqual(["CREG", "owner_of"]);
  });
});

async function api(holder?: RegistryHolder, over: Parameters<typeof testCfg>[0] = {}) {
  const db = openDb(":memory:"); const cfg = testCfg(over); let now = T0;
  const names = new NameChecker({ db, holder });
  const app = await buildApp({ db, cfg, chain: new FakeChain(), now: () => now, names, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 1, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) });
  return { app, db, cfg, setNow: (n: number) => (now = n) };
}
const check = (app: any, name: string) => app.inject({ method: "GET", url: "/names/check", query: { name } });

describe("T-NAME-12 GET /names/check", () => {
  it("public (no session); answers only {available}; duplicates in any case/spacing are unavailable; owner data never leaks", async () => {
    const { app, db } = await api(); addShop(db, "PT Mencari Cinta Sejati", TREASURY);
    const taken = await check(app, "  pt   MENCARI cinta sejati"); expect(taken.statusCode).toBe(200); expect(taken.json()).toEqual({ available: false });
    expect((await check(app, "Warung Sari")).json()).toEqual({ available: true });
    expect(JSON.stringify(taken.json())).not.toMatch(/[GC][A-Z2-7]{55}/);
  });
  it("bad input: missing name 400 bad_request, too short/long 400 bad_name", async () => {
    const { app } = await api();
    expect((await app.inject({ method: "GET", url: "/names/check" })).statusCode).toBe(400);
    expect((await check(app, "a")).json()).toMatchObject({ error: "bad_name" });
    expect((await check(app, "x".repeat(100))).statusCode).toBe(400);
  });
  it("rate limited per IP: the 61st call in a minute is 429, fine again after it", async () => {
    const { app, setNow } = await api();
    for (let i = 0; i < 60; i++) expect((await check(app, `Shop ${i}`)).statusCode).toBe(200);
    expect((await check(app, "Shop x")).statusCode).toBe(429);
    setNow(T0 + 61); expect((await check(app, "Shop x")).statusCode).toBe(200);
  });
  it("registry unreadable -> 503 registry_unavailable (not 'available')", async () => {
    const { app } = await api(async () => { throw new Error("rpc down"); });
    const r = await check(app, "Warung Sari"); expect(r.statusCode).toBe(503); expect(r.json()).toEqual({ error: "registry_unavailable" });
  });
  it("taken on chain only (legacy / other server): unavailable", async () => {
    const { app } = await api(async (n) => (n.toLowerCase().includes("brew") ? OTHER : null));
    expect((await check(app, "Brew & Co.")).json()).toEqual({ available: false });
  });
});

// ---- create / rename ----
const PASS = "Test SDF Network ; September 2015";
const USDC: UsdcAsset = { code: "USDC", issuer: Keypair.random().publicKey() };
const SPONSOR = Keypair.random();
class Net implements CreateNet {
  sponsorAddress = SPONSOR.publicKey(); log: string[] = []; deploys: { name: string; registry: string }[] = []; deployed = new Map<string, OnChainTreasury>(); deployError: Error | null = null;
  async sponsorBalance() { return xlmToStroops("1000"); }
  async usdcAsset() { return USDC; }
  async account(): Promise<AccountInfo | null> { return { xlm: xlmToStroops("5"), hasUsdcTrust: true }; } // funded + trusted: create goes straight to deploy
  async fundAccount() { this.log.push("fund"); return { hash: "a".repeat(64) }; }
  async trustlineXdr(a: string) { return new TransactionBuilder(new Account(a, "1"), { fee: BASE_FEE, networkPassphrase: PASS }).addOperation(Operation.changeTrust({ asset: new Asset(USDC.code, USDC.issuer) })).setTimeout(600).build().toXDR(); }
  async submitClassic() { return { hash: "b".repeat(64) }; }
  predictId(owner: string) { return predictContractId(this.sponsorAddress, treasurySalt(owner), PASS); }
  async treasuryAt(id: string) { return this.deployed.get(id) ?? null; }
  async deploy(a: { owner: string; params: Params; name: string; registry: string }): Promise<DeployResult> {
    if (this.deployError) throw this.deployError;
    this.log.push("deploy"); this.deploys.push({ name: a.name, registry: a.registry }); return { contractId: this.predictId(a.owner), hash: "c".repeat(64), ledger: 7 };
  }
  async latestLedger() { return 1; }
}
function creatorFor(holder?: RegistryHolder, over: Parameters<typeof testCfg>[0] = {}) {
  const db = openDb(":memory:"); const net = new Net(); const cfg = testCfg(over);
  const creator = new TreasuryCreator({ db, cfg, net, now: () => T0, names: new NameChecker({ db, holder }) });
  return { db, net, creator, cfg, kp: Keypair.random() };
}

describe("T-NAME-13 create refuses a duplicate name before the sponsor spends anything", () => {
  it("name used by an active shop (any case/spacing) -> 409 name_taken, nothing sent", async () => {
    const s = creatorFor(); addShop(s.db, "Warung Sari");
    await expect(s.creator.run(s.kp.publicKey(), { name: "  WARUNG  sari " })).rejects.toMatchObject({ code: "name_taken", status: 409 });
    expect(s.net.log).toEqual([]);
  });
  it("name held in the on-chain registry -> 409 name_taken, nothing sent; a free name deploys with registry = REGISTRY_ID", async () => {
    const s = creatorFor(async (n) => (n.toLowerCase() === "legacy" ? OTHER : null));
    await expect(s.creator.run(s.kp.publicKey(), { name: "Legacy" })).rejects.toMatchObject({ code: "name_taken", status: 409 });
    expect(s.net.log).toEqual([]);
    const r = await s.creator.run(s.kp.publicKey(), { name: "Fresh Name" });
    expect(r.status).toBe("done"); expect(s.net.deploys).toEqual([{ name: "Fresh Name", registry: s.cfg.REGISTRY_ID }]);
  });
  it("registry unreadable -> 503 registry_unavailable, nothing sent", async () => {
    const s = creatorFor(async () => { throw new Error("rpc down"); });
    await expect(s.creator.run(s.kp.publicKey(), { name: "Fresh Name" })).rejects.toMatchObject({ code: "registry_unavailable", status: 503 });
    expect(s.net.log).toEqual([]);
  });
  it("race: the name is taken between our check and the deploy simulation (contract error #10) -> 409 name_taken", async () => {
    const s = creatorFor(); s.net.deployError = new Error("simulate: HostError: Error(Context, InvalidAction) constructor invocation has failed with error Error(Contract, #10)");
    await expect(s.creator.run(s.kp.publicKey(), { name: "Fresh Name" })).rejects.toMatchObject({ code: "name_taken", status: 409 });
    s.net.deployError = new Error("rpc timeout"); await expect(s.creator.run(s.kp.publicKey(), { name: "Fresh Name" })).rejects.toThrow(/rpc timeout/);
  });
  it("race, as the real RPC reports it (only a generic 'Error(Context, InvalidAction)'): the name is re-checked; taken now -> 409 name_taken, still free -> the original error", async () => {
    let calls = 0; const s = creatorFor(async () => (++calls === 1 ? null : OTHER)); // free at the pre-check, claimed by somebody else before the deploy fails
    s.net.deployError = new Error("HostError: Error(Context, InvalidAction)");
    await expect(s.creator.run(s.kp.publicKey(), { name: "Fresh Name" })).rejects.toMatchObject({ code: "name_taken", status: 409 });
    const f = creatorFor(async () => null); f.net.deployError = new Error("HostError: Error(Context, InvalidAction)");
    await expect(f.creator.run(f.kp.publicKey(), { name: "Fresh Name" })).rejects.toThrow(/InvalidAction/);
  });
  it("a retry after a half-done deploy: the registry says the name is held by THIS wallet's own treasury -> allowed", async () => {
    const s = creatorFor(); const own = s.net.predictId(s.kp.publicKey());
    const c2 = new TreasuryCreator({ db: s.db, cfg: s.cfg, net: s.net, now: () => T0, names: new NameChecker({ db: s.db, holder: async () => own }) });
    expect((await c2.run(s.kp.publicKey(), { name: "Fresh Name" })).status).toBe("done");
  });
  it("an already deployed treasury is adopted without a name check (the typed name is irrelevant then)", async () => {
    const s = creatorFor(); addShop(s.db, "Typed Again"); s.net.deployed.set(s.net.predictId(s.kp.publicKey()), { owner: s.kp.publicKey(), name: "On Chain", ledger: 5 });
    expect((await s.creator.run(s.kp.publicKey(), { name: "Typed Again" })).status).toBe("done");
  });
  it("no REGISTRY_ID configured -> create is off (503 sponsor_disabled): the new treasury wasm cannot be deployed without it", async () => {
    const s = creatorFor(undefined, { REGISTRY_ID: undefined });
    await expect(s.creator.run(s.kp.publicKey(), { name: "Fresh Name" })).rejects.toMatchObject({ code: "sponsor_disabled", status: 503 });
  });
  it("HTTP: 409 {error:'name_taken'}", async () => {
    const s = creatorFor(); addShop(s.db, "Warung Sari");
    const app = await buildApp({ db: s.db, cfg: s.cfg, chain: new FakeChain(), now: () => T0, creator: s.creator, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 1, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) });
    const cookie = `${COOKIE}=${signSession(s.cfg.SESSION_SECRET, s.kp.publicKey(), T0, 3600)}`;
    const r = await app.inject({ method: "POST", url: "/treasury/create", headers: { cookie }, payload: { name: "warung sari" } });
    expect(r.statusCode).toBe(409); expect(r.json()).toMatchObject({ error: "name_taken" });
  });
});

describe("T-NAME-14 POST /treasury/name refuses a duplicate before an unsigned tx is built", () => {
  async function rename(holder?: RegistryHolder) {
    const a = await api(holder); const m = addShop(a.db, "Kopi Nusantara", TREASURY, OWNER); addShop(a.db, "Warung Sari");
    const cookie = `${COOKIE}=${signSession(a.cfg.SESSION_SECRET, OWNER, T0, 3600)}`;
    const post = (name: string) => a.app.inject({ method: "POST", url: "/treasury/name", headers: { cookie }, payload: { name } });
    return { ...a, m, post };
  }
  it("taken (DB) -> 409 name_taken; free -> unsigned xdr; own name in another capitalisation -> allowed", async () => {
    const { post } = await rename();
    const t = await post(" WARUNG   Sari"); expect(t.statusCode).toBe(409); expect(t.json()).toMatchObject({ error: "name_taken" }); expect(t.json().xdr).toBeUndefined();
    expect((await post("Kopi Baru")).json().xdr).toMatch(/^AAAA/);
    expect((await post("KOPI NUSANTARA")).statusCode).toBe(200);
  });
  it("taken (registry only, e.g. a legacy shop) -> 409; registry down -> 503; the shop's own claim -> allowed", async () => {
    const r1 = await rename(async (n) => (n.toLowerCase() === "brew & co." ? OTHER : null));
    expect((await r1.post("Brew & Co.")).statusCode).toBe(409);
    const r2 = await rename(async () => { throw new Error("rpc down"); });
    expect((await r2.post("Kopi Baru")).statusCode).toBe(503);
    const r3 = await rename(async () => TREASURY);
    expect((await r3.post("Kopi Baru")).statusCode).toBe(200);
  });
});

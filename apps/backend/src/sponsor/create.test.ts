// T-CREATE-01..10: the sponsor create flow against a fake network (rules, idempotency, limits). The real testnet run is scripts/e2e-privy-create.ts.
import { describe, expect, it } from "vitest";
import { Asset, BASE_FEE, Keypair, Operation, TransactionBuilder, Account } from "@stellar/stellar-sdk";
import { paramsForPreset, predictContractId, treasurySalt, type Params } from "@laci/shared";
import { CreateError, TreasuryCreator, checkTrustlineTx, cleanName, pickActive } from "./create.js";
import { NameChecker } from "../names.js";
import { xlmToStroops, type AccountInfo, type CreateNet, type DeployResult, type OnChainTreasury, type UsdcAsset } from "./net.js";
import { buildApp } from "../api/routes.js";
import { COOKIE, signSession } from "../api/session.js";
import * as repo from "../db/repo.js";
import { openDb } from "../db/migrate.js";
import { FakeChain, T0, testCfg } from "../testkit.js";

const PASS = "Test SDF Network ; September 2015";
const USDC: UsdcAsset = { code: "USDC", issuer: Keypair.random().publicKey() };
const SPONSOR = Keypair.random();

class FakeNet implements CreateNet {
  sponsorAddress = SPONSOR.publicKey();
  accounts = new Map<string, { xlm: bigint; trust: boolean }>();
  deployed = new Map<string, { owner: string; name: string; ledger: number }>();
  balance = xlmToStroops("1000");
  log: string[] = []; deploys: { owner: string; params: Params; name: string }[] = [];
  failDeployOnce = false; failSubmitOnce = false; submits = 0;
  paused = new Set<string>();
  async pauseXdr(owner: string, id: string) { this.log.push("pause-xdr"); return new TransactionBuilder(new Account(owner, "1"), { fee: BASE_FEE, networkPassphrase: PASS }).addOperation(Operation.manageData({ name: `set_paused:${id.slice(0, 20)}`, value: "true" })).setTimeout(600).build().toXDR(); }
  async isPaused(id: string) { return this.paused.has(id); }
  async sponsorBalance() { return this.balance; }
  async usdcAsset() { return USDC; }
  async account(a: string): Promise<AccountInfo | null> { const x = this.accounts.get(a); return x ? { xlm: x.xlm, hasUsdcTrust: x.trust } : null; }
  async fundAccount(dest: string, s: bigint) { this.log.push("fund"); this.balance -= s; this.accounts.set(dest, { xlm: s, trust: false }); return { hash: "a".repeat(64) }; }
  async trustlineXdr(a: string) { this.log.push("trustline-xdr"); return new TransactionBuilder(new Account(a, "1"), { fee: BASE_FEE, networkPassphrase: PASS }).addOperation(Operation.changeTrust({ asset: new Asset(USDC.code, USDC.issuer) })).setTimeout(600).build().toXDR(); }
  async submitClassic(x: string) {
    this.submits++; if (this.failSubmitOnce) { this.failSubmitOnce = false; throw new Error("tx_bad_seq"); }
    const tx = TransactionBuilder.fromXDR(x, PASS) as any; const a = this.accounts.get(tx.source)!; a.trust = true; this.log.push("trust-submit"); return { hash: "b".repeat(64) };
  }
  predictId(owner: string, generation = 0) { return predictContractId(this.sponsorAddress, treasurySalt(owner, generation), PASS); }
  treasuryAsked: string[] = [];
  async treasuryAt(id: string): Promise<OnChainTreasury | null> { this.treasuryAsked.push(id); return this.deployed.get(id) ?? null; }
  async deploy(a: { owner: string; params: Params; name: string; generation?: number }): Promise<DeployResult> {
    if (this.failDeployOnce) { this.failDeployOnce = false; throw new Error("rpc timeout"); }
    this.log.push("deploy"); this.deploys.push(a); const id = this.predictId(a.owner, a.generation ?? 0);
    this.deployed.set(id, { owner: a.owner, name: a.name, ledger: 777 }); return { contractId: id, hash: "c".repeat(64), ledger: 777 };
  }
  async latestLedger() { return 9999; }
}

const signTrust = (xdrB64: string, kp: Keypair) => { const t = TransactionBuilder.fromXDR(xdrB64, PASS); t.sign(kp); return t.toXDR(); };
function setup(over: Partial<ReturnType<typeof testCfg>> = {}, net: FakeNet | null = new FakeNet()) {
  const db = openDb(":memory:"); let now = T0; const refreshed: string[] = [];
  const cfg = testCfg(over);
  const creator = new TreasuryCreator({ db, cfg, net, now: () => now, onRegistered: (m) => { refreshed.push(m.treasury_id); } });
  return { db, net: net!, creator, cfg, refreshed, setNow: (n: number) => (now = n), kp: Keypair.random() };
}
/** Run to completion the way the web does: first call (needs signature) -> sign -> second call. */
async function full(s: ReturnType<typeof setup>, kp: Keypair, name = "Warung Sari") {
  const a = await s.creator.run(kp.publicKey(), { name });
  if (a.status !== "needs_signature") return a;
  return s.creator.run(kp.publicKey(), { name, signed_xdr: signTrust(a.xdr, kp) });
}

describe("T-CREATE-01 happy path", () => {
  it("new wallet: fund -> (user signs trustline) -> deploy -> register; steps in order; owner = the wallet; name/params from the request", async () => {
    const s = setup(); const first = await s.creator.run(s.kp.publicKey(), { name: "  Warung   Sari " });
    expect(first.status).toBe("needs_signature");
    expect(s.net.log).toEqual(["fund", "trustline-xdr"]);
    const r = await s.creator.run(s.kp.publicKey(), { name: "Warung Sari", signed_xdr: signTrust((first as any).xdr, s.kp) });
    expect(r.status).toBe("done"); expect(s.net.log).toEqual(["fund", "trustline-xdr", "trust-submit", "deploy"]);
    const m = (r as any).merchant as repo.Merchant;
    expect(m.owner_pk).toBe(s.kp.publicKey()); expect(m.vault_id).toBe(testCfg().DEFINDEX_VAULT); expect(m.name).toBe("Warung Sari"); expect(m.treasury_id).toBe(s.net.predictId(s.kp.publicKey()));
    expect(m.start_ledger).toBe(777); expect(m.preset).toBe("balanced"); expect(m.weekly_outflow).toBe("500");
    expect(s.net.deploys[0].name).toBe("Warung Sari"); expect(s.net.deploys[0].params.target_op).toBe(5_000_000_000n);
    expect(repo.getActiveMerchantByOwner(s.db, s.kp.publicKey())?.id).toBe(m.id); expect(s.refreshed).toEqual([m.treasury_id]);
  });
  it("the registered shop is picked up by IndexerSet.sync() without a restart", async () => {
    const s = setup(); await full(s, s.kp);
    const { IndexerSet } = await import("../indexer/poller.js"); const set = new IndexerSet(s.db, { getEvents: async () => ({ events: [], cursor: null, latestLedger: 1 }), getLatestLedger: async () => 1 } as any, { usdc: "C", defaultStartLedger: 1 });
    expect([...set.sync().keys()].length).toBe(1);
  });
  it("defaults are balanced / 500 USDC a week, whatever the operator's demo PRESET / WEEKLY_OUTFLOW_USDC say", async () => {
    const s = setup({ PRESET: "aggressive", WEEKLY_OUTFLOW_USDC: "250" }); await full(s, s.kp);
    const m = repo.getActiveMerchantByOwner(s.db, s.kp.publicKey())!; expect(m.preset).toBe("balanced"); expect(m.weekly_outflow).toBe("500");
  });
  it("preset and weekly outflow are honoured", async () => {
    const s = setup(); const a = await s.creator.run(s.kp.publicKey(), { name: "AB", preset: "aggressive", weekly_outflow: "1000" });
    await s.creator.run(s.kp.publicKey(), { name: "AB", preset: "aggressive", weekly_outflow: "1000", signed_xdr: signTrust((a as any).xdr, s.kp) });
    expect(s.net.deploys[0].params.target_op).toBe(5_000_000_000n); expect(repo.getActiveMerchantByOwner(s.db, s.kp.publicKey())?.preset).toBe("aggressive");
  });
});

describe("T-CREATE-02 idempotency / resume", () => {
  it("a second create for a wallet that already has a shop returns it and touches nothing", async () => {
    const s = setup(); const first = await full(s, s.kp); const n = s.net.log.length;
    const again = await s.creator.run(s.kp.publicKey(), { name: "Something else" });
    expect(again.status).toBe("done"); expect((again as any).merchant.id).toBe((first as any).merchant.id); expect(s.net.log.length).toBe(n);
  });
  it("account already exists (user funded it): no funding, no grant recorded", async () => {
    const s = setup(); s.net.accounts.set(s.kp.publicKey(), { xlm: xlmToStroops("5"), trust: false });
    await full(s, s.kp); expect(s.net.log).not.toContain("fund"); expect(repo.sponsorGrantedSince(s.db, 0)).toBe(0n);
  });
  it("trustline already there: no signature asked, goes straight to deploy", async () => {
    const s = setup(); s.net.accounts.set(s.kp.publicKey(), { xlm: xlmToStroops("5"), trust: true });
    const r = await s.creator.run(s.kp.publicKey(), { name: "Warung Sari" }); expect(r.status).toBe("done"); expect(s.net.log).toEqual(["deploy"]);
  });
  it("deploy fails after funding + trustline -> error; the repeat does NOT fund or sign again, it only deploys", async () => {
    const s = setup(); const a = (await s.creator.run(s.kp.publicKey(), { name: "Warung Sari" })) as any; s.net.failDeployOnce = true;
    await expect(s.creator.run(s.kp.publicKey(), { name: "Warung Sari", signed_xdr: signTrust(a.xdr, s.kp) })).rejects.toThrow(/rpc timeout/);
    expect(repo.getActiveMerchantByOwner(s.db, s.kp.publicKey())).toBeUndefined();
    const r = await s.creator.run(s.kp.publicKey(), { name: "Warung Sari" });
    expect(r.status).toBe("done"); expect(s.net.log.filter((x) => x === "fund").length).toBe(1); expect(s.net.log.filter((x) => x === "deploy").length).toBe(1);
  });
  it("treasury deployed but DB write lost -> the repeat adopts the on-chain treasury (name from chain), never deploys a second one", async () => {
    const s = setup(); s.net.deployed.set(s.net.predictId(s.kp.publicKey()), { owner: s.kp.publicKey(), name: "On Chain Name", ledger: 555 });
    const r = (await s.creator.run(s.kp.publicKey(), { name: "Typed Again" })) as any;
    expect(r.status).toBe("done"); expect(r.merchant.name).toBe("On Chain Name"); expect(r.merchant.start_ledger).toBe(555); expect(s.net.log).toEqual([]);
  });
  it("a contract at the predicted id owned by someone else is refused (409)", async () => {
    const s = setup(); s.net.deployed.set(s.net.predictId(s.kp.publicKey()), { owner: Keypair.random().publicKey(), name: "X", ledger: 1 });
    await expect(s.creator.run(s.kp.publicKey(), { name: "Warung Sari" })).rejects.toMatchObject({ code: "treasury_owner_mismatch", status: 409 });
  });
  it("the salt is unique per wallet and stable for one wallet", () => {
    const a = Keypair.random().publicKey(), b = Keypair.random().publicKey();
    expect(treasurySalt(a).equals(treasurySalt(a))).toBe(true); expect(treasurySalt(a).equals(treasurySalt(b))).toBe(false); expect(treasurySalt(a).length).toBe(32);
    expect(predictContractId(SPONSOR.publicKey(), treasurySalt(a), PASS)).not.toBe(predictContractId(SPONSOR.publicKey(), treasurySalt(b), PASS));
  });
  it("two simultaneous creates for one wallet: the second gets 409 in_progress", async () => {
    const s = setup(); const p1 = s.creator.run(s.kp.publicKey(), { name: "Warung Sari" });
    await expect(s.creator.run(s.kp.publicKey(), { name: "Warung Sari" })).rejects.toMatchObject({ code: "in_progress", status: 409 }); await p1;
  });
});

describe("T-CREATE-03 sponsor limits", () => {
  it("daily cap: the funding that would pass SPONSOR_DAILY_LIMIT_XLM is refused (429) and nothing is sent; a day later it works", async () => {
    const s = setup({ SPONSOR_DAILY_LIMIT_XLM: "5", SPONSOR_FUND_XLM: "2.5" });
    await s.creator.run(Keypair.random().publicKey(), { name: "Shop One" }); await s.creator.run(Keypair.random().publicKey(), { name: "Shop Two" }); // 2 x 2.5 = 5, exactly at the cap
    const k3 = Keypair.random(); const before = s.net.log.length;
    await expect(s.creator.run(k3.publicKey(), { name: "Shop Three" })).rejects.toMatchObject({ code: "sponsor_daily_limit", status: 429 });
    expect(s.net.log.length).toBe(before); expect(repo.sponsorGrantedSince(s.db, 0)).toBe(xlmToStroops("5"));
    s.setNow(T0 + 86_401); expect((await s.creator.run(k3.publicKey(), { name: "Shop Three" })).status).toBe("needs_signature");
  });
  it("low sponsor balance: refuses (503) before funding", async () => {
    const s = setup({ SPONSOR_MIN_BALANCE_XLM: "20" }); s.net.balance = xlmToStroops("21");
    await expect(s.creator.run(s.kp.publicKey(), { name: "Warung Sari" })).rejects.toMatchObject({ code: "sponsor_low_balance", status: 503 }); expect(s.net.log).toEqual([]);
  });
  it("rate limit per wallet: the 11th call within a minute is 429; fine again after it", async () => {
    const s = setup({ CREATE_RATE_PER_MIN: 10 }); s.net.accounts.set(s.kp.publicKey(), { xlm: xlmToStroops("5"), trust: false });
    for (let i = 0; i < 10; i++) await s.creator.run(s.kp.publicKey(), { name: "Warung Sari" }); // each returns needs_signature
    await expect(s.creator.run(s.kp.publicKey(), { name: "Warung Sari" })).rejects.toMatchObject({ code: "rate_limited", status: 429 });
    s.setNow(T0 + 61); expect((await s.creator.run(s.kp.publicKey(), { name: "Warung Sari" })).status).toBe("needs_signature");
  });
  it("disabled sponsor (no SPONSOR_SECRET): 503, but a wallet that already has a shop still gets it", async () => {
    const s = setup({}, null); await expect(s.creator.run(s.kp.publicKey(), { name: "Warung Sari" })).rejects.toMatchObject({ code: "sponsor_disabled", status: 503 });
    repo.upsertMerchant(s.db, { name: "Old", owner_pk: s.kp.publicKey(), treasury_id: testCfg().TREASURY_ID, weekly_outflow: "500", preset: "balanced" });
    expect((await s.creator.run(s.kp.publicKey(), { name: "Warung Sari" })).status).toBe("done");
  });
});

describe("T-CREATE-04 input validation", () => {
  it("name 2..50 after collapsing spaces; weekly outflow whole USDC > 0", async () => {
    const s = setup(); const k = s.kp.publicKey();
    for (const name of ["", " ", "A", "x".repeat(51)]) await expect(s.creator.run(k, { name })).rejects.toMatchObject({ code: "bad_name" });
    for (const w of ["0", "-1", "1.5", "abc", ""]) await expect(s.creator.run(k, { name: "Warung Sari", weekly_outflow: w })).rejects.toMatchObject({ code: "bad_weekly_outflow" });
    expect(cleanName("  Warung   Sari ")).toBe("Warung Sari"); expect(s.net.log).toEqual([]);
  });
});

describe("T-CREATE-05 the signed trustline is checked before the sponsor submits it", () => {
  const owner = Keypair.random(), other = Keypair.random();
  const mk = (src: Keypair, ops: any[], sign: Keypair[] = [src], fee = BASE_FEE) => { const t = new TransactionBuilder(new Account(src.publicKey(), "1"), { fee, networkPassphrase: PASS }); ops.forEach((o) => t.addOperation(o)); const tx = t.setTimeout(600).build(); sign.forEach((k) => tx.sign(k)); return tx.toXDR(); };
  const trust = Operation.changeTrust({ asset: new Asset(USDC.code, USDC.issuer) });
  const bad = (x: string) => expect(() => checkTrustlineTx(x, owner.publicKey(), USDC, PASS)).toThrow(CreateError);
  it("accepts exactly: USDC changeTrust, source = owner, signed by owner", () => { expect(checkTrustlineTx(mk(owner, [trust]), owner.publicKey(), USDC, PASS).source).toBe(owner.publicKey()); });
  it("refuses: other source, unsigned, signed by someone else, wrong asset, removal (limit 0), extra operation, payment, huge fee, garbage", () => {
    bad(mk(other, [trust])); bad(mk(owner, [trust], [])); bad(mk(owner, [trust], [other]));
    bad(mk(owner, [Operation.changeTrust({ asset: new Asset("EVIL", USDC.issuer) })])); bad(mk(owner, [Operation.changeTrust({ asset: new Asset(USDC.code, other.publicKey()) })]));
    bad(mk(owner, [Operation.changeTrust({ asset: new Asset(USDC.code, USDC.issuer), limit: "0" })]));
    bad(mk(owner, [trust, Operation.payment({ destination: other.publicKey(), asset: Asset.native(), amount: "1" })]));
    bad(mk(owner, [Operation.payment({ destination: other.publicKey(), asset: Asset.native(), amount: "1" })])); bad(mk(owner, [trust], [owner], "5000000")); bad("AAAA");
    bad(mk(owner, [Operation.changeTrust({ asset: new Asset(USDC.code, USDC.issuer), source: other.publicKey() })]));
  });
  it("a trustline submit that errors but did land (double send) does not fail the flow; one that really failed does", async () => {
    const s = setup(); const a = (await s.creator.run(s.kp.publicKey(), { name: "Warung Sari" })) as any;
    s.net.failSubmitOnce = true; await expect(s.creator.run(s.kp.publicKey(), { name: "Warung Sari", signed_xdr: signTrust(a.xdr, s.kp) })).rejects.toMatchObject({ code: "trustline_failed", status: 502 });
    expect((await s.creator.run(s.kp.publicKey(), { name: "Warung Sari", signed_xdr: signTrust(a.xdr, s.kp) })).status).toBe("done");
  });
});

describe("T-CREATE-06 POST /treasury/create (HTTP)", () => {
  async function http(net: FakeNet | null = new FakeNet()) {
    const db = openDb(":memory:"); const cfg = testCfg(); const creator = new TreasuryCreator({ db, cfg, net, now: () => T0 });
    const app = await buildApp({ db, cfg, chain: new FakeChain(), now: () => T0, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 1, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }), creator });
    const kp = Keypair.random(); const cookie = `${COOKIE}=${signSession(cfg.SESSION_SECRET, kp.publicKey(), T0, 3600)}`;
    return { app, kp, cookie, net, db };
  }
  it("needs a session (401); the legacy API key is refused (403)", async () => {
    const { app } = await http();
    expect((await app.inject({ method: "POST", url: "/treasury/create", payload: { name: "Warung Sari" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/treasury/create", headers: { "x-api-key": testCfg().MERCHANT_API_KEY! }, payload: { name: "Warung Sari" } })).statusCode).toBe(403);
  });
  it("a session without a shop gets the unsigned trustline, then the shop; the response never contains a secret", async () => {
    const { app, kp, cookie } = await http();
    const a = await app.inject({ method: "POST", url: "/treasury/create", headers: { cookie }, payload: { name: "Warung Sari" } });
    expect(a.statusCode).toBe(200); expect(a.json().status).toBe("needs_signature"); expect(a.json().steps.map((x: any) => x.state)).toEqual(["done", "needs_signature", "todo", "todo"]);
    const b = await app.inject({ method: "POST", url: "/treasury/create", headers: { cookie }, payload: { name: "Warung Sari", signed_xdr: signTrust(a.json().xdr, kp) } });
    expect(b.statusCode).toBe(200); expect(b.json().status).toBe("done"); expect(b.json().shop.name).toBe("Warung Sari");
    expect(JSON.stringify([a.json(), b.json()])).not.toMatch(/S[A-Z2-7]{55}/);
    const me = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie } }); expect(me.json().merchant.name).toBe("Warung Sari");
  });
  it("errors map to their status; bad body 400; disabled 503", async () => {
    const { app, cookie } = await http();
    expect((await app.inject({ method: "POST", url: "/treasury/create", headers: { cookie }, payload: { name: "A" } })).json()).toMatchObject({ error: "bad_name" });
    expect((await app.inject({ method: "POST", url: "/treasury/create", headers: { cookie }, payload: {} })).statusCode).toBe(400);
    const off = await http(null);
    const db = openDb(":memory:"); const cfg = testCfg();
    const app2 = await buildApp({ db, cfg, chain: new FakeChain(), now: () => T0, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 1, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) });
    expect((await app2.inject({ method: "POST", url: "/treasury/create", headers: { cookie: off.cookie }, payload: { name: "Warung Sari" } })).statusCode).toBe(503);
  });
});

describe("T-CREATE-07 migration v1 -> v2 and shared helpers", () => {
  it("sponsor_grants exists on a fresh DB and a v1 DB is upgraded in place", async () => {
    const Database = (await import("better-sqlite3")).default; const { migrate, SCHEMA_VERSION } = await import("../db/migrate.js");
    const fresh = openDb(":memory:"); expect(fresh.prepare("SELECT COUNT(*) c FROM sponsor_grants").get()).toEqual({ c: 0 });
    const v1 = new Database(":memory:"); migrate(v1); v1.exec("DROP TABLE sponsor_grants"); v1.pragma("user_version = 1");
    migrate(v1); expect(v1.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION); expect(v1.prepare("SELECT COUNT(*) c FROM sponsor_grants").get()).toEqual({ c: 0 });
  });
});

describe("T-CREATE-11 Cash rules and Autopilot chosen at creation", () => {
  it("preset + weekly from the request reach the deploy and the DB; Autopilot On (default) never asks for a pause", async () => {
    const s = setup(); const r = (await full(s, s.kp, "Warung Rules")) as any; // default call: no preset/autopilot
    expect(r.status).toBe("done"); expect(r.steps).toHaveLength(4); expect(s.net.log).not.toContain("pause-xdr");
    expect([r.merchant.preset, r.merchant.weekly_outflow]).toEqual(["balanced", "500"]);
    const k = Keypair.random(); const a = (await s.creator.run(k.publicKey(), { name: "Kopi Rules", preset: "aggressive", weekly_outflow: "1000", autopilot: true })) as any;
    const b = (await s.creator.run(k.publicKey(), { name: "Kopi Rules", preset: "aggressive", weekly_outflow: "1000", autopilot: true, signed_xdr: signTrust(a.xdr, k) })) as any;
    expect(b.status).toBe("done"); expect([b.merchant.preset, b.merchant.weekly_outflow]).toEqual(["aggressive", "1000"]);
    const d = s.net.deploys.find((x) => x.name === "Kopi Rules")!;
    expect(d.params).toEqual(paramsForPreset("aggressive", 1000n)); expect(d.params.target_op).toBe(5_000_000_000n); expect(d.params.sweep_above).toBe(7_500_000_000n);
  });
  it("Autopilot Off: deploy with the chosen rules, then the OWNER gets an unsigned set_paused step; after it lands the next call is done; the trustline answer lists the extra step", async () => {
    const s = setup(); const pk = s.kp.publicKey(); const body = { name: "Toko Off", preset: "conservative" as const, weekly_outflow: "2000", autopilot: false };
    const a = (await s.creator.run(pk, body)) as any;
    expect(a).toMatchObject({ status: "needs_signature", step: "trustline" }); expect(a.steps.map((x: any) => x.id)).toEqual(["account", "trustline", "deploy", "register", "pause"]);
    const b = (await s.creator.run(pk, { ...body, signed_xdr: signTrust(a.xdr, s.kp) })) as any;
    expect(b).toMatchObject({ status: "needs_signature", step: "pause", deploy_tx: "c".repeat(64) }); expect(b.steps.map((x: any) => x.state)).toEqual(["done", "done", "done", "done", "needs_signature"]);
    expect(TransactionBuilder.fromXDR(b.xdr, PASS).signatures).toHaveLength(0); // unsigned: the backend never holds the owner key
    const m = repo.getActiveMerchantByOwner(s.db, pk)!; expect([m.preset, m.weekly_outflow]).toEqual(["conservative", "2000"]); // registered before the pause is signed
    expect(s.net.deploys).toHaveLength(1); expect(s.net.deploys[0].params).toEqual(paramsForPreset("conservative", 2000n));
    expect((await s.creator.run(pk, body)) as any).toMatchObject({ step: "pause" }); // not signed yet: asked again, no second deploy
    expect(s.net.deploys).toHaveLength(1);
    s.net.paused.add(m.treasury_id); // the owner signed + submitted set_paused(true)
    const c = (await s.creator.run(pk, body)) as any; expect(c.status).toBe("done"); expect(c.steps).toHaveLength(5); expect(c.merchant.id).toBe(m.id);
  });
  it("Autopilot Off for a wallet that already has the trustline: deploy then straight to the pause step", async () => {
    const s = setup(); s.net.accounts.set(s.kp.publicKey(), { xlm: xlmToStroops("5"), trust: true });
    const r = (await s.creator.run(s.kp.publicKey(), { name: "Toko Off 2", autopilot: false })) as any;
    expect(r).toMatchObject({ status: "needs_signature", step: "pause" }); expect(s.net.log).not.toContain("trustline-xdr");
  });
  it("create again never changes an existing shop: an older shop is not offered a pause, a second Autopilot-On call is a no-op", async () => {
    const s = setup(); const pk = s.kp.publicKey(); const first = (await full(s, s.kp, "Warung Lama")) as any;
    s.setNow(T0 + 7200); // past the window
    const r = (await s.creator.run(pk, { name: "Warung Lama", preset: "aggressive", weekly_outflow: "9", autopilot: false })) as any;
    expect(r.status).toBe("done"); expect(r.merchant).toMatchObject({ id: first.merchant.id, preset: "balanced", weekly_outflow: "500" }); expect(s.net.log).not.toContain("pause-xdr"); expect(s.net.deploys).toHaveLength(1);
  });
  it("a server whose network layer cannot pause refuses Autopilot Off before any XLM is spent", async () => {
    const net = new FakeNet(); (net as any).pauseXdr = undefined; const s = setup({}, net);
    await expect(s.creator.run(s.kp.publicKey(), { name: "Toko Off 3", autopilot: false })).rejects.toMatchObject({ code: "autopilot_off_unavailable", status: 503 }); expect(net.log).toEqual([]);
  });
  it("HTTP: autopilot must be a boolean; weekly_outflow stays whole USDC 1..999,999,999; the pause step carries no secret", async () => {
    const db = openDb(":memory:"); const cfg = testCfg(); const net = new FakeNet(); net.accounts.set("x", { xlm: 0n, trust: true });
    const creator = new TreasuryCreator({ db, cfg, net, now: () => T0 });
    const app = await buildApp({ db, cfg, chain: new FakeChain(), now: () => T0, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 1, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }), creator });
    const kp = Keypair.random(); const cookie = `${COOKIE}=${signSession(cfg.SESSION_SECRET, kp.publicKey(), T0, 3600)}`; net.accounts.set(kp.publicKey(), { xlm: xlmToStroops("5"), trust: true });
    const post = (payload: object) => app.inject({ method: "POST", url: "/treasury/create", headers: { cookie }, payload });
    expect((await post({ name: "Toko Http", autopilot: "no" })).statusCode).toBe(400);
    for (const w of ["0", "1.5", "-3", "abc", "1000000000", ""]) expect((await post({ name: "Toko Http", weekly_outflow: w })).json().error, w).toBe("bad_weekly_outflow");
    expect((await post({ name: "Toko Http", preset: "custom" })).statusCode).toBe(400);
    const ok = await post({ name: "Toko Http", preset: "aggressive", weekly_outflow: "999999999", autopilot: false });
    expect(ok.json()).toMatchObject({ status: "needs_signature", step: "pause" }); expect(JSON.stringify(ok.json())).not.toMatch(/S[A-Z2-7]{55}/);
    expect(repo.getActiveMerchantByOwner(db, kp.publicKey())).toMatchObject({ preset: "aggressive", weekly_outflow: "999999999" });
  });
});

// T-RESTORE-01..08: a wallet that already has treasuries on chain but no shop in THIS database (a fresh database, a restore from the chain) gets its ACTIVE treasury back,
// never one that was moved away (retired). Real case 2026-12-25: OLD (first wasm, generation 0, name now held by NEW) vs NEW (generation 1, holds the name).
describe("T-RESTORE restore picks the active treasury", () => {
  const NAME = "Toko Baja Ringan";
  function world(holder: ((name: string) => Promise<string | null>) | null = async () => null) {
    const db = openDb(":memory:"); const net = new FakeNet(); const kp = Keypair.random(); const owner = kp.publicKey();
    const creator = new TreasuryCreator({ db, cfg: testCfg(), net, now: () => T0, names: new NameChecker({ db, holder }) });
    const at = (g: number) => net.predictId(owner, g);
    const put = (g: number, name = NAME, ledger = 100 + g) => net.deployed.set(at(g), { owner, name, ledger });
    return { db, net, creator, owner, at, put, run: (name = "typed") => creator.run(owner, { name }) as Promise<any> };
  }
  it("T-RESTORE-01 OLD (gen 0, name held by NEW) + NEW (gen 1, holds the name) -> NEW is the shop; nothing deployed, nothing funded, no move row", async () => {
    const w = world(async () => w.at(1)); w.put(0); w.put(1);
    const r = await w.run();
    expect(r.status).toBe("done"); expect(r.merchant.treasury_id).toBe(w.at(1)); expect(r.merchant.start_ledger).toBe(101); expect(r.merchant.name).toBe(NAME);
    expect(w.net.log).toEqual([]); expect(w.net.deploys).toHaveLength(0);
    expect(repo.getActiveMerchantByOwner(w.db, w.owner)!.treasury_id).toBe(w.at(1)); expect(repo.getMerchantByTreasury(w.db, w.at(0))).toBeUndefined(); expect(repo.countMigrationsByOwner(w.db, w.owner)).toBe(0);
  });
  it("T-RESTORE-02 legacy shop with no replacement (gen 0 only, name not in the registry) is restored as before", async () => {
    const w = world(async () => null); w.put(0);
    const r = await w.run(); expect(r.status).toBe("done"); expect(r.merchant.treasury_id).toBe(w.at(0)); expect(r.merchant.start_ledger).toBe(100); expect(w.net.deploys).toHaveLength(0);
  });
  it("T-RESTORE-03 one treasury (gen 0) that holds its name: unchanged; no registry configured: unchanged", async () => {
    const a = world(async () => a.at(0)); a.put(0); expect((await a.run()).merchant.treasury_id).toBe(a.at(0));
    const b = world(null); b.put(0); expect((await b.run()).merchant.treasury_id).toBe(b.at(0));
  });
  it("T-RESTORE-04 a wallet with no treasury at all: only generation 0 is looked at, then a normal create (deploy at generation 0)", async () => {
    const w = world(); w.net.accounts.set(w.owner, { xlm: xlmToStroops("5"), trust: true });
    const r = await w.run("Warung Baru"); expect(r.status).toBe("done"); expect(w.net.treasuryAsked.filter((x) => x === w.at(1))).toHaveLength(0); expect(w.net.deploys).toHaveLength(1); expect(r.merchant.treasury_id).toBe(w.at(0));
  });
  it("T-RESTORE-05 the shop was renamed on the new treasury: the old name is free, the new treasury holds another name -> still the new one; gaps in generations are skipped", async () => {
    const holders: Record<string, string | null> = {}; const w = world(async (n) => holders[n] ?? null);
    w.put(0, NAME); w.put(2, "Toko Baja Ringan 2"); holders["Toko Baja Ringan 2"] = w.at(2);
    const r = await w.run(); expect(r.merchant.treasury_id).toBe(w.at(2)); expect(r.merchant.name).toBe("Toko Baja Ringan 2");
  });
  it("T-RESTORE-06 registry unreadable -> the newest generation (a newer treasury only exists because the older one was moved); never throws", async () => {
    const w = world(async () => { throw new Error("rpc down"); }); w.put(0); w.put(1);
    expect((await w.run()).merchant.treasury_id).toBe(w.at(1));
  });
  it("T-RESTORE-07 a move that asks for its own generation gets exactly that treasury and does not scan the others", async () => {
    const w = world(async () => w.at(1)); w.put(0); w.put(1);
    const r = (await w.creator.run(w.owner, { name: NAME, generation: 0 })) as any; expect(r.merchant.treasury_id).toBe(w.at(0)); expect(w.net.treasuryAsked).toEqual([w.at(0)]);
  });
  it("T-RESTORE-08 pickActive: retired (name held by a sibling) never wins; holder beats newest; none hold -> newest; a name cycle falls back to the newest", () => {
    const c = (generation: number) => ({ generation, id: `T${generation}`, t: { owner: "G", name: "n", ledger: 1 } });
    expect(pickActive([c(0), c(1)], ["T1", "T1"]).id).toBe("T1");
    expect(pickActive([c(0), c(1), c(2)], ["T0", "T0", null]).id).toBe("T0"); // T1 is retired (name held by T0), T0 holds its name, T2 holds nothing: holder wins
    expect(pickActive([c(0), c(1)], [null, null]).id).toBe("T1");
    expect(pickActive([c(0), c(1)], [undefined, undefined]).id).toBe("T1");
    expect(pickActive([c(0), c(1)], ["T1", "T0"]).id).toBe("T1");
  });
});

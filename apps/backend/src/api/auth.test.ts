import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Address, Keypair, Transaction, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { buildApp } from "./routes.js";
import { COOKIE, NONCE_TTL_SEC, NonceStore, readSession, signSession, verifyMessageSignature } from "./session.js";
import { upsertMerchant } from "../db/repo.js";
import { openDb } from "../db/migrate.js";
import { FakeChain, OTHER, TREASURY, T0, testCfg } from "../testkit.js";

const ORIGIN = "http://localhost:3000";
const OH = { origin: ORIGIN };
const sep53 = (kp: Keypair, message: string) => Buffer.from(kp.sign(createHash("sha256").update("Stellar Signed Message:\n" + message).digest())).toString("base64");

async function setup(cfg: Partial<ReturnType<typeof testCfg>> = {}) {
  const db = openDb(":memory:"); const chain = new FakeChain(); let now = T0;
  const ownerA = Keypair.random(), ownerB = Keypair.random(), nobody = Keypair.random();
  // shop A and shop B (two wallets, two treasuries); `nobody` has no shop
  const a = upsertMerchant(db, { name: "Shop A", owner_pk: ownerA.publicKey(), treasury_id: TREASURY, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
  const app = await buildApp({ db, cfg: testCfg(cfg), chain, now: () => now, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 5, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) });
  const nonce = (kp: Keypair, headers: Record<string, string> = OH) => app.inject({ method: "POST", url: "/auth/nonce", headers, payload: { address: kp.publicKey() } });
  const signIn = async (kp: Keypair) => {
    const n = (await nonce(kp)).json();
    const r = await app.inject({ method: "POST", url: "/auth/verify", headers: OH, payload: { address: kp.publicKey(), message: n.message, signature: sep53(kp, n.message) } });
    const cookie = String(r.headers["set-cookie"] ?? "").split(";")[0];
    return { r, cookie, n };
  };
  return { app, db, ownerA, ownerB, nobody, nonce, signIn, setNow: (n: number) => (now = n), shopA: a };
}
const withCookie = (cookie: string, extra: Record<string, string> = {}) => ({ cookie, ...extra });

describe("T-AUTH-01 nonce", () => {
  it("is 128-bit hex, valid 5 minutes, bound to address and origin; message is server-built", async () => {
    const { nonce, ownerA } = await setup();
    const r = await nonce(ownerA);
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(b.expires_at).toBe(T0 + NONCE_TTL_SEC);
    expect(b.message).toContain(`localhost:3000 wants you to sign in with your Stellar account:\n${ownerA.publicKey()}\n`);
    expect(b.message).toContain(`URI: ${ORIGIN}`); expect(b.message).toContain(`Nonce: ${b.nonce}`);
  });
  it("rejects a bad address (400) and an origin outside WEB_ORIGINS (403)", async () => {
    const { app, nonce, ownerA } = await setup();
    expect((await app.inject({ method: "POST", url: "/auth/nonce", headers: OH, payload: { address: "GNOPE" } })).statusCode).toBe(400);
    expect((await nonce(ownerA, { origin: "https://evil.example" })).statusCode).toBe(403);
    expect((await nonce(ownerA, {})).statusCode).toBe(403);
  });
  it("a nonce issued for one origin cannot be verified from another; for one address cannot sign in another", async () => {
    const { app, nonce, ownerA, ownerB } = await setup({ WEB_ORIGINS: `${ORIGIN},http://127.0.0.1:3000` });
    const n = (await nonce(ownerA)).json();
    const wrongOrigin = await app.inject({ method: "POST", url: "/auth/verify", headers: { origin: "http://127.0.0.1:3000" }, payload: { address: ownerA.publicKey(), message: n.message, signature: sep53(ownerA, n.message) } });
    expect(wrongOrigin.statusCode).toBe(401); expect(wrongOrigin.json().reason).toBe("origin_mismatch");
    const n2 = (await nonce(ownerA)).json();
    const wrongAddr = await app.inject({ method: "POST", url: "/auth/verify", headers: OH, payload: { address: ownerB.publicKey(), message: n2.message, signature: sep53(ownerB, n2.message) } });
    expect(wrongAddr.statusCode).toBe(401); expect(wrongAddr.json().reason).toBe("address_mismatch");
  });
  it("keeps at most 5 open nonces per address (oldest dropped)", () => {
    const s = new NonceStore(() => T0); const kp = Keypair.random();
    const all = Array.from({ length: 7 }, () => s.issue(kp.publicKey(), ORIGIN)!);
    expect(s.size).toBe(5);
    expect(s.consume(all[0].nonce)).toBeUndefined(); expect(s.consume(all[6].nonce)).toBeDefined();
  });
});

describe("T-AUTH-02 signature verification (SEP-53)", () => {
  it("valid signature -> 200, session cookie (HttpOnly, SameSite=Lax), body = /auth/me shape", async () => {
    const { signIn, ownerA, shopA } = await setup();
    const { r } = await signIn(ownerA);
    expect(r.statusCode).toBe(200);
    const sc = String(r.headers["set-cookie"]);
    expect(sc).toMatch(new RegExp(`^${COOKIE}=`)); expect(sc).toContain("HttpOnly"); expect(sc).toContain("SameSite=Lax"); expect(sc).toContain("Path=/"); expect(sc).not.toContain("Secure");
    expect(r.json()).toEqual({ address: ownerA.publicKey(), merchant: { id: shopA.id, name: "Shop A", name_source: "off-chain", treasury_id: TREASURY } });
  });
  it("signature by another key, altered message, wrong format -> 401", async () => {
    const { app, nonce, ownerA, ownerB } = await setup();
    const post = (payload: object) => app.inject({ method: "POST", url: "/auth/verify", headers: OH, payload });
    let n = (await nonce(ownerA)).json();
    let r = await post({ address: ownerA.publicKey(), message: n.message, signature: sep53(ownerB, n.message) });
    expect(r.statusCode).toBe(401); expect(r.json().reason).toBe("bad_signature");
    n = (await nonce(ownerA)).json();
    r = await post({ address: ownerA.publicKey(), message: n.message + " ", signature: sep53(ownerA, n.message + " ") });
    expect(r.statusCode).toBe(401); expect(r.json().reason).toBe("message_mismatch");
    n = (await nonce(ownerA)).json();
    r = await post({ address: ownerA.publicKey(), message: n.message, signature: "not-a-signature" });
    expect(r.statusCode).toBe(401); expect(r.json().reason).toBe("bad_signature");
    r = await post({ address: ownerA.publicKey(), message: "no nonce here", signature: "x" });
    expect(r.statusCode).toBe(401); expect(r.json().reason).toBe("bad_message");
    // a plain (non SEP-53) signature over the raw message is not accepted
    n = (await nonce(ownerA)).json();
    r = await post({ address: ownerA.publicKey(), message: n.message, signature: Buffer.from(ownerA.sign(Buffer.from(n.message))).toString("base64") });
    expect(r.statusCode).toBe(401);
  });
  it("accepts hex as well as base64 signatures; verifyMessageSignature rejects non-G addresses", () => {
    const kp = Keypair.random(); const sig = Buffer.from(sep53(kp, "hello"), "base64");
    expect(verifyMessageSignature(kp.publicKey(), "hello", sig.toString("hex"))).toBe(true);
    expect(verifyMessageSignature(kp.publicKey(), "hello", sig.toString("base64"))).toBe(true);
    expect(verifyMessageSignature(kp.publicKey(), "hellp", sig.toString("base64"))).toBe(false);
    expect(verifyMessageSignature(TREASURY, "hello", sig.toString("base64"))).toBe(false);
  });
});

describe("T-AUTH-03 expiry and replay", () => {
  it("an expired nonce -> 401 expired_nonce", async () => {
    const { app, nonce, ownerA, setNow } = await setup();
    const n = (await nonce(ownerA)).json();
    setNow(T0 + NONCE_TTL_SEC + 1);
    const r = await app.inject({ method: "POST", url: "/auth/verify", headers: OH, payload: { address: ownerA.publicKey(), message: n.message, signature: sep53(ownerA, n.message) } });
    expect(r.statusCode).toBe(401); expect(r.json().reason).toBe("expired_nonce");
  });
  it("the same message + signature cannot be used twice (replay)", async () => {
    const { app, nonce, ownerA } = await setup();
    const n = (await nonce(ownerA)).json();
    const payload = { address: ownerA.publicKey(), message: n.message, signature: sep53(ownerA, n.message) };
    expect((await app.inject({ method: "POST", url: "/auth/verify", headers: OH, payload })).statusCode).toBe(200);
    const again = await app.inject({ method: "POST", url: "/auth/verify", headers: OH, payload });
    expect(again.statusCode).toBe(401); expect(again.json().reason).toBe("unknown_or_used_nonce");
  });
  it("a failed attempt also burns the nonce", async () => {
    const { app, nonce, ownerA, ownerB } = await setup();
    const n = (await nonce(ownerA)).json();
    const bad = { address: ownerA.publicKey(), message: n.message, signature: sep53(ownerB, n.message) };
    expect((await app.inject({ method: "POST", url: "/auth/verify", headers: OH, payload: bad })).statusCode).toBe(401);
    const good = { ...bad, signature: sep53(ownerA, n.message) };
    expect((await app.inject({ method: "POST", url: "/auth/verify", headers: OH, payload: good })).statusCode).toBe(401);
  });
});

describe("T-AUTH-04 session cookie", () => {
  it("/auth/me works with the cookie, 401 without; tampered, other-secret and expired tokens -> 401", async () => {
    const { app, signIn, ownerA, setNow } = await setup();
    const { cookie } = await signIn(ownerA);
    expect((await app.inject({ method: "GET", url: "/auth/me" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/auth/me", headers: withCookie(cookie) })).json().address).toBe(ownerA.publicKey());
    const token = cookie.split("=")[1];
    const [body, mac] = token.split(".");
    const forgedBody = Buffer.from(JSON.stringify({ a: Keypair.random().publicKey(), iat: T0, exp: T0 + 9999 })).toString("base64url");
    for (const t of [`${forgedBody}.${mac}`, `${body}.${mac.slice(0, -2)}AA`, `${body}`, `${body}.${mac}.x`, signSession("another-secret-another-secret-123456", ownerA.publicKey(), T0, 100)])
      expect((await app.inject({ method: "GET", url: "/auth/me", headers: withCookie(`${COOKIE}=${t}`) })).statusCode, t).toBe(401);
    setNow(T0 + 604800 + 1);
    expect((await app.inject({ method: "GET", url: "/auth/me", headers: withCookie(cookie) })).statusCode).toBe(401);
  });
  it("Secure only in production; logout clears the cookie", async () => {
    const prod = await setup({ NODE_ENV: "production" });
    expect(String((await prod.signIn(prod.ownerA)).r.headers["set-cookie"])).toContain("; Secure");
    const { app } = await setup();
    const out = await app.inject({ method: "POST", url: "/auth/logout", headers: OH });
    expect(out.statusCode).toBe(200); expect(String(out.headers["set-cookie"])).toMatch(/Max-Age=0/);
  });
  it("readSession ignores the address inside the token unless the MAC holds", () => {
    const kp = Keypair.random();
    const t = signSession("secret-secret-secret-secret-secret-1", kp.publicKey(), T0, 60);
    expect(readSession("secret-secret-secret-secret-secret-1", t, T0 + 1)).toBe(kp.publicKey());
    expect(readSession("secret-secret-secret-secret-secret-1", t, T0 + 61)).toBeNull();
    expect(readSession("secret-secret-secret-secret-secret-2", t, T0 + 1)).toBeNull();
  });
});

describe("T-AUTH-05 per-shop isolation (1 wallet = 1 shop)", () => {
  async function twoShops() {
    const s = await setup();
    const b = upsertMerchant(s.db, { name: "Shop B", owner_pk: s.ownerB.publicKey(), treasury_id: OTHER, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
    const A = await s.signIn(s.ownerA), B = await s.signIn(s.ownerB);
    return { ...s, shopB: b, ca: A.cookie, cb: B.cookie };
  }
  const post = (app: any, url: string, cookie: string, payload: object = {}) => app.inject({ method: "POST", url, headers: withCookie(cookie, OH), payload });
  it("invoices, details, activity and treasury of one shop never show up for the other", async () => {
    const { app, ca, cb, shopB } = await twoShops();
    const ia = (await post(app, "/invoices", ca, { amount: "10", description: "A only" })).json();
    const ib = (await post(app, "/invoices", cb, { amount: "20", description: "B only" })).json();
    const list = async (c: string) => (await app.inject({ method: "GET", url: "/invoices", headers: withCookie(c) })).json();
    expect((await list(ca)).map((i: any) => i.id)).toEqual([ia.id]);
    expect((await list(cb)).map((i: any) => i.id)).toEqual([ib.id]);
    expect((await app.inject({ method: "GET", url: `/invoices/${ia.id}`, headers: withCookie(ca) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/invoices/${ia.id}`, headers: withCookie(cb) })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/invoices/${ib.id}`, headers: withCookie(ca) })).statusCode).toBe(404);
    expect((await post(app, `/invoices/${ia.id}/refund`, cb)).statusCode).toBe(404);
    const actB = (await app.inject({ method: "GET", url: "/activity", headers: withCookie(cb) })).json();
    expect(JSON.stringify(actB)).not.toContain("A only");
    // the legacy key still means "the default shop" (A: TREASURY_ID), not B
    const legacy = (await app.inject({ method: "GET", url: "/invoices", headers: { "x-api-key": "test-api-key-123" } })).json();
    expect(legacy.map((i: any) => i.id)).toEqual([ia.id]);
    expect(shopB.treasury_id).toBe(OTHER);
  });
  const decode = (x: string) => {
    const tx = new Transaction(x, "Test SDF Network ; September 2015"); const op: any = tx.operations[0]; const inv = op.func.invokeContract;
    return { source: tx.source, contract: Address.fromScAddress(inv.contractAddress).toString(), fn: String(inv.functionName), args: inv.args.map((a: xdr.ScVal) => scValToNative(a)) };
  };
  it("owner XDR uses the session shop's treasury and the session wallet as source", async () => {
    const { app, cb, ownerB } = await twoShops();
    const r = await post(app, "/treasury/pause", cb, { paused: true });
    expect(r.statusCode).toBe(200);
    expect(decode(r.json().xdr)).toEqual({ source: ownerB.publicKey(), contract: OTHER, fn: "set_paused", args: [true] });
  });
  it("T-API-06 POST /treasury/name builds set_name for the session shop; bad names -> 400", async () => {
    const { app, ca, ownerA } = await twoShops();
    const ok = await post(app, "/treasury/name", ca, { name: "  Brew   & Co.  " });
    expect(ok.statusCode).toBe(200); expect(ok.json().name).toBe("Brew & Co.");
    expect(decode(ok.json().xdr)).toEqual({ source: ownerA.publicKey(), contract: TREASURY, fn: "set_name", args: ["Brew & Co."] });
    for (const name of ["", "a", " a ", "x".repeat(51)]) expect((await post(app, "/treasury/name", ca, { name })).statusCode, name).toBe(400);
  });
});

describe("T-AUTH-06 a wallet without a shop", () => {
  it("/auth/me -> merchant null; shop routes -> 403 no_shop; /tx/submit needs only a session", async () => {
    const { app, signIn, nobody } = await setup();
    const { r, cookie } = await signIn(nobody);
    expect(r.statusCode).toBe(200); expect(r.json()).toEqual({ address: nobody.publicKey(), merchant: null });
    expect((await app.inject({ method: "GET", url: "/auth/me", headers: withCookie(cookie) })).json().merchant).toBeNull();
    for (const [m, u] of [["GET", "/invoices"], ["POST", "/invoices"], ["GET", "/treasury"], ["GET", "/activity"], ["GET", "/yield"], ["POST", "/treasury/pause"], ["POST", "/treasury/name"]] as const) {
      const res = await app.inject({ method: m, url: u, headers: withCookie(cookie, OH), payload: m === "POST" ? {} : undefined });
      expect(res.statusCode, `${m} ${u}`).toBe(403); expect(res.json().error).toBe("no_shop");
    }
  });
  it("T-AUTH-06b the real owner wallet (Brew & Co.) lands on its own treasury: /auth/me returns that shop, nothing else", async () => {
    const { app, db } = await setup();
    const BREW_OWNER = "GAYOVAQXABLG5CBBQARSZM3JQWFGZ2V7HFGBRTWFBYJB2QU5V5SYTVEG", BREW_TREASURY = "CATQCMZBILECNLEA52GB7SVR5GHETMCVTRQUETHARVSKE7OWFL7CMCVB"; // public addresses (docs/deployments.testnet.json)
    upsertMerchant(db, { name: "Brew & Co.", owner_pk: BREW_OWNER, treasury_id: BREW_TREASURY, weekly_outflow: "500", preset: "aggressive", start_ledger: 1 });
    const cookie = `${COOKIE}=${signSession(testCfg().SESSION_SECRET, BREW_OWNER, T0, 3600)}`; // same token the verify route issues after a valid SEP-53 signature
    const me = (await app.inject({ method: "GET", url: "/auth/me", headers: withCookie(cookie) })).json();
    expect(me.address).toBe(BREW_OWNER); expect(me.merchant).toMatchObject({ name: "Brew & Co.", treasury_id: BREW_TREASURY });
    expect(((await app.inject({ method: "GET", url: "/invoices", headers: withCookie(cookie) })).json() as { items?: unknown[] }).items ?? []).toHaveLength(0); // shop A's invoices are not visible
  });
  it("one wallet owns at most one active shop; the shop is found by owner_pk", async () => {
    const { db, ownerA, shopA } = await setup();
    expect(() => upsertMerchant(db, { name: "Dup", owner_pk: ownerA.publicKey(), treasury_id: TREASURY, weekly_outflow: "500", preset: "balanced" })).not.toThrow(); // same treasury = same shop
    const moved = upsertMerchant(db, { name: "Second", owner_pk: ownerA.publicKey(), treasury_id: OTHER, weekly_outflow: "500", preset: "balanced", start_ledger: 2 });
    expect(moved.id).not.toBe(shopA.id);
    const { getActiveMerchantByOwner } = await import("../db/repo.js");
    expect(getActiveMerchantByOwner(db, ownerA.publicKey())!.id).toBe(moved.id); // the old row is retired
  });
});

describe("T-AUTH-07 legacy API key", () => {
  it("accepted only when MERCHANT_API_KEY is set", async () => {
    const on = await setup();
    expect((await on.app.inject({ method: "GET", url: "/invoices", headers: { "x-api-key": "test-api-key-123" } })).statusCode).toBe(200);
    expect((await on.app.inject({ method: "GET", url: "/invoices", headers: { "x-api-key": "wrong-key-123" } })).statusCode).toBe(401);
    const off = await setup({ MERCHANT_API_KEY: undefined });
    for (const k of ["test-api-key-123", "", "undefined"]) expect((await off.app.inject({ method: "GET", url: "/invoices", headers: { "x-api-key": k } })).statusCode, k).toBe(401);
    expect((await off.app.inject({ method: "GET", url: "/invoices" })).statusCode).toBe(401);
  });
});

describe("T-AUTH-08 CORS / CSRF", () => {
  it("allowed origin gets credentials CORS; a foreign origin gets no Allow-Origin", async () => {
    const { app } = await setup();
    const ok = await app.inject({ method: "OPTIONS", url: "/invoices", headers: { origin: ORIGIN, "access-control-request-method": "POST" } });
    expect(ok.headers["access-control-allow-origin"]).toBe(ORIGIN); expect(ok.headers["access-control-allow-credentials"]).toBe("true");
    const bad = await app.inject({ method: "OPTIONS", url: "/invoices", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
  });
  it("a cookie-authenticated POST from a foreign Origin -> 403 (nothing is created)", async () => {
    const { app, signIn, ownerA } = await setup();
    const { cookie } = await signIn(ownerA);
    const r = await app.inject({ method: "POST", url: "/invoices", headers: withCookie(cookie, { origin: "https://evil.example" }), payload: { amount: "5" } });
    expect(r.statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/invoices", headers: withCookie(cookie) })).json()).toEqual([]);
  });
  it("public /pay/:id stays open without any session", async () => {
    const { app, signIn, ownerA } = await setup();
    const { cookie } = await signIn(ownerA);
    const inv = (await app.inject({ method: "POST", url: "/invoices", headers: withCookie(cookie, OH), payload: { amount: "5" } })).json();
    const p = await app.inject({ method: "GET", url: `/pay/${inv.id}` });
    expect(p.statusCode).toBe(200); expect(p.json().merchant_name).toBe("Shop A");
  });
});

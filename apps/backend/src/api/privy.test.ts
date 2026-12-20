// T-PRIVY-01..06: Privy login. Token verification uses a LOCAL key pair behind the same jose code path as the real JWKS (no network).
import { describe, expect, it } from "vitest";
import { SignJWT, exportJWK, generateKeyPair, createLocalJWKSet } from "jose";
import { Keypair } from "@stellar/stellar-sdk";
import { buildApp } from "./routes.js";
import { createPrivyAuth, jwksUrl, type PrivyAuth } from "./privy.js";
import { COOKIE, readSession } from "./session.js";
import { upsertMerchant } from "../db/repo.js";
import { openDb } from "../db/migrate.js";
import { FakeChain, T0, TREASURY, testCfg } from "../testkit.js";

const APP_ID = "test-app-id-123", ORIGIN = "http://localhost:3000", OH = { origin: ORIGIN };
const DID = "did:privy:cmtestuser0001";

async function keys() {
  const a = await generateKeyPair("ES256"), b = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(a.publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  return { signer: a.privateKey, other: b.privateKey, getKey: createLocalJWKSet({ keys: [jwk] }) };
}
const mint = (k: CryptoKey | Uint8Array, o: { sub?: string; iss?: string; aud?: string; exp?: number | string; alg?: string; kid?: string } = {}) =>
  new SignJWT({ sid: "s1" }).setProtectedHeader({ alg: (o.alg ?? "ES256") as "ES256", kid: o.kid ?? "k1" }).setSubject(o.sub ?? DID).setIssuer(o.iss ?? "privy.io").setAudience(o.aud ?? APP_ID).setIssuedAt().setExpirationTime(o.exp ?? "1h").sign(k as CryptoKey);

/** Privy API fake: one user with the given Stellar wallets. */
const apiFetch = (users: Record<string, unknown[]>, status = 200): typeof fetch => (async (url: string | URL | Request, init?: RequestInit) => {
  const u = decodeURIComponent(String(url).split("/v1/users/")[1] ?? "");
  const h = init?.headers as Record<string, string>;
  const okAuth = h["privy-app-id"] === APP_ID && h.authorization === `Basic ${Buffer.from(`${APP_ID}:secret-value-xyz`).toString("base64")}`;
  if (!okAuth || status !== 200 || !users[u]) return new Response("{}", { status: okAuth ? (status !== 200 ? status : 404) : 401 });
  return new Response(JSON.stringify({ id: u, linked_accounts: users[u] }), { status: 200 });
}) as typeof fetch;
const wallet = (address: string, chain_type = "stellar") => ({ type: "wallet", chain_type, address, wallet_client_type: "privy", connector_type: "embedded" });

async function setup(users: Record<string, unknown[]>, auth?: PrivyAuth) {
  const k = await keys();
  const privy = auth ?? createPrivyAuth({ appId: APP_ID, appSecret: "secret-value-xyz", keys: k.getKey, fetchImpl: apiFetch(users) });
  const db = openDb(":memory:");
  const app = await buildApp({ db, cfg: testCfg(), chain: new FakeChain(), now: () => T0, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 1, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }), privy });
  return { app, db, k };
}
const login = (app: Awaited<ReturnType<typeof setup>>["app"], access_token: string, address: string, headers: Record<string, string> = OH) =>
  app.inject({ method: "POST", url: "/auth/privy", headers, payload: { access_token, address } });

describe("T-PRIVY-01 token verification (createPrivyAuth)", () => {
  it("accepts a valid token and returns the Privy user id; the JWKS URL is the app's", async () => {
    const k = await keys(); const p = createPrivyAuth({ appId: APP_ID, appSecret: "x".repeat(12), keys: k.getKey });
    expect(await p.verify(await mint(k.signer))).toEqual({ userId: DID });
    expect(jwksUrl("abc")).toBe("https://auth.privy.io/api/v1/apps/abc/jwks.json");
  });
  it("rejects: wrong signing key, wrong issuer, wrong audience, expired, no Privy DID, garbage", async () => {
    const k = await keys(); const p = createPrivyAuth({ appId: APP_ID, appSecret: "x".repeat(12), keys: k.getKey });
    for (const t of [await mint(k.other), await mint(k.signer, { iss: "evil.io" }), await mint(k.signer, { aud: "another-app" }), await mint(k.signer, { exp: Math.floor(Date.now() / 1000) - 60 }), await mint(k.signer, { sub: "user-1" }), "not.a.jwt", ""]) {
      await expect(p.verify(t)).rejects.toThrow();
    }
  });
  it("rejects an HS256 token (algorithm confusion) and an unknown kid", async () => {
    const k = await keys(); const p = createPrivyAuth({ appId: APP_ID, appSecret: "x".repeat(12), keys: k.getKey });
    const hs = await new SignJWT({}).setProtectedHeader({ alg: "HS256", kid: "k1" }).setSubject(DID).setIssuer("privy.io").setAudience(APP_ID).setExpirationTime("1h").sign(new TextEncoder().encode("0123456789abcdef0123456789abcdef"));
    await expect(p.verify(hs)).rejects.toThrow();
    await expect(p.verify(await mint(k.signer, { kid: "nope" }))).rejects.toThrow();
  });
});

describe("T-PRIVY-02 address mapping (stellarWallets)", () => {
  it("returns only valid Stellar wallets of that user (other chains and malformed addresses ignored); sends the app secret as Basic auth", async () => {
    const g = Keypair.random().publicKey();
    const p = createPrivyAuth({ appId: APP_ID, appSecret: "secret-value-xyz", fetchImpl: apiFetch({ [DID]: [wallet(g), wallet("0xabc", "ethereum"), wallet("GNOPE"), { type: "email", address: "a@b.c" }] }) });
    expect(await p.stellarWallets(DID)).toEqual([g]);
  });
  it("a Privy API error is an error (never an empty 'allowed' list)", async () => {
    const p = createPrivyAuth({ appId: APP_ID, appSecret: "secret-value-xyz", fetchImpl: apiFetch({}, 500) });
    await expect(p.stellarWallets(DID)).rejects.toThrow(/HTTP 500/);
    const bad = createPrivyAuth({ appId: APP_ID, appSecret: "wrong-secret-value", fetchImpl: apiFetch({ [DID]: [] }) });
    await expect(bad.stellarWallets(DID)).rejects.toThrow(/HTTP 401/);
  });
});

describe("T-PRIVY-03 POST /auth/privy", () => {
  it("valid token + the user's own wallet -> HttpOnly session cookie for that address; /auth/me works with it", async () => {
    const g = Keypair.random().publicKey(); const { app, k } = await setup({ [DID]: [wallet(g)] });
    const r = await login(app, await mint(k.signer), g);
    expect(r.statusCode).toBe(200); expect(r.json()).toEqual({ address: g, merchant: null });
    const setC = String(r.headers["set-cookie"]);
    expect(setC).toContain("HttpOnly"); expect(setC).toContain("SameSite=Lax");
    const token = setC.split(";")[0].split("=")[1];
    expect(readSession(testCfg().SESSION_SECRET, token, T0)).toBe(g);
    const me = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie: `${COOKIE}=${token}` } });
    expect(me.json().address).toBe(g);
  });
  it("a wallet with a shop comes back with that shop", async () => {
    const g = Keypair.random().publicKey(); const { app, db, k } = await setup({ [DID]: [wallet(g)] });
    upsertMerchant(db, { name: "Warung Sari", owner_pk: g, treasury_id: TREASURY, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
    expect((await login(app, await mint(k.signer), g)).json().merchant.name).toBe("Warung Sari");
  });
  it("T-PRIVY-04 an address that is NOT one of the user's wallets is refused (someone else's G, or a made-up one); no cookie", async () => {
    const mine = Keypair.random().publicKey(), victim = Keypair.random().publicKey(); const { app, k } = await setup({ [DID]: [wallet(mine)] });
    const r = await login(app, await mint(k.signer), victim);
    expect(r.statusCode).toBe(401); expect(r.json().reason).toBe("address_not_owned"); expect(r.headers["set-cookie"]).toBeUndefined();
  });
  it("T-PRIVY-05 forged / expired / foreign-app tokens -> 401 invalid_token; bad body -> 400; bad origin -> 403; Privy API down -> 502", async () => {
    const g = Keypair.random().publicKey(); const { app, k } = await setup({ [DID]: [wallet(g)] });
    for (const t of [await mint(k.other), await mint(k.signer, { aud: "x" }), await mint(k.signer, { exp: Math.floor(Date.now() / 1000) - 5 })]) {
      const r = await login(app, t, g); expect(r.statusCode).toBe(401); expect(r.json().reason).toBe("invalid_token"); expect(r.headers["set-cookie"]).toBeUndefined();
    }
    expect((await login(app, await mint(k.signer), "GNOPE")).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/auth/privy", headers: OH, payload: {} })).statusCode).toBe(400);
    expect((await login(app, await mint(k.signer), g, { origin: "https://evil.example" })).statusCode).toBe(403);
    const down = await setup({}, { verify: async () => ({ userId: DID }), stellarWallets: async () => { throw new Error("down"); } });
    expect((await login(down.app, "t".repeat(30), g)).statusCode).toBe(502);
  });
  it("without Privy configured the route answers 503 and wallet-signature login is untouched", async () => {
    const db = openDb(":memory:");
    const app = await buildApp({ db, cfg: testCfg(), chain: new FakeChain(), now: () => T0, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 1, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) });
    expect((await login(app, "t".repeat(30), Keypair.random().publicKey())).statusCode).toBe(503);
    expect((await app.inject({ method: "POST", url: "/auth/nonce", headers: OH, payload: { address: Keypair.random().publicKey() } })).statusCode).toBe(200);
  });
  it("T-PRIVY-06 rate limit: the 31st attempt in a minute from one IP is 429", async () => {
    const g = Keypair.random().publicKey(); const { app, k } = await setup({ [DID]: [wallet(g)] }); const t = await mint(k.other);
    let last = 0; for (let i = 0; i < 31; i++) last = (await login(app, t, g)).statusCode;
    expect(last).toBe(429);
  });
});

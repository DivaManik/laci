// T-PROXY-05..08: the API behind the web's /api rewrite (Vercel -> Caddy -> backend). The browser talks to the web origin only; the backend sees the
// web's address in `Origin`, Vercel's/Caddy's headers in X-Forwarded-*, and its own host in `Host`. Checks run against the real route code.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { buildApp } from "./routes.js";
import { COOKIE } from "./session.js";
import { upsertMerchant } from "../db/repo.js";
import { openDb } from "../db/migrate.js";
import { FakeChain, TREASURY, T0, testCfg } from "../testkit.js";

const WEB = "https://laci-demo.vercel.app";
const BACKEND_HOST = "laci-backend.duckdns.org";
// What a request looks like after Vercel's server-side proxy and Caddy: Origin = the web (set by the browser), Host = the backend, X-Forwarded-* from the proxies.
const viaProxy = (extra: Record<string, string> = {}) => ({ origin: WEB, host: BACKEND_HOST, "x-forwarded-host": "laci-demo.vercel.app", "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.7", ...extra });
const sep53 = (kp: Keypair, m: string) => Buffer.from(kp.sign(createHash("sha256").update("Stellar Signed Message:\n" + m).digest())).toString("base64");

async function setup(cfg: Partial<ReturnType<typeof testCfg>> = {}) {
  const db = openDb(":memory:"); const owner = Keypair.random();
  upsertMerchant(db, { name: "Shop A", owner_pk: owner.publicKey(), treasury_id: TREASURY, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
  const app = await buildApp({ db, cfg: testCfg({ NODE_ENV: "production", PUBLIC_BASE_URL: WEB, WEB_ORIGINS: WEB, ...cfg }), chain: new FakeChain(), now: () => T0,
    indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 5, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) });
  const signIn = async () => {
    const n = (await app.inject({ method: "POST", url: "/auth/nonce", headers: viaProxy(), payload: { address: owner.publicKey() } })).json();
    const r = await app.inject({ method: "POST", url: "/auth/verify", headers: viaProxy(), payload: { address: owner.publicKey(), message: n.message, signature: sep53(owner, n.message) } });
    return { r, n, cookie: String(r.headers["set-cookie"] ?? "").split(";")[0] };
  };
  return { app, owner, signIn };
}

describe("T-PROXY-05 sign-in through the proxy", () => {
  it("Origin = the web address passes; the message is built for the web origin; the cookie is HttpOnly + SameSite=Lax + Secure and has no Domain", async () => {
    const { signIn, owner } = await setup(); const { r, n } = await signIn();
    expect(r.statusCode).toBe(200); expect(r.json().address).toBe(owner.publicKey());
    expect(n.message).toContain(`URI: ${WEB}`); expect(n.message).not.toContain(BACKEND_HOST);
    const sc = String(r.headers["set-cookie"]);
    expect(sc).toMatch(new RegExp(`^${COOKIE}=`)); for (const f of ["HttpOnly", "SameSite=Lax", "Path=/", "; Secure"]) expect(sc).toContain(f);
    expect(sc).not.toMatch(/Domain=/i); // host-only: the browser stores it for the web's own domain, which is what /api needs
  });
  it("a trailing slash on WEB_ORIGINS / PUBLIC_BASE_URL does not matter", async () => {
    const { signIn } = await setup({ WEB_ORIGINS: WEB + "/", PUBLIC_BASE_URL: WEB + "/" }); expect((await signIn()).r.statusCode).toBe(200);
  });
  it("X-Forwarded-Host / Proto do not make a foreign Origin acceptable", async () => {
    const { app, owner } = await setup();
    const r = await app.inject({ method: "POST", url: "/auth/nonce", headers: viaProxy({ origin: "https://evil.example" }), payload: { address: owner.publicKey() } });
    expect(r.statusCode).toBe(403);
    const none = await app.inject({ method: "POST", url: "/auth/nonce", headers: { host: BACKEND_HOST, "x-forwarded-host": "laci-demo.vercel.app", "x-forwarded-proto": "https" }, payload: { address: owner.publicKey() } });
    expect(none.statusCode).toBe(403); // no Origin at all: refused, the forwarded host is not a substitute
  });
});

describe("T-PROXY-06 cookie-authenticated calls through the proxy", () => {
  it("POST with Origin = web and the cookie works; a foreign Origin is refused (nothing created); GET needs no Origin", async () => {
    const { app, signIn } = await setup(); const { cookie } = await signIn();
    const ok = await app.inject({ method: "POST", url: "/invoices", headers: viaProxy({ cookie }), payload: { amount: "5" } });
    expect(ok.statusCode).toBe(201);
    const bad = await app.inject({ method: "POST", url: "/invoices", headers: viaProxy({ cookie, origin: "https://evil.example" }), payload: { amount: "5" } });
    expect(bad.statusCode).toBe(403); expect(bad.json().error).toBe("origin_not_allowed");
    const list = await app.inject({ method: "GET", url: "/invoices", headers: { cookie, host: BACKEND_HOST, "x-forwarded-proto": "https" } });
    expect(list.statusCode).toBe(200); expect(list.json()).toHaveLength(1);
  });
  it("T-PROXY-07 pay_url comes from PUBLIC_BASE_URL (the web), never from the request's Host / X-Forwarded-Host", async () => {
    const { app, signIn } = await setup(); const { cookie } = await signIn();
    const r = await app.inject({ method: "POST", url: "/invoices", headers: viaProxy({ cookie, "x-forwarded-host": "evil.example" }), payload: { amount: "5" } });
    expect(r.statusCode).toBe(201); expect(r.json().pay_url).toBe(`${WEB}/pay/${r.json().id}`);
    expect(JSON.stringify(r.json())).not.toContain(BACKEND_HOST);
  });
  it("CORS: the web origin gets credentials CORS (for direct use); a foreign origin gets none", async () => {
    const { app } = await setup();
    const ok = await app.inject({ method: "OPTIONS", url: "/invoices", headers: { origin: WEB, "access-control-request-method": "POST" } });
    expect(ok.headers["access-control-allow-origin"]).toBe(WEB); expect(ok.headers["access-control-allow-credentials"]).toBe("true");
    const bad = await app.inject({ method: "OPTIONS", url: "/invoices", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("T-PROXY-08 per-IP rate limits behind a proxy (TRUST_PROXY)", () => {
  const hit = (app: any, ip: string, remoteAddress = "127.0.0.1") => app.inject({ method: "GET", url: "/names/check", query: { name: "Kopi" }, remoteAddress, headers: { "x-forwarded-for": ip } });
  it("default (unset): every caller looks like the socket's address, so X-Forwarded-For is ignored and cannot be used to dodge the limit", async () => {
    const { app } = await setup();
    for (let i = 0; i < 60; i++) await hit(app, `198.51.100.${i}`);
    expect((await hit(app, "198.51.100.200")).statusCode).toBe(429);
  });
  it("TRUST_PROXY=loopback: X-Forwarded-For from the local proxy is the caller; a peer that is not the proxy cannot spoof it", async () => {
    const { app } = await setup({ TRUST_PROXY: "loopback" });
    for (let i = 0; i < 60; i++) await hit(app, "203.0.113.7");
    expect((await hit(app, "203.0.113.7")).statusCode).toBe(429);   // that caller used up its 60
    expect((await hit(app, "203.0.113.8")).statusCode).not.toBe(429); // another caller is unaffected
    // a direct (non-loopback) peer: its own header is ignored, it is counted as 192.0.2.50
    for (let i = 0; i < 60; i++) await hit(app, `10.9.9.${i}`, "192.0.2.50");
    expect((await hit(app, "10.9.9.200", "192.0.2.50")).statusCode).toBe(429);
  });
});

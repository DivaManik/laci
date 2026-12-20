// Wallet login: single-use nonces (spec 8.6.2), SEP-53 message signature check, HMAC-signed session cookie.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Keypair, StrKey } from "@stellar/stellar-sdk";

export const COOKIE = "laci_session";
export const NONCE_TTL_SEC = 300;
const MAX_PER_ADDRESS = 5, MAX_TOTAL = 10_000;

export interface NonceRec { address: string; origin: string; message: string; expires_at: number }

/** The exact text the wallet signs. Built by the server only; /auth/verify compares byte for byte. */
export function buildMessage(o: { origin: string; address: string; nonce: string; issuedAt: number; expiresAt: number }): string {
  const host = new URL(o.origin).host;
  const iso = (t: number) => new Date(t * 1000).toISOString();
  return [
    `${host} wants you to sign in with your Stellar account:`, o.address, "",
    "Sign in to Laci. No fee, no transaction.", "",
    `URI: ${o.origin}`, "Network: Stellar testnet", `Nonce: ${o.nonce}`,
    `Issued At: ${iso(o.issuedAt)}`, `Expiration Time: ${iso(o.expiresAt)}`,
  ].join("\n");
}

export class NonceStore {
  private m = new Map<string, NonceRec>();
  constructor(private now: () => number) {}
  private sweep() { const t = this.now(); for (const [k, v] of this.m) if (v.expires_at <= t) this.m.delete(k); }
  issue(address: string, origin: string): { nonce: string; message: string; expires_at: number } | null {
    this.sweep();
    if (this.m.size >= MAX_TOTAL) return null;
    let open = 0; for (const v of this.m.values()) if (v.address === address) open++;
    if (open >= MAX_PER_ADDRESS) { // drop this address's oldest instead of refusing: a user who reloads must be able to retry
      for (const [k, v] of this.m) if (v.address === address) { this.m.delete(k); break; }
    }
    const nonce = randomBytes(16).toString("hex"), issuedAt = this.now(), expires_at = issuedAt + NONCE_TTL_SEC;
    const message = buildMessage({ origin, address, nonce, issuedAt, expiresAt: expires_at });
    this.m.set(nonce, { address, origin, message, expires_at });
    return { nonce, message, expires_at };
  }
  /** Removes and returns the record on the first call (success or not): a nonce is never usable twice. */
  consume(nonce: string): NonceRec | undefined { const r = this.m.get(nonce); this.m.delete(nonce); return r; }
  get size() { return this.m.size; }
}

export const nonceOf = (message: string): string | null => /^Nonce: ([0-9a-f]{32})$/m.exec(message)?.[1] ?? null;

/** SEP-53: ed25519 over sha256("Stellar Signed Message:\n" + message). Signature as base64 or hex. */
export function verifyMessageSignature(address: string, message: string, signature: string): boolean {
  if (!StrKey.isValidEd25519PublicKey(address)) return false;
  const payload = createHash("sha256").update("Stellar Signed Message:\n" + message, "utf8").digest();
  const sigs = /^[0-9a-fA-F]{128}$/.test(signature) ? [Buffer.from(signature, "hex")] : [Buffer.from(signature, "base64")];
  try { return sigs.some((s) => s.length === 64 && Keypair.fromPublicKey(address).verify(payload, s)); } catch { return false; }
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
export function signSession(secret: string, address: string, now: number, ttlSec: number): string {
  const body = b64u(JSON.stringify({ a: address, iat: now, exp: now + ttlSec }));
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}
/** Returns the wallet address, or null for a missing / forged / expired token. */
export function readSession(secret: string, token: string | undefined, now: number): string | null {
  if (!token) return null;
  const [body, mac, ...rest] = token.split(".");
  if (!body || !mac || rest.length) return null;
  const want = createHmac("sha256", secret).update(body).digest();
  const got = Buffer.from(mac, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const j = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { a?: unknown; exp?: unknown };
    if (typeof j.a !== "string" || typeof j.exp !== "number" || j.exp <= now || !StrKey.isValidEd25519PublicKey(j.a)) return null;
    return j.a;
  } catch { return null; }
}

export function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? "").split(";")) { const i = part.indexOf("="); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
  return out;
}
export function setCookie(token: string, ttlSec: number, secure: boolean): string {
  return `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${ttlSec}${secure ? "; Secure" : ""}`;
}
export function clearCookie(secure: boolean): string {
  return `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? "; Secure" : ""}`;
}

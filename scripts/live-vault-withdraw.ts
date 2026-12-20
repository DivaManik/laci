// LIVE test of "Withdraw from vault" on testnet (NOT part of the automated suites). Target = the Brew & Co. treasury, owner key = OWNER_SECRET (local .env).
// Starts its own backend (temp DB, port LIVE_PORT, keeper OFF), signs in as the owner (SEP-53), then:
//   empty vault -> 409; fund Brew with USDC; sweep() -> money in the vault; POST /treasury/vault-withdraw -> unsigned XDR -> sign with the owner key -> /tx/submit
//   -> vault 0, cash back, `exit` event indexed; finally the cash is sent back to the owner so Brew ends where it began.
// Usage: tsx scripts/live-vault-withdraw.ts [treasury]    (evidence JSON -> data/live-vault-withdraw.json)
import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Address, Transaction, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { formatUsdc } from "@laci/shared";
import { PASSPHRASE, envKeypair, invoke, simulateRead } from "./gates/_common.js";
import { assertOwnerCall, decodeOwnerXdr } from "./lib/xdrcheck.js";
import { start, stop, waitFor } from "./lib/proc.js";

const U = 10_000_000n;
const BREW = process.argv[2] ?? "CATQCMZBILECNLEA52GB7SVR5GHETMCVTRQUETHARVSKE7OWFL7CMCVB";
const PORT = process.env.LIVE_PORT ?? "8798", API = `http://localhost:${PORT}`, ORIGIN = "http://localhost:3198";
const USDC = process.env.USDC_SAC!, owner = envKeypair("OWNER_SECRET");
const A = (s: string) => new Address(s).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const read = async (c: string, fn: string, a: any[] = []) => scValToNative((await simulateRead(owner.publicKey(), c, fn, a))!) as any;
const usd = (n: bigint) => formatUsdc(n, 7);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ev: Record<string, unknown> = { started: new Date().toISOString(), treasury: BREW, owner: owner.publicKey() }; let fails = 0;
const check = (ok: boolean, name: string, detail = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`); };
let cookie = "";
const api = async (path: string, method = "GET", body?: unknown) => {
  const r = await fetch(API + path, { method, headers: { cookie, origin: ORIGIN, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as any, headers: r.headers };
};
async function ownerAction(label: string, xdrB64: string, fn: string, args?: unknown[]) {
  assertOwnerCall(decodeOwnerXdr(xdrB64, PASSPHRASE), { owner: owner.publicKey(), contract: BREW, fn, args });
  const t = new Transaction(xdrB64, PASSPHRASE); t.sign(owner);
  const r = await api("/tx/submit", "POST", { xdr: t.toXDR() });
  if (r.status !== 200) throw new Error(`submit ${label}: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  ev[label] = r.json.hash; console.log(`  tx [${label}] ${r.json.hash}`); return r.json.hash as string;
}
const bal = async () => (await read(BREW, "balances")) as { op: bigint; vault_shares: bigint; vault_value: bigint; total: bigint };

const cfg = await read(BREW, "config");
if (cfg.owner !== owner.publicKey()) throw new Error("treasury owner != OWNER_SECRET key (refusing to act)");
if (cfg.paused) throw new Error("treasury is paused (refusing)");
const b0 = await bal(); ev.before = Object.fromEntries(Object.entries(b0).map(([k, v]) => [k, v.toString()])); console.log("before:", JSON.stringify(ev.before));
const ledger = (await (await fetch(process.env.RPC_URL!, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }) })).json() as any).result.sequence;
const dir = mkdtempSync(join(tmpdir(), "laci-live-"));
const be = start("backend", "npx", ["tsx", "apps/backend/src/index.ts"], { log: join(dir, "backend.log"), env: {
  LACI_ENV_FILE: "none", RPC_URL: process.env.RPC_URL, USDC_SAC: USDC, DEFINDEX_VAULT: cfg.vault, TREASURY_ID: BREW, INDEXER_START_LEDGER: String(ledger), OWNER_PUBLIC: owner.publicKey(),
  MERCHANT_NAME: "Brew & Co.", SESSION_SECRET: randomBytes(32).toString("hex"), DB_PATH: join(dir, "live.db"), PORT, PUBLIC_BASE_URL: ORIGIN, WEB_ORIGINS: ORIGIN, INDEXER_POLL_MS: "2000",
  PRESET: "balanced", WEEKLY_OUTFLOW_USDC: "500", MERCHANT_API_KEY: "", KEEPER_SECRET: "", DEMO_PAYER_SECRET: "", OWNER_SECRET: "", DEMO_PAY_ENABLED: "0", PRIVY_APP_ID: "", PRIVY_APP_SECRET: "", SPONSOR_SECRET: "" } });
try {
  await waitFor(API + "/health");
  // sign in with the owner wallet key (SEP-53), the same message flow the browser wallet uses
  const n = (await api("/auth/nonce", "POST", { address: owner.publicKey() })).json;
  const sig = Buffer.from(owner.sign(createHash("sha256").update("Stellar Signed Message:\n" + n.message).digest())).toString("base64");
  const v = await api("/auth/verify", "POST", { address: owner.publicKey(), message: n.message, signature: sig });
  cookie = String(v.headers.get("set-cookie") ?? "").split(";")[0];
  check(v.status === 200 && v.json.merchant?.treasury_id === BREW, "0. owner signed in; session shop = Brew & Co.", `status ${v.status}`);

  // 1. empty vault -> 409 (only meaningful when the vault really is empty)
  if (b0.vault_shares === 0n) { const r = await api("/treasury/vault-withdraw", "POST", {}); check(r.status === 409 && r.json.error === "vault_empty", "1. empty vault -> 409 vault_empty", `${r.status} ${JSON.stringify(r.json)}`); }

  // 2. fund Brew (owner -> treasury) and sweep (anyone may call sweep)
  if (b0.vault_shares === 0n) {
    const fund = await invoke(owner, USDC, "transfer", [A(owner.publicKey()), A(BREW), i128(400n * U)]); ev.fund_400 = fund.hash; console.log("  tx [fund 400 USDC owner -> Brew]", fund.hash);
    const sw = await invoke(owner, BREW, "sweep", []); ev.sweep = sw.hash; console.log("  tx [sweep]", sw.hash);
  }
  const b1 = await bal(); ev.vault_before_withdraw = { shares: b1.vault_shares.toString(), value: b1.vault_value.toString(), op: b1.op.toString() };
  check(b1.vault_shares > 0n, "2. Brew now has vault shares", `vault ${usd(b1.vault_value)} USDC, cash ${usd(b1.op)}`);
  await until(async () => (await api("/treasury")).json.balances?.vault_shares !== "0", 20_000); // the API serves this from a cache; the next call re-reads the chain

  // 3. the button's path: unsigned XDR -> owner signs -> submit
  const r = await api("/treasury/vault-withdraw", "POST", {});
  check(r.status === 200 && BigInt(r.json.vault_value) === b1.vault_value, "3. POST /treasury/vault-withdraw -> 200 with the vault value", `${r.status} vault_value=${usd(BigInt(r.json.vault_value ?? 0))}`);
  const hash = await ownerAction("vault_withdraw_all", r.json.xdr, "vault_withdraw_all", []);

  // 4. result
  const b2 = await bal(); ev.after = Object.fromEntries(Object.entries(b2).map(([k, v]) => [k, v.toString()]));
  check(b2.vault_shares === 0n && b2.vault_value === 0n, "4. vault is empty on-chain", JSON.stringify(ev.after));
  check(b2.op >= b1.op + b1.vault_value - 1n, "   cash grew by about the vault value", `${usd(b1.op)} -> ${usd(b2.op)} USDC`);
  const t = (await api("/treasury")).json;
  check(t.balances.vault_shares === "0" && t.balances.op === b2.op.toString(), "5. GET /treasury shows the new state right after submit (cache refreshed)", `cached=${t.cached}`);
  const exit = await until(async () => (await api("/activity?limit=20")).json.items?.find((i: any) => i.detail === "exit" && i.tx_hash === hash), 40_000);
  check(!!exit, "6. indexer stored the `exit` event in the history", exit ? `amount ${usd(BigInt(exit.amount))} USDC, ledger ${exit.ledger}` : "");
  const e2 = (await api("/treasury/vault-withdraw", "POST", {})); check(e2.status === 409, "7. a second click is refused: 409 vault_empty", String(e2.status));

  // 5. give the test money back: Brew cash -> owner (owner-signed withdraw through the same API)
  if (b0.vault_shares === 0n && b0.op === 0n) {
    const w = await api("/treasury/withdraw", "POST", { to: owner.publicKey(), amount: usd(b2.op).replace(/\.?0+$/, "") });
    if (w.status !== 200) throw new Error(`withdraw xdr ${w.status} ${JSON.stringify(w.json)}`);
    await ownerAction("return_cash", w.json.xdr, "withdraw", [owner.publicKey(), b2.op, 0n]);
    const b3 = await bal(); check(b3.total === 0n, "8. Brew restored to 0 (test money returned to the owner)", `total ${usd(b3.total)}`);
  }
} finally { stop(be); await sleep(500); rmSync(dir, { recursive: true, force: true }); }
async function until<T>(fn: () => Promise<T>, ms: number): Promise<T | undefined> { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) return undefined; await sleep(1500); } }
mkdirSync("data", { recursive: true });
ev.finished = new Date().toISOString(); ev.failures = fails; writeFileSync("data/live-vault-withdraw.json", JSON.stringify(ev, null, 2));
console.log(fails ? `\n${fails} FAILED` : "\nALL PASS"); process.exit(fails ? 1 : 0);

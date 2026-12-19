// LIVE owner-action test against a RUNNING backend and its REAL treasury (testnet USDC, small amounts). NOT part of the automated suites.
// Same flow as the UI, minus the browser wallet: backend returns an UNSIGNED XDR -> this script signs it with OWNER_SECRET (local .env) -> POST /tx/submit.
// => proves the backend/contract/indexer path. It does NOT prove Freighter signing (T-WEB-05 via wallet stays untested by this script).
// Steps: invoice 4 USDC -> 🧪 demo payer pays 4.5 -> indexer: overpaid + refund proposed 0.50 -> owner-signed refund -> verify
//        (optional --extras) withdraw 2 USDC to the owner, pause, unpause -> restore state.
// Usage: tsx scripts/live-refund-test.ts [--extras]      (API at LIVE_API, default http://localhost:8787; evidence JSON -> data/live-refund-test.json)
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { Address, Transaction, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { formatUsdc } from "@laci/shared";
import { PASSPHRASE, envKeypair, invoke, simulateRead } from "./gates/_common.js";
import { assertOwnerCall, decodeOwnerXdr } from "./lib/xdrcheck.js";

const U = 10_000_000n;
const API = process.env.LIVE_API ?? "http://localhost:8787";
const KEY = process.env.MERCHANT_API_KEY!, T = process.env.TREASURY_ID!, USDC = process.env.USDC_SAC!;
const owner = envKeypair("OWNER_SECRET"), payer = envKeypair("DEMO_PAYER_SECRET");
const extras = process.argv.includes("--extras");
const A = (s: string) => new Address(s).toScVal();
const usd = (n: bigint) => formatUsdc(n, 7);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const read = async (c: string, fn: string, a: any[] = []) => scValToNative((await simulateRead(owner.publicKey(), c, fn, a))!) as any;
const usdcOf = (pk: string) => read(USDC, "balance", [A(pk)]) as Promise<bigint>;
async function api(path: string, method = "GET", body?: unknown) {
  const r = await fetch(API + path, { method, headers: { "x-api-key": KEY, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 200)}`); return JSON.parse(t);
}
async function until<T>(label: string, fn: () => Promise<T | undefined | false>, ms: number, every = 1500) {
  const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v as T; if (Date.now() - t0 > ms) throw new Error(`timeout waiting for: ${label}`); await sleep(every); }
}
const ev: Record<string, unknown> = { started: new Date().toISOString(), treasury: T, owner: owner.publicKey() }; const rows: [boolean, string, string][] = [];
const check = (ok: boolean, name: string, detail = "") => { rows.push([ok, name, detail]); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`); };
/** Request the unsigned XDR, assert what it is, sign with the owner key, submit through the backend. */
async function ownerAction(label: string, xdrB64: string, fn: string, args?: unknown[]) {
  assertOwnerCall(decodeOwnerXdr(xdrB64, PASSPHRASE), { owner: owner.publicKey(), contract: T, fn, args });
  const t = new Transaction(xdrB64, PASSPHRASE); t.sign(owner);
  const r = await api("/tx/submit", "POST", { xdr: t.toXDR() });
  ev[label] = r.hash; console.log(`  tx [${label}] ${r.hash}`); return r.hash as string;
}

const health = await (await fetch(API + "/health")).json() as any;
const t0 = await api("/treasury");
if (t0.treasury_id !== T) throw new Error("backend treasury != TREASURY_ID in .env (refusing to act)");
if (t0.config.owner !== owner.publicKey()) throw new Error("treasury owner != OWNER_PUBLIC key (refusing to act)");
check(health.rpc_ok === true && health.lag_ledgers <= 3, "preflight: backend healthy, lag small", JSON.stringify(health).slice(0, 140));
const before = { balances: t0.balances, paused: t0.config.paused, params: t0.config.params, preset: t0.preset, weekly: t0.weekly_outflow };
ev.before = before; console.log("before:", JSON.stringify(before));
if (t0.config.paused) throw new Error("treasury is paused: refusing (restore state first)");

// payer needs ≥ 5 USDC (owner tops up 10 from its own test balance if short)
if ((await usdcOf(payer.publicKey())) < 5n * U) { const r = await invoke(owner, USDC, "transfer", [A(owner.publicKey()), A(payer.publicKey()), nativeToScVal(10n * U, { type: "i128" })]); ev.topup_payer = r.hash; console.log("  tx [topup] 10 USDC owner -> payer", r.hash); }

// 1. invoice
const inv = await api("/invoices", "POST", { amount: "4", description: "tes refund otomatis" });
ev.invoice = inv.id; check(inv.id >= 1001 && /^W[A-Z2-7]{68}$/.test(inv.w_address), "1. invoice 4 USDC created", `id=${inv.id}`);

// 2. pay 4.5 with the demo payer SCRIPT (not a wallet)
const payerBefore = await usdcOf(payer.publicKey());
const p = spawnSync("npx", ["tsx", "scripts/demo-payer.ts", String(inv.id), "4.5"], { shell: true, encoding: "utf8", env: { ...process.env, PUBLIC_API_URL: API } });
const payOut = JSON.parse((p.stdout.trim().split("\n").filter((l) => l.startsWith("{")).pop()) ?? "{}");
if (!payOut.tx) throw new Error("demo-payer failed: " + (p.stderr || p.stdout).slice(0, 300));
ev.pay_tx = payOut.tx; console.log("  tx [pay] 4.5 USDC (🧪 demo payer script)", payOut.tx);

// 3. indexer: overpaid + refund proposed 0.50
const d = await until("overpaid + refund proposed", async () => { const x = await api(`/invoices/${inv.id}`); return x.status === "overpaid" && x.refund?.status === "proposed" ? x : undefined; }, 90_000);
check(d.paid_total === String(45n * U / 10n) && d.refund.amount === String(U / 2n) && d.refund.to_addr === payer.publicKey(), "3. indexer: overpaid, refund proposed 0.50 to the payer address", `paid_total=${usd(BigInt(d.paid_total))} refund=${usd(BigInt(d.refund.amount))} status=${d.status}`);

// 4. owner-signed refund
const rx = await api(`/invoices/${inv.id}/refund`, "POST", {});
const opBeforeRefund = BigInt((await api("/treasury")).balances.op);
const payerPre = await usdcOf(payer.publicKey());
const refundTx = await ownerAction("refund_tx", rx.xdr, "refund", [payer.publicKey(), U / 2n, BigInt(inv.id)]);
const payerPost = await usdcOf(payer.publicKey());
check(payerPost - payerPre === U / 2n, "4a. recipient received exactly +0.50", `Δ=${usd(payerPost - payerPre)}`);
const fin = await until("invoice paid + refund confirmed", async () => { const x = await api(`/invoices/${inv.id}`); return x.status === "paid" && x.refund && x.refund.status !== "proposed" ? x : undefined; }, 90_000);
check(true, "4b. invoice -> paid, refund status final", `status=${fin.status} refund.status=${fin.refund.status} refund.tx=${(fin.refund.tx_hash ?? "").slice(0, 12)}…`);
check(fin.refund.tx_hash === refundTx, "4c. refund record links the submitted tx", `${String(fin.refund.tx_hash).slice(0, 12)}…`);
const act = (await api("/activity?limit=300")).items as any[];
const rEv = act.find((x) => x.source === "treasury" && x.detail === "refund" && x.tx_hash === refundTx);
check(!!rEv && String(JSON.parse(rEv.data_json).invoice_id) === String(inv.id) && rEv.amount === String(U / 2n), "4d. refund event in activity (invoice_id, amount 0.50)", rEv ? rEv.data_json : "missing");
const after = await api("/treasury"); const bal = await read(T, "balances");
const expectedOp = BigInt(before.balances.op) + 45n * U / 10n - U / 2n;
check(BigInt(after.balances.op) === bal.op && bal.op === expectedOp && BigInt(after.balances.total) === bal.total, "4e. treasury balances consistent (API = chain; op = before + 4.50 − 0.50)", `op ${usd(BigInt(before.balances.op))} -> ${usd(bal.op)} (expected ${usd(expectedOp)}), vault ${usd(bal.vault_value)}`);
void opBeforeRefund; void payerBefore;

// 5. extras: withdraw 2 USDC to the owner, pause, unpause
if (extras) {
  const ownerPre = await usdcOf(owner.publicKey()), opPre = BigInt((await api("/treasury")).balances.op);
  const wx = await api("/treasury/withdraw", "POST", { to: owner.publicKey(), amount: "2", reference: 4 });
  await ownerAction("withdraw_tx", wx.xdr, "withdraw", [owner.publicKey(), 2n * U, 4n]);
  const ownerPost = await usdcOf(owner.publicKey());
  const wEv = await until("withdraw event", async () => (await api("/activity?limit=300")).items.find((x: any) => x.source === "treasury" && x.detail === "withdraw" && x.tx_hash === ev.withdraw_tx), 60_000);
  check(ownerPost - ownerPre === 2n * U && BigInt((await read(T, "balances")).op) === opPre - 2n * U && !!wEv, "5a. withdraw 2 USDC to owner: owner +2.00, treasury op −2.00, withdraw event", `owner Δ=${usd(ownerPost - ownerPre)}`);
  await ownerAction("pause_tx", (await api("/treasury/pause", "POST", { paused: true })).xdr, "set_paused", [true]);
  const paused = (await read(T, "config")).paused === true; const ui = (await api("/treasury")).config.paused === true;
  check(paused && ui, "5b. pause: config().paused = true (chain and API)");
  await ownerAction("unpause_tx", (await api("/treasury/pause", "POST", { paused: false })).xdr, "set_paused", [false]);
  check((await read(T, "config")).paused === false, "5c. unpause: config().paused = false");
}

// restore check: preset + params unchanged, not paused
const end = await api("/treasury");
check(end.config.paused === false && end.preset === before.preset && JSON.stringify(end.config.params) === JSON.stringify(before.params), "6. state restored: not paused, preset and params unchanged", `preset=${end.preset}`);
ev.after = { balances: end.balances, paused: end.config.paused, preset: end.preset }; ev.rows = rows; ev.finished = new Date().toISOString();
writeFileSync("data/live-refund-test.json", JSON.stringify(ev, null, 2));
console.log(`LIVE TEST: ${rows.every((r) => r[0]) ? "ALL PASS" : "FAILURES"} (${rows.filter((r) => r[0]).length}/${rows.length})`);
process.exit(rows.every((r) => r[0]) ? 0 : 1);

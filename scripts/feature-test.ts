// Feature tests that are not covered by the Kopi Nusantara E2E: security basics, on-chain owner/keeper features (sweep, refill, withdraw, refund,
// set_params, set_paused, vault_withdraw_all, non-owner rejection) and indexer recovery after the backend is killed and restarted.
// REAL testnet, own fresh treasury, own DB (data/feature-test.db), own port (FT_PORT, default 8790) -> safe next to a developer's running stack.
// Owner key (OWNER_SECRET from the local .env) is used ONLY on this test treasury. Payer = 🧪 demo payer script (not a wallet).
// Usage: tsx scripts/feature-test.ts      -> writes docs/feature-test-run-<date>.md
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { Address, Keypair, Transaction, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { formatUsdc, presetParams } from "@laci/shared";
import { deployTreasury } from "./lib/deploy.js";
import { paramsToScVal } from "../apps/backend/src/api/routes.js";
import { start, stop, waitFor, type Managed } from "./lib/proc.js";
import { PASSPHRASE, envKeypair, invoke, simulateRead } from "./gates/_common.js";

const U = 10_000_000n;
const USDC = process.env.USDC_SAC!;
const PORT = process.env.FT_PORT ?? "8790";
const API = `http://localhost:${PORT}`;
const KEY = process.env.MERCHANT_API_KEY!;
const date = new Date().toISOString().slice(0, 10);
const OUT = new URL(`../docs/feature-test-run-${date}.md`, import.meta.url);
const DB = "data/feature-test.db";

const owner = envKeypair("OWNER_SECRET"), payer = envKeypair("DEMO_PAYER_SECRET"), supplier = envKeypair("SUPPLIER_SECRET");
const A = (s: string) => new Address(s).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
const usd = (n: bigint) => formatUsdc(n, 7);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const read = async (c: string, fn: string, a: any[] = []) => scValToNative((await simulateRead(owner.publicKey(), c, fn, a))!) as any;
const within = (a: bigint, e: bigint, permille = 1n) => (a > e ? a - e : e - a) <= (e * permille) / 1000n + 2n;
const SECRETS = ["OWNER_SECRET", "KEEPER_SECRET", "DEMO_PAYER_SECRET", "SUPPLIER_SECRET", "MERCHANT_API_KEY"].map((k) => process.env[k]).filter(Boolean) as string[];

async function http(path: string, o: { method?: string; key?: string | null; body?: unknown } = {}) {
  const headers: Record<string, string> = {}; if (o.key !== null) headers["x-api-key"] = o.key ?? KEY; if (o.body !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(API + path, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await r.text(); let json: any; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, json, headers: r.headers };
}
const api = async (path: string, o: Parameters<typeof http>[1] = {}) => { const r = await http(path, o); if (r.status >= 300) throw new Error(`${o.method ?? "GET"} ${path} -> ${r.status} ${r.text}`); return r.json; };
async function until<T>(label: string, fn: () => Promise<T | undefined | false>, ms: number, every = 1500): Promise<{ v: T; secs: number }> {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return { v: v as T, secs: (Date.now() - t0) / 1000 }; if (Date.now() - t0 > ms) throw new Error(`timeout (${ms / 1000}s) waiting for: ${label}`); await sleep(every); }
}

const rows: { id: string; name: string; ok: boolean; detail: string }[] = []; const txs: { id: string; what: string; hash: string }[] = [];
const check = (id: string, name: string, ok: boolean, detail = "") => { rows.push({ id, name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} [${id}] ${name}${detail ? " — " + detail : ""}`); };
const tx = (id: string, what: string, hash: string) => { txs.push({ id, what, hash }); console.log(`  tx [${id}] ${what} ${hash}`); };
const safe = (m: string) => { let s = m; for (const x of SECRETS) s = s.split(x).join("<redacted>"); return s.replace(/\s+/g, " ").slice(0, 200); };

let T = ""; let backend: Managed | undefined; let startLedger = 0;
const startBackend = async () => { backend = start("backend", "npx", ["tsx", "apps/backend/src/index.ts"], { log: "data/feature-test-backend.log", env: { TREASURY_ID: T, INDEXER_START_LEDGER: String(startLedger), DB_PATH: DB, PORT, DEMO_PAY_ENABLED: "0", KEEPER_INTERVAL_MS: "5000", INDEXER_POLL_MS: "2000" } }); await waitFor(API + "/health"); };
const bal = async () => (await read(T, "balances")) as { op: bigint; vault_value: bigint; vault_shares: bigint; total: bigint };
const cfg = async () => (await read(T, "config")) as { paused: boolean; params: Record<string, bigint> };
const actions = async () => (await api("/activity?limit=300")).items as any[];
const payTo = async (w: string, amount: bigint) => (await invoke(payer, USDC, "transfer", [A(payer.publicKey()), Address.fromString(w).toScVal(), i128(amount)])).hash;
const mk = async (amount: string, description: string) => (await api("/invoices", { method: "POST", body: { amount, description } })) as { id: number; w_address: string };
const status = async (id: number) => (await api(`/invoices/${id}`)).status as string;
async function ownerSign(unsigned: string) { const t = new Transaction(unsigned, PASSPHRASE); t.sign(owner); return (await api("/tx/submit", { method: "POST", body: { xdr: t.toXDR() } })).hash as string; }
/** Expect a contract call by `kp` to be rejected (simulation fails). Returns the (redacted) error text. */
async function rejected(kp: Keypair, fn: string, args: any[]): Promise<{ failed: boolean; msg: string }> {
  try { await invoke(kp, T, fn, args); return { failed: false, msg: "UNEXPECTEDLY SUCCEEDED" }; } catch (e: any) { return { failed: true, msg: safe(String(e.message ?? e)) }; }
}

async function main() {
  // payer funds (owner -> payer top-up if needed)
  const payerBal = scValToNative((await simulateRead(owner.publicKey(), USDC, "balance", [A(payer.publicKey())]))!) as bigint;
  if (payerBal < 2500n * U) await invoke(owner, USDC, "transfer", [A(owner.publicKey()), A(payer.publicKey()), i128(2500n * U - payerBal)]);
  const dep = await deployTreasury({ note: "feature tests (scripts/feature-test.ts)" });
  T = dep.treasury_id; startLedger = dep.start_ledger; tx("0", `deploy test treasury ${T} (Seimbang W=500)`, dep.deploy_tx ?? "n/a");
  for (const f of [DB, DB + "-wal", DB + "-shm"]) rmSync(f, { force: true });
  await startBackend();
  let totalIn = 0n, totalOut = 0n;

  // ============ SECURITY ============
  const priv: [string, string, unknown?][] = [["GET", "/invoices"], ["GET", "/invoices/1001"], ["GET", "/treasury"], ["GET", "/activity"], ["POST", "/invoices", { amount: "1" }], ["POST", "/invoices/1001/refund", {}],
    ["POST", "/treasury/params", { preset: "balanced", weekly_outflow: "500" }], ["POST", "/treasury/pause", { paused: true }], ["POST", "/treasury/withdraw", { to: owner.publicKey(), amount: "1" }], ["POST", "/tx/submit", { xdr: "AAAA".repeat(10) }]];
  const noKey: string[] = [], badKey: string[] = [];
  for (const [m, p, b] of priv) {
    const a = await http(p, { method: m, key: null, body: b }); if (a.status !== 401) noKey.push(`${m} ${p}=${a.status}`);
    const c = await http(p, { method: m, key: "definitely-wrong", body: b }); if (c.status !== 401) badKey.push(`${m} ${p}=${c.status}`);
    const e = await http(p, { method: m, key: "", body: b }); if (e.status !== 401) badKey.push(`${m} ${p} (empty)=${e.status}`);
  }
  check("S-01", `all ${priv.length} private endpoints reject a missing API key with 401`, noKey.length === 0, noKey.join(", ") || "all 401");
  check("S-02", "wrong and empty API key -> 401 on all private endpoints", badKey.length === 0, badKey.join(", ") || "all 401");
  const pub = await Promise.all([http("/health", { key: null }), http("/config", { key: null }), http("/pay/999999", { key: null })]);
  check("S-03", "public endpoints stay public (/health 200, /config 200, /pay/<unknown> 404, not 401)", pub[0].status === 200 && pub[1].status === 200 && pub[2].status === 404, pub.map((r) => r.status).join("/"));
  check("S-04", "demo-pay endpoint is disabled by default (DEMO_PAY_ENABLED=0 -> 404)", (await http("/demo/pay/1001", { key: null, method: "POST", body: {} })).status === 404);
  const ac = [await http("/auth/check"), await http("/auth/check", { key: null }), await http("/auth/check", { key: "wrong" })];
  check("S-13", "login-gate endpoint /auth/check: 200 with the right key, 401 with none / wrong key", ac[0].status === 200 && ac[1].status === 401 && ac[2].status === 401, ac.map((r) => r.status).join("/"));
  const inv0 = await mk("100", "S-05 probe"); // also gives the public pay view something to show
  const bodies = [await http("/health", { key: null }), await http("/config", { key: null }), await http(`/pay/${inv0.id}`, { key: null }), await http("/invoices"), await http(`/invoices/${inv0.id}`), await http("/treasury"), await http("/activity?limit=300"),
    await http("/invoices", { key: "bad" }), await http("/pay/zzz", { key: null }), await http("/tx/submit", { method: "POST", body: { xdr: "not-xdr-not-xdr" } })];
  const blob = bodies.map((r) => r.text + JSON.stringify([...r.headers.entries()])).join("\n");
  const leaks = SECRETS.filter((s) => blob.includes(s)).length; const sLike = (blob.match(/\bS[A-Z2-7]{55}\b/g) ?? []).length;
  check("S-05", "no secret in API responses/headers (exact env secret values: 0 hits; S… secret-key pattern: 0 hits) across 10 responses", leaks === 0 && sLike === 0, `values=${leaks}, pattern=${sLike}, responses=${bodies.length}`);
  const g = await http("/tx/submit", { method: "POST", body: { xdr: "garbage-not-an-xdr" } });
  check("S-06", "/tx/submit with garbage -> error, nothing sent (non-2xx)", g.status >= 400, `status ${g.status}`);

  // ============ KEEPER + OWNER FEATURES ============
  const i1 = await mk("1200", "FT sweep"); tx("C-01", "pay invoice 1200 (🧪 demo payer)", await payTo(i1.w_address, 1200n * U)); totalIn += 1200n * U;
  const sw = await until("keeper sweep", async () => (await actions()).find((x) => x.source === "treasury" && x.detail === "swept"), 90_000, 2000);
  tx("C-01", "keeper sweep (autonomous)", sw.v.tx_hash);
  await until("settle", async () => String((await read(T, "preview"))[0]) === "None", 90_000, 3000);
  let b = await bal();
  check("C-01", "SWEEP: keeper moved the excess (1200 -> op 500, vault ≈ 700)", b.op === 500n * U && within(b.vault_value, 700n * U), `op=${usd(b.op)} vault=${usd(b.vault_value)}`);

  // ---- security / robustness checks that need a funded treasury
  const tooMuch = await http("/treasury/withdraw", { method: "POST", body: { to: supplier.publicKey(), amount: "999999" } });
  check("S-11", "withdraw of more than the treasury holds -> clean 4xx error (not a 500 stack/HostError)", tooMuch.status >= 400 && tooMuch.status < 500, `status ${tooMuch.status} ${safe(tooMuch.text).slice(0, 110)}`);
  const noRef = await http("/invoices/999999/refund", { method: "POST", body: {} });
  check("S-12", "refund of an unknown / not-overpaid invoice -> 409 no_refund_proposed (no XDR built)", noRef.status === 409 && /no_refund_proposed/.test(noRef.text), `status ${noRef.status}`);
  const unsignedWd = (await api("/treasury/withdraw", { method: "POST", body: { to: supplier.publicKey(), amount: "1", reference: 9 } })).xdr as string;
  const before = await bal();
  const us = await http("/tx/submit", { method: "POST", body: { xdr: unsignedWd } });
  check("S-07", "/tx/submit with an UNSIGNED owner XDR is rejected by the network (backend only forwards; it signs nothing)", us.status === 502 && /submit_failed/.test(us.text), `status ${us.status} ${safe(us.text).slice(0, 80)}`);
  const wrongSig = new Transaction(unsignedWd, PASSPHRASE); wrongSig.sign(payer);
  const ws = await http("/tx/submit", { method: "POST", body: { xdr: wrongSig.toXDR() } });
  check("S-08", "/tx/submit with an owner XDR signed by the WRONG key (payer) is rejected", ws.status === 502, `status ${ws.status}`);
  const after = await bal();
  check("S-09", "balances unchanged after the rejected submissions", before.total === after.total && before.op === after.op, `total ${usd(before.total)} -> ${usd(after.total)}`);
  check("S-10", "unsigned XDR from the backend has 0 signatures and the owner as source (backend never signs)", (() => { const t = new Transaction(unsignedWd, PASSPHRASE); return t.signatures.length === 0 && t.source === owner.publicKey(); })());

  const wdx = (await api("/treasury/withdraw", { method: "POST", body: { to: supplier.publicKey(), amount: "400", reference: 7 } })).xdr as string;
  tx("C-02", "owner withdraw 400 to supplier (owner-signed unsigned XDR)", await ownerSign(wdx)); totalOut += 400n * U;
  const rf = await until("keeper refill", async () => (await actions()).find((x) => x.source === "treasury" && x.detail === "refilled"), 120_000, 2000);
  tx("C-02", "keeper refill (autonomous)", rf.v.tx_hash);
  await until("settle", async () => String((await read(T, "preview"))[0]) === "None", 90_000, 3000);
  b = await bal();
  check("C-02", "WITHDRAW (owner) then REFILL (keeper pulls from the vault, op back to ≈ 500)", within(b.op, 500n * U, 2n) && within(b.vault_value, 300n * U, 2n), `op=${usd(b.op)} vault=${usd(b.vault_value)}`);

  const i2 = await mk("100", "FT refund"); tx("C-03", "pay 130 on invoice 100 (over-payment)", await payTo(i2.w_address, 130n * U)); totalIn += 130n * U;
  await until("overpaid", async () => (await status(i2.id)) === "overpaid", 60_000, 1500);
  const rx = (await api(`/invoices/${i2.id}/refund`, { method: "POST", body: {} })).xdr as string;
  const payerPre = scValToNative((await simulateRead(owner.publicKey(), USDC, "balance", [A(payer.publicKey())]))!) as bigint;
  tx("C-03", "owner refund 30 (owner-signed unsigned XDR)", await ownerSign(rx)); totalOut += 30n * U;
  const payerPost = scValToNative((await simulateRead(owner.publicKey(), USDC, "balance", [A(payer.publicKey())]))!) as bigint;
  await until("invoice paid after refund", async () => (await status(i2.id)) === "paid", 60_000, 1500);
  check("C-03", "REFUND (owner): payer got exactly +30, invoice -> paid", payerPost - payerPre === 30n * U, `Δ=${usd(payerPost - payerPre)}`);
  await until("settle", async () => String((await read(T, "preview"))[0]) === "None", 90_000, 3000);

  const cons = presetParams("conservative", 500n * U), bal5 = presetParams("balanced", 500n * U);
  const paramsArg = (p: any) => paramsToScVal(p);
  // set_params through the backend's XDR (same path as the UI) -> config() changes
  const spx = (await api("/treasury/params", { method: "POST", body: { preset: "conservative", weekly_outflow: "500" } })).xdr as string;
  tx("C-04", "owner set_params conservative", await ownerSign(spx));
  let c = await cfg();
  check("C-04", "SET_PARAMS (owner): config() now Konservatif 1000/500/1500", (["target_op", "refill_below", "sweep_above", "min_action", "max_in_vault"] as const).every((k) => c.params[k] === cons[k]), `target=${usd(c.params.target_op)} refill<${usd(c.params.refill_below)} sweep>${usd(c.params.sweep_above)}`);
  const bad = await rejected(owner, "set_params", [paramsArg({ target_op: 100n * U, refill_below: 200n * U, sweep_above: 300n * U, min_action: 10n * U, max_in_vault: 0n })]);
  check("C-05", "SET_PARAMS validation: refill_below > target is rejected by the contract even for the owner", bad.failed, bad.msg);
  const sp2 = (await api("/treasury/params", { method: "POST", body: { preset: "balanced", weekly_outflow: "500" } })).xdr as string;
  tx("C-04", "owner set_params back to balanced", await ownerSign(sp2));
  await until("settle", async () => String((await read(T, "preview"))[0]) === "None", 90_000, 3000);

  // ---- pause
  const pz = (await api("/treasury/pause", { method: "POST", body: { paused: true } })).xdr as string;
  tx("C-06", "owner set_paused(true)", await ownerSign(pz));
  c = await cfg(); check("C-06", "SET_PAUSED(true): config().paused", c.paused === true);
  const nSwept0 = (await actions()).filter((x) => x.source === "treasury" && x.detail === "swept").length;
  const opBeforePausePay = (await bal()).op;
  const i3 = await mk("1000", "FT paused"); tx("C-06", "pay 1000 while paused (op would exceed the sweep limit)", await payTo(i3.w_address, 1000n * U)); totalIn += 1000n * U;
  await until("paid", async () => (await status(i3.id)) === "paid", 60_000, 1500);
  await sleep(22_000); // ≥ 4 keeper ticks (5 s)
  b = await bal(); const nSwept1 = (await actions()).filter((x) => x.source === "treasury" && x.detail === "swept").length;
  check("C-06", "KEEPER IDLE WHILE PAUSED: ≥ 4 ticks, no sweep although op is above the sweep limit", nSwept1 === nSwept0 && within(b.op, opBeforePausePay + 1000n * U, 2n) && b.op > 750n * U, `op=${usd(b.op)} (was ${usd(opBeforePausePay)} before the 1000 payment; sweep limit 750), sweeps ${nSwept0}->${nSwept1}`);
  const kd = (await api("/activity?limit=300")).items.filter((x: any) => x.source === "keeper").slice(0, 3).map((x: any) => `${x.detail}${x.reason ? ` (${String(x.reason).slice(0, 50)})` : ""}`);
  check("C-06", "keeper log during pause shows no action decision", kd.length > 0 && kd.every((d: string) => !/sweep|refill/i.test(d.split(" ")[0]) || /none|pause/i.test(d)), kd.join(" | "));
  const ps = await rejected(supplier, "sweep", []);
  check("C-07", "contract refuses a (permissionless) sweep while paused (Error Paused)", ps.failed && /Contract/.test(ps.msg), ps.msg);
  const wp = (await api("/treasury/withdraw", { method: "POST", body: { to: supplier.publicKey(), amount: "10", reference: 8 } })).xdr as string;
  tx("C-08", "owner withdraw 10 WHILE PAUSED", await ownerSign(wp)); totalOut += 10n * U;
  check("C-08", "WITHDRAW is not blocked by pause (owner can always take money out)", true, "tx above succeeded");

  // ---- non-owner rejection (state must not change)
  const snapB = await bal(), snapC = await cfg();
  const tries: [string, Keypair, string, any[]][] = [
    ["withdraw (payer)", payer, "withdraw", [A(payer.publicKey()), i128(1n * U), u64(0n)]],
    ["withdraw (supplier)", supplier, "withdraw", [A(supplier.publicKey()), i128(1n * U), u64(0n)]],
    ["refund (payer)", payer, "refund", [A(payer.publicKey()), i128(1n * U), u64(1001n)]],
    ["set_params (payer)", payer, "set_params", [paramsArg(bal5)]],
    ["set_paused(false) (payer)", payer, "set_paused", [nativeToScVal(false, { type: "bool" })]],
    ["vault_withdraw_all (payer)", payer, "vault_withdraw_all", []],
  ];
  const res: string[] = []; let allRej = true;
  for (const [name, kp, fn, args] of tries) { const r = await rejected(kp, fn, args); if (!r.failed) allRej = false; res.push(`${name}: ${r.failed ? "REJECTED" : "ACCEPTED!"} ${r.msg.slice(0, 70)}`); }
  const postB = await bal(), postC = await cfg();
  check("C-10", "NON-OWNER REJECTED on withdraw / refund / set_params / set_paused / vault_withdraw_all (rejected: simulation error or on-chain tx FAILED for missing owner auth), state unchanged", allRej && postB.total === snapB.total && postC.paused === snapC.paused, res.join(" || "));

  // ---- vault_withdraw_all (still paused so the keeper cannot interfere)
  const pre = await bal();
  tx("C-09", "owner vault_withdraw_all (still paused)", (await invoke(owner, T, "vault_withdraw_all", [])).hash);
  b = await bal();
  check("C-09", "VAULT_WITHDRAW_ALL (owner): vault emptied into op; total conserved (±0.1%)", b.vault_value === 0n && b.vault_shares === 0n && within(b.total, pre.total), `vault ${usd(pre.vault_value)} -> ${usd(b.vault_value)}, op ${usd(pre.op)} -> ${usd(b.op)}, total ${usd(pre.total)} -> ${usd(b.total)}`);
  const again = await rejected(owner, "vault_withdraw_all", []);
  check("C-09", "second vault_withdraw_all with nothing in the vault is rejected (NothingToDo)", again.failed, again.msg);

  // ---- unpause -> keeper resumes
  const up = (await api("/treasury/pause", { method: "POST", body: { paused: false } })).xdr as string;
  tx("C-06", "owner set_paused(false)", await ownerSign(up));
  const rs = await until("keeper sweep after unpause", async () => (await actions()).filter((x) => x.source === "treasury" && x.detail === "swept").length > nSwept0 ? (await actions()).find((x) => x.source === "treasury" && x.detail === "swept") : undefined, 90_000, 2000);
  tx("C-06", "keeper sweep after unpause (autonomous)", rs.v.tx_hash);
  check("C-06", "UNPAUSE: keeper resumes and sweeps the excess", true, `${rs.secs.toFixed(0)} s after unpause`);
  await until("settle", async () => String((await read(T, "preview"))[0]) === "None", 90_000, 3000);

  // ============ INDEXER RECOVERY ============
  const ra = await mk("60", "FT recovery A"), rb = await mk("70", "FT recovery B");
  tx("R-01", "pay A=60 while backend is up", await payTo(ra.w_address, 60n * U)); totalIn += 60n * U;
  await until("A paid", async () => (await status(ra.id)) === "paid", 60_000, 1500);
  const ledgerAtKill = (await api("/health", { key: null })).last_indexed_ledger as number;
  stop(backend!); backend = undefined; await sleep(2000);
  check("R-01", "backend killed (health no longer answers)", await fetch(API + "/health").then(() => false, () => true));
  tx("R-01", "pay B=70 while the backend is DOWN", await payTo(rb.w_address, 70n * U)); totalIn += 70n * U;
  await sleep(20_000); // several ledgers pass with nobody indexing
  await startBackend(); const t0 = Date.now();
  const rec = await until("B paid after restart", async () => (await status(rb.id)) === "paid", 120_000, 1500);
  const dA = await api(`/invoices/${ra.id}`), dB = await api(`/invoices/${rb.id}`);
  check("R-01", "INDEXER RECOVERY: payment made while the backend was down is picked up after restart (B -> paid), A not double-counted", dA.status === "paid" && dA.payments.length === 1 && dB.payments.length === 1 && dB.paid_total === String(70n * U) && dB.payments[0].ledger > ledgerAtKill, `B payment ledger ${dB.payments[0].ledger} > last indexed ledger at kill ${ledgerAtKill} (so it can only have been indexed after the restart); B paid ${rec.secs.toFixed(1)} s after restart; A payments=${dA.payments.length}, B payments=${dB.payments.length}`);
  const h = await api("/health", { key: null });
  check("R-02", "health after recovery: lag small, rpc ok", h.rpc_ok === true && h.lag_ledgers <= 5, JSON.stringify(h).slice(0, 160));
  void t0;

  // ============ CONSERVATION ============
  await until("settle", async () => String((await read(T, "preview"))[0]) === "None", 90_000, 3000);
  b = await bal();
  check("C-11", "CONSERVATION: op + vault ≈ total in − total out (±0.1%)", within(b.op + b.vault_value, totalIn - totalOut), `op ${usd(b.op)} + vault ${usd(b.vault_value)} = ${usd(b.op + b.vault_value)}; in ${usd(totalIn)} − out ${usd(totalOut)}`);
}

let failure = "";
try { await main(); } catch (e: any) { failure = safe(String(e.message ?? e)); console.error("FEATURE TEST ABORTED:", failure); check("ABORT", "script ran to completion", false, failure); }
finally {
  if (backend) stop(backend);
  if (T) spawnSync("npx", ["tsx", "scripts/recycle.ts", T], { shell: true, stdio: "inherit" }); // test USDC back to the owner
}
const link = (h: string) => (/^[0-9a-f]{64}$/.test(h) ? `[${h}](https://stellar.expert/explorer/testnet/tx/${h})` : h);
const ok = rows.length > 0 && rows.every((r) => r.ok);
const md = [`# Feature test run — ${date} (${ok ? "ALL PASS" : "FAILURES"})`, "", `Script: \`scripts/feature-test.ts\` · own treasury \`${T}\` · own DB \`${DB}\` · backend port ${PORT} · real testnet. 🧪 payer = demo payer script (not a wallet).`, failure ? `\n**ABORTED:** ${failure}\n` : "",
  "| ID | Check | Result | Detail |", "|---|---|---|---|", ...rows.map((r) => `| ${r.id} | ${r.name.replace(/\|/g, "/")} | ${r.ok ? "PASS" : "FAIL"} | ${r.detail.replace(/\|/g, "/")} |`), "",
  "| ID | Transaction |", "|---|---|", ...txs.map((t) => `| ${t.id} | ${t.what} — ${link(t.hash)} |`), ""].join("\n");
writeFileSync(OUT, md);
console.log(`FEATURE TEST: ${ok ? "ALL PASS" : "FAILURES"} (${rows.filter((r) => r.ok).length}/${rows.length})`);
void existsSync;
process.exit(ok ? 0 : 1);

// E2E "Kopi Nusantara" (spec 12.1) against REAL testnet. Each run: fresh treasury (preset Seimbang W=500), EMPTY SQLite DB,
// real backend (API + indexer + keeper), real payments. Expectations are computed from on-chain balances()/config(), not hardcoded.
// Payer = 🧪 DEMO_PAYER script account (NOT a wallet: gate G5 is unverified). Owner actions (refund/withdraw) are signed by the
// owner key in this script from the backend's UNSIGNED xdr (no browser wallet).
// Usage: tsx scripts/e2e-kopi-nusantara.ts [--runs=2]     -> appends "Run N" sections to docs/e2e-run-<date>.md
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Address, Transaction, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { formatUsdc, parseUsdc, presetParams } from "@laci/shared";
import { deployTreasury } from "./lib/deploy.js";
import { assertOwnerCall, decodeOwnerXdr } from "./lib/xdrcheck.js";
import { start, stop, waitFor, type Managed } from "./lib/proc.js";
import { PASSPHRASE, envKeypair, invoke, simulateRead } from "./gates/_common.js";
import { openDb } from "../apps/backend/src/db/migrate.js";
import { resetDerived } from "../apps/backend/src/db/repo.js";

const U = 10_000_000n;
const USDC = process.env.USDC_SAC!;
const API = "http://localhost:8788";
const KEY = process.env.MERCHANT_API_KEY!;
const KEEPER_MS = 5000;
const runs = Number((process.argv.find((a) => a.startsWith("--runs=")) ?? "--runs=1").split("=")[1]);
const date = new Date().toISOString().slice(0, 10);
const REPORT = new URL(`../docs/${process.env.E2E_REPORT ?? `e2e-run-${date}.md`}`, import.meta.url); // E2E_REPORT=<file in docs/> to keep a separate report

const owner = envKeypair("OWNER_SECRET"), payer = envKeypair("DEMO_PAYER_SECRET"), supplier = envKeypair("SUPPLIER_SECRET");
const A = (s: string) => new Address(s).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const usd = (n: bigint) => formatUsdc(n, 7);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const read = async (c: string, fn: string, a: any[] = []) => scValToNative((await simulateRead(owner.publicKey(), c, fn, a))!) as any;
const usdcOf = (pk: string) => read(USDC, "balance", [A(pk)]) as Promise<bigint>;
const within = (actual: bigint, expected: bigint, permille = 1n) => { const d = actual > expected ? actual - expected : expected - actual; return d <= (expected * permille) / 1000n + 2n; }; // ±0.1% (+2 stroops rounding)

async function api<T = any>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const r = await fetch(API + path, { method: init?.method ?? "GET", headers: { "x-api-key": KEY, ...(init?.body !== undefined ? { "content-type": "application/json" } : {}) }, body: init?.body !== undefined ? JSON.stringify(init.body) : undefined });
  const t = await r.text(); if (!r.ok) throw new Error(`${init?.method ?? "GET"} ${path} -> ${r.status} ${t}`);
  return JSON.parse(t);
}
async function until<T>(label: string, fn: () => Promise<T | undefined | false>, ms: number, every = 1500): Promise<{ v: T; secs: number }> {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return { v: v as T, secs: (Date.now() - t0) / 1000 }; if (Date.now() - t0 > ms) throw new Error(`timeout (${ms / 1000}s) waiting for: ${label}`); await sleep(every); }
}

interface Row { step: string; check: string; ok: boolean; detail: string }
interface Tx { step: string; what: string; hash: string }
class Ctx {
  rows: Row[] = []; txs: Tx[] = [];
  check(step: string, check: string, ok: boolean, detail: string) { this.rows.push({ step, check, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} [${step}] ${check} — ${detail}`); if (!ok) throw new Error(`assertion failed [${step}] ${check}: ${detail}`); }
  tx(step: string, what: string, hash: string) { this.txs.push({ step, what, hash }); console.log(`  tx [${step}] ${what} ${hash}`); }
}

async function ensureFunds(need: bigint) {
  const have = await usdcOf(payer.publicKey());
  if (have >= need) return;
  await invoke(owner, USDC, "transfer", [A(owner.publicKey()), A(payer.publicKey()), i128(need - have)]);
}
async function pay(c: Ctx, step: string, what: string, to: string, amount: bigint) {
  const r = await invoke(payer, USDC, "transfer", [A(payer.publicKey()), Address.fromString(to).toScVal(), i128(amount)]);
  c.tx(step, `${what} (🧪 demo payer script, ${usd(amount)} USDC)`, r.hash); return r;
}
/** Owner action: first assert the backend's UNSIGNED xdr (source = owner, no signatures, 1 call `fn` on the treasury, args if given), then sign with the owner key and submit via POST /tx/submit. */
async function ownerSubmit(c: Ctx, step: string, what: string, unsigned: string, exp: { treasury: string; fn: string; args?: unknown[] }) {
  assertOwnerCall(decodeOwnerXdr(unsigned, PASSPHRASE), { owner: owner.publicKey(), contract: exp.treasury, fn: exp.fn, args: exp.args });
  c.check(step, `unsigned XDR for ${exp.fn}: source = owner, 0 signatures, 1 call on treasury${exp.args ? ", args as expected" : ""}`, true, `fn=${exp.fn}`);
  const tx = new Transaction(unsigned, PASSPHRASE); tx.sign(owner);
  const r = await api<{ hash: string }>("/tx/submit", { method: "POST", body: { xdr: tx.toXDR() } });
  c.tx(step, `${what} (owner key signed unsigned xdr from backend)`, r.hash); return r;
}
const bal = async (T: string) => (await read(T, "balances")) as { op: bigint; vault_value: bigint; total: bigint };
const prev = async (T: string) => (await read(T, "preview")) as unknown[];
/** Wait until the keeper has nothing left to do on-chain (preview == None). */
const settle = (T: string, ms = 120_000) => until("keeper idle (preview None)", async () => String((await prev(T))[0]) === "None", ms, 3000);

async function snapshot() {
  const inv = (await api<any[]>("/invoices")).map((i) => ({ id: i.id, status: i.status, paid_total: i.paid_total })).sort((a, b) => a.id - b.id);
  const act = (await api<{ items: any[]; unmatched: any[] }>("/activity?limit=200"));
  const pays = act.items.filter((x) => x.source === "payment").map((x) => `${x.id}|${x.detail}|${x.amount}|${x.ref}`).sort();
  const treas = act.items.filter((x) => x.source === "treasury").map((x) => `${x.id}|${x.detail}|${x.amount}`).sort();
  return { inv, pays, treas, unmatched: act.unmatched.map((u) => `${u.event_id}|${u.amount}`).sort() };
}

async function runOnce(n: number): Promise<string> {
  const c = new Ctx(); const t0 = Date.now(); let backend: Managed | undefined; let T = ""; let failure = "";
  const meta: Record<string, string> = {};
  try {
    await ensureFunds(2800n * U);
    const dep = await deployTreasury({ note: `E2E Kopi Nusantara run ${n} (scripts/e2e-kopi-nusantara.ts)` });
    T = dep.treasury_id; meta.treasury = T; meta.deploy_tx = dep.deploy_tx ?? "?"; meta.start_ledger = String(dep.start_ledger);
    c.tx("0", "deploy treasury (preset Seimbang W=500)", dep.deploy_tx ?? "n/a");
    const DB = `data/e2e-run${n}-${Date.now()}.db`; mkdirSync("data", { recursive: true }); if (existsSync(DB)) throw new Error("DB must not pre-exist");
    meta.db = DB;
    const env = { TREASURY_ID: T, INDEXER_START_LEDGER: String(dep.start_ledger), DB_PATH: DB, PORT: "8788", DEMO_PAY_ENABLED: "0", KEEPER_INTERVAL_MS: String(KEEPER_MS), INDEXER_POLL_MS: "2000" };
    const startBackend = async () => { backend = start("backend", "npx", ["tsx", "apps/backend/src/index.ts"], { log: `data/e2e-run${n}-backend.log`, env }); await waitFor(API + "/health"); };
    await startBackend();

    const cfg = (await read(T, "config")) as { params: { target_op: bigint; refill_below: bigint; sweep_above: bigint; min_action: bigint } };
    const P = cfg.params;
    c.check("0", "empty DB + fresh treasury, Seimbang params 500/250/750", (await api<any[]>("/invoices")).length === 0 && P.target_op === 500n * U && P.refill_below === 250n * U && P.sweep_above === 750n * U && (await bal(T)).total === 0n,
      `params target=${usd(P.target_op)} refill<${usd(P.refill_below)} sweep>${usd(P.sweep_above)}, balances 0, invoices 0`);
    const payer0 = await usdcOf(payer.publicKey()), sup0 = await usdcOf(supplier.publicKey());
    let totalIn = 0n, totalOut = 0n;
    const mk = async (amount: string, desc: string, due_hours?: number) => api<{ id: number; w_address: string }>("/invoices", { method: "POST", body: { amount, description: desc, due_hours } });
    const statusOf = async (id: number) => (await api<any>(`/invoices/${id}`)).status as string;
    const waitStatus = (id: number, st: string, ms = 90_000) => until(`invoice ${id} -> ${st}`, async () => (await statusOf(id)) === st, ms, 1000);

    // ---- 1: 1001 = 300, paid; keeper None
    const i1 = await mk("300", "Kopi Nusantara #1"); c.check("1", "invoice id starts at 1001", i1.id === 1001, `id=${i1.id}`);
    await pay(c, "1", "pay invoice 1001 to W-address", i1.w_address, 300n * U); totalIn += 300n * U;
    const s1 = await waitStatus(1001, "paid", 45_000);
    c.check("1", "1001 paid ≤ 15 s after payment confirmed (DoD)", s1.secs <= 15, `${s1.secs.toFixed(1)} s`);
    const b1 = await bal(T); c.check("1", "op = 300", b1.op === 300n * U, `op=${usd(b1.op)} vault=${usd(b1.vault_value)}`);
    await sleep(2 * KEEPER_MS + 3000);
    const b1b = await bal(T), act1 = (await api<any>("/activity?limit=200")).items;
    c.check("1", "keeper None: no sweep/refill, op unchanged", b1b.op === 300n * U && !act1.some((x: any) => x.source === "treasury" && ["swept", "refilled"].includes(x.detail)), `op=${usd(b1b.op)}, treasury actions=${act1.filter((x: any) => x.source === "treasury").length}`);

    // ---- 2: 1002 = 1200 -> op 1500 -> keeper sweep 1000
    const bBefore = await bal(T); const expectSweep = bBefore.op + 1200n * U - P.target_op;
    const i2 = await mk("1200", "Kopi Nusantara #2");
    const p2 = await pay(c, "2", "pay invoice 1002 to W-address", i2.w_address, 1200n * U); totalIn += 1200n * U;
    await waitStatus(1002, "paid", 45_000);
    const sw = await until("keeper sweep", async () => (await api<any>("/activity?limit=200")).items.find((x: any) => x.source === "treasury" && x.detail === "swept"), 90_000, 1500);
    c.tx("2", "keeper sweep (autonomous, no click)", sw.v.tx_hash);
    c.check("2", `keeper swept expected amount (${usd(expectSweep)}) within 90 s (≤ 2 ticks + confirmation)`, BigInt(sw.v.amount) === expectSweep, `swept=${usd(BigInt(sw.v.amount))} after ${sw.secs.toFixed(1)} s; reason: ${sw.v.reason}`);
    await settle(T);
    const b2 = await bal(T);
    c.check("2", "op = 500 after sweep", b2.op === P.target_op, `op=${usd(b2.op)}`);
    c.check("2", "vault_value ≈ 1000 (±0.1%)", within(b2.vault_value, expectSweep), `vault_value=${usd(b2.vault_value)} (swept ${usd(expectSweep)})`);

    // ---- 3: 1003 = 800, pay 600 then 200
    const i3 = await mk("800", "Kopi Nusantara #3");
    await pay(c, "3", "pay invoice 1003 part 1 to W-address", i3.w_address, 600n * U); totalIn += 600n * U;
    await waitStatus(1003, "partial", 45_000); c.check("3", "1003 partial after 600", true, "status=partial");
    await pay(c, "3", "pay invoice 1003 part 2 to W-address", i3.w_address, 200n * U); totalIn += 200n * U;
    await waitStatus(1003, "paid", 45_000); c.check("3", "1003 paid after +200", true, "status=paid");
    await settle(T);

    // ---- 4: 1004 = 400, pay 450 -> overpaid, refund 50. (1005 created right after so its 2-min timer overlaps)
    const i4 = await mk("400", "Kopi Nusantara #4");
    const i5 = await mk("250", "Kopi Nusantara #5 (unpaid, due 2 min)", 2 / 60);
    c.check("4", "ids 1004 and 1005", i4.id === 1004 && i5.id === 1005, `ids=${i4.id},${i5.id}`);
    await pay(c, "4", "pay invoice 1004 450 (overpay) to W-address", i4.w_address, 450n * U); totalIn += 450n * U;
    await waitStatus(1004, "overpaid", 45_000);
    const d4 = await api<any>("/invoices/1004");
    c.check("4", "1004 overpaid + refund of 50 proposed", d4.refund?.status === "proposed" && d4.refund.amount === String(50n * U) && d4.refund.to_addr === payer.publicKey(), `refund=${JSON.stringify(d4.refund)}`);
    const payerBeforeRefund = await usdcOf(payer.publicKey());
    const rf = await api<{ xdr: string }>("/invoices/1004/refund", { method: "POST", body: {} });
    await ownerSubmit(c, "4", "refund 50 for invoice 1004", rf.xdr, { treasury: T, fn: "refund" }); totalOut += 50n * U;
    const payerAfterRefund = await usdcOf(payer.publicKey());
    c.check("4", "payer received exactly +50", payerAfterRefund - payerBeforeRefund === 50n * U, `Δ=${usd(payerAfterRefund - payerBeforeRefund)}`);
    const rfEv = await until("refund event for 1004 + invoice settled", async () => { const it = (await api<any>("/activity?limit=200")).items.find((x: any) => x.source === "treasury" && x.detail === "refund"); return it && (await statusOf(1004)) === "paid" ? it : undefined; }, 60_000, 1500);
    c.check("4", "refund event (invoice_id 1004) in activity; 1004 now paid", String(JSON.parse(rfEv.v.data_json).invoice_id) === "1004", `data=${rfEv.v.data_json}`);
    await settle(T);

    // ---- 5: 1005 expires
    const e5 = await until("1005 expired", async () => (await statusOf(1005)) === "expired", 300_000, 5000);
    c.check("5", "1005 unpaid, due passed -> expired", true, `expired ${e5.secs.toFixed(0)} s after step 4 finished (created at 2-min due)`);

    // ---- 6: owner withdraws 1700 to supplier (op ~500 < 1700 -> pulls from vault)
    await settle(T);
    const b6 = await bal(T); const expectedPull = 1700n * U > b6.op ? 1700n * U - b6.op : 0n;
    const w = await api<{ xdr: string }>("/treasury/withdraw", { method: "POST", body: { to: supplier.publicKey(), amount: "1700", reference: 1 } });
    await ownerSubmit(c, "6", "owner withdraw 1700 to supplier", w.xdr, { treasury: T, fn: "withdraw", args: [supplier.publicKey(), 1700n * U, 1n] }); totalOut += 1700n * U;
    const supAfter = await usdcOf(supplier.publicKey());
    c.check("6", "supplier received exactly +1700", supAfter - sup0 === 1700n * U, `Δ=${usd(supAfter - sup0)}`);
    const wEv = await until("withdraw event", async () => (await api<any>("/activity?limit=200")).items.find((x: any) => x.source === "treasury" && x.detail === "withdraw"), 60_000, 1500);
    const pulled = BigInt(JSON.parse(wEv.v.data_json).pulled_from_vault);
    c.check("6", `withdraw event pulled_from_vault > 0 (op was ${usd(b6.op)} → expected pull ≈ ${usd(expectedPull)})`, pulled > 0n && within(pulled, expectedPull), `pulled_from_vault=${usd(pulled)}`);

    // ---- 7: keeper refill when op < 250
    const bw = await bal(T); const expectOp = b6.total - 1700n * U < P.target_op ? b6.total - 1700n * U : P.target_op;
    const rfl = await until("keeper refill", async () => (await api<any>("/activity?limit=200")).items.find((x: any) => x.source === "treasury" && x.detail === "refilled"), 120_000, 2000);
    c.tx("7", "keeper refill (autonomous)", rfl.v.tx_hash);
    await settle(T); const b7 = await bal(T);
    c.check("7", `refill happened because op < ${usd(P.refill_below)} (op right after withdraw ≈ ${usd(bw.op)}); op back ≈ target`, within(b7.op, expectOp, 1n), `op=${usd(b7.op)} expected≈${usd(expectOp)} vault=${usd(b7.vault_value)}; reason: ${rfl.v.reason}`);

    // ---- 8: 10 USDC straight to the treasury C-address, no muxed id
    const un = await pay(c, "8", "plain 10 USDC to treasury C-address (no muxed id)", T, 10n * U); totalIn += 10n * U;
    const um = await until("unmatched payment visible", async () => (await api<any>("/activity?limit=200")).unmatched.find((u: any) => u.tx_hash === un.hash), 60_000, 1500);
    const allUn = (await api<any>("/activity?limit=200")).unmatched as any[];
    c.check("8", "'Tidak dikenal' list = exactly this one tx (vault->treasury pulls from refill/withdraw are NOT listed; T-IDX-09)", allUn.length === 1 && allUn[0].tx_hash === un.hash, `unmatched count=${allUn.length}, from=${allUn.map((u) => u.from_addr.slice(0, 8)).join(",")}`);
    c.check("8", "payment without muxed id -> unmatched (shown in dashboard 'Tidak dikenal')", um.v.match_status === "unmatched" && um.v.amount === String(10n * U), `amount=${usd(BigInt(um.v.amount))} match_status=${um.v.match_status}`);
    await settle(T);

    // ---- 9: delete derived data, re-index from chain, compare
    const A1 = await snapshot(); const bA = await bal(T);
    stop(backend!); await sleep(2500);
    const db = openDb(DB); resetDerived(db);
    const wiped = (db.prepare("SELECT (SELECT COUNT(*) FROM payments) p, (SELECT COUNT(*) FROM treasury_actions) a, (SELECT COUNT(*) FROM cursors) c").get() as { p: number; a: number; c: number });
    db.close();
    c.check("9", "derived tables wiped (payments/actions/cursors = 0)", wiped.p === 0 && wiped.a === 0 && wiped.c === 0, JSON.stringify(wiped));
    await startBackend();
    const re = await until("re-index == pre-wipe snapshot", async () => { const s = await snapshot(); return JSON.stringify(s) === JSON.stringify(A1) ? s : undefined; }, 240_000, 3000);
    const bB = await bal(T);
    c.check("9", "after re-index: statuses 1001–1005, payments, treasury actions, unmatched identical", true, `identical after ${re.secs.toFixed(0)} s; statuses ${A1.inv.map((i) => `${i.id}:${i.status}`).join(" ")}; ${A1.pays.length} payments, ${A1.treas.length} treasury events, ${A1.unmatched.length} unmatched`);
    c.check("9", "balances identical (op, vault_value)", bA.op === bB.op && within(bA.vault_value, bB.vault_value), `op ${usd(bA.op)}→${usd(bB.op)}, vault ${usd(bA.vault_value)}→${usd(bB.vault_value)}`);

    // ---- 10: invariant
    const bf = await bal(T); const expected = totalIn - totalOut;
    c.check("10", "op + vault_value ≈ total in − total out (±0.1%)", within(bf.op + bf.vault_value, expected), `op ${usd(bf.op)} + vault ${usd(bf.vault_value)} = ${usd(bf.op + bf.vault_value)}; in ${usd(totalIn)} − out ${usd(totalOut)} = ${usd(expected)}`);
    // ---- 11: owner changes the rules (set_params) via unsigned XDR -> on-chain config changes
    const want = presetParams("conservative", 500n * U);
    const sp = await api<{ xdr: string }>("/treasury/params", { method: "POST", body: { preset: "conservative", weekly_outflow: "500" } });
    await ownerSubmit(c, "11", "owner set_params conservative (W=500 -> 1000/500/1500)", sp.xdr, { treasury: T, fn: "set_params" });
    const P2 = ((await read(T, "config")) as { params: Record<string, bigint> }).params;
    c.check("11", "on-chain params now Konservatif 1000/500/1500", (["target_op", "refill_below", "sweep_above", "min_action", "max_in_vault"] as const).every((k) => P2[k] === want[k]), `target=${usd(P2.target_op)} refill<${usd(P2.refill_below)} sweep>${usd(P2.sweep_above)} min_action=${usd(P2.min_action)}`);
    meta.payer_delta = usd((await usdcOf(payer.publicKey())) - payer0);
  } catch (e: any) { failure = String(e.message ?? e); console.error("RUN FAILED:", failure); }
  finally {
    if (backend) stop(backend);
    if (T) spawnSync("npx", ["tsx", "scripts/recycle.ts", T], { shell: true, stdio: "inherit" }); // test USDC back to owner
  }
  const mins = ((Date.now() - t0) / 60000).toFixed(1);
  const ok = !failure && c.rows.every((r) => r.ok);
  const link = (h: string) => (/^[0-9a-f]{64}$/.test(h) ? `[${h}](https://stellar.expert/explorer/testnet/tx/${h})` : h);
  const md = [
    `## Run ${n} — ${ok ? "PASS" : "FAIL"} (${mins} min)`, "",
    `- treasury: \`${meta.treasury ?? "?"}\` (deploy tx ${link(meta.deploy_tx ?? "?")}, start ledger ${meta.start_ledger})`,
    `- DB: \`${meta.db ?? "?"}\` (new, empty at start); backend :8788, keeper every ${KEEPER_MS / 1000} s, indexer poll 2 s`,
    failure ? `- **FAILURE:** ${failure}` : "", "",
    "| Step | Check | Result | Detail |", "|---|---|---|---|",
    ...c.rows.map((r) => `| ${r.step} | ${r.check.replace(/\|/g, "/")} | ${r.ok ? "PASS" : "FAIL"} | ${r.detail.replace(/\|/g, "/")} |`), "",
    "| Step | Transaction |", "|---|---|", ...c.txs.map((t) => `| ${t.step} | ${t.what} — ${link(t.hash)} |`), "",
  ].filter((l) => l !== undefined).join("\n");
  const head = existsSync(REPORT) ? readFileSync(REPORT, "utf8") : `# E2E Kopi Nusantara — ${date} (testnet, real transactions)\n\nScript: \`scripts/e2e-kopi-nusantara.ts\` (spec 12.1). Each run deploys a fresh treasury and starts from an EMPTY database.\n\n> 🧪 Payments come from the **demo payer script** (a plain Stellar key, not a wallet): wallet signing of W-address transfers was tested separately by the owner (G5 passed with Freighter on 2026-12-19, `docs/gates.md`), not by this script. Refund, withdraw and set_params are signed by the owner key inside the script from the backend's unsigned XDR (each XDR is decoded and asserted first: source = owner, unsigned, one call on the treasury); no browser wallet is involved. No other mocks: the DeFindex vault, USDC SAC and treasury contract are the real testnet ones.\n\nTiming notes: "paid ≤ 15 s" is measured from when the script's own tx-confirmation polling returned (so 0.0 s = the indexer had already ingested it by then); the sweep time is measured from the invoice being paid. Run 1 of the earlier pre-fix attempt is kept in docs/e2e-prefix-attempt-2026-12-18.md.\n\n`;
  writeFileSync(REPORT, head + md + "\n");
  console.log(`RUN ${n}: ${ok ? "PASS" : "FAIL"}`);
  return ok ? "PASS" : "FAIL";
}

const results: string[] = [];
for (let n = 1; n <= runs; n++) { results.push(await runOnce(n)); if (results.at(-1) !== "PASS") break; }
console.log("RESULTS", results.join(","));
process.exit(results.length === runs && results.every((r) => r === "PASS") ? 0 : 1);

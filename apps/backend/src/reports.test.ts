// T-REP-*: financial report (aggregation, CSV, authorization). Synthetic data only; ledger N closes at T0+N seconds.
import { describe, expect, it } from "vitest";
import { Address, Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { slugName } from "@laci/shared";
import { openDb, type Db } from "./db/migrate.js";
import { createInvoice, insertSnapshot, recomputeAllInvoices, upsertMerchant, type Merchant } from "./db/repo.js";
import { ingestEvents } from "./indexer/ingest.js";
import { buildReport, csvText, localTime, parseReportQuery, reportCsv, reportFilename, reportRows } from "./reports.js";
import { buildApp } from "./api/routes.js";
import { COOKIE, signSession } from "./api/session.js";
import { FakeChain, OTHER, PAYER, TREASURY, U, T0, USDC, refilledEvent, sweptEvent, testCfg, transferEvent, withdrawEvent, refundEvent, treasuryEvent } from "./testkit.js";

const CTX = { now: T0 + 10_000, apyMinWindowSec: 3600 };
const cfg = { usdc: USDC, treasury: TREASURY };
const usdc = (n: number) => (BigInt(n) * U).toString();
const snap = (db: Db, m: Merchant, ledger: number, op: bigint, vault: bigint, shares = vault) => insertSnapshot(db, { merchant_id: m.id, ts: T0 + ledger, ledger, vault_shares: shares.toString(), vault_value: vault.toString(), op: op.toString() });
function shop(over: { owner?: string; treasury?: string; name?: string; vault?: string | null } = {}) {
  const db = openDb(":memory:");
  const m = upsertMerchant(db, { name: over.name ?? "Kopi Nusantara", owner_pk: over.owner ?? Keypair.random().publicKey(), treasury_id: over.treasury ?? TREASURY, weekly_outflow: "500", preset: "balanced", start_ledger: 1, vault_id: over.vault === undefined ? OTHER : over.vault });
  return { db, m };
}
const invoice = (db: Db, m: Merchant, amount: number, at: number, description: string | null = "order", dueSec = 100_000) => createInvoice(db, { merchant: m, amount_due: BigInt(amount) * U, description, now: at, due_at: at + dueSec, startId: 1001 });

/** One consistent story: start 0/0 at ledger 10; two invoices paid (500), sweep 100, withdraw 50, refill 20, vault grew by 2. Ends at ledger 180 with op 370 + vault 82. */
function story() {
  const { db, m } = shop();
  invoice(db, m, 300, T0 + 20); invoice(db, m, 200, T0 + 30); invoice(db, m, 50, T0 + 150);
  snap(db, m, 10, 0n, 0n);
  ingestEvents(db, [transferEvent({ ledger: 120, amount: 300n * U, muxed: 1001n }), sweptEvent(130, 1n, 100n * U), transferEvent({ ledger: 140, amount: 200n * U, muxed: 1002n }), withdrawEvent(160, 7n, 50n * U, 0n), refilledEvent(170, 2n, 20n * U)], cfg, T0 + 300);
  snap(db, m, 135, 200n * U, 100n * U); snap(db, m, 150, 400n * U, 100n * U); snap(db, m, 180, 370n * U, 82n * U);
  return { db, m };
}
const P = { from: T0 + 100, to: T0 + 200, tz: "UTC" };

describe("T-REP-01 aggregation", () => {
  it("income, invoices, withdrawals, vault flows, yield, balances and the reconciliation tie out", () => {
    const { db, m } = story(); const r = buildReport(db, m, P, CTX);
    expect(r.income).toEqual({ count: 2, total: usdc(500) });
    expect(r.invoices).toEqual({ created: 1, paid: 2, pending: 1, expired: 0, needs_review: 0 });
    expect(r.withdrawals).toEqual({ count: 1, total: usdc(50) }); expect(r.refunds).toEqual({ count: 0, total: "0" });
    expect(r.to_vault).toEqual({ count: 1, total: usdc(100) }); expect(r.from_vault).toEqual({ count: 1, total: usdc(20) });
    expect(r.yield.earned).toBe(usdc(2)); expect(r.yield.from_ts).toBe(T0 + 10); expect(r.yield.to_ts).toBe(T0 + 180);
    expect(r.balance_start).toMatchObject({ op: "0", vault_value: "0", total: "0" });
    expect(r.balance_end).toMatchObject({ op: usdc(370), vault_value: usdc(82), total: usdc(452) });
    expect(r.check).toEqual({ needs_check: false, reasons: [], other_change: "0" });
    expect(r.rows_total).toBe(5); expect(r.by_type.find((t) => t.type === "Invoice payment")).toEqual({ type: "Invoice payment", count: 2, total: usdc(500) });
  });
  it("rows are chronological, carry invoice number/description/addresses, and the period is [from, to)", () => {
    const { db, m } = story();
    const rows = reportRows(db, m, P.from, P.to);
    expect(rows.map((r) => [r.ts - T0, r.type, r.direction])).toEqual([[120, "Invoice payment", "in"], [130, "Sweep to vault", "internal"], [140, "Invoice payment", "in"], [160, "Withdraw", "out"], [170, "Refill from vault", "internal"]]);
    expect(rows[0]).toMatchObject({ invoice_id: 1001, description: "order", amount: usdc(300), from: PAYER, to: TREASURY });
    expect(rows[1]).toMatchObject({ from: TREASURY, to: OTHER }); expect(rows[4]).toMatchObject({ from: OTHER, to: TREASURY });
    expect(reportRows(db, m, T0 + 120, T0 + 140).map((r) => r.ts - T0)).toEqual([120, 130]);   // from inclusive, to exclusive
  });
  it("an empty period after the data: zero counts, the yield is a measured 0 and both balances are the last snapshot", () => {
    const { db, m } = story(); const r = buildReport(db, m, { from: T0 + 300, to: T0 + 400, tz: "UTC" }, CTX);
    expect(r.income).toEqual({ count: 0, total: "0" }); expect(r.rows_total).toBe(0); expect(r.by_type).toEqual([]);
    expect(r.yield.earned).toBe("0"); expect(r.balance_start).toEqual(r.balance_end); expect(r.check.needs_check).toBe(false);
  });
  it("a period before any snapshot: balances, yield and APY are null (nothing invented)", () => {
    const { db, m } = story(); const r = buildReport(db, m, { from: T0 - 1000, to: T0 - 10, tz: "UTC" }, CTX);
    expect(r.balance_start).toBeNull(); expect(r.balance_end).toBeNull(); expect(r.yield.earned).toBeNull(); expect(r.apy.percent).toBeNull(); expect(r.check.other_change).toBeNull();
  });
  it("yield can be negative or zero", () => {
    const a = shop(); snap(a.db, a.m, 10, 0n, 0n); ingestEvents(a.db, [sweptEvent(20, 1n, 100n * U)], cfg, T0 + 50); snap(a.db, a.m, 25, 0n, 100n * U); snap(a.db, a.m, 90, 0n, 95n * U);
    expect(buildReport(a.db, a.m, { from: T0 + 15, to: T0 + 100, tz: "UTC" }, CTX).yield.earned).toBe((-5n * U).toString());   // started at +0 after the sweep, ended 5 below
    const z = shop(); snap(z.db, z.m, 10, 5n * U, 0n); snap(z.db, z.m, 90, 5n * U, 0n);
    expect(buildReport(z.db, z.m, { from: T0 + 50, to: T0 + 100, tz: "UTC" }, CTX).yield.earned).toBe("0");
  });
  it("a shop without a vault (no snapshots at all) still reports income; yield/APY/balances are null", () => {
    const { db, m } = shop({ vault: null }); invoice(db, m, 10, T0 + 5);
    ingestEvents(db, [transferEvent({ ledger: 50, amount: 10n * U, muxed: 1001n })], cfg, T0 + 60);
    const r = buildReport(db, m, { from: T0, to: T0 + 100, tz: "UTC" }, CTX);
    expect(r.income).toEqual({ count: 1, total: usdc(10) }); expect(r.yield.earned).toBeNull(); expect(r.apy.percent).toBeNull(); expect(r.balance_start).toBeNull(); expect(r.balance_end).toBeNull();
  });
  it("the first snapshot inside the period is the yield baseline when none exists before it; a single snapshot gives null", () => {
    const { db, m } = shop(); snap(db, m, 50, 0n, 100n * U); ingestEvents(db, [sweptEvent(40, 1n, 100n * U)], cfg, T0 + 90);
    expect(buildReport(db, m, { from: T0, to: T0 + 100, tz: "UTC" }, CTX).yield.earned).toBeNull();
    snap(db, m, 80, 0n, 103n * U);
    const r = buildReport(db, m, { from: T0, to: T0 + 100, tz: "UTC" }, CTX);
    expect(r.yield.earned).toBe(usdc(3)); expect(r.balance_start).toBeNull(); expect(r.check.other_change).toBeNull();
  });
  it("APY comes from the share price over the snapshots of the period, and is null when the window is under an hour", () => {
    const { db, m } = shop(); snap(db, m, 0, 0n, 1000n * U, 1000n * U); snap(db, m, 86_400, 0n, 1001n * U, 1000n * U);
    const r = buildReport(db, m, { from: T0 - 10, to: T0 + 90_000, tz: "UTC" }, CTX);
    expect(r.apy.percent).toBe("36.500"); expect(r.apy.window_seconds).toBe(86_400);   // +0.1% in a day, linear: 36.5% a year
    const short = shop(); snap(short.db, short.m, 0, 0n, 1000n * U, 1000n * U); snap(short.db, short.m, 600, 0n, 1001n * U, 1000n * U);
    expect(buildReport(short.db, short.m, { from: T0 - 10, to: T0 + 1000, tz: "UTC" }, CTX).apy.percent).toBeNull();
  });
  it("invoices: created / paid / still waiting / expired are counted for the period", () => {
    const { db, m } = shop();
    invoice(db, m, 10, T0 + 10, "paid one"); invoice(db, m, 10, T0 + 20, "waiting", 1_000_000); invoice(db, m, 10, T0 + 30, "will expire", 60);
    invoice(db, m, 10, T0 - 5000, "before the period");
    ingestEvents(db, [transferEvent({ ledger: 40, amount: 10n * U, muxed: 1001n })], cfg, T0 + 50);
    recomputeAllInvoices(db, T0 + 500);
    expect(buildReport(db, m, { from: T0, to: T0 + 100, tz: "UTC" }, CTX).invoices).toEqual({ created: 3, paid: 1, pending: 1, expired: 1, needs_review: 0 });
  });
  it("refunds are counted and leave the reconciliation balanced", () => {
    const { db, m } = shop(); invoice(db, m, 100, T0 + 5); snap(db, m, 10, 0n, 0n);
    ingestEvents(db, [transferEvent({ ledger: 20, amount: 130n * U, muxed: 1001n }), refundEvent(30, 1001n, 30n * U)], cfg, T0 + 60); snap(db, m, 40, 100n * U, 0n);
    const r = buildReport(db, m, { from: T0 + 15, to: T0 + 100, tz: "UTC" }, CTX);
    expect(r.refunds).toEqual({ count: 1, total: usdc(30) }); expect(r.income.total).toBe(usdc(130)); expect(r.check).toEqual({ needs_check: false, reasons: [], other_change: "0" });
    expect(reportRows(db, m, T0, T0 + 100).find((x) => x.type === "Refund")).toMatchObject({ invoice_id: 1001, direction: "out", to: PAYER });
  });
});

describe("T-REP-02 \"needs check\" instead of hiding a difference", () => {
  it("money that left without a recorded reason is flagged; money that arrived outside invoices is shown as other change, not flagged", () => {
    const a = shop(); snap(a.db, a.m, 10, 100n * U, 0n); snap(a.db, a.m, 90, 90n * U, 0n);
    const r = buildReport(a.db, a.m, { from: T0 + 50, to: T0 + 100, tz: "UTC" }, CTX);
    expect(r.check.needs_check).toBe(true); expect(r.check.other_change).toBe((-10n * U).toString()); expect(r.check.reasons[0]).toMatch(/without a recorded reason/);
    const b = shop(); snap(b.db, b.m, 10, 100n * U, 0n); snap(b.db, b.m, 90, 125n * U, 0n);
    const rb = buildReport(b.db, b.m, { from: T0 + 50, to: T0 + 100, tz: "UTC" }, CTX);
    expect(rb.check).toEqual({ needs_check: false, reasons: [], other_change: usdc(25) });
  });
  it("the end balance must equal the chain read when the period reaches the latest snapshot", () => {
    const { db, m } = story();
    const ok = buildReport(db, m, P, { ...CTX, position: { op: usdc(370), vault_value: usdc(82), total: usdc(452), ledger: 180 } });
    expect(ok.check.needs_check).toBe(false); expect(ok.position?.total).toBe(usdc(452));
    const bad = buildReport(db, m, P, { ...CTX, position: { op: usdc(370), vault_value: usdc(80), total: usdc(450), ledger: 180 } });
    expect(bad.check.needs_check).toBe(true); expect(bad.check.reasons).toContain("End balance differs from the chain");
    const older = buildReport(db, m, { from: T0 + 100, to: T0 + 145, tz: "UTC" }, { ...CTX, position: { op: "1", vault_value: "1", total: "2", ledger: 180 } });
    expect(older.check.reasons).not.toContain("End balance differs from the chain");   // an older period is not compared with today's chain
  });
});

describe("T-REP-03 only this shop's recorded data", () => {
  it("a retired shop's history and another shop's payments are not in the report; legacy 'unmatched' rows are never listed", () => {
    const { db, m } = shop(); const owner = m.owner_pk;
    invoice(db, m, 10, T0 + 5); ingestEvents(db, [transferEvent({ ledger: 20, amount: 10n * U, muxed: 1001n })], cfg, T0 + 30);
    db.prepare("INSERT INTO payments(event_id,merchant_id,ledger,tx_hash,from_addr,to_contract,amount,ts,match_status) VALUES('legacy',?,25,'legacytx',?,?,'50000000',?,'unmatched')").run(m.id, PAYER, TREASURY, T0 + 25);
    const n = upsertMerchant(db, { name: "New shop", owner_pk: owner, treasury_id: OTHER, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });   // the owner moved: the old shop is retired
    expect(buildReport(db, n, { from: T0, to: T0 + 100, tz: "UTC" }, CTX).income).toEqual({ count: 0, total: "0" });
    const old = buildReport(db, m, { from: T0, to: T0 + 100, tz: "UTC" }, CTX);
    expect(old.income).toEqual({ count: 1, total: usdc(10) }); expect(reportRows(db, m, T0, T0 + 100).some((r) => r.tx_hash === "legacytx")).toBe(false);
  });
  it("pause/resume, cash rules, vault change and name change rows appear without an amount", () => {
    const { db, m } = shop();
    const mk = (ledger: number, kind: string, data: [string, any][]) => treasuryEvent({ ledger, kind, topic1: BigInt(ledger), data });
    ingestEvents(db, [
      mk(10, "paused", [["paused", nativeToScVal(true)]]), mk(11, "paused", [["paused", nativeToScVal(false)]]), mk(12, "name", [["name", nativeToScVal("Warung", { type: "string" })]]),
      mk(13, "vault", [["new_vault", new Address(OTHER).toScVal()], ["old_vault", new Address(TREASURY).toScVal()]]),
    ], cfg, T0 + 50);
    const rows = reportRows(db, m, T0, T0 + 100);
    expect(rows.map((r) => r.type)).toEqual(["Pause", "Resume", "Name change", "Vault change"]);
    expect(rows[2].description).toBe("Warung"); expect(rows[3]).toMatchObject({ from: TREASURY, to: OTHER }); expect(rows.every((r) => r.amount === null && r.direction === null)).toBe(true);
  });
});

describe("T-REP-04 CSV", () => {
  it("UTF-8 BOM, CRLF, header, ISO UTC + local time, 7-decimal amounts with a dot, explorer link", () => {
    const { db, m } = story(); const csv = reportCsv(reportRows(db, m, P.from, P.to), "Asia/Jakarta");
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split("\r\n"); expect(lines.pop()).toBe("");
    expect(lines[0]).toBe("Date (UTC),Local time (Asia/Jakarta),Type,Direction,Invoice,Description,Amount (USDC),From,To,Tx hash,Explorer link");
    expect(lines).toHaveLength(6);
    const c = lines[1].split(",");
    expect(c.slice(0, 7)).toEqual(["2027-01-15T08:02:00Z", "2027-01-15 15:02:00", "Invoice payment", "in", "1001", "order", "300.0000000"]);
    expect(c[7]).toBe(PAYER); expect(c[8]).toBe(TREASURY); expect(c[10]).toBe(`https://stellar.expert/explorer/testnet/tx/${c[9]}`); expect(c[9]).toMatch(/^[0-9a-f]{64}$/);
    expect(lines[4].split(",")[6]).toBe("50.0000000");
  });
  it("commas, quotes and line breaks are quoted; a leading = + - @ is neutralised against spreadsheet formulas; plain text is untouched", () => {
    expect(csvText('say "hi", ok')).toBe('"say ""hi"", ok"'); expect(csvText("a\nb")).toBe('"a\nb"'); expect(csvText("plain")).toBe("plain"); expect(csvText(null)).toBe("");
    expect(csvText("=SUM(A1)")).toBe("'=SUM(A1)"); expect(csvText("+1")).toBe("'+1"); expect(csvText("-1")).toBe("'-1"); expect(csvText("@x")).toBe("'@x");
    const { db, m } = shop(); invoice(db, m, 5, T0 + 1, '=HYPERLINK("http://x","a"), b');
    ingestEvents(db, [transferEvent({ ledger: 10, amount: 5n * U, muxed: 1001n })], cfg, T0 + 20);
    const row = reportCsv(reportRows(db, m, T0, T0 + 100), "UTC").split("\r\n")[1];
    expect(row).toContain(`"'=HYPERLINK(""http://x"",""a""), b"`);
  });
  it("local time follows the zone; filenames use the shop slug and the first/last day of the period", () => {
    expect(localTime(T0, "UTC")).toBe("2027-01-15 08:00:00"); expect(localTime(T0, "Asia/Jakarta")).toBe("2027-01-15 15:00:00"); expect(localTime(T0, "America/Los_Angeles")).toBe("2027-01-15 00:00:00");
    expect(reportFilename("Kopi Nusantara!", { from: T0 - 8 * 3600, to: T0 + 17 * 3600, tz: "UTC" }, "csv")).toBe("laci-kopi-nusantara-2027-01-15_2027-01-16.csv");
    expect(reportFilename("Kopi", { from: T0 - 8 * 3600, to: T0 + 16 * 3600, tz: "UTC" }, "pdf")).toBe("laci-kopi-2027-01-15_2027-01-15.pdf");   // `to` is exclusive: midnight belongs to the next day
    expect(slugName("  Warung Sari & Co.  ")).toBe("warung-sari-co"); expect(slugName("###")).toBe("shop"); expect(slugName("Café Ñandú")).toBe("cafe-nandu");
  });
});

describe("T-REP-05 period validation", () => {
  const D = 86400;
  it.each([
    [{ from: "100", to: "100" }, /before/], [{ from: "200", to: "100" }, /before/], [{ from: "abc", to: "100" }, /epoch/], [{ to: "100" }, /epoch/], [{ from: "-5", to: "100" }, /epoch/], [{ from: "1.5", to: "100" }, /epoch/],
    [{ from: "0", to: String(366 * D + 3601) }, /366 days/], [{ from: "0", to: "100", tz: "Not/AZone" }, /time zone/],
  ])("rejects %j", (q, msg) => { const r = parseReportQuery(q); expect(r.ok).toBe(false); expect((r as { detail: string }).detail).toMatch(msg); });
  it("accepts 366 days (+1 h for a daylight-saving change) and defaults the zone to UTC", () => {
    expect(parseReportQuery({ from: "0", to: String(366 * D) })).toEqual({ ok: true, from: 0, to: 366 * D, tz: "UTC" });
    expect(parseReportQuery({ from: "0", to: String(366 * D + 3600) }).ok).toBe(true);
    expect(parseReportQuery({ from: "10", to: "20", tz: "Asia/Jakarta" })).toMatchObject({ ok: true, tz: "Asia/Jakarta" });
  });
});

describe("T-REP-06 HTTP: wallet session only, own shop only", () => {
  async function api() {
    const db = openDb(":memory:"); const now = T0 + 10_000; const chain = new FakeChain();
    const ownerA = Keypair.random(), ownerB = Keypair.random(), nobody = Keypair.random();
    const a = upsertMerchant(db, { name: "Shop A", owner_pk: ownerA.publicKey(), treasury_id: TREASURY, weekly_outflow: "500", preset: "balanced", start_ledger: 1, vault_id: OTHER });
    const b = upsertMerchant(db, { name: "Shop B", owner_pk: ownerB.publicKey(), treasury_id: OTHER, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
    invoice(db, a, 10, T0 + 5, "A order"); createInvoice(db, { merchant: b, amount_due: 7n * U, description: "B order", now: T0 + 6, due_at: T0 + 100_000, startId: 1001 });
    ingestEvents(db, [transferEvent({ ledger: 20, amount: 10n * U, muxed: 1001n })], cfg, T0 + 30);
    ingestEvents(db, [transferEvent({ ledger: 21, amount: 7n * U, muxed: 1002n, to: OTHER })], { usdc: USDC, treasury: OTHER }, T0 + 30);
    const cfgT = testCfg(); const app = await buildApp({ db, cfg: cfgT, chain, now: () => now, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 5, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) });
    const hdr = (kp: Keypair) => ({ cookie: `${COOKIE}=${signSession(cfgT.SESSION_SECRET, kp.publicKey(), now, 3600)}`, origin: "http://localhost:3000" });
    return { app, hdr, ownerA, ownerB, nobody, cfgT };
  }
  const Q = `from=${T0}&to=${T0 + 100}&tz=UTC`;
  it("no session -> 401; legacy API key -> 403; a wallet without a shop -> 403; bad period -> 400", async () => {
    const { app, hdr, nobody, cfgT } = await api();
    for (const u of [`/reports/summary?${Q}`, `/reports/export.csv?${Q}`]) {
      expect((await app.inject({ method: "GET", url: u })).statusCode).toBe(401);
      const k = await app.inject({ method: "GET", url: u, headers: { "x-api-key": cfgT.MERCHANT_API_KEY! } }); expect(k.statusCode).toBe(403); expect(k.json().error).toBe("wallet_session_required");
      const n = await app.inject({ method: "GET", url: u, headers: hdr(nobody) }); expect(n.statusCode).toBe(403); expect(n.json().error).toBe("no_shop");
    }
  });
  it("each owner gets only their own shop; 400 on a bad period; rows are paged with the total", async () => {
    const { app, hdr, ownerA, ownerB } = await api();
    const a = (await app.inject({ method: "GET", url: `/reports/summary?${Q}`, headers: hdr(ownerA) })).json();
    expect(a.shop).toMatchObject({ name: "Shop A", treasury_id: TREASURY }); expect(a.income).toEqual({ count: 1, total: usdc(10) }); expect(a.rows.map((r: any) => r.description)).toEqual(["A order"]); expect(a.filename).toBe("laci-shop-a-2027-01-15_2027-01-15.csv");
    const b = (await app.inject({ method: "GET", url: `/reports/summary?${Q}`, headers: hdr(ownerB) })).json();
    expect(b.shop.name).toBe("Shop B"); expect(b.income).toEqual({ count: 1, total: usdc(7) }); expect(b.rows.map((r: any) => r.description)).toEqual(["B order"]);
    const r400 = await app.inject({ method: "GET", url: `/reports/summary?from=10&to=5&tz=UTC`, headers: hdr(ownerA) }); expect(r400.statusCode).toBe(400); expect(r400.json().error).toBe("bad_period");
    expect((await app.inject({ method: "GET", url: `/reports/summary?${Q}&limit=0`, headers: hdr(ownerA) })).statusCode).toBe(400);
    const paged = (await app.inject({ method: "GET", url: `/reports/summary?${Q}&limit=1&offset=1`, headers: hdr(ownerA) })).json(); expect(paged.rows).toEqual([]); expect(paged.rows_total).toBe(1);
  });
  it("the CSV download is text/csv with a BOM, an attachment filename and only the caller's rows", async () => {
    const { app, hdr, ownerA, ownerB } = await api();
    const r = await app.inject({ method: "GET", url: `/reports/export.csv?${Q}`, headers: hdr(ownerA) });
    expect(r.statusCode).toBe(200); expect(r.headers["content-type"]).toMatch(/^text\/csv; charset=utf-8/); expect(r.headers["content-disposition"]).toBe('attachment; filename="laci-shop-a-2027-01-15_2027-01-15.csv"');
    expect(r.body.charCodeAt(0)).toBe(0xfeff); expect(r.body).toContain("A order"); expect(r.body).not.toContain("B order");
    expect((await app.inject({ method: "GET", url: `/reports/export.csv?${Q}`, headers: hdr(ownerB) })).body).toContain("B order");
  });
});

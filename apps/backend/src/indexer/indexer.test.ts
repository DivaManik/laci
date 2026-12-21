import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseTransferEvent, parseTreasuryEvent, normalizeMuxId, type RawEvent } from "./parse.js";
import { ingestEvents } from "./ingest.js";
import { Indexer } from "./poller.js";
import { getInvoice, listInvoices, recomputeAllInvoices, resetDerived, getCursor, activity, upsertMerchant } from "../db/repo.js";
import { FakeRpc, freshDb, mkInvoice, transferEvent, refundEvent, TREASURY, USDC, OTHER, U, T0, PAYER } from "../testkit.js";

const cfg = { usdc: USDC, treasury: TREASURY };
const NOW = T0 + 100;

describe("parse", () => {
  it("T-IDX-01 i128 data -> muxed_id null", () => {
    const t = parseTransferEvent(transferEvent({ ledger: 5, amount: 7n * U }), cfg)!;
    expect(t.amount).toBe(7n * U); expect(t.muxed_id).toBeNull(); expect(t.to).toBe(TREASURY);
  });
  it("T-IDX-02 REAL fixture from gate G2 (map{amount,to_muxed_id})", () => {
    const j = JSON.parse(readFileSync(new URL("../../../../docs/gates/g2-event.json", import.meta.url), "utf8"));
    const raw = j.matching_events[0] as RawEvent;
    const t = parseTransferEvent(raw, { usdc: USDC, treasury: j.receiver })!;
    expect(t.muxed_id).toBe(1001n); expect(t.amount).toBe(10_000_000n);
    expect(t.from).toBe("GBKJPRX4DUU3TGXFJJSRRGRJCS6VFGBRZQXIMHLUZN6EB6AYDYW6TRXW"); expect(t.tx_hash).toBe("e0d058fc24ba1a7cdb5509ec69ae775b566d870f7004c19d5a491c36f89bd820");
    expect(t.asset).toBe("USDC:GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56");
  });
  it("muxed id tolerant forms", () => {
    expect(normalizeMuxId(1001n)).toBe(1001n); expect(normalizeMuxId("1001")).toBe(1001n); expect(normalizeMuxId(1001)).toBe(1001n);
    expect(normalizeMuxId(new Uint8Array([0, 0, 0, 0, 0, 0, 0x03, 0xe9]))).toBe(1001n); expect(normalizeMuxId("x")).toBeNull(); expect(normalizeMuxId(-1)).toBeNull();
  });
  it("T-IDX-05 transfer to another address ignored; T-IDX-06 other token ignored", () => {
    expect(parseTransferEvent(transferEvent({ ledger: 5, amount: U, to: OTHER }), cfg)).toBeNull();
    expect(parseTransferEvent(transferEvent({ ledger: 5, amount: U, contract: OTHER }), cfg)).toBeNull();
  });
  it("treasury events parse (refund carries invoice_id)", () => {
    const a = parseTreasuryEvent(refundEvent(9, 1004n, 50n * U), TREASURY)!;
    expect(a.kind).toBe("refund"); expect(a.amount).toBe(50n * U); expect(a.data.invoice_id).toBe("1004");
  });
});

describe("ingest", () => {
  it("T-IDX-03 same event twice -> one payment row", () => {
    const { db, merchant } = freshDb(); mkInvoice(db, merchant, 300n * U);
    const e = transferEvent({ ledger: 10, amount: 300n * U, muxed: 1001n });
    ingestEvents(db, [e], cfg, NOW); ingestEvents(db, [e, e], cfg, NOW);
    expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(1);
    expect(getInvoice(db, 1001)!.status).toBe("paid"); expect(getInvoice(db, 1001)!.paid_total).toBe((300n * U).toString());
  });
  it("T-IDX-09 transfer FROM the vault (refill/withdraw pull) is not a payment; from another address with an invoice id it is", () => {
    const { db, merchant } = freshDb(); mkInvoice(db, merchant, 500n * U);
    ingestEvents(db, [transferEvent({ ledger: 20, from: OTHER, amount: 500n * U, muxed: 1001n }), transferEvent({ ledger: 21, amount: 10n * U, muxed: 1001n })], { ...cfg, vault: OTHER }, NOW);
    const rows = db.prepare("SELECT from_addr, match_status FROM payments").all() as { from_addr: string; match_status: string }[];
    expect(rows).toEqual([{ from_addr: PAYER, match_status: "matched" }]);
  });
  it("T-IOP-01 a plain transfer without muxed id is not recorded (T-REC-07); cursor still advances, invoices untouched", () => {
    const { db, merchant } = freshDb(); mkInvoice(db, merchant, 100n * U);
    const r = ingestEvents(db, [transferEvent({ ledger: 11, amount: 10n * U })], cfg, NOW, { name: "events", ledger: 11, token: "t11" });
    expect(r.payments).toBe(0); expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(0);
    expect(getCursor(db, merchant.id, "events")!.ledger).toBe(11);
    expect(getInvoice(db, 1001)!.status).toBe("pending");
  });
  it("T-IOP-02 a muxed id that is no invoice is not recorded", () => {
    const { db } = freshDb();
    ingestEvents(db, [transferEvent({ ledger: 11, amount: 10n * U, muxed: 4242n }), transferEvent({ ledger: 12, amount: 10n * U, muxed: 2n ** 63n })], cfg, NOW);
    expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(0);
  });
  it("T-IOP-03 an invoice that belongs to ANOTHER shop never matches this shop's treasury", () => {
    const { db, merchant } = freshDb();
    const other = upsertMerchant(db, { name: "Toko lain", owner_pk: PAYER, treasury_id: OTHER, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
    mkInvoice(db, other, 100n * U); // 1001 belongs to the other shop
    ingestEvents(db, [transferEvent({ ledger: 11, amount: 100n * U, muxed: 1001n })], { ...cfg, merchantId: merchant.id }, NOW);
    expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(0);
    expect(getInvoice(db, 1001)!.status).toBe("pending"); expect(getInvoice(db, 1001)!.paid_total).toBe("0");
  });
  it("T-IOP-04 matched + unrelated transfers in one batch, replayed: only the matched payment is stored, once; old 'unmatched' rows are hidden from the activity feed", () => {
    const { db, merchant } = freshDb(); mkInvoice(db, merchant, 300n * U);
    const evs = [transferEvent({ ledger: 10, amount: 300n * U, muxed: 1001n }), transferEvent({ ledger: 11, amount: 5n * U }), transferEvent({ ledger: 12, amount: 6n * U, muxed: 777n })];
    ingestEvents(db, evs, cfg, NOW); ingestEvents(db, evs, cfg, NOW);
    expect(db.prepare("SELECT event_id, invoice_id, match_status FROM payments").all()).toHaveLength(1);
    expect(getInvoice(db, 1001)!.status).toBe("paid");
    db.prepare("INSERT INTO payments(event_id,merchant_id,ledger,tx_hash,from_addr,to_contract,amount,ts,match_status) VALUES('old',?,5,'t',?,?,'5',1,'unmatched')").run(merchant.id, PAYER, TREASURY); // a row written by the old indexer
    expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(2); // not deleted
    const feed = activity(db, 50, merchant.id).filter((r: any) => r.source === "payment") as any[];
    expect(feed.map((r) => r.id)).not.toContain("old"); expect(feed).toHaveLength(1);
    expect((activity(db, 50) as any[]).filter((r) => r.source === "payment")).toHaveLength(1);
  });
  it("on-chain refund event settles an overpaid invoice (T-REC-04 end)", () => {
    const { db, merchant } = freshDb(); mkInvoice(db, merchant, 400n * U);
    ingestEvents(db, [transferEvent({ ledger: 12, amount: 450n * U, muxed: 1001n })], cfg, NOW);
    expect(getInvoice(db, 1001)!.status).toBe("overpaid");
    const r = db.prepare("SELECT * FROM refunds WHERE invoice_id=1001").get() as any;
    expect(r.status).toBe("proposed"); expect(r.amount).toBe((50n * U).toString()); expect(r.to_addr).toBe(PAYER);
    ingestEvents(db, [refundEvent(13, 1001n, 50n * U)], cfg, NOW);
    expect(getInvoice(db, 1001)!.status).toBe("paid");
    expect((db.prepare("SELECT status FROM refunds WHERE invoice_id=1001").get() as any).status).toBe("done");
  });
});

describe("Indexer poller", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => transferEvent({ ledger: 100 + i, amount: U, muxed: 1001n + BigInt(i % 3) }));

  it("T-IDX-04 restart mid-way resumes from cursor: no duplicates, no gaps", async () => {
    const { db, merchant } = freshDb(); for (let i = 0; i < 3; i++) mkInvoice(db, merchant, 1000n * U, T0, 1_000_000);
    const events = many(450);
    const rpc1 = new FakeRpc(events); rpc1.failAfter = 1;           // first page (200) ok, then crash
    const ix1 = new Indexer(db, rpc1, { ...cfg, startLedger: 1 }, () => NOW);
    await ix1.tick();
    expect(ix1.status.rpc_ok).toBe(false);
    expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(200);
    expect(getCursor(db, 1, "events")!.paging_token).toBe(events[199].id);
    const ix2 = new Indexer(db, new FakeRpc(events), { ...cfg, startLedger: 1 }, () => NOW); // "restart"
    await ix2.tick();
    expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(450);
    expect((db.prepare("SELECT COUNT(DISTINCT event_id) c FROM payments").get() as any).c).toBe(450);
    expect(ix2.status.rpc_ok).toBe(true); expect(ix2.status.lag_ledgers).toBe(0);
  });

  it("T-IDX-07 RPC error: no crash, retries next tick, /health data shows lag", async () => {
    const { db, merchant } = freshDb(); for (let i = 0; i < 3; i++) mkInvoice(db, merchant, 1000n * U, T0, 1_000_000);
    const rpc = new FakeRpc(many(3), 5000); rpc.failAlways = true;
    const ix = new Indexer(db, rpc, { ...cfg, startLedger: 1 }, () => NOW);
    await ix.tick(); await ix.tick();
    expect(ix.status.rpc_ok).toBe(false); expect(ix.status.consecutive_errors).toBe(2); expect(ix.status.last_error).toContain("boom");
    rpc.failAlways = false; await ix.tick();
    expect(ix.status.rpc_ok).toBe(true); expect(ix.status.consecutive_errors).toBe(0);
    expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(3);
  });

  it("T-IDX-08 wipe derived tables, re-index from start ledger -> identical invoice states", async () => {
    const { db, merchant } = freshDb();
    mkInvoice(db, merchant, 300n * U); mkInvoice(db, merchant, 1200n * U); mkInvoice(db, merchant, 800n * U); mkInvoice(db, merchant, 400n * U); mkInvoice(db, merchant, 250n * U, T0, 0.001);
    const events = [
      transferEvent({ ledger: 20, amount: 300n * U, muxed: 1001n }), transferEvent({ ledger: 21, amount: 1200n * U, muxed: 1002n }),
      transferEvent({ ledger: 22, amount: 600n * U, muxed: 1003n }), transferEvent({ ledger: 23, amount: 200n * U, muxed: 1003n }),
      transferEvent({ ledger: 24, amount: 450n * U, muxed: 1004n }), transferEvent({ ledger: 25, amount: 10n * U }), refundEvent(26, 1004n, 50n * U),
    ];
    const snap = () => ({ inv: listInvoices(db).map((i) => [i.id, i.status, i.paid_total, i.paid_at]), pay: db.prepare("SELECT event_id,match_status,invoice_id FROM payments ORDER BY event_id").all(), ref: db.prepare("SELECT invoice_id,status,amount FROM refunds ORDER BY invoice_id").all() });
    const rpc = new FakeRpc(events);
    await new Indexer(db, rpc, { ...cfg, startLedger: 1 }, () => NOW).tick();
    recomputeAllInvoices(db, NOW); // periodic job in production (expiry is time-based)
    const before = snap();
    expect(before.inv.find((r) => r[0] === 1003)![1]).toBe("paid"); expect(before.inv.find((r) => r[0] === 1004)![1]).toBe("paid"); expect(before.inv.find((r) => r[0] === 1005)![1]).toBe("expired");
    resetDerived(db);
    expect(snap().pay).toEqual([]);
    await new Indexer(db, rpc, { ...cfg, startLedger: 1 }, () => NOW).tick();
    recomputeAllInvoices(db, NOW);
    expect(snap()).toEqual(before);
  });
});

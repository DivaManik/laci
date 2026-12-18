// All SQL lives here. Money columns are TEXT (bigint as decimal string).
import type { Db } from "./migrate.js";
import { encodeW, type InvoiceStatus } from "@laci/shared";
import { reconcileInvoice } from "../indexer/reconcile.js";

export interface Merchant { id: number; name: string; owner_pk: string; treasury_id: string; weekly_outflow: string; preset: string }
export interface InvoiceRow {
  id: number; merchant_id: number; w_address: string; amount_due: string; description: string | null;
  created_at: number; due_at: number; status: InvoiceStatus; paid_total: string; paid_at: number | null;
}
export interface PaymentRow {
  event_id: string; ledger: number; tx_hash: string; from_addr: string; to_contract: string; muxed_id: string | null;
  amount: string; ts: number; invoice_id: number | null; match_status: string;
}

export const upsertMerchant = (db: Db, m: Omit<Merchant, "id"> & { id?: number }): Merchant => {
  db.prepare(`INSERT INTO merchants(id,name,owner_pk,treasury_id,weekly_outflow,preset) VALUES(@id,@name,@owner_pk,@treasury_id,@weekly_outflow,@preset)
    ON CONFLICT(treasury_id) DO UPDATE SET name=excluded.name, owner_pk=excluded.owner_pk, weekly_outflow=excluded.weekly_outflow, preset=excluded.preset`)
    .run({ id: m.id ?? null, ...m });
  return db.prepare("SELECT * FROM merchants WHERE treasury_id=?").get(m.treasury_id) as Merchant;
};
export const getMerchant = (db: Db): Merchant | undefined => db.prepare("SELECT * FROM merchants ORDER BY id LIMIT 1").get() as Merchant | undefined;

/** id = max(id)+1 (start `startId`), inside one DB transaction (spec 8.2). */
export function createInvoice(db: Db, p: { merchant: Merchant; amount_due: bigint; description?: string | null; due_hours?: number; now: number; startId: number }): InvoiceRow {
  return db.transaction(() => {
    const max = (db.prepare("SELECT MAX(id) AS m FROM invoices").get() as { m: number | null }).m;
    const id = max === null ? p.startId : Math.max(max + 1, p.startId);
    const due_at = p.now + Math.round((p.due_hours ?? 24) * 3600);
    db.prepare(`INSERT INTO invoices(id,merchant_id,w_address,amount_due,description,created_at,due_at,status,paid_total)
      VALUES(?,?,?,?,?,?,?,'pending','0')`).run(id, p.merchant.id, encodeW(p.merchant.treasury_id, BigInt(id)), p.amount_due.toString(), p.description ?? null, p.now, due_at);
    return getInvoice(db, id)!;
  })();
}
export const getInvoice = (db: Db, id: number) => db.prepare("SELECT * FROM invoices WHERE id=?").get(id) as InvoiceRow | undefined;
export const listInvoices = (db: Db, status?: string) =>
  (status ? db.prepare("SELECT * FROM invoices WHERE status=? ORDER BY id DESC").all(status) : db.prepare("SELECT * FROM invoices ORDER BY id DESC").all()) as InvoiceRow[];
export const listPayments = (db: Db, invoiceId: number) =>
  db.prepare("SELECT * FROM payments WHERE invoice_id=? ORDER BY ledger, event_id").all(invoiceId) as PaymentRow[];
export const listUnmatched = (db: Db) => db.prepare("SELECT * FROM payments WHERE match_status='unmatched' ORDER BY ledger DESC, event_id DESC").all() as PaymentRow[];

export function getCursor(db: Db, name: string) { return db.prepare("SELECT * FROM cursors WHERE name=?").get(name) as { name: string; ledger: number; paging_token: string | null } | undefined; }
export function setCursor(db: Db, name: string, ledger: number, token: string | null) {
  db.prepare("INSERT INTO cursors(name,ledger,paging_token) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET ledger=excluded.ledger, paging_token=excluded.paging_token").run(name, ledger, token);
}

export function refundedTotal(db: Db, invoiceId: number): bigint {
  const rows = db.prepare("SELECT amount FROM treasury_actions WHERE kind='refund' AND json_extract(data_json,'$.invoice_id') = ?").all(String(invoiceId)) as { amount: string | null }[];
  return rows.reduce((a, r) => a + BigInt(r.amount ?? "0"), 0n);
}

/**
 * Recompute one invoice from ALL its payments + on-chain refunds (replayable, spec rule 8). Also (re)links payments by
 * muxed id, updates per-payment match status and the refund proposal. Returns the new row.
 */
export function recomputeInvoice(db: Db, id: number, now: number): InvoiceRow | undefined {
  return db.transaction(() => {
    const inv = getInvoice(db, id); if (!inv) return undefined;
    const m = db.prepare("SELECT treasury_id FROM merchants WHERE id=?").get(inv.merchant_id) as { treasury_id: string };
    db.prepare("UPDATE payments SET invoice_id=?, match_status=CASE WHEN match_status='unmatched' THEN 'matched' ELSE match_status END WHERE muxed_id=? AND to_contract=?").run(id, String(id), m.treasury_id);
    const pays = db.prepare("SELECT * FROM payments WHERE invoice_id=? ORDER BY ledger, event_id").all(id) as PaymentRow[];
    const r = reconcileInvoice({ amount_due: BigInt(inv.amount_due), due_at: inv.due_at },
      pays.map((p) => ({ event_id: p.event_id, from_addr: p.from_addr, amount: BigInt(p.amount), ts: p.ts })), now, refundedTotal(db, id));
    for (const p of pays) db.prepare("UPDATE payments SET match_status=? WHERE event_id=?").run(r.match[p.event_id], p.event_id);
    db.prepare("UPDATE invoices SET status=?, paid_total=?, paid_at=? WHERE id=?").run(r.status, r.paid_total.toString(), r.paid_at, id);
    const existing = db.prepare("SELECT * FROM refunds WHERE invoice_id=?").get(id) as { status: string } | undefined;
    if (r.refund_proposal) {
      if (!existing) db.prepare("INSERT INTO refunds(invoice_id,to_addr,amount,status) VALUES(?,?,?,'proposed')").run(id, r.refund_proposal.to, r.refund_proposal.amount.toString());
      else if (existing.status === "proposed") db.prepare("UPDATE refunds SET to_addr=?, amount=? WHERE invoice_id=?").run(r.refund_proposal.to, r.refund_proposal.amount.toString(), id);
    } else if (existing && existing.status !== "done") db.prepare("DELETE FROM refunds WHERE invoice_id=? AND status='proposed'").run(id);
    return getInvoice(db, id);
  })();
}

/** Re-evaluate every invoice that is not in a settled state (also moves pending -> expired as time passes). */
export function recomputeOpenInvoices(db: Db, now: number) {
  for (const { id } of db.prepare("SELECT id FROM invoices WHERE status IN ('pending','partial','overpaid')").all() as { id: number }[]) recomputeInvoice(db, id, now);
}
export function recomputeAllInvoices(db: Db, now: number) {
  for (const { id } of db.prepare("SELECT id FROM invoices").all() as { id: number }[]) recomputeInvoice(db, id, now);
}

/** Wipe everything derived from chain events (payments, treasury actions, cursors, refund proposals); keeps invoice master data. */
export function resetDerived(db: Db) {
  db.transaction(() => {
    db.exec("DELETE FROM payments; DELETE FROM treasury_actions; DELETE FROM cursors; DELETE FROM refunds;");
    db.exec("UPDATE invoices SET status='pending', paid_total='0', paid_at=NULL");
  })();
}

export function insertKeeperRun(db: Db, r: { ts: number; decision: string; amount?: string | null; reason: string; tx_hash?: string | null; ok: boolean; error?: string | null }) {
  db.prepare("INSERT INTO keeper_runs(ts,decision,amount,reason,tx_hash,ok,error) VALUES(?,?,?,?,?,?,?)").run(r.ts, r.decision, r.amount ?? null, r.reason, r.tx_hash ?? null, r.ok ? 1 : 0, r.error ?? null);
}
export const lastKeeperRun = (db: Db) => db.prepare("SELECT * FROM keeper_runs ORDER BY id DESC LIMIT 1").get() as { id: number; ts: number; decision: string; reason: string; ok: number; tx_hash: string | null } | undefined;

export function activity(db: Db, limit = 20) {
  const rows = db.prepare(`
    SELECT 'payment' AS source, event_id AS id, ts, tx_hash, amount, match_status AS detail, NULL AS reason, muxed_id AS ref, NULL AS data_json FROM payments
    UNION ALL SELECT 'treasury', event_id, ts, tx_hash, amount, kind, COALESCE((SELECT k.reason FROM keeper_runs k WHERE k.tx_hash = treasury_actions.tx_hash AND k.ok = 1), reason), NULL, data_json FROM treasury_actions
    UNION ALL SELECT 'keeper', CAST(id AS TEXT), ts, tx_hash, amount, decision, reason, NULL, NULL FROM keeper_runs
      WHERE NOT (ok = 1 AND tx_hash IS NOT NULL AND tx_hash IN (SELECT tx_hash FROM treasury_actions))
    ORDER BY ts DESC, id DESC LIMIT ?`).all(limit);
  return rows;
}

// All SQL lives here. Money columns are TEXT (bigint as decimal string).
import type { Db } from "./migrate.js";
import { encodeW, type InvoiceStatus } from "@laci/shared";
import { reconcileInvoice } from "../indexer/reconcile.js";

export interface Merchant {
  id: number; name: string; name_source: "chain" | "off-chain"; owner_pk: string; treasury_id: string; weekly_outflow: string; preset: string;
  created_at: number; start_ledger: number | null; retired_at: number | null;
  /** DeFindex vault of this shop's treasury (null until resolved from the chain). */
  vault_id: string | null;
}
export interface InvoiceRow {
  id: number; merchant_id: number; w_address: string; amount_due: string; description: string | null;
  created_at: number; due_at: number; status: InvoiceStatus; paid_total: string; paid_at: number | null;
}
export interface PaymentRow {
  event_id: string; ledger: number; tx_hash: string; from_addr: string; to_contract: string; muxed_id: string | null;
  amount: string; ts: number; invoice_id: number | null; match_status: string;
}

export interface MerchantInput { name: string; owner_pk: string; treasury_id: string; weekly_outflow: string; preset: string; start_ledger?: number | null; vault_id?: string | null; now?: number }

/**
 * Register / refresh the shop for a treasury. Rules (spec 8.1): 1 wallet = 1 shop = 1 treasury.
 *  - existing treasury: owner must match; preset/weekly_outflow refreshed; an OFF-chain name is refreshed, a CHAIN name is never overwritten;
 *    start_ledger is filled in when unknown.
 *  - new treasury for an owner that already has an active shop: that shop is RETIRED (history kept, retired_at set) and a new one created.
 */
export function upsertMerchant(db: Db, m: MerchantInput): Merchant {
  return db.transaction(() => {
    const now = m.now ?? Math.floor(Date.now() / 1000);
    const cur = db.prepare("SELECT * FROM merchants WHERE treasury_id=?").get(m.treasury_id) as Merchant | undefined;
    if (cur) {
      if (cur.owner_pk !== m.owner_pk) throw new Error(`treasury ${m.treasury_id} belongs to owner ${cur.owner_pk}, not ${m.owner_pk} (the owner of a treasury cannot change)`);
      db.prepare(`UPDATE merchants SET weekly_outflow=?, preset=?, name=CASE WHEN name_source='chain' THEN name ELSE ? END,
        start_ledger=COALESCE(start_ledger, ?), vault_id=COALESCE(vault_id, ?), retired_at=NULL WHERE id=?`).run(m.weekly_outflow, m.preset, m.name, m.start_ledger ?? null, m.vault_id ?? null, cur.id);
      if (cur.retired_at !== null) db.prepare("UPDATE merchants SET retired_at=? WHERE owner_pk=? AND retired_at IS NULL AND id<>?").run(now, m.owner_pk, cur.id); // re-activated: retire the other
      return db.prepare("SELECT * FROM merchants WHERE id=?").get(cur.id) as Merchant;
    }
    const prev = db.prepare("SELECT id, treasury_id FROM merchants WHERE owner_pk=? AND retired_at IS NULL").get(m.owner_pk) as { id: number; treasury_id: string } | undefined;
    if (prev) {
      db.prepare("UPDATE merchants SET retired_at=? WHERE id=?").run(now, prev.id);
      console.warn(`[merchants] owner ${m.owner_pk} moved from treasury ${prev.treasury_id} to ${m.treasury_id}: previous shop #${prev.id} retired (history kept)`);
    }
    const r = db.prepare(`INSERT INTO merchants(owner_pk,treasury_id,name,name_source,preset,weekly_outflow,created_at,start_ledger,vault_id)
      VALUES(?,?,?,'off-chain',?,?,?,?,?)`).run(m.owner_pk, m.treasury_id, m.name, m.preset, m.weekly_outflow, now, m.start_ledger ?? null, m.vault_id ?? null);
    return db.prepare("SELECT * FROM merchants WHERE id=?").get(r.lastInsertRowid) as Merchant;
  })();
}
/** The active shop (lowest id). */
export const getMerchant = (db: Db): Merchant | undefined => db.prepare("SELECT * FROM merchants WHERE retired_at IS NULL ORDER BY id LIMIT 1").get() as Merchant | undefined;
/** 1 wallet = 1 shop: the active shop whose owner_pk is this wallet. */
export const getActiveMerchantByOwner = (db: Db, owner: string): Merchant | undefined => db.prepare("SELECT * FROM merchants WHERE owner_pk=? AND retired_at IS NULL").get(owner) as Merchant | undefined;
export const getMerchantByTreasury = (db: Db, treasury: string): Merchant | undefined => db.prepare("SELECT * FROM merchants WHERE treasury_id=?").get(treasury) as Merchant | undefined;
export const listActiveMerchants = (db: Db): Merchant[] => db.prepare("SELECT * FROM merchants WHERE retired_at IS NULL ORDER BY id").all() as Merchant[];
/** Name that came from the chain (NameChanged event or name() read). Sticky: off-chain config never overwrites it. */
export function setChainName(db: Db, merchantId: number, name: string) {
  db.prepare("UPDATE merchants SET name=?, name_source='chain' WHERE id=?").run(name, merchantId);
  db.prepare("UPDATE treasury_state SET name=? WHERE merchant_id=?").run(name, merchantId);
}

/** Vault of a shop's treasury as read from the chain (config().vault). Overwrites: the chain is the truth. */
export const setMerchantVault = (db: Db, merchantId: number, vault: string) => { db.prepare("UPDATE merchants SET vault_id=? WHERE id=?").run(vault, merchantId); };

// ---------------- vault migration (schema v4, spec 8.8.3) ----------------
export type MigrationStep = "exit" | "empty" | "release" | "create" | "fund" | "done";
export interface MigrationRow {
  /** kind: 'migrate' = new treasury (old wasm), 'set_vault' = same treasury, other vault. pending: USDC the owner was asked to withdraw and we have not seen leave yet. */
  kind: "migrate" | "set_vault"; pending: string | null;
  id: number; merchant_id: number; owner_pk: string; old_treasury: string; new_treasury: string | null; name: string; preset: string; weekly_outflow: string;
  target_vault: string; step: MigrationStep; amount: string | null; generation: number; created_at: number; updated_at: number; error: string | null; txs_json: string;
}
export const getOpenMigration = (db: Db, merchantId: number) => db.prepare("SELECT * FROM vault_migrations WHERE merchant_id=? AND step<>'done'").get(merchantId) as MigrationRow | undefined;
export const getOpenMigrationByOwner = (db: Db, owner: string) => db.prepare("SELECT * FROM vault_migrations WHERE owner_pk=? AND step<>'done' ORDER BY id DESC").get(owner) as MigrationRow | undefined;
/** While a vault move is under way (owner signed an exit a moment ago) the keeper leaves the shop alone, or it would sweep the money straight back. Expires so an abandoned move never freezes a shop. */
export const MOVE_HOLD_SEC = 1800;
export const isMoveHeld = (db: Db, merchantId: number, now: number) => { const r = getOpenMigration(db, merchantId); return !!r && r.updated_at > now - MOVE_HOLD_SEC; };
export const getMigration = (db: Db, id: number) => db.prepare("SELECT * FROM vault_migrations WHERE id=?").get(id) as MigrationRow | undefined;
export const countMigrationsByOwner = (db: Db, owner: string) => (db.prepare("SELECT COUNT(*) c FROM vault_migrations WHERE owner_pk=?").get(owner) as { c: number }).c;
export function insertMigration(db: Db, m: { merchant: Merchant; target_vault: string; generation: number; now: number; kind?: "migrate" | "set_vault" }): MigrationRow {
  const r = db.prepare(`INSERT INTO vault_migrations(merchant_id,owner_pk,old_treasury,name,preset,weekly_outflow,target_vault,step,generation,created_at,updated_at,kind)
    VALUES(?,?,?,?,?,?,?,'exit',?,?,?,?)`).run(m.merchant.id, m.merchant.owner_pk, m.merchant.treasury_id, m.merchant.name, m.merchant.preset, m.merchant.weekly_outflow, m.target_vault, m.generation, m.now, m.now, m.kind ?? "migrate");
  return getMigration(db, Number(r.lastInsertRowid))!;
}
/** Patch a migration; `tx` adds one named tx hash to txs_json (e.g. exit / empty / release / deploy / fund). */
export function updateMigration(db: Db, id: number, now: number, p: { step?: MigrationStep; amount?: string | null; pending?: string | null; new_treasury?: string | null; target_vault?: string; error?: string | null; tx?: [string, string] }) {
  const cur = getMigration(db, id)!;
  const txs = JSON.parse(cur.txs_json) as Record<string, string>; if (p.tx) txs[p.tx[0]] = p.tx[1];
  db.prepare("UPDATE vault_migrations SET step=?, amount=?, pending=?, target_vault=?, new_treasury=?, error=?, txs_json=?, updated_at=? WHERE id=?")
    .run(p.step ?? cur.step, p.amount === undefined ? cur.amount : p.amount, p.pending === undefined ? cur.pending : p.pending, p.target_vault ?? cur.target_vault, p.new_treasury === undefined ? cur.new_treasury : p.new_treasury, p.error === undefined ? cur.error : p.error, JSON.stringify(txs), now, id);
  return getMigration(db, id)!;
}
/** The old shop leaves the active set (history, invoices and payments stay in the DB). */
export const retireMerchant = (db: Db, id: number, now: number) => { db.prepare("UPDATE merchants SET retired_at=COALESCE(retired_at, ?) WHERE id=?").run(now, id); };
/** Open invoices of a retired shop can no longer be paid into a treasury we watch: their due date becomes `now` so they show as expired / needs review (nothing is deleted). */
export function expireOpenInvoices(db: Db, merchantId: number, now: number): number {
  const ids = db.prepare("SELECT id FROM invoices WHERE merchant_id=? AND status IN ('pending','partial') AND due_at>?").all(merchantId, now - 1) as { id: number }[];
  for (const { id } of ids) { db.prepare("UPDATE invoices SET due_at=? WHERE id=?").run(now - 1, id); recomputeInvoice(db, id, now); }
  return ids.length;
}

/** id = max(id)+1 (start `startId`), inside one DB transaction (spec 8.2). */
export function createInvoice(db: Db, p: { merchant: Merchant; amount_due: bigint; description?: string | null; due_hours?: number; due_at?: number; now: number; startId: number }): InvoiceRow {
  return db.transaction(() => {
    const max = (db.prepare("SELECT MAX(id) AS m FROM invoices").get() as { m: number | null }).m;
    const id = max === null ? p.startId : Math.max(max + 1, p.startId);
    const due_at = p.due_at ?? p.now + Math.round((p.due_hours ?? 24) * 3600);
    db.prepare(`INSERT INTO invoices(id,merchant_id,w_address,amount_due,description,created_at,due_at,status,paid_total)
      VALUES(?,?,?,?,?,?,?,'pending','0')`).run(id, p.merchant.id, encodeW(p.merchant.treasury_id, BigInt(id)), p.amount_due.toString(), p.description ?? null, p.now, due_at);
    return getInvoice(db, id)!;
  })();
}
export const getInvoice = (db: Db, id: number) => db.prepare("SELECT * FROM invoices WHERE id=?").get(id) as InvoiceRow | undefined;
export const listInvoices = (db: Db, status?: string, merchantId?: number) => {
  const where = [status ? "status=@status" : "", merchantId !== undefined ? "merchant_id=@merchantId" : ""].filter(Boolean).join(" AND ");
  return db.prepare(`SELECT * FROM invoices ${where ? "WHERE " + where : ""} ORDER BY id DESC`).all({ ...(status ? { status } : {}), ...(merchantId !== undefined ? { merchantId } : {}) }) as InvoiceRow[];
};
export const listPayments = (db: Db, invoiceId: number) =>
  db.prepare("SELECT * FROM payments WHERE invoice_id=? ORDER BY ledger, event_id").all(invoiceId) as PaymentRow[];
export const listUnmatched = (db: Db, merchantId?: number) =>
  (merchantId === undefined ? db.prepare("SELECT * FROM payments WHERE match_status='unmatched' ORDER BY ledger DESC, event_id DESC").all()
    : db.prepare("SELECT * FROM payments WHERE match_status='unmatched' AND merchant_id=? ORDER BY ledger DESC, event_id DESC").all(merchantId)) as PaymentRow[];

export function getCursor(db: Db, merchantId: number, name = "events") { return db.prepare("SELECT * FROM cursors WHERE merchant_id=? AND name=?").get(merchantId, name) as { merchant_id: number; name: string; ledger: number; paging_token: string | null } | undefined; }
export function setCursor(db: Db, merchantId: number, name: string, ledger: number, token: string | null) {
  db.prepare("INSERT INTO cursors(merchant_id,name,ledger,paging_token) VALUES(?,?,?,?) ON CONFLICT(merchant_id,name) DO UPDATE SET ledger=excluded.ledger, paging_token=excluded.paging_token").run(merchantId, name, ledger, token);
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

/** Wipe everything derived from chain events (payments, treasury actions, cursors, refund proposals); keeps invoice master data, merchants, the state cache and vault snapshots (snapshots cannot be rebuilt from chain). */
export function resetDerived(db: Db) {
  db.transaction(() => {
    db.exec("DELETE FROM payments; DELETE FROM treasury_actions; DELETE FROM cursors; DELETE FROM refunds;");
    db.exec("UPDATE invoices SET status='pending', paid_total='0', paid_at=NULL");
  })();
}

export function insertKeeperRun(db: Db, r: { merchant_id: number; ts: number; decision: string; amount?: string | null; reason: string; tx_hash?: string | null; ok: boolean; error?: string | null }) {
  db.prepare("INSERT INTO keeper_runs(merchant_id,ts,decision,amount,reason,tx_hash,ok,error) VALUES(?,?,?,?,?,?,?,?)").run(r.merchant_id, r.ts, r.decision, r.amount ?? null, r.reason, r.tx_hash ?? null, r.ok ? 1 : 0, r.error ?? null);
}
export const lastKeeperRun = (db: Db, merchantId?: number) => db.prepare(`SELECT * FROM keeper_runs ${merchantId !== undefined ? "WHERE merchant_id=" + Number(merchantId) : ""} ORDER BY id DESC LIMIT 1`).get() as { id: number; ts: number; decision: string; reason: string; ok: number; tx_hash: string | null } | undefined;

export function activity(db: Db, limit = 20, merchantId?: number) {
  const m = merchantId !== undefined ? "WHERE merchant_id=@m" : "";
  const mk = merchantId !== undefined ? "AND merchant_id=@m" : "";
  const rows = db.prepare(`
    SELECT 'payment' AS source, event_id AS id, ts, tx_hash, amount, match_status AS detail, NULL AS reason, muxed_id AS ref, NULL AS data_json, ledger, from_addr FROM payments ${m}
    UNION ALL SELECT 'treasury', event_id, ts, tx_hash, amount, kind, COALESCE((SELECT k.reason FROM keeper_runs k WHERE k.tx_hash = treasury_actions.tx_hash AND k.ok = 1), reason), NULL, data_json, ledger, NULL FROM treasury_actions ${m}
    UNION ALL SELECT 'keeper', CAST(id AS TEXT), ts, tx_hash, amount, decision, reason, NULL, NULL, NULL, NULL FROM keeper_runs
      WHERE NOT (ok = 1 AND tx_hash IS NOT NULL AND tx_hash IN (SELECT tx_hash FROM treasury_actions)) ${mk}
    ORDER BY ts DESC, id DESC LIMIT @limit`).all({ limit, ...(merchantId !== undefined ? { m: merchantId } : {}) });
  return rows;
}

// ---------------- cached chain state + vault snapshots (spec 8.1, 8.3) ----------------
export interface TreasuryStateRow {
  merchant_id: number; name: string | null; owner: string; usdc: string; vault: string; params_json: string; paused: number; preview_json: string;
  op: string; vault_shares: string; vault_value: string; total: string; ledger: number; updated_at: number;
}
export const getTreasuryState = (db: Db, merchantId: number) => db.prepare("SELECT * FROM treasury_state WHERE merchant_id=?").get(merchantId) as TreasuryStateRow | undefined;
export function upsertTreasuryState(db: Db, s: TreasuryStateRow) {
  db.prepare(`INSERT INTO treasury_state(merchant_id,name,owner,usdc,vault,params_json,paused,preview_json,op,vault_shares,vault_value,total,ledger,updated_at)
    VALUES(@merchant_id,@name,@owner,@usdc,@vault,@params_json,@paused,@preview_json,@op,@vault_shares,@vault_value,@total,@ledger,@updated_at)
    ON CONFLICT(merchant_id) DO UPDATE SET name=excluded.name, owner=excluded.owner, usdc=excluded.usdc, vault=excluded.vault, params_json=excluded.params_json,
      paused=excluded.paused, preview_json=excluded.preview_json, op=excluded.op, vault_shares=excluded.vault_shares, vault_value=excluded.vault_value,
      total=excluded.total, ledger=excluded.ledger, updated_at=excluded.updated_at`).run(s);
}
export interface SnapshotRow { id: number; merchant_id: number; ts: number; ledger: number; vault_shares: string; vault_value: string; op: string }
/** One snapshot per (shop, ledger): a second insert for the same ledger is ignored (idempotent). Returns true when a row was added. */
export function insertSnapshot(db: Db, s: Omit<SnapshotRow, "id">): boolean {
  return db.prepare("INSERT OR IGNORE INTO vault_snapshots(merchant_id,ts,ledger,vault_shares,vault_value,op) VALUES(@merchant_id,@ts,@ledger,@vault_shares,@vault_value,@op)").run(s).changes > 0;
}
/** Oldest first. `sinceTs` limits the window, `limit` keeps the most recent rows. */
export function listSnapshots(db: Db, merchantId: number, opts: { sinceTs?: number; limit?: number } = {}): SnapshotRow[] {
  const rows = db.prepare("SELECT * FROM vault_snapshots WHERE merchant_id=? AND ts>=? ORDER BY ledger DESC LIMIT ?").all(merchantId, opts.sinceTs ?? 0, opts.limit ?? 500) as SnapshotRow[];
  return rows.reverse();
}
/** Treasury events that move money between treasury and vault, oldest first (input of the yield maths). */
export const listFlowActions = (db: Db, merchantId: number) =>
  db.prepare("SELECT kind, amount, data_json, ledger FROM treasury_actions WHERE merchant_id=? AND kind IN ('swept','refilled','exit','withdraw','refund') ORDER BY ledger, event_id").all(merchantId) as { kind: string; amount: string | null; data_json: string; ledger: number }[];

// ---- testnet sponsor ledger (v2) ----
export function recordSponsorGrant(db: Db, g: { owner_pk: string; stroops: bigint; ts: number; tx_hash: string | null }) {
  db.prepare("INSERT INTO sponsor_grants(owner_pk,stroops,ts,tx_hash) VALUES(?,?,?,?)").run(g.owner_pk, g.stroops.toString(), g.ts, g.tx_hash);
}
/** Stroops of XLM the sponsor gave away since `sinceTs` (rolling window). Summed as BigInt (money is never a float). */
export function sponsorGrantedSince(db: Db, sinceTs: number): bigint {
  return (db.prepare("SELECT stroops FROM sponsor_grants WHERE ts>?").all(sinceTs) as { stroops: string }[]).reduce((a, r) => a + BigInt(r.stroops), 0n);
}

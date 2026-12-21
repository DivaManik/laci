// Idempotent ingestion of raw events + cursor update in ONE DB transaction (spec 8.3, T-IDX-03/04).
import type { Db } from "../db/migrate.js";
import { parseTransferEvent, parseTreasuryEvent, type RawEvent } from "./parse.js";
import { recomputeInvoice, setCursor, getInvoice, getMerchantByTreasury, setChainName } from "../db/repo.js";
import { sweepReasonFromEvent } from "./reasons-from-event.js";

/** `vault`: transfers FROM the vault into the treasury are internal flows (refill/withdraw/refund pulls), already recorded as treasury events -> not payments (spec 8.3, T-IDX-09). */
export interface IngestCfg { usdc: string; treasury: string; vault?: string; merchantId?: number }
export interface IngestResult { payments: number; actions: number; touched: number[] }

/** Vaults this treasury used before a set_vault (VaultChanged events already stored + the ones in this batch): their money moving back in is internal, never a payment. */
function earlierVaults(db: Db, merchantId: number, events: RawEvent[], treasury: string): Set<string> {
  const s = new Set<string>();
  for (const r of db.prepare("SELECT data_json FROM treasury_actions WHERE merchant_id=? AND kind='vault'").all(merchantId) as { data_json: string }[]) {
    try { const v = JSON.parse(r.data_json).old_vault; if (typeof v === "string") s.add(v); } catch { /* ignore */ }
  }
  for (const e of events) { const a = parseTreasuryEvent(e, treasury); if (a?.kind === "vault" && typeof a.data.old_vault === "string") s.add(a.data.old_vault); }
  return s;
}

export function ingestEvents(db: Db, events: RawEvent[], cfg: IngestCfg, now: number, cursor?: { name: string; ledger: number; token: string | null }): IngestResult {
  const res: IngestResult = { payments: 0, actions: 0, touched: [] };
  const merchantId = cfg.merchantId ?? getMerchantByTreasury(db, cfg.treasury)?.id;
  if (merchantId === undefined) throw new Error(`ingest: no merchant registered for treasury ${cfg.treasury}`);
  const older = earlierVaults(db, merchantId, events, cfg.treasury);
  db.transaction(() => {
    const touched = new Set<number>();
    for (const e of events) {
      const t = parseTransferEvent(e, cfg);
      if (t && (t.from === cfg.vault || older.has(t.from))) continue; // internal vault->treasury flow, not a customer payment
      if (t) {
        // Only payments that match an invoice of THIS shop are recorded; any other transfer (no muxed id, unknown id, another shop's invoice) stays on-chain only.
        const found = t.muxed_id !== null && t.muxed_id <= BigInt(Number.MAX_SAFE_INTEGER) ? getInvoice(db, Number(t.muxed_id)) : undefined;
        const inv = found && found.merchant_id === merchantId ? found : undefined;
        if (!inv) continue;
        const r = db.prepare(`INSERT OR IGNORE INTO payments(event_id,merchant_id,ledger,tx_hash,from_addr,to_contract,muxed_id,amount,ts,invoice_id,match_status)
          VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(t.event_id, merchantId, t.ledger, t.tx_hash, t.from, t.to, t.muxed_id?.toString() ?? null, t.amount.toString(), t.ts, inv.id, "matched");
        if (r.changes) { res.payments++; touched.add(inv.id); }
        continue;
      }
      const a = parseTreasuryEvent(e, cfg.treasury);
      if (a) {
        const reason = sweepReasonFromEvent(a);
        const r = db.prepare(`INSERT OR IGNORE INTO treasury_actions(event_id,merchant_id,kind,amount,data_json,tx_hash,ledger,ts,reason) VALUES(?,?,?,?,?,?,?,?,?)`)
          .run(a.event_id, merchantId, a.kind, a.amount?.toString() ?? null, JSON.stringify(a.data), a.tx_hash, a.ledger, a.ts, reason);
        if (r.changes) {
          res.actions++;
          if (a.kind === "name" && typeof a.data.name === "string") setChainName(db, merchantId, a.data.name); // NameChanged -> DB cache (chain = truth)
          if (a.kind === "refund") {
            const invId = Number(a.data.invoice_id);
            db.prepare("UPDATE refunds SET status='done', tx_hash=? WHERE invoice_id=?").run(a.tx_hash, invId);
            touched.add(invId);
          }
        }
      }
    }
    for (const id of touched) recomputeInvoice(db, id, now);
    res.touched = [...touched];
    if (cursor) setCursor(db, merchantId, cursor.name, cursor.ledger, cursor.token);
  })();
  return res;
}

// Poll getEvents, ingest idempotently, persist cursor in the same DB transaction (spec 8.3).
import { Address, xdr } from "@stellar/stellar-sdk";
import type { Db } from "../db/migrate.js";
import { getCursor } from "../db/repo.js";
import { ingestEvents } from "./ingest.js";
import type { EventsRpc } from "./rpc.js";

export interface IndexerCfg { usdc: string; treasury: string; vault?: string; startLedger: number; cursorName?: string }
export interface IndexerStatus { rpc_ok: boolean; last_indexed_ledger: number; latest_ledger: number; lag_ledgers: number; last_error: string | null; consecutive_errors: number }

const b64 = (v: xdr.ScVal) => v.toXDR("base64");

export function buildFilters(cfg: IndexerCfg) {
  return [
    // USDC transfers whose `to` topic is our treasury (muxed id lives in the data map). Verified in gate G2 (g2b-filter.ts).
    { type: "contract", contractIds: [cfg.usdc], topics: [[b64(xdr.ScVal.scvSymbol("transfer")), "*", b64(new Address(cfg.treasury).toScVal()), "*"]] },
    { type: "contract", contractIds: [cfg.treasury] },
  ];
}

export class Indexer {
  status: IndexerStatus = { rpc_ok: false, last_indexed_ledger: 0, latest_ledger: 0, lag_ledgers: 0, last_error: null, consecutive_errors: 0 };
  private name: string;
  constructor(private db: Db, private rpc: EventsRpc, private cfg: IndexerCfg, private now: () => number = () => Math.floor(Date.now() / 1000)) {
    this.name = cfg.cursorName ?? "events";
    const c = getCursor(db, this.name); if (c) this.status.last_indexed_ledger = c.ledger;
  }

  /** One catch-up pass (loops pages until caught up). Never throws: errors are recorded for /health and retried next tick (T-IDX-07). */
  async tick(): Promise<void> {
    try {
      for (let guard = 0; guard < 1000; guard++) {
        const cur = getCursor(this.db, this.name);
        const req = cur?.paging_token ? { cursor: cur.paging_token, filters: buildFilters(this.cfg) } : { startLedger: cur ? cur.ledger + 1 : this.cfg.startLedger, filters: buildFilters(this.cfg) };
        const r = await this.rpc.getEvents({ ...req, limit: 200 });
        const lastLedger = r.events.length ? r.events[r.events.length - 1].ledger : r.latestLedger;
        const full = r.events.length >= 200;
        ingestEvents(this.db, r.events, this.cfg, this.now(), {
          name: this.name, ledger: full ? lastLedger : Math.max(r.latestLedger, cur?.ledger ?? 0), token: r.cursor ?? cur?.paging_token ?? null,
        });
        this.status = { rpc_ok: true, last_indexed_ledger: full ? lastLedger : r.latestLedger, latest_ledger: r.latestLedger, lag_ledgers: Math.max(0, r.latestLedger - (full ? lastLedger : r.latestLedger)), last_error: null, consecutive_errors: 0 };
        if (!full) break;
      }
    } catch (e: any) {
      this.status = { ...this.status, rpc_ok: false, last_error: String(e?.message ?? e), consecutive_errors: this.status.consecutive_errors + 1 };
      try { const latest = await this.rpc.getLatestLedger(); this.status.latest_ledger = latest; this.status.lag_ledgers = Math.max(0, latest - this.status.last_indexed_ledger); } catch { /* RPC down: lag unknown */ }
    }
  }

  start(intervalMs: number): () => void {
    let stopped = false;
    (async () => { while (!stopped) { await this.tick(); await new Promise((r) => setTimeout(r, intervalMs)); } })();
    return () => { stopped = true; };
  }
}

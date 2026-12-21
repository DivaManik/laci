// Poll getEvents, ingest idempotently, persist cursor in the same DB transaction (spec 8.3).
import { Address, xdr } from "@stellar/stellar-sdk";
import type { Db } from "../db/migrate.js";
import { getCursor, getMerchantByTreasury, listActiveMerchants, type Merchant } from "../db/repo.js";
import { ingestEvents, type IngestResult } from "./ingest.js";
import type { EventsRpc } from "./rpc.js";

/** `vault`: fixed vault (tests / scripts). `resolveVault`: the shop's own vault, looked up every tick (unknown for a while after an upgrade); no vault known = nothing is ingested. */
export interface IndexerCfg { usdc: string; treasury: string; vault?: string; resolveVault?: () => Promise<string | null>; startLedger: number; cursorName?: string; merchantId?: number }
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
  readonly merchantId: number;
  constructor(private db: Db, private rpc: EventsRpc, private cfg: IndexerCfg, private now: () => number = () => Math.floor(Date.now() / 1000)) {
    this.name = cfg.cursorName ?? "events";
    const id = cfg.merchantId ?? getMerchantByTreasury(db, cfg.treasury)?.id;
    if (id === undefined) throw new Error(`indexer: no merchant registered for treasury ${cfg.treasury}`);
    this.merchantId = id; this.cfg = { ...cfg, merchantId: id };
    const c = getCursor(db, id, this.name); if (c) this.status.last_indexed_ledger = c.ledger;
  }

  /** The vault whose transfers into this treasury are internal flows (spec 8.3 / T-IDX-09): this shop's own vault, not a global one. */
  private async vaultNow(): Promise<string | undefined> {
    if (!this.cfg.resolveVault) return this.cfg.vault;
    const v = await this.cfg.resolveVault();
    if (!v) throw new Error(`vault of treasury ${this.cfg.treasury} not known yet`);
    return v;
  }

  /** One catch-up pass (loops pages until caught up). Never throws: errors are recorded for /health and retried next tick (T-IDX-07). */
  async tick(): Promise<IngestResult> {
    const total: IngestResult = { payments: 0, actions: 0, touched: [] };
    try {
      const vault = await this.vaultNow();
      for (let guard = 0; guard < 1000; guard++) {
        const cur = getCursor(this.db, this.merchantId, this.name);
        const req = cur?.paging_token ? { cursor: cur.paging_token, filters: buildFilters(this.cfg) } : { startLedger: cur ? cur.ledger + 1 : this.cfg.startLedger, filters: buildFilters(this.cfg) };
        const r = await this.rpc.getEvents({ ...req, limit: 200 });
        const lastLedger = r.events.length ? r.events[r.events.length - 1].ledger : r.latestLedger;
        const full = r.events.length >= 200;
        const got = ingestEvents(this.db, r.events, { ...this.cfg, vault }, this.now(), {
          name: this.name, ledger: full ? lastLedger : Math.max(r.latestLedger, cur?.ledger ?? 0), token: r.cursor ?? cur?.paging_token ?? null,
        });
        total.payments += got.payments; total.actions += got.actions; total.touched.push(...got.touched);
        this.status = { rpc_ok: true, last_indexed_ledger: full ? lastLedger : r.latestLedger, latest_ledger: r.latestLedger, lag_ledgers: Math.max(0, r.latestLedger - (full ? lastLedger : r.latestLedger)), last_error: null, consecutive_errors: 0 };
        if (!full) break;
      }
    } catch (e: any) {
      this.status = { ...this.status, rpc_ok: false, last_error: String(e?.message ?? e), consecutive_errors: this.status.consecutive_errors + 1 };
      try { const latest = await this.rpc.getLatestLedger(); this.status.latest_ledger = latest; this.status.lag_ledgers = Math.max(0, latest - this.status.last_indexed_ledger); } catch { /* RPC down: lag unknown */ }
    }
    return total;
  }

  start(intervalMs: number): () => void {
    let stopped = false;
    (async () => { while (!stopped) { await this.tick(); await new Promise((r) => setTimeout(r, intervalMs)); } })();
    return () => { stopped = true; };
  }
}

/**
 * One Indexer per ACTIVE shop (merchants table), each with its own cursor and filters (spec 8.3). `sync()` picks up shops added later.
 * `onActivity` runs after a tick that stored new events for a shop (used to refresh the cached chain state).
 */
export class IndexerSet {
  private indexers = new Map<number, Indexer>();
  constructor(private db: Db, private rpc: EventsRpc, private base: { usdc: string; vault?: string; resolveVault?: (m: Merchant) => Promise<string | null>; defaultStartLedger: number },
    private now: () => number = () => Math.floor(Date.now() / 1000), private onActivity?: (m: Merchant, r: IngestResult) => Promise<void> | void) {}

  sync() {
    const active = listActiveMerchants(this.db);
    for (const m of active) if (!this.indexers.has(m.id)) {
      this.indexers.set(m.id, new Indexer(this.db, this.rpc, { usdc: this.base.usdc, vault: m.vault_id ?? this.base.vault, resolveVault: this.base.resolveVault ? () => this.base.resolveVault!(m) : undefined, treasury: m.treasury_id, merchantId: m.id, startLedger: m.start_ledger ?? this.base.defaultStartLedger }, this.now));
    }
    for (const id of [...this.indexers.keys()]) if (!active.some((m) => m.id === id)) this.indexers.delete(id); // retired shop
    return this.indexers;
  }

  async tick(): Promise<void> {
    for (const [id, ix] of this.sync()) {
      const r = await ix.tick();
      if ((r.actions > 0 || r.payments > 0) && this.onActivity) {
        const m = listActiveMerchants(this.db).find((x) => x.id === id);
        if (m) { try { await this.onActivity(m, r); } catch (e) { console.warn(`[state] refresh after events failed for shop #${id}:`, String((e as Error)?.message ?? e)); } }
      }
    }
  }

  /** Worst case over all shops, same shape as Indexer.status (what /health reports). */
  get status() {
    const all = [...this.indexers.values()].map((i) => i.status);
    if (!all.length) return { rpc_ok: false, last_indexed_ledger: 0, latest_ledger: 0, lag_ledgers: 0, last_error: "no active shop", consecutive_errors: 0 } as IndexerStatus;
    return {
      rpc_ok: all.every((s) => s.rpc_ok), last_indexed_ledger: Math.min(...all.map((s) => s.last_indexed_ledger)), latest_ledger: Math.max(...all.map((s) => s.latest_ledger)),
      lag_ledgers: Math.max(...all.map((s) => s.lag_ledgers)), last_error: all.find((s) => s.last_error)?.last_error ?? null, consecutive_errors: Math.max(...all.map((s) => s.consecutive_errors)),
    } as IndexerStatus;
  }

  start(intervalMs: number): () => void {
    let stopped = false;
    (async () => { while (!stopped) { await this.tick(); await new Promise((r) => setTimeout(r, intervalMs)); } })();
    return () => { stopped = true; };
  }
}

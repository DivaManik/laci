// Cached chain state (spec 8.3): read balances()/config()/preview()/name() from the treasury, store treasury_state and a vault snapshot.
// The DB copy is only a cache: chain = truth, so any failure here is recorded and retried; nothing else depends on it.
import type { Db } from "../db/migrate.js";
import type { Chain } from "../chain.js";
import { insertSnapshot, setChainName, setMerchantVault, upsertTreasuryState, type Merchant, type TreasuryStateRow } from "../db/repo.js";

const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)));
const str = (v: unknown) => String(v);

export class StateRefresher {
  lastError: string | null = null;
  private inflight = new Map<number, Promise<TreasuryStateRow>>();
  constructor(private db: Db, private chain: Chain, private now: () => number = () => Math.floor(Date.now() / 1000)) {}

  /** Read the chain and store state + snapshot for one shop. Concurrent calls for the same shop share one read. */
  refresh(m: Merchant): Promise<TreasuryStateRow> {
    const running = this.inflight.get(m.id);
    if (running) return running;
    const p = this.doRefresh(m).finally(() => this.inflight.delete(m.id));
    this.inflight.set(m.id, p);
    return p;
  }

  private async doRefresh(m: Merchant): Promise<TreasuryStateRow> {
    const t = m.treasury_id;
    try {
      const b = this.chain.readWithLedger ? await this.chain.readWithLedger(t, "balances") : { value: await this.chain.read(t, "balances"), ledger: 0 };
      const [config, preview] = await Promise.all([this.chain.read(t, "config"), this.chain.read(t, "preview")]);
      let name: string | null = null;
      try { const n = await this.chain.read(t, "name"); if (typeof n === "string" && n.length) name = n; } catch { /* treasury deployed before the name feature has no name() */ }
      const bal = json(b.value) as { op: unknown; vault_shares: unknown; vault_value: unknown; total: unknown };
      const cfg = json(config) as { owner: string; usdc: string; vault: string; params: unknown; paused: boolean };
      const row: TreasuryStateRow = {
        merchant_id: m.id, name, owner: cfg.owner, usdc: cfg.usdc, vault: cfg.vault, params_json: JSON.stringify(cfg.params), paused: cfg.paused ? 1 : 0,
        preview_json: JSON.stringify(json(preview)), op: str(bal.op), vault_shares: str(bal.vault_shares), vault_value: str(bal.vault_value), total: str(bal.total),
        ledger: b.ledger, updated_at: this.now(),
      };
      this.db.transaction(() => {
        upsertTreasuryState(this.db, row);
        if (name !== null) setChainName(this.db, m.id, name);
        if (m.vault_id !== row.vault) setMerchantVault(this.db, m.id, row.vault); // chain truth: the vault this treasury was deployed with
        if (row.ledger > 0) insertSnapshot(this.db, { merchant_id: m.id, ts: row.updated_at, ledger: row.ledger, vault_shares: row.vault_shares, vault_value: row.vault_value, op: row.op });
      })();
      this.lastError = null;
      return row;
    } catch (e) {
      this.lastError = String((e as Error)?.message ?? e);
      throw e;
    }
  }

  /** Refresh every given shop; never throws (errors are kept in lastError and logged). */
  async refreshAll(shops: Merchant[]) {
    for (const m of shops) { try { await this.refresh(m); } catch (e) { console.warn(`[state] refresh failed for shop #${m.id}:`, String((e as Error)?.message ?? e)); } }
  }
}

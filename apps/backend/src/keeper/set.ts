// Keeper for EVERY active shop (spec 8.5). One loop, one signer, shops visited round-robin and strictly one after another:
// the keeper account has a single sequence number, so two keeper txs must never be in flight at once (no parallel submits, no N racing loops).
// Failures are isolated per shop (Keeper has its own exponential backoff); a shop that fails never stops the others.
import { Keypair } from "@stellar/stellar-sdk";
import type { Db } from "../db/migrate.js";
import { isMoveHeld, listActiveMerchants } from "../db/repo.js";
import type { Chain } from "../chain.js";
import { Keeper, type KeeperState, type TickResult } from "./loop.js";
import { VaultInvestor, type InvestOpts } from "./invest.js";
import type { VaultResolver } from "../vaults.js";

export interface KeeperSetStatus {
  state: KeeperState | "disabled"; failures: number;
  /** Aggregate numbers only (/health is public): shops watched, shops whose last run failed, keeper account below the XLM threshold. */
  shops: number; failing: number; low_xlm: boolean;
}
export interface KeeperSetOpts {
  intervalMs: number;
  /** Warn (log + /health) when the keeper account holds less XLM than this. Default 20. */
  minXlm?: number;  // whole XLM
  /** Re-check the XLM balance at most this often. Default 10 min. */
  xlmCheckEverySec?: number;
  /** Returns the keeper account XLM balance in stroops (null = unknown). Optional: no check without it. */
  xlmBalance?: () => Promise<bigint | null>;
  log?: (msg: string) => void;
  /** Put idle vault money to work after the sweep/refill step. Off without it. Shops whose vault the keeper does not manage are skipped quietly. */
  invest?: Omit<InvestOpts, "log"> & { resolveVault: VaultResolver };
}

export class KeeperSet {
  private keepers = new Map<number, Keeper>();
  private running = false;
  private lowXlm = false; private lastXlmCheck = -Infinity; private warnedLow = false;
  private lastResult = new Map<number, TickResult>();
  private lastFailLog = new Map<number, number>();
  private investor: VaultInvestor | null = null;

  constructor(private db: Db, private chain: Chain, private signer: Keypair, private opts: KeeperSetOpts, private now: () => number = () => Math.floor(Date.now() / 1000)) {
    if (opts.invest) this.investor = new VaultInvestor(db, chain, signer, opts.invest.resolveVault, { ...opts.invest, log: (m) => this.log(m) }, now);
  }

  private log(msg: string) { (this.opts.log ?? ((m) => console.log(m)))(`[keeper] ${msg}`); }

  /** Add Keepers for new active shops, drop retired ones. Cheap (one SELECT). */
  sync() {
    const active = listActiveMerchants(this.db);
    for (const m of active) if (!this.keepers.has(m.id)) {
      this.keepers.set(m.id, new Keeper(this.db, this.chain, this.signer, { treasury: m.treasury_id, merchantId: m.id, intervalMs: this.opts.intervalMs }, this.now));
      this.log(`shop #${m.id} watched (${m.treasury_id.slice(0, 6)}…${m.treasury_id.slice(-4)})`);
    }
    for (const id of [...this.keepers.keys()]) if (!active.some((m) => m.id === id)) {
      this.keepers.delete(id); this.lastResult.delete(id); this.lastFailLog.delete(id); this.investor?.forget(id);
      this.log(`shop #${id} retired, no longer watched`);
    }
    return this.keepers;
  }

  private async checkXlm() {
    if (!this.opts.xlmBalance || this.now() - this.lastXlmCheck < (this.opts.xlmCheckEverySec ?? 600)) return;
    this.lastXlmCheck = this.now();
    try {
      const bal = await this.opts.xlmBalance();
      if (bal === null) return;
      const min = this.opts.minXlm ?? 20;
      this.lowXlm = bal < BigInt(min) * 10_000_000n;
      if (this.lowXlm && !this.warnedLow) { this.log(`WARNING: keeper account holds ${bal / 10_000_000n}.${(bal % 10_000_000n).toString().padStart(7, "0").slice(0, 2)} XLM (< ${min}); top it up or tx fees will fail`); this.warnedLow = true; }
      if (!this.lowXlm) this.warnedLow = false;
    } catch (e) { /* balance lookup failed: keep the last known flag, never crash */ void e; }
  }

  /** One pass over all active shops, sequentially. A concurrent call while a pass runs returns immediately (T-KEEP-MULTI-04). */
  async tick(): Promise<Map<number, TickResult>> {
    const out = new Map<number, TickResult>();
    if (this.running) return out;
    this.running = true;
    try {
      await this.checkXlm();
      const active = new Map(listActiveMerchants(this.db).map((m) => [m.id, m]));
      for (const [id, k] of this.sync()) {
        if (isMoveHeld(this.db, id, this.now())) { out.set(id, "skipped-backoff"); continue; } // the owner is moving this shop to another vault: do not sweep the money back
        let r: TickResult;
        try { r = await k.tick(); } catch (e: any) { r = "error"; this.log(`shop #${id}: unexpected error ${String(e?.message ?? e).slice(0, 200)}`); } // Keeper.tick never throws; belt and braces
        out.set(id, r); this.report(id, k, r);
        // after a sweep the new deposit may need the allocation switched on; otherwise a periodic look (own interval + backoff)
        const shop = this.investor ? active.get(id) : undefined;
        if (shop) { try { await this.investor!.check(shop, r === "sweep"); } catch (e: any) { this.log(`shop #${id}: invest check crashed ${String(e?.message ?? e).slice(0, 200)}`); } }
      }
    } finally { this.running = false; }
    return out;
  }

  /** Concise logging: every sweep/refill; a failure only the first time and then at most every 10 min; recovery once. */
  private report(id: number, k: Keeper, r: TickResult) {
    if (r === "skipped-backoff" || r === "skipped-inflight") return;
    if (r === "error") {
      const last = this.lastFailLog.get(id) ?? -Infinity;
      if (this.now() - last >= 600) { this.log(`shop #${id}: failed (attempt ${k.failures}${k.state === "degraded" ? ", degraded" : ""}), backing off`); this.lastFailLog.set(id, this.now()); }
    } else {
      if (this.lastResult.get(id) === "error") { this.log(`shop #${id}: recovered`); this.lastFailLog.delete(id); }
      if (r === "sweep" || r === "refill") this.log(`shop #${id}: ${r}`);
    }
    this.lastResult.set(id, r);
  }

  /** Aggregate for /health: worst state over all shops (degraded > ok > idle). One shop = exactly that shop's status. */
  get status(): KeeperSetStatus {
    const all = [...this.keepers.values()];
    const state: KeeperState = all.some((k) => k.state === "degraded") ? "degraded" : all.some((k) => k.state === "ok") ? "ok" : "idle";
    return { state, failures: all.reduce((a, k) => Math.max(a, k.failures), 0), shops: all.length, failing: all.filter((k) => k.failures > 0).length, low_xlm: this.lowXlm };
  }

  start(): () => void {
    let stopped = false;
    (async () => {
      while (!stopped) {
        try { await this.tick(); } catch (e: any) { this.log(`loop error ${String(e?.message ?? e).slice(0, 200)}`); }
        await new Promise((r) => setTimeout(r, this.opts.intervalMs));
      }
    })();
    return () => { stopped = true; };
  }
}

/** Keeper XLM balance in stroops from Horizon (0 when the account does not exist, null when the call fails). */
export async function horizonXlmBalance(horizonUrl: string, publicKey: string, fetchFn: typeof fetch = fetch): Promise<bigint | null> {
  const res = await fetchFn(`${horizonUrl.replace(/\/$/, "")}/accounts/${publicKey}`);
  if (res.status === 404) return 0n;
  if (!res.ok) return null;
  const j = (await res.json()) as { balances?: { asset_type: string; balance: string }[] };
  const n = j.balances?.find((b) => b.asset_type === "native")?.balance;
  if (n === undefined || !/^\d+(\.\d{1,7})?$/.test(n)) return null;
  const [w, f = ""] = n.split(".");
  return BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, "0"));
}

// Deterministic keeper (spec 8.5). NO LLM: decision = on-chain `preview()`, reason = string template with numbers.
// Permissionless: the keeper key is just a fee payer; it cannot move funds anywhere except treasury <-> vault.
import { Keypair } from "@stellar/stellar-sdk";
import { noneReason, refillReason, sweepReason, type Params } from "@laci/shared";
import type { Db } from "../db/migrate.js";
import { getMerchantByTreasury, insertKeeperRun } from "../db/repo.js";
import type { Chain } from "../chain.js";

export type KeeperState = "idle" | "ok" | "degraded";
export interface KeeperOpts { treasury: string; merchantId?: number; intervalMs: number; noneLogEverySec?: number; degradedAfter?: number }
export type TickResult = "none" | "sweep" | "refill" | "skipped-inflight" | "skipped-backoff" | "error" | "skipped-onchain";

const BASE_BACKOFF_SEC = 30, MAX_BACKOFF_SEC = 600;

export class Keeper {
  state: KeeperState = "idle"; failures = 0; private inFlight = false; private nextAllowed = 0; private lastNoneLog = -Infinity;
  private merchantId: number;
  constructor(private db: Db, private chain: Chain, private signer: Keypair, private opts: KeeperOpts, private now: () => number = () => Math.floor(Date.now() / 1000)) {
    const id = opts.merchantId ?? getMerchantByTreasury(db, opts.treasury)?.id;
    if (id === undefined) throw new Error(`keeper: no merchant registered for treasury ${opts.treasury}`);
    this.merchantId = id;
  }

  get status() { return { state: this.state, failures: this.failures }; }

  async tick(): Promise<TickResult> {
    if (this.inFlight) return "skipped-inflight";           // T-KEEP-03
    if (this.now() < this.nextAllowed) return "skipped-backoff";
    this.inFlight = true;
    try {
      const t = this.opts.treasury;
      const preview = (await this.chain.read(t, "preview")) as unknown[];
      const kind = String(preview[0]);
      if (kind === "None") {
        this.markOk();
        if (this.now() - this.lastNoneLog >= (this.opts.noneLogEverySec ?? 600)) {   // log 'none' at most every 10 min
          const b = (await this.chain.read(t, "balances")) as { op: bigint };
          const p = ((await this.chain.read(t, "config")) as { params: Params }).params;
          insertKeeperRun(this.db, { merchant_id: this.merchantId, ts: this.now(), decision: "none", reason: noneReason(b.op, p), ok: true });
          this.lastNoneLog = this.now();
        }
        return "none";                                       // T-KEEP-01: no tx
      }
      const x = BigInt(preview[1] as bigint | string);
      const b = (await this.chain.read(t, "balances")) as { op: bigint; vault_value: bigint };
      const p = ((await this.chain.read(t, "config")) as { params: Params }).params;
      const sweep = kind === "Sweep";
      const reason = sweep ? sweepReason(b.op, p, x) : refillReason(b.op, p, x, b.vault_value);
      const r = await this.chain.invokeSigned(this.signer, t, sweep ? "sweep" : "refill", []);
      insertKeeperRun(this.db, { merchant_id: this.merchantId, ts: this.now(), decision: sweep ? "sweep" : "refill", amount: x.toString(), reason, tx_hash: r.hash, ok: true });
      this.markOk();
      return sweep ? "sweep" : "refill";
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      // Raced with another keeper / owner pause: contract says NothingToDo (#4) or Paused (#3). Not a fault.
      if (/Contract, #(3|4)\b/.test(msg)) {
        insertKeeperRun(this.db, { merchant_id: this.merchantId, ts: this.now(), decision: "skipped", reason: `Aksi dilewati oleh kontrak: ${/#3/.test(msg) ? "autopilot dijeda" : "tidak ada yang perlu dilakukan"}.`, ok: true });
        this.markOk(); return "skipped-onchain";
      }
      this.failures++;                                        // T-KEEP-04
      const wait = Math.min(BASE_BACKOFF_SEC * 2 ** (this.failures - 1), MAX_BACKOFF_SEC);
      this.nextAllowed = this.now() + wait;
      if (this.failures >= (this.opts.degradedAfter ?? 5)) this.state = "degraded";
      insertKeeperRun(this.db, { merchant_id: this.merchantId, ts: this.now(), decision: "error", reason: `Keeper gagal (percobaan ${this.failures}); coba lagi dalam ${wait} dtk.`, ok: false, error: msg.slice(0, 500) });
      return "error";
    } finally { this.inFlight = false; }
  }

  private markOk() { this.failures = 0; this.nextAllowed = 0; this.state = "ok"; }

  start(): () => void {
    let stopped = false;
    (async () => { while (!stopped) { await this.tick(); await new Promise((r) => setTimeout(r, this.opts.intervalMs)); } })();
    return () => { stopped = true; };
  }
}

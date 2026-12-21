// Keeper step 2 (spec 8.5 addendum): put IDLE money of a shop's vault to work. A DeFindex vault only invests what its rebalance manager tells it to:
// the first deposit stays idle, one `rebalance([Invest(strategy, idle)])` switches the allocation on, later deposits follow it (spike doc section 5).
// Deterministic, no LLM (AGENTS.md #9): the decision is read from the chain (`fetch_total_managed_funds`, `get_rebalance_manager`).
// A vault whose rebalance manager is NOT the keeper (e.g. the DeFindex team's vault) is skipped silently: the keeper simply cannot act there.
import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import type { Db } from "../db/migrate.js";
import { insertKeeperRun, type Merchant } from "../db/repo.js";
import type { Chain } from "../chain.js";
import type { VaultResolver } from "../vaults.js";
import { readVaultFunds } from "../vault-read.js";

export type InvestResult = "invested" | "none" | "not-manager" | "no-vault" | "no-strategy" | "skipped-interval" | "skipped-backoff" | "error";
export interface InvestOpts {
  /** Invest only when idle >= this many stroops (default 0.1 USDC: below that the tx fee is not worth it). */
  minIdle: bigint;
  /** Look at a shop's vault at most this often (seconds), except right after a sweep. Default 60. */
  everySec: number;
  /** How long a "is the keeper the rebalance manager?" answer is remembered (seconds). Default 600. */
  roleTtlSec?: number;
  log?: (msg: string) => void;
}

const BASE_BACKOFF_SEC = 30, MAX_BACKOFF_SEC = 600;
const fmtUsdc = (s: bigint) => `${s / 10_000_000n}.${(s % 10_000_000n).toString().padStart(7, "0").slice(0, 2)}`;

/** `rebalance(caller, [Invest(strategy, amount)])` arguments. Instruction is a Soroban enum: a tagged vec [Symbol("Invest"), strategy, amount]. */
export function investArgs(caller: string, strategy: string, amount: bigint): xdr.ScVal[] {
  const instruction = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Invest"), new Address(strategy).toScVal(), nativeToScVal(amount, { type: "i128" })]);
  return [new Address(caller).toScVal(), xdr.ScVal.scvVec([instruction])];
}

interface ShopState { nextCheck: number; nextAllowed: number; failures: number; lastError: string | null }

export class VaultInvestor {
  private shops = new Map<number, ShopState>();
  private roles = new Map<string, { at: number; isRebalancer: boolean }>();
  private noted = new Set<string>();
  constructor(private db: Db, private chain: Chain, private signer: Keypair, private resolveVault: VaultResolver, private opts: InvestOpts, private now: () => number = () => Math.floor(Date.now() / 1000)) {}

  private log(msg: string) { if (this.opts.log) this.opts.log(msg); else console.log(`[keeper] ${msg}`); }
  private st(id: number) { let s = this.shops.get(id); if (!s) { s = { nextCheck: 0, nextAllowed: 0, failures: 0, lastError: null }; this.shops.set(id, s); } return s; }

  private async isRebalancer(vault: string): Promise<boolean> {
    const hit = this.roles.get(vault);
    if (hit && this.now() - hit.at < (this.opts.roleTtlSec ?? 600)) return hit.isRebalancer;
    const who = await this.chain.read(vault, "get_rebalance_manager");
    const is = String(who) === this.signer.publicKey();
    this.roles.set(vault, { at: this.now(), isRebalancer: is });
    return is;
  }

  /** Forget a shop (retired). */
  forget(id: number) { this.shops.delete(id); }

  /** One look at the shop's vault; sends at most one tx. Never throws. `force` skips the check interval (used right after a sweep). */
  async check(m: Pick<Merchant, "id" | "treasury_id">, force = false): Promise<InvestResult> {
    const s = this.st(m.id);
    const t = this.now();
    if (t < s.nextAllowed) return "skipped-backoff";
    if (!force && t < s.nextCheck) return "skipped-interval";
    s.nextCheck = t + this.opts.everySec;
    try {
      const vault = await this.resolveVault(m);
      if (!vault) return "no-vault";
      if (!(await this.isRebalancer(vault))) {
        if (!this.noted.has(vault)) { this.noted.add(vault); this.log(`vault ${vault.slice(0, 6)}…${vault.slice(-4)}: the keeper is not its rebalance manager, idle money there is left alone`); }
        return "not-manager";
      }
      const f = await readVaultFunds(this.chain, vault);
      if (f.idle < this.opts.minIdle) { this.ok(s); return "none"; }
      const strategy = f.strategies.find((x) => !x.paused);
      if (!strategy) { this.ok(s); return "no-strategy"; }
      const r = await this.chain.invokeSigned(this.signer, vault, "rebalance", investArgs(this.signer.publicKey(), strategy.address, f.idle));
      insertKeeperRun(this.db, { merchant_id: m.id, ts: this.now(), decision: "invest", amount: f.idle.toString(), reason: `Dana menganggur di vault ${fmtUsdc(f.idle)} USDC; keeper menyetorkannya ke strategi Blend (rebalance Invest).`, tx_hash: r.hash, ok: true });
      this.log(`shop #${m.id}: invest ${fmtUsdc(f.idle)} USDC idle -> strategy ${strategy.address.slice(0, 6)}… (${r.hash.slice(0, 8)}…)`);
      this.ok(s);
      return "invested";
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      s.failures++;
      const wait = Math.min(BASE_BACKOFF_SEC * 2 ** (s.failures - 1), MAX_BACKOFF_SEC);
      s.nextAllowed = this.now() + wait;
      if (s.lastError !== msg.slice(0, 120)) { this.log(`shop #${m.id}: invest failed (attempt ${s.failures}), backing off ${wait}s: ${msg.slice(0, 160)}`); s.lastError = msg.slice(0, 120); }
      insertKeeperRun(this.db, { merchant_id: m.id, ts: this.now(), decision: "error", reason: `Setor ke strategi gagal (percobaan ${s.failures}); coba lagi dalam ${wait} dtk.`, ok: false, error: msg.slice(0, 500) });
      return "error";
    }
  }
  private ok(s: ShopState) { s.failures = 0; s.nextAllowed = 0; s.lastError = null; }
}

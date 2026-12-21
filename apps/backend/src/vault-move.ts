// Move a shop to another DeFindex vault (spec 8.8.3). The owner's wallet signs every step that touches the owner's money; the backend never holds the owner key.
//   mode "set_vault": the treasury has the set_vault() function -> [owner signs vault_withdraw_all if shares] -> [owner signs set_vault(target)]. Same treasury, same address.
//   mode "migrate"  : the first treasury wasm cannot change its vault -> exit -> owner withdraws everything to the wallet -> the sponsor (registry admin) frees the name
//                     -> a new treasury is deployed on the target vault -> the owner sends the money in. State lives in vault_migrations; every step first looks at the chain,
//                     so any call can be repeated and a half-done move simply continues ("Continue" in the UI).
import { Address, nativeToScVal } from "@stellar/stellar-sdk";
import type { PresetName } from "@laci/shared";
import type { Db } from "./db/migrate.js";
import type { Config } from "./config.js";
import type { Chain } from "./chain.js";
import * as repo from "./db/repo.js";
import { CreateError, type TreasuryCreator } from "./sponsor/create.js";
import { xlmToStroops } from "./sponsor/net.js";

export class MoveError extends Error {
  constructor(public code: string, public status: number, public detail?: string) { super(detail ? `${code}: ${detail}` : code); }
}

export type MoveMode = "none" | "set_vault" | "migrate";
export type MoveStepId = "exit" | "empty" | "release" | "create" | "fund" | "set_vault";
export interface MoveStep { id: MoveStepId; state: "done" | "current" | "todo" }
export interface MoveInfo {
  mode: MoveMode; needed: boolean; current_vault: string | null; target_vault: string; can_move: boolean;
  steps: MoveStep[]; migration: { id: number; step: repo.MigrationStep; error: string | null; new_treasury: string | null; amount: string | null } | null;
}
export type MoveResult =
  | { status: "needs_signature"; mode: MoveMode; step: MoveStepId; xdr: string; amount?: string; steps: MoveStep[] }
  | { status: "done"; mode: MoveMode; steps: MoveStep[]; new_treasury: string | null; txs: Record<string, string> };

export const MIGRATE_STEPS: MoveStepId[] = ["exit", "empty", "release", "create", "fund"];
export const SET_VAULT_STEPS: MoveStepId[] = ["exit", "set_vault"];
/** A transfer of this size or less counts as "arrived" (the vault rounds share values down). */
const FUND_TOLERANCE = 100n;
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const u64 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });
const SUPPORT_TTL_NO = 300; // seconds; "yes" never changes back

const stepsOf = (ids: MoveStepId[], at: MoveStepId | "all-done"): MoveStep[] => ids.map((id, i) => ({ id, state: at === "all-done" || i < ids.indexOf(at) ? "done" : id === at ? "current" : "todo" }));

export interface MoverDeps {
  db: Db; cfg: Config; chain: Chain; now: () => number; creator: TreasuryCreator;
  /** registry.release(name) signed by the registry admin (the sponsor). null = the sponsor is not configured. */
  releaseName: ((name: string) => Promise<{ hash: string }>) | null;
  refresh?: (m: repo.Merchant) => Promise<unknown>;
}

interface Bal { op: bigint; shares: bigint; value: bigint; total: bigint }

export class VaultMover {
  private support = new Map<string, { yes: boolean; at: number }>();
  private busy = new Set<string>();
  private hits = new Map<string, number[]>();
  constructor(private d: MoverDeps) {}

  // ---------- chain reads ----------
  private async balances(treasury: string): Promise<Bal> {
    const b = (await this.d.chain.read(treasury, "balances")) as { op: unknown; vault_shares: unknown; vault_value: unknown; total: unknown };
    return { op: BigInt(String(b.op)), shares: BigInt(String(b.vault_shares)), value: BigInt(String(b.vault_value)), total: BigInt(String(b.total)) };
  }
  private async vaultOf(m: repo.Merchant): Promise<string | null> {
    try { const c = (await this.d.chain.read(m.treasury_id, "config")) as { vault?: unknown }; if (typeof c?.vault === "string") return c.vault; } catch { /* fall back to the cache */ }
    return m.vault_id;
  }

  /**
   * Does this treasury have set_vault()? Asked by SIMULATING set_vault(<its current vault>): the new code answers with its own contract error (NothingToDo, #4),
   * the first wasm has no such function. Anything else (RPC down) = unknown -> throws, the caller never guesses.
   */
  async supportsSetVault(treasury: string, currentVault: string): Promise<boolean> {
    const hit = this.support.get(treasury);
    if (hit && (hit.yes || this.d.now() - hit.at < SUPPORT_TTL_NO)) return hit.yes;
    let yes: boolean;
    try {
      await this.d.chain.read(treasury, "set_vault", [new Address(currentVault).toScVal()]);
      yes = true;
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      if (/Error\(Contract, #\d+\)/.test(msg)) yes = true;
      else if (/non-existent|MissingValue|no such function|not found|UnreachableCodeReached/i.test(msg)) yes = false;
      else throw new MoveError("support_unknown", 503, "cannot tell what this treasury supports right now, try again");
    }
    this.support.set(treasury, { yes, at: this.d.now() });
    return yes;
  }

  // ---------- info ----------
  async info(owner: string | null): Promise<MoveInfo | null> {
    const target = this.d.cfg.DEFINDEX_VAULT;
    if (!owner) return null;
    const open = repo.getOpenMigrationByOwner(this.d.db, owner);
    if (open) {
      const old = repo.getMerchantByTreasury(this.d.db, open.old_treasury);
      const ids = open.kind === "set_vault" ? SET_VAULT_STEPS : MIGRATE_STEPS;
      return {
        mode: open.kind === "set_vault" ? "set_vault" : "migrate", needed: true, current_vault: old?.vault_id ?? null, target_vault: open.target_vault, can_move: true,
        steps: stepsOf(ids, open.kind === "set_vault" ? (open.step === "exit" ? "exit" : "set_vault") : (open.step as MoveStepId)), migration: { id: open.id, step: open.step, error: open.error, new_treasury: open.new_treasury, amount: open.amount },
      };
    }
    const m = repo.getActiveMerchantByOwner(this.d.db, owner);
    if (!m) return null;
    const current = await this.vaultOf(m);
    const base = { current_vault: current, target_vault: target, migration: null };
    if (!current || current === target) return { ...base, mode: "none", needed: false, can_move: false, steps: [] };
    let mode: MoveMode;
    try { mode = (await this.supportsSetVault(m.treasury_id, current)) ? "set_vault" : "migrate"; } catch { return { ...base, mode: "none", needed: false, can_move: false, steps: [] }; }
    return { ...base, mode, needed: true, can_move: mode === "set_vault" || (this.d.creator.enabled && this.d.releaseName !== null), steps: stepsOf(mode === "set_vault" ? SET_VAULT_STEPS : MIGRATE_STEPS, "exit") };
  }

  // ---------- advance ----------
  private rateLimit(owner: string) {
    const t = this.d.now(); const recent = (this.hits.get(owner) ?? []).filter((x) => x > t - 60);
    if (recent.length >= 30) throw new MoveError("rate_limited", 429, "too many attempts, wait a minute");
    recent.push(t); this.hits.set(owner, recent);
    if (this.hits.size > 10_000) this.hits.clear();
  }

  /** One idempotent call: does every step the backend can do itself and stops at the first one the owner has to sign (or at the end). */
  async advance(owner: string): Promise<MoveResult> {
    this.rateLimit(owner);
    if (this.busy.has(owner)) throw new MoveError("in_progress", 409, "a move is already running for this wallet");
    this.busy.add(owner);
    try {
      const open = repo.getOpenMigrationByOwner(this.d.db, owner);
      if (open) return await this.resume(open);
      const m = repo.getActiveMerchantByOwner(this.d.db, owner);
      if (!m) throw new MoveError("no_shop", 403);
      const target = this.d.cfg.DEFINDEX_VAULT;
      const current = await this.vaultOf(m);
      if (!current) throw new MoveError("vault_unknown", 503, "cannot read the vault of this treasury right now");
      if (current === target) { repo.setMerchantVault(this.d.db, m.id, current); return { status: "done", mode: "none", steps: [], new_treasury: null, txs: {} }; }
      if (await this.supportsSetVault(m.treasury_id, current)) return await this.setVault(m, target);
      if (!this.d.creator.enabled || !this.d.releaseName) throw new MoveError("sponsor_disabled", 503, "moving a shop is not enabled on this server");
      const row = repo.insertMigration(this.d.db, { merchant: m, target_vault: target, generation: repo.countMigrationsByOwner(this.d.db, owner) + 1, now: this.d.now() });
      return await this.resume(row);
    } finally { this.busy.delete(owner); }
  }

  // ---------- mode set_vault ----------
  private async setVault(m: repo.Merchant, target: string): Promise<MoveResult> {
    const { db, chain } = this.d; const now = this.d.now();
    const open = repo.getOpenMigration(db, m.id);
    const current = await this.vaultOf(m);
    if (current === target) {
      repo.setMerchantVault(db, m.id, target);
      if (open) repo.updateMigration(db, open.id, now, { step: "done", error: null });
      return { status: "done", mode: "set_vault", steps: stepsOf(SET_VAULT_STEPS, "all-done"), new_treasury: null, txs: open ? JSON.parse(open.txs_json) : {} };
    }
    const b = await this.balances(m.treasury_id);
    if (b.shares > 0n) {
      // freeze the keeper for a while (it would sweep the money straight back) and ask for the exit
      if (open) repo.updateMigration(db, open.id, now, { step: "exit", error: null }); else repo.insertMigration(db, { merchant: m, target_vault: target, generation: 0, now, kind: "set_vault" });
      return { status: "needs_signature", mode: "set_vault", step: "exit", xdr: await chain.buildUnsigned(m.owner_pk, m.treasury_id, "vault_withdraw_all", []), amount: b.value.toString(), steps: stepsOf(SET_VAULT_STEPS, "exit") };
    }
    // the row doubles as the keeper hold until set_vault lands; step 'empty' = "waiting for set_vault"
    if (open) repo.updateMigration(db, open.id, now, { step: "empty", error: null }); else repo.insertMigration(db, { merchant: m, target_vault: target, generation: 0, now, kind: "set_vault" });
    const xdrB64 = await chain.buildUnsigned(m.owner_pk, m.treasury_id, "set_vault", [new Address(target).toScVal()]);
    return { status: "needs_signature", mode: "set_vault", step: "set_vault", xdr: xdrB64, steps: stepsOf(SET_VAULT_STEPS, "set_vault") };
  }

  // ---------- mode migrate ----------
  private async resume(row: repo.MigrationRow): Promise<MoveResult> {
    const { db } = this.d;
    if (row.kind === "set_vault") {
      const m = repo.getMerchantByTreasury(db, row.old_treasury)!;
      return this.setVault(m, this.d.cfg.DEFINDEX_VAULT);
    }
    try { return await this.migrate(row); } catch (e: any) {
      const msg = e instanceof MoveError || e instanceof CreateError ? e.message : String(e?.message ?? e);
      repo.updateMigration(db, row.id, this.d.now(), { error: msg.slice(0, 300) });
      if (e instanceof MoveError) throw e;
      if (e instanceof CreateError) throw new MoveError(e.code, e.status, e.detail);
      throw e;
    }
  }

  private async migrate(start: repo.MigrationRow): Promise<MoveResult> {
    const { db, chain, cfg } = this.d;
    let row = start; const upd = (p: Parameters<typeof repo.updateMigration>[3]) => (row = repo.updateMigration(db, row.id, this.d.now(), { error: null, ...p }));
    const old = row.old_treasury; const owner = row.owner_pk;
    const sig = (step: MoveStepId, xdr: string, amount?: string): MoveResult => ({ status: "needs_signature", mode: "migrate", step, xdr, amount, steps: stepsOf(MIGRATE_STEPS, step) });

    for (let guard = 0; guard < 12; guard++) {
      switch (row.step) {
        case "exit": {
          const b = await this.balances(old);
          if (b.shares > 0n) { upd({}); return sig("exit", await chain.buildUnsigned(owner, old, "vault_withdraw_all", []), b.value.toString()); }
          upd({ step: "empty" }); break;
        }
        case "empty": {
          const b = await this.balances(old);
          if (b.shares > 0n) { upd({ step: "exit" }); break; } // something swept into the vault again
          if (b.op > 0n) {
            upd({ pending: b.op.toString() }); // what the owner is asked to take out now; counted once we SEE it gone
            return sig("empty", await chain.buildUnsigned(owner, old, "withdraw", [new Address(owner).toScVal(), i128(b.op), u64(row.id)]), b.op.toString());
          }
          const moved = BigInt(row.amount ?? "0") + BigInt(row.pending ?? "0");
          upd({ step: "release", amount: moved.toString(), pending: null }); break;
        }
        case "release": {
          const b = await this.balances(old);
          if (b.shares > 0n) { upd({ step: "exit" }); break; }
          if (b.op > 0n || b.total > 0n) { upd({ step: "empty" }); break; } // never free the name while the old treasury still holds money
          const reg = cfg.REGISTRY_ID;
          if (reg) {
            const onChainName = String(await chain.read(old, "name").catch(() => row.name));
            const holder = await chain.read(reg, "owner_of", [nativeToScVal(onChainName, { type: "string" })]);
            if (holder && String(holder) !== old) throw new MoveError("name_holder_mismatch", 409, "the shop name is held by another treasury");
            if (holder) {
              if (!this.d.releaseName) throw new MoveError("sponsor_disabled", 503, "moving a shop is not enabled on this server");
              const r = await this.d.creator.serial(() => this.d.releaseName!(onChainName));
              upd({ step: "create", tx: ["release", r.hash] });
            } else upd({ step: "create" }); // already released (a retry)
          } else upd({ step: "create" });
          break;
        }
        case "create": {
          const oldShop = repo.getMerchantByTreasury(db, old)!;
          // the old shop leaves the active set; its open invoices can no longer be paid into a treasury we watch -> they expire (history stays)
          repo.retireMerchant(db, oldShop.id, this.d.now());
          repo.expireOpenInvoices(db, oldShop.id, this.d.now());
          const name = String(await chain.read(old, "name").catch(() => row.name)) || row.name;
          const r = await this.d.creator.run(owner, { name, preset: row.preset as PresetName, weekly_outflow: row.weekly_outflow, generation: row.generation });
          if (r.status !== "done") throw new MoveError("unexpected_trustline", 409, "this wallet needs a USDC trustline first");
          upd({ step: "fund", new_treasury: r.merchant.treasury_id, target_vault: r.merchant.vault_id ?? row.target_vault, ...(r.deploy_tx ? { tx: ["deploy", r.deploy_tx] as [string, string] } : {}) });
          break;
        }
        case "fund": {
          const amount = BigInt(row.amount ?? "0");
          const nt = row.new_treasury!;
          if (amount === 0n) { upd({ step: "done" }); break; }
          const nb = await this.balances(nt);
          if (nb.total + FUND_TOLERANCE >= amount) { upd({ step: "done" }); break; }
          const have = BigInt(String(await chain.read(cfg.USDC_SAC, "balance", [new Address(owner).toScVal()])));
          const need = amount - nb.total;
          if (have < need) throw new MoveError("wallet_balance_low", 409, "the wallet holds less USDC than the money that has to move in");
          upd({});
          return sig("fund", await chain.buildUnsigned(owner, cfg.USDC_SAC, "transfer", [new Address(owner).toScVal(), new Address(nt).toScVal(), i128(need)]), need.toString());
        }
        case "done": return { status: "done", mode: "migrate", steps: stepsOf(MIGRATE_STEPS, "all-done"), new_treasury: row.new_treasury, txs: JSON.parse(row.txs_json) };
      }
    }
    throw new MoveError("move_stuck", 500, "the move did not settle, try again");
  }
}

/** The sponsor-side `release` call, with the same low-balance guard the deploy has. */
export function sponsorRelease(net: { sponsorBalance(): Promise<bigint>; release?(name: string): Promise<{ hash: string }> }, cfg: Pick<Config, "SPONSOR_MIN_BALANCE_XLM">) {
  return async (name: string) => {
    if (!net.release) throw new MoveError("sponsor_disabled", 503, "moving a shop is not enabled on this server");
    if ((await net.sponsorBalance()) < xlmToStroops(cfg.SPONSOR_MIN_BALANCE_XLM)) throw new MoveError("sponsor_low_balance", 503, "the testnet sponsor is out of funds");
    return net.release(name);
  };
}

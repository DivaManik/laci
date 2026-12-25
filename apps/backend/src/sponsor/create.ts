// "Create your treasury" for a wallet that has no shop yet (spec 8.6.3). One idempotent call that does as many steps as it can:
//   1 account   the sponsor creates the wallet's testnet account (skipped when it exists)
//   2 trustline the USER signs changeTrust(USDC) (we return it unsigned; the next call carries the signed XDR; skipped when it exists)
//   3 deploy    the sponsor deploys the treasury from the already-uploaded wasm (owner = the wallet; the constructor needs no owner signature)
//   4 register  merchants row (+ the IndexerSet picks the new treasury up on its next tick, no restart)
// Every step first looks at the chain / DB, so a call that died half way is simply repeated. The sponsor key never leaves this process.
import { Keypair, Transaction, TransactionBuilder, Operation, Asset, StrKey } from "@stellar/stellar-sdk";
import { paramsForPreset, validateParams, type PresetName } from "@laci/shared";
import type { Db } from "../db/migrate.js";
import * as repo from "../db/repo.js";
import type { Config } from "../config.js";
import { xlmToStroops, type CreateNet, type OnChainTreasury, type UsdcAsset } from "./net.js";
import { NameCheckError, NameChecker } from "../names.js";

export class CreateError extends Error {
  constructor(public code: string, public status: number, public detail?: string) { super(detail ? `${code}: ${detail}` : code); }
}

export type StepId = "account" | "trustline" | "deploy" | "register" | "pause";
export interface Step { id: StepId; state: "done" | "todo" | "needs_signature" }
/** `generation` is internal (vault migration: a wallet's 2nd, 3rd... treasury); the HTTP route never accepts it. */
/** `autopilot: false` = the shop starts paused: the 5th step "pause" hands the owner an unsigned set_paused(true) (the constructor cannot start paused; only the owner may pause). */
export interface CreateInput { name: string; preset?: PresetName; weekly_outflow?: string; autopilot?: boolean; signed_xdr?: string; generation?: number }
export type CreateResult =
  | { status: "needs_signature"; step: "trustline"; xdr: string; steps: Step[]; fund_tx: string | null }
  | { status: "needs_signature"; step: "pause"; xdr: string; steps: Step[]; deploy_tx: string | null; fund_tx: string | null }
  | { status: "done"; steps: Step[]; merchant: repo.Merchant; deploy_tx: string | null; fund_tx: string | null };

export const DEFAULT_PRESET: PresetName = "balanced";
export const DEFAULT_WEEKLY_USDC = "500";
const MIN_TRUST_RESERVE = 15_000_000n; // 1.5 XLM: base reserve x (2 + 1 trustline)
/** A repeated create may still hand out the pause step for this long after the shop was made; an older shop is never touched. */
const PAUSE_WINDOW_SEC = 1800;

export const cleanName = (s: string) => s.replace(/\s+/g, " ").trim();

/** The signed trustline the user sends back must be exactly "add USDC trust for MY account", signed by me, and nothing else. */
export function checkTrustlineTx(signedXdr: string, owner: string, usdc: UsdcAsset, passphrase: string): Transaction {
  let tx: Transaction;
  try {
    const t = TransactionBuilder.fromXDR(signedXdr, passphrase);
    if (!(t instanceof Transaction) || "innerTransaction" in t) throw new Error("fee bump");
    tx = t;
  } catch { throw new CreateError("bad_trustline_tx", 400, "not a transaction for this network"); }
  if (tx.source !== owner) throw new CreateError("bad_trustline_tx", 400, "the source account is not your wallet");
  if (tx.operations.length !== 1) throw new CreateError("bad_trustline_tx", 400, "must contain exactly one operation");
  const op = tx.operations[0] as Operation.ChangeTrust;
  if (op.type !== "changeTrust" || op.source !== undefined && op.source !== owner) throw new CreateError("bad_trustline_tx", 400, "must be a change-trust operation on your own account");
  const a = op.line as Asset;
  if (!("code" in a) || a.code !== usdc.code || a.issuer !== usdc.issuer) throw new CreateError("bad_trustline_tx", 400, "wrong asset");
  if (op.limit === "0.0000000") throw new CreateError("bad_trustline_tx", 400, "this would remove the trustline");
  if (Number(tx.fee) > 1_000_000) throw new CreateError("bad_trustline_tx", 400, "fee too high");
  const kp = Keypair.fromPublicKey(owner);
  if (!tx.signatures.some((s) => kp.verify(Buffer.from(tx.hash()), Buffer.from(((s.signature as any).value ?? s.signature) as Uint8Array)))) throw new CreateError("bad_trustline_tx", 400, "not signed by your wallet");
  return tx;
}

export class TreasuryCreator {
  private busy = new Set<string>();
  private hits = new Map<string, number[]>();
  private sponsorLock: Promise<unknown> = Promise.resolve();
  private names: NameChecker;
  constructor(private d: { db: Db; cfg: Config; net: CreateNet | null; now: () => number; names?: NameChecker; onRegistered?: (m: repo.Merchant) => Promise<void> | void }) { this.names = d.names ?? new NameChecker({ db: d.db }); }

  get enabled() { return this.d.net !== null; }

  /** Sponsor-signed transactions share one sequence number: run them one at a time. */
  serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.sponsorLock.then(fn, fn);
    this.sponsorLock = p.catch(() => undefined);
    return p;
  }
  private rateLimit(owner: string) {
    const t = this.d.now(); const recent = (this.hits.get(owner) ?? []).filter((x) => x > t - 60);
    if (recent.length >= this.d.cfg.CREATE_RATE_PER_MIN) throw new CreateError("rate_limited", 429, "too many attempts, wait a minute");
    recent.push(t); this.hits.set(owner, recent);
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (!v.some((x) => x > t - 60)) this.hits.delete(k);
  }

  async run(owner: string, input: CreateInput): Promise<CreateResult> {
    if (!StrKey.isValidEd25519PublicKey(owner)) throw new CreateError("bad_owner", 400);
    const name = cleanName(input.name ?? "");
    if (name.length < 2 || name.length > 50) throw new CreateError("bad_name", 400, "2 to 50 characters");
    const preset: PresetName = input.preset ?? DEFAULT_PRESET; // not the operator's PRESET/WEEKLY_OUTFLOW_USDC: those describe the demo shop, not a new user's
    const weekly = input.weekly_outflow ?? DEFAULT_WEEKLY_USDC;
    if (!/^\d{1,9}$/.test(weekly) || BigInt(weekly) <= 0n) throw new CreateError("bad_weekly_outflow", 400, "whole USDC, more than 0");
    const params = paramsForPreset(preset, BigInt(weekly));
    if (!validateParams(params)) throw new CreateError("bad_params", 400);

    if (input.generation === undefined && repo.getOpenMigrationByOwner(this.d.db, owner)) throw new CreateError("move_in_progress", 409, "finish moving your shop to the new vault first");
    const existing = repo.getActiveMerchantByOwner(this.d.db, owner);
    const autopilot = input.autopilot ?? true;
    if (existing) {
      // Idempotent: nothing about an existing shop changes. Only a shop made moments ago that still has to be paused gets the (unsigned) pause step again.
      if (!autopilot && this.d.net?.isPaused && existing.created_at >= this.d.now() - PAUSE_WINDOW_SEC && !(await this.d.net.isPaused(existing.treasury_id))) return this.pauseStep(this.d.net, owner, existing.treasury_id, null, null);
      return { status: "done", steps: doneSteps(!autopilot), merchant: existing, deploy_tx: null, fund_tx: null };
    }
    const net = this.d.net;
    if (!net || !this.d.cfg.REGISTRY_ID) throw new CreateError("sponsor_disabled", 503, "creating a treasury is not enabled on this server");
    this.rateLimit(owner);
    if (this.busy.has(owner)) throw new CreateError("in_progress", 409, "this wallet already has a create in progress");
    this.busy.add(owner);
    if (!autopilot && !(net.pauseXdr && net.isPaused)) throw new CreateError("autopilot_off_unavailable", 503, "starting with Autopilot off is not enabled on this server");
    try { return await this.steps(net, owner, name, preset, weekly, params, input.signed_xdr, input.generation, !autopilot); } finally { this.busy.delete(owner); }
  }

  private async assertNameFree(name: string, own: string) {
    let s;
    try { s = await this.names.check(name, own); } catch (e) { if (e instanceof NameCheckError) throw new CreateError(e.code, 503, "cannot check the name right now, try again"); throw e; }
    if (!s.valid) throw new CreateError("bad_name", 400, "2 to 50 characters");
    if (!s.available) throw new CreateError("name_taken", 409, "another shop already uses this name");
  }

  /** Every treasury this wallet has on chain (generation 0, 1, ...; a move that did not deploy leaves gaps, so a few misses are skipped), the active one first. null = none yet. */
  private async findActive(net: CreateNet, owner: string): Promise<Candidate | null> {
    const found: Candidate[] = [];
    for (let g = 0, misses = 0; g < MAX_GENERATIONS && misses <= MAX_GENERATION_GAP; g++) {
      const id = net.predictId(owner, g); const t = await net.treasuryAt(id);
      if (t) { found.push({ generation: g, id, t }); misses = 0; } else if (g === 0) break; else misses++; // generation 0 is always deployed first
    }
    if (found.length <= 1) return found[0] ?? null;
    const holders = await Promise.all(found.map(async (c) => { try { return await this.names.holderOf(c.t.name); } catch { return undefined; } })); // registry unreadable: fall back to "newest"
    return pickActive(found, holders);
  }

  private async pauseStep(net: CreateNet, owner: string, treasuryId: string, deployTx: string | null, fundTx: string | null): Promise<CreateResult> {
    return { status: "needs_signature", step: "pause", xdr: await net.pauseXdr!(owner, treasuryId), steps: [...doneSteps(false), { id: "pause", state: "needs_signature" }], deploy_tx: deployTx, fund_tx: fundTx };
  }

  private async steps(net: CreateNet, owner: string, name: string, preset: PresetName, weekly: string, params: ReturnType<typeof paramsForPreset>, signedXdr?: string, generationIn?: number, startPaused = false): Promise<CreateResult> {
    const { cfg, db } = this.d;
    const usdc = await net.usdcAsset();
    let fundTx: string | null = null, deployTx: string | null = null;

    // Already deployed for this wallet (a previous attempt died before it was written to the DB)? Adopt it, never deploy twice.
    // A plain create / restore (no generation asked for) first looks at every generation this wallet ever deployed (a shop moved to a new vault in another database has
    // generation 1, 2, ...) and adopts the ACTIVE one, never a retired one (`pickActive`). A move (vault-move.ts) asks for its own generation and gets exactly that one.
    const active = generationIn === undefined ? await this.findActive(net, owner) : null;
    const generation = active?.generation ?? generationIn ?? 0;
    const predicted = active?.id ?? net.predictId(owner, generation);
    let onChain = active ? active.t : await net.treasuryAt(predicted);
    if (onChain && onChain.owner !== owner) throw new CreateError("treasury_owner_mismatch", 409, `contract ${predicted} is owned by another wallet`);

    if (!onChain) {
      // 0 name: taken? Answer BEFORE any XLM leaves the sponsor. (A treasury already on chain for this wallet is adopted as is, whatever name was typed now.)
      await this.assertNameFree(name, predicted);
      // 1 account
      let acct = await net.account(owner, usdc);
      if (!acct) {
        const fund = xlmToStroops(cfg.SPONSOR_FUND_XLM);
        const limit = xlmToStroops(cfg.SPONSOR_DAILY_LIMIT_XLM), min = xlmToStroops(cfg.SPONSOR_MIN_BALANCE_XLM);
        const out = await this.serial(async () => {
          if (repo.sponsorGrantedSince(db, this.d.now() - 86_400) + fund > limit) throw new CreateError("sponsor_daily_limit", 429, "the testnet sponsor reached today's limit, try again tomorrow");
          if ((await net.sponsorBalance()) - fund < min) throw new CreateError("sponsor_low_balance", 503, "the testnet sponsor is out of funds");
          const r = await net.fundAccount(owner, fund);
          repo.recordSponsorGrant(db, { owner_pk: owner, stroops: fund, ts: this.d.now(), tx_hash: r.hash });
          return r;
        });
        fundTx = out.hash;
        for (let i = 0; i < 10 && !acct; i++) { acct = await net.account(owner, usdc); if (!acct) await new Promise((r) => setTimeout(r, 1000)); }
        if (!acct) throw new CreateError("account_not_visible", 502, "the new account is not visible yet, try again");
      }
      // 2 trustline (the user signs)
      if (!acct.hasUsdcTrust) {
        if (acct.xlm < MIN_TRUST_RESERVE) throw new CreateError("account_underfunded", 409, "this account needs at least 1.5 XLM to add USDC");
        if (!signedXdr) return { status: "needs_signature", step: "trustline", xdr: await net.trustlineXdr(owner, usdc), fund_tx: fundTx, steps: [{ id: "account", state: "done" }, { id: "trustline", state: "needs_signature" }, { id: "deploy", state: "todo" }, { id: "register", state: "todo" }, ...(startPaused ? [{ id: "pause" as const, state: "todo" as const }] : [])] };
        checkTrustlineTx(signedXdr, owner, usdc, cfg.NETWORK_PASSPHRASE);
        try { await net.submitClassic(signedXdr); } catch (e: any) {
          const again = await net.account(owner, usdc); // a double submit of the same tx must not fail the flow
          if (!again?.hasUsdcTrust) throw new CreateError("trustline_failed", 502, String(e?.response?.data?.extras?.result_codes ? JSON.stringify(e.response.data.extras.result_codes) : e?.message ?? e));
        }
      }
      // 3 deploy
      const min = xlmToStroops(cfg.SPONSOR_MIN_BALANCE_XLM);
      const r = await this.serial(async () => {
        if ((await net.sponsorBalance()) < min) throw new CreateError("sponsor_low_balance", 503, "the testnet sponsor is out of funds");
        return net.deploy({ owner, usdc: cfg.USDC_SAC, vault: cfg.DEFINDEX_VAULT, params, name, registry: cfg.REGISTRY_ID!, generation }).catch(async (e) => {
          // Lost a race? Somebody may have taken the name between our check and the deploy simulation. The RPC only says "Error(Context, InvalidAction)" for a failed
          // constructor (the contract error #10 is hidden in diagnostic events), so ask again: if the name is taken now, that is the reason (nothing was sent, no fee spent).
          if (/Error\(Contract, #10\)/.test(String(e?.message ?? e))) throw new CreateError("name_taken", 409, "another shop already uses this name");
          await this.assertNameFree(name, predicted).catch((ce) => { if (ce instanceof CreateError && ce.code === "name_taken") throw ce; });
          throw e;
        });
      });
      deployTx = r.hash;
      onChain = { owner, name, ledger: r.ledger };
    }

    // 4 register (the on-chain name is the truth when we adopted an earlier deploy)
    const m = repo.upsertMerchant(db, { name: onChain.name || name, owner_pk: owner, treasury_id: predicted, weekly_outflow: weekly, preset, start_ledger: onChain.ledger, vault_id: cfg.DEFINDEX_VAULT, now: this.d.now() });
    try { await this.d.onRegistered?.(m); } catch (e) { console.warn("[create] state refresh after register failed:", String((e as Error)?.message ?? e)); }
    if (startPaused && !(await net.isPaused!(predicted))) return this.pauseStep(net, owner, predicted, deployTx, fundTx);
    return { status: "done", steps: doneSteps(startPaused), merchant: repo.getActiveMerchantByOwner(db, owner) ?? m, deploy_tx: deployTx, fund_tx: fundTx };
  }
}
interface Candidate { generation: number; id: string; t: OnChainTreasury }
const MAX_GENERATIONS = 40, MAX_GENERATION_GAP = 4;
/**
 * Which of one wallet's treasuries is the shop (spec 8.6.3). `holders[i]` = who holds found[i]'s name in the registry (null free, undefined unknown).
 * A treasury whose name is now held by ANOTHER treasury of the same wallet was moved away: retired, never chosen. Of the rest, the one that holds its own name wins, then the newest.
 */
export function pickActive(found: Candidate[], holders: (string | null | undefined)[]): Candidate {
  const ids = new Set(found.map((c) => c.id));
  const live = found.map((c, i) => ({ c, h: holders[i] })).filter(({ c, h }) => !(h && h !== c.id && ids.has(h)));
  const pool = live.length ? live : found.map((c, i) => ({ c, h: holders[i] }));
  const holding = pool.filter(({ c, h }) => h === c.id);
  return (holding.length ? holding : pool).reduce((a, b) => (b.c.generation > a.c.generation ? b : a)).c;
}
const doneSteps = (withPause = false): Step[] => (withPause ? (["account", "trustline", "deploy", "register", "pause"] as const) : (["account", "trustline", "deploy", "register"] as const)).map((id) => ({ id, state: "done" as const }));

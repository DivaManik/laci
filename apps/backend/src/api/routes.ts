import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import QRCode from "qrcode";
import { z } from "zod";
import { Address, StrKey, nativeToScVal } from "@stellar/stellar-sdk";
import { formatUsdc, paramsToScVal, parseUsdc, presetParams, validateParams, type Params, type PresetName } from "@laci/shared";
import type { Db } from "../db/migrate.js";
import * as repo from "../db/repo.js";
import type { Chain } from "../chain.js";
import type { Config } from "../config.js";
import { apiKeyMatches } from "./auth.js";
import { COOKIE, NonceStore, clearCookie, nonceOf, parseCookies, readSession, setCookie, signSession, verifyMessageSignature } from "./session.js";
import { StateRefresher } from "../indexer/state.js";
import { apyEstimate, earnedSeries, flowsOf, putIn } from "../yield.js";
import type { PrivyAuth } from "./privy.js";
import { CreateError, type TreasuryCreator } from "../sponsor/create.js";
import { MoveError, type VaultMover } from "../vault-move.js";
import { NameCheckError, NameChecker, chainRegistryHolder } from "../names.js";
import { YieldPoolReader } from "../vault-read.js";
import { makeVaultResolver } from "../vaults.js";
import { buildReport, parseReportQuery, reportCsv, reportFilename, reportRows, type Position } from "../reports.js";

export interface Deps {
  db: Db; cfg: Config; chain: Chain; now: () => number;
  indexerStatus: () => { rpc_ok: boolean; last_indexed_ledger: number; lag_ledgers: number };
  /** 🧪 optional labelled fallback payer (gate G5). Only wired when DEMO_PAY_ENABLED=1 and DEMO_PAYER_SECRET is set. */
  demoPay?: (inv: { w_address: string; amount: bigint }) => Promise<{ hash: string }>;
  keeperStatus: () => { state: "idle" | "ok" | "degraded" | "disabled"; failures: number; shops?: number; failing?: number; low_xlm?: boolean };
  /** Cached chain state (spec 8.3). Defaults to a refresher over `chain`. */
  state?: StateRefresher;
  /** Wallet-login nonces (spec 8.6.2). Defaults to a fresh in-memory store. */
  nonces?: NonceStore;
  /** Privy login (spec 8.6.2). Absent = POST /auth/privy answers 503. */
  privy?: PrivyAuth;
  /** Testnet sponsor + deploy (spec 8.6.3). Absent = POST /treasury/create answers 503. */
  creator?: TreasuryCreator;
  /** Move a shop to another vault (set_vault, or migration for the first wasm). Unset = the routes answer 503. */
  mover?: VaultMover;
  /** Store-name availability (spec 8.7). Defaults to DB + the on-chain registry named by cfg.REGISTRY_ID. */
  names?: NameChecker;
}

declare module "fastify" {
  interface FastifyRequest {
    /** Who is calling a private route: a wallet session, or the legacy API key (scripts/tests). */
    auth: { address: string | null; legacy: boolean } | null;
    /** The caller's shop (set by the needShop preHandler). */
    shop: repo.Merchant | null;
  }
}

const u64 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
export { paramsToScVal };
const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)));

const CreateInvoice = z.object({
  amount: z.union([z.string(), z.number()]),
  description: z.string().max(200).optional(),
  due_hours: z.number().positive().max(24 * 30).optional(),
  due_at: z.number().int().optional(), // absolute epoch seconds; wins over due_hours when both are sent
});
const DUE_MIN_SEC = 3600, DUE_MAX_SEC = 30 * 24 * 3600;

export async function buildApp(d: Deps): Promise<FastifyInstance> {
  // trustProxy only changes req.ip (the per-IP rate limits). Origin/CSRF use the Origin header, the cookie's Secure flag uses NODE_ENV, pay_url uses PUBLIC_BASE_URL: none of them read the request's Host or X-Forwarded-*.
  const trustProxy = (d.cfg.TRUST_PROXY ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const app = Fastify({ logger: false, trustProxy: trustProxy.length ? trustProxy : false });
  const origins = (d.cfg.WEB_ORIGINS ?? d.cfg.PUBLIC_BASE_URL).split(",").map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean);
  const secure = d.cfg.NODE_ENV === "production";
  const nonces = d.nonces ?? new NonceStore(d.now);
  app.decorateRequest("auth", null);
  app.decorateRequest("shop", null);
  await app.register(cors, { origin: origins, credentials: true });
  // A contract call that fails in simulation (e.g. withdrawing more than the treasury holds -> Error(Contract, #5)) is a client-side problem, not a server crash.
  app.setErrorHandler((err: any, _req, reply) => {
    const m = String(err?.message ?? err);
    if (/^HostError|^simulate/.test(m)) return reply.code(422).send({ error: "simulation_failed", detail: m });
    const code = Number(err?.statusCode) >= 400 ? Number(err.statusCode) : 500;
    return reply.code(code).send({ statusCode: code, error: code >= 500 ? "Internal Server Error" : "Bad Request", message: m });
  });
  /** Legacy key (scripts/tests) acts as the default shop. Wallet sessions act as the shop whose owner_pk is the wallet. */
  const defaultShop = () => repo.getMerchantByTreasury(d.db, d.cfg.TREASURY_ID) ?? repo.getMerchant(d.db) ?? null;
  const shopView = (m: repo.Merchant | null | undefined) => (m ? { id: m.id, name: m.name, name_source: m.name_source, treasury_id: m.treasury_id } : null);
  const meView = (address: string) => { const mv = repo.getOpenMigrationByOwner(d.db, address); return { address, merchant: shopView(repo.getActiveMerchantByOwner(d.db, address)), move: mv ? { id: mv.id, step: mv.step, kind: mv.kind } : undefined }; };
  const names = d.names ?? new NameChecker({ db: d.db, holder: d.cfg.REGISTRY_ID ? chainRegistryHolder(d.chain, d.cfg.REGISTRY_ID) : null });
  const state = d.state ?? new StateRefresher(d.db, d.chain, d.now);
  /** Cache first; older than TREASURY_CACHE_MAX_AGE_SEC (or missing) -> read the chain. If the chain is unreachable a stale cache is returned, flagged. */
  const freshState = async (m: repo.Merchant) => {
    const cur = repo.getTreasuryState(d.db, m.id);
    if (cur && d.now() - cur.updated_at <= d.cfg.TREASURY_CACHE_MAX_AGE_SEC) return { row: cur, cached: true, stale: false };
    try { return { row: await state.refresh(m), cached: false, stale: false }; } catch (e) { if (cur) return { row: cur, cached: true, stale: true }; throw e; }
  };
  const poolReader = new YieldPoolReader(d.chain, { pool: d.cfg.BLEND_POOL, usdc: d.cfg.USDC_SAC, ttlSec: d.cfg.POOL_CACHE_SEC, now: d.now });
  const resolveVault = makeVaultResolver(d.db, d.chain);
  const invoiceView = (i: repo.InvoiceRow) => ({ ...i, amount_due_usdc: formatUsdc(BigInt(i.amount_due)), paid_total_usdc: formatUsdc(BigInt(i.paid_total)) });

  // ---- public ----
  app.get("/config", async () => ({ network: "testnet", treasury_id: d.cfg.TREASURY_ID, usdc_sac: d.cfg.USDC_SAC, vault: d.cfg.DEFINDEX_VAULT, owner: d.cfg.OWNER_PUBLIC, merchant_name: defaultShop()?.name ?? "", demo_pay_enabled: d.demoPay !== undefined && d.cfg.DEMO_PAY_ENABLED === "1", mocks: [] as string[], explorer: "https://stellar.expert/explorer/testnet" }));
  app.get("/health", async () => {
    const ix = d.indexerStatus(); const k = d.keeperStatus(); const last = repo.lastKeeperRun(d.db);
    return { rpc_ok: ix.rpc_ok, last_indexed_ledger: ix.last_indexed_ledger, lag_ledgers: ix.lag_ledgers, keeper_state: k.state, ...(k.shops !== undefined ? { keeper_shops: k.shops, keeper_failing: k.failing ?? 0, keeper_low_xlm: k.low_xlm ?? false } : {}), last_keeper_run: last ? { ts: last.ts, decision: last.decision, ok: !!last.ok } : null };
  });

  app.get("/pay/:id", async (req, reply) => {
    const id = Number((req.params as any).id);
    const i = Number.isInteger(id) ? repo.getInvoice(d.db, id) : undefined;
    if (!i) return reply.code(404).send({ error: "not_found" });
    // public view: ONLY these fields (T-API-01)
    return { id: i.id, merchant_name: (d.db.prepare("SELECT name FROM merchants WHERE id=?").get(i.merchant_id) as { name: string }).name, w_address: i.w_address, amount_due: i.amount_due, paid_total: i.paid_total, status: i.status, due_at: i.due_at, usdc_sac: d.cfg.USDC_SAC };
  });

  /** Is this store name free? Public, rate limited per IP, answers ONLY {available}; never says who holds a name (spec 8.7). */
  const nameHits = new Map<string, number[]>();
  app.get("/names/check", async (req, reply) => {
    const q = z.object({ name: z.string().max(200) }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "bad_request" });
    const t = d.now(); const recent = (nameHits.get(req.ip) ?? []).filter((x) => x > t - 60);
    if (recent.length >= 60) return reply.code(429).send({ error: "rate_limited" });
    recent.push(t); nameHits.set(req.ip, recent); if (nameHits.size > 10_000) nameHits.clear();
    try {
      const s = await names.check(q.data.name);
      if (!s.valid) return reply.code(400).send({ error: "bad_name", detail: "2 to 50 characters" });
      return { available: s.available };
    } catch (e) {
      if (e instanceof NameCheckError) return reply.code(503).send({ error: e.code });
      throw e;
    }
  });

  app.post("/demo/pay/:id", async (req, reply) => {
    if (!d.demoPay || d.cfg.DEMO_PAY_ENABLED !== "1") return reply.code(404).send({ error: "demo_pay_disabled" });
    const id = Number((req.params as any).id); const i = Number.isInteger(id) ? repo.getInvoice(d.db, id) : undefined;
    if (!i) return reply.code(404).send({ error: "not_found" });
    const remaining = BigInt(i.amount_due) - BigInt(i.paid_total);
    if (remaining <= 0n) return reply.code(409).send({ error: "already_paid" });
    try { return { ...(await d.demoPay({ w_address: i.w_address, amount: remaining })), label: "DEMO payer script (not a wallet)" }; } catch (e: any) { return reply.code(502).send({ error: "demo_pay_failed", detail: String(e.message ?? e) }); }
  });

  // ---- wallet login (spec 8.6.2) ----
  const originOf = (req: { headers: Record<string, unknown> }) => { const o = String(req.headers.origin ?? "").replace(/\/+$/, ""); return origins.includes(o) ? o : null; };
  app.post("/auth/nonce", async (req, reply) => {
    const b = z.object({ address: z.string() }).safeParse(req.body);
    if (!b.success || !StrKey.isValidEd25519PublicKey(b.data.address)) return reply.code(400).send({ error: "bad_address" });
    const origin = originOf(req);
    if (!origin) return reply.code(403).send({ error: "origin_not_allowed" });
    const n = nonces.issue(b.data.address, origin);
    if (!n) return reply.code(503).send({ error: "busy" });
    return n;
  });
  app.post("/auth/verify", async (req, reply) => {
    const b = z.object({ address: z.string(), message: z.string().max(1000), signature: z.string().max(200) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    const fail = (reason: string) => reply.code(401).send({ error: "signin_failed", reason });
    const nonce = nonceOf(b.data.message);
    if (!nonce) return fail("bad_message");
    const rec = nonces.consume(nonce); // consumed now, whatever happens next: single use
    if (!rec) return fail("unknown_or_used_nonce");
    if (rec.expires_at <= d.now()) return fail("expired_nonce");
    if (rec.address !== b.data.address) return fail("address_mismatch");
    if (originOf(req) !== rec.origin) return fail("origin_mismatch");
    if (b.data.message !== rec.message) return fail("message_mismatch");
    if (!verifyMessageSignature(b.data.address, b.data.message, b.data.signature)) return fail("bad_signature");
    reply.header("set-cookie", setCookie(signSession(d.cfg.SESSION_SECRET, b.data.address, d.now(), d.cfg.SESSION_TTL_SEC), d.cfg.SESSION_TTL_SEC, secure));
    return meView(b.data.address);
  });
  /**
   * Privy login: the browser sends the Privy access token and the G address of its Stellar wallet. The token is verified against the app's JWKS and the address
   * must be one of the Stellar wallets the Privy API lists for that user (read with the app secret). Nothing the browser says about the address is trusted.
   */
  const privyHits = new Map<string, number[]>();
  app.post("/auth/privy", async (req, reply) => {
    if (!d.privy) return reply.code(503).send({ error: "privy_disabled" });
    const b = z.object({ access_token: z.string().min(20).max(4000), address: z.string() }).safeParse(req.body);
    if (!b.success || !StrKey.isValidEd25519PublicKey(b.data.address)) return reply.code(400).send({ error: "bad_request" });
    if (!originOf(req)) return reply.code(403).send({ error: "origin_not_allowed" });
    const t = d.now(); const recent = (privyHits.get(req.ip) ?? []).filter((x) => x > t - 60);
    if (recent.length >= 30) return reply.code(429).send({ error: "rate_limited" });
    recent.push(t); privyHits.set(req.ip, recent); if (privyHits.size > 10_000) privyHits.clear();
    const fail = (reason: string, code = 401) => reply.code(code).send({ error: "signin_failed", reason });
    let userId: string;
    try { userId = (await d.privy.verify(b.data.access_token)).userId; } catch { return fail("invalid_token"); }
    let wallets: string[];
    try { wallets = await d.privy.stellarWallets(userId); } catch { return fail("privy_unreachable", 502); }
    if (!wallets.includes(b.data.address)) return fail("address_not_owned");
    reply.header("set-cookie", setCookie(signSession(d.cfg.SESSION_SECRET, b.data.address, d.now(), d.cfg.SESSION_TTL_SEC), d.cfg.SESSION_TTL_SEC, secure));
    return meView(b.data.address);
  });
  app.post("/auth/logout", async (_req, reply) => { reply.header("set-cookie", clearCookie(secure)); return { ok: true }; });

  // ---- merchant (wallet session; legacy API key only if MERCHANT_API_KEY is set) ----
  app.register(async (priv) => {
    priv.addHook("onRequest", async (req, reply) => {
      const address = readSession(d.cfg.SESSION_SECRET, parseCookies(req.headers.cookie)[COOKIE], d.now());
      if (address) {
        const o = req.headers.origin;
        if (req.method !== "GET" && req.method !== "HEAD" && o !== undefined && !origins.includes(String(o).replace(/\/+$/, ""))) return reply.code(403).send({ error: "origin_not_allowed" });
        req.auth = { address, legacy: false };
        return;
      }
      if (apiKeyMatches(d.cfg.MERCHANT_API_KEY, req.headers["x-api-key"])) { req.auth = { address: null, legacy: true }; return; }
      return reply.code(401).send({ error: "unauthorized" });
    });
    /** preHandler for shop routes: 1 wallet = 1 shop; a wallet without a shop gets 403 no_shop. */
    const needShop = async (req: FastifyRequest, reply: FastifyReply) => {
      const a = req.auth!;
      const m = a.legacy ? defaultShop() : repo.getActiveMerchantByOwner(d.db, a.address!);
      if (!m) return reply.code(403).send({ error: "no_shop" });
      req.shop = m;
    };
    const S = { preHandler: needShop };

    priv.get("/auth/me", async (req) => (req.auth!.legacy ? { address: null, legacy: true, merchant: shopView(defaultShop()) } : meView(req.auth!.address!)));

    /** Cheap key check for the web login gate (no chain/DB access): 200 with a valid x-api-key, else 401 from the guard. */
    priv.get("/auth/check", async () => ({ ok: true }));

    priv.post("/invoices", S, async (req, reply) => {
      const body = CreateInvoice.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: "bad_request", detail: body.error.issues });
      let amount: bigint;
      try { amount = parseUsdc(String(body.data.amount)); } catch (e: any) { return reply.code(400).send({ error: "bad_amount", detail: e.message }); }
      const now = d.now(); const { due_at } = body.data;
      if (due_at !== undefined && (due_at < now + DUE_MIN_SEC || due_at > now + DUE_MAX_SEC)) return reply.code(400).send({ error: "bad_due_at", detail: "due_at must be between 1 hour and 30 days from now" });
      const inv = repo.createInvoice(d.db, { merchant: req.shop!, amount_due: amount, description: body.data.description, due_hours: body.data.due_hours, due_at, now, startId: d.cfg.INVOICE_ID_START });
      const pay_url = `${d.cfg.PUBLIC_BASE_URL}/pay/${inv.id}`;
      return reply.code(201).send({ id: inv.id, w_address: inv.w_address, amount_due: inv.amount_due, pay_url, qr_png_data_url: await QRCode.toDataURL(pay_url) });
    });

    priv.get("/invoices", S, async (req) => repo.listInvoices(d.db, (req.query as any).status, req.shop!.id).map(invoiceView));

    priv.get("/invoices/:id", S, async (req, reply) => {
      const id = Number((req.params as any).id); const i = repo.getInvoice(d.db, id);
      if (!i || i.merchant_id !== req.shop!.id) return reply.code(404).send({ error: "not_found" });
      const refund = d.db.prepare("SELECT * FROM refunds WHERE invoice_id=?").get(id);
      return { ...invoiceView(i), payments: repo.listPayments(d.db, id), refund: refund ?? null };
    });

    priv.post("/invoices/:id/refund", S, async (req, reply) => {
      const id = Number((req.params as any).id);
      if (repo.getInvoice(d.db, id)?.merchant_id !== req.shop!.id) return reply.code(404).send({ error: "not_found" });
      const r = d.db.prepare("SELECT * FROM refunds WHERE invoice_id=?").get(id) as { to_addr: string; amount: string; status: string } | undefined;
      if (!r || r.status !== "proposed") return reply.code(409).send({ error: "no_refund_proposed" });
      const m = req.shop!;
      // UNSIGNED: backend never holds the owner key (spec 8.6)
      const xdrB64 = await d.chain.buildUnsigned(m.owner_pk, m.treasury_id, "refund", [new Address(r.to_addr).toScVal(), i128(BigInt(r.amount)), u64(id)]);
      return { xdr: xdrB64, invoice_id: id, to: r.to_addr, amount: r.amount };
    });

    priv.post("/tx/submit", async (req, reply) => {
      const b = z.object({ xdr: z.string().min(10) }).safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "bad_request" });
      let sent: Awaited<ReturnType<Chain["submitSigned"]>>;
      try { sent = await d.chain.submitSigned(b.data.xdr); } catch (e: any) { return reply.code(502).send({ error: "submit_failed", detail: String(e.message ?? e) }); }
      // the cached state is only a cache: re-read it now so the screen shows the result of the owner's action (best effort)
      const shop = req.auth!.legacy ? defaultShop() : repo.getActiveMerchantByOwner(d.db, req.auth!.address!);
      if (shop) { try { await state.refresh(shop); } catch { /* the indexer refreshes it on the next event */ } }
      return sent;
    });

    priv.get("/treasury", S, async (req) => {
      const m = req.shop!;
      const { row: s, cached, stale } = await freshState(m);
      const fresh = repo.getMerchantByTreasury(d.db, m.treasury_id)!; // name may have been updated by the refresh
      return {
        treasury_id: m.treasury_id,
        balances: { op: s.op, vault_shares: s.vault_shares, vault_value: s.vault_value, total: s.total },
        config: { owner: s.owner, usdc: s.usdc, vault: s.vault, params: JSON.parse(s.params_json), paused: s.paused === 1 },
        preview: JSON.parse(s.preview_json), preset: m.preset, weekly_outflow: m.weekly_outflow,
        // additive fields (the old shape above is unchanged)
        name: fresh.name, name_source: fresh.name_source, cached, stale, as_of_ledger: s.ledger, updated_at: s.updated_at,
      };
    });

    priv.get("/yield", S, async (req, reply) => {
      const q = z.object({ limit: z.coerce.number().int().min(1).max(5000).default(500), window_hours: z.coerce.number().positive().max(24 * 365).optional() }).safeParse(req.query);
      if (!q.success) return reply.code(400).send({ error: "bad_request", detail: q.error.issues });
      const m = req.shop!;
      let st: Awaited<ReturnType<typeof freshState>> | null = null;
      try { st = await freshState(m); } catch { /* no cache and chain unreachable: report what the DB knows, vault_value stays null */ }
      const actions = repo.listFlowActions(d.db, m.id);
      const f = flowsOf(actions); const pin = putIn(f);
      const snaps = repo.listSnapshots(d.db, m.id, { limit: q.data.limit, sinceTs: q.data.window_hours ? d.now() - Math.round(q.data.window_hours * 3600) : undefined });
      const vv = st ? BigInt(st.row.vault_value) : null;
      const earned = vv === null ? null : vv - pin;
      return {
        treasury_id: m.treasury_id, start_ledger: m.start_ledger,
        vault_value: vv?.toString() ?? null, vault_value_usdc: vv === null ? null : formatUsdc(vv),
        swept_total: f.swept.toString(), refilled_total: f.refilled.toString(), pulled_total: f.pulled.toString(),
        put_in: pin.toString(), put_in_usdc: formatUsdc(pin),
        earned: earned?.toString() ?? null, earned_usdc: earned === null ? null : formatUsdc(earned),
        as_of_ledger: st?.row.ledger ?? null, cached: st?.cached ?? null, stale: st?.stale ?? null,
        series: earnedSeries(snaps, actions), apy_estimate: apyEstimate(snaps, d.cfg.APY_MIN_WINDOW_SEC),
      };
    });

    /** Read-only: where the shop's vault money sits (idle vs in Blend) and the Blend pool's current rates. Moves nothing. Short cache (POOL_CACHE_SEC). */
    priv.get("/yield/pool", S, async (req) => {
      const m = req.shop!;
      const vault = m.vault_id ?? (await resolveVault(m));
      let vv: bigint | null = null;
      try { vv = BigInt((await freshState(m)).row.vault_value); } catch { /* chain unreachable and no cache */ }
      return poolReader.view(vault, vv);
    });

    /** Create the caller's treasury (testnet sponsor, spec 8.6.3). Needs a wallet session but NOT a shop yet. Idempotent: repeat it until status is "done". */
    priv.post("/treasury/create", async (req, reply) => {
      if (req.auth!.legacy || !req.auth!.address) return reply.code(403).send({ error: "wallet_session_required" });
      if (!d.creator) return reply.code(503).send({ error: "sponsor_disabled" });
      const b = z.object({ name: z.string().max(200), preset: z.enum(["conservative", "balanced", "aggressive"]).optional(), weekly_outflow: z.string().optional(), autopilot: z.boolean().optional(), signed_xdr: z.string().min(10).max(20000).optional() }).safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "bad_request", detail: b.error.issues });
      try {
        const r = await d.creator.run(req.auth!.address, b.data);
        return r.status === "done" ? { status: "done", steps: r.steps, shop: shopView(r.merchant), deploy_tx: r.deploy_tx, fund_tx: r.fund_tx } : r;
      } catch (e) {
        if (e instanceof CreateError) return reply.code(e.status).send({ error: e.code, detail: e.detail });
        throw e;
      }
    });

    priv.post("/treasury/params", S, async (req, reply) => {
      const b = z.object({ preset: z.enum(["conservative", "balanced", "aggressive", "custom"]), weekly_outflow: z.string().optional(),
        custom: z.object({ target_op: z.string(), refill_below: z.string(), sweep_above: z.string(), min_action: z.string(), max_in_vault: z.string() }).optional() }).safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "bad_request", detail: b.error.issues });
      const m = req.shop!; let p: Params;
      try {
        if (b.data.preset === "custom") {
          if (!b.data.custom) return reply.code(400).send({ error: "custom_required" });
          const c = b.data.custom; const z0 = (v: string) => (v === "0" ? 0n : parseUsdc(v));
          p = { target_op: parseUsdc(c.target_op), refill_below: z0(c.refill_below), sweep_above: parseUsdc(c.sweep_above), min_action: parseUsdc(c.min_action), max_in_vault: z0(c.max_in_vault) };
        } else p = presetParams(b.data.preset as PresetName, parseUsdc(b.data.weekly_outflow ?? m.weekly_outflow));
      } catch (e: any) { return reply.code(400).send({ error: "bad_amount", detail: e.message }); }
      if (!validateParams(p)) return reply.code(400).send({ error: "invalid_params" });
      const xdrB64 = await d.chain.buildUnsigned(m.owner_pk, m.treasury_id, "set_params", [paramsToScVal(p)]);
      d.db.prepare("UPDATE merchants SET preset=?, weekly_outflow=? WHERE id=?").run(b.data.preset, b.data.weekly_outflow ?? m.weekly_outflow, m.id); // plain USDC decimal string
      return { xdr: xdrB64, params: json(p) };
    });

    priv.post("/treasury/pause", S, async (req, reply) => {
      const b = z.object({ paused: z.boolean() }).safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "bad_request" });
      const m = req.shop!;
      return { xdr: await d.chain.buildUnsigned(m.owner_pk, m.treasury_id, "set_paused", [nativeToScVal(b.data.paused, { type: "bool" })]), paused: b.data.paused };
    });

    /** Owner exit: burn every vault share; the money lands in the treasury's operating cash. Unsigned XDR, like every owner action. */
    priv.post("/treasury/vault-withdraw", S, async (req, reply) => {
      const m = req.shop!;
      let vault: { shares: bigint; value: bigint } | null = null;
      try { const r = await state.refresh(m); vault = { shares: BigInt(r.vault_shares), value: BigInt(r.vault_value) }; } catch { /* chain unreachable: the simulation below decides */ }
      if (vault && vault.shares <= 0n) return reply.code(409).send({ error: "vault_empty", detail: "There is nothing in the vault to withdraw." });
      return { xdr: await d.chain.buildUnsigned(m.owner_pk, m.treasury_id, "vault_withdraw_all", []), vault_value: vault?.value.toString() ?? null };
    });

    /**
     * Move the shop to the vault new shops use (spec 8.8.3). GET = what is needed (mode none | set_vault | migrate) and where an open move stands.
     * POST = do the next step: every owner step comes back as an UNSIGNED xdr (the wallet signs, POST /tx/submit sends, then POST again); done = finished.
     * Wallet sessions only, and not tied to an active shop: halfway through a migration the old shop is already retired and the new one not yet there.
     */
    priv.get("/treasury/vault-change", async (req) => {
      const a = req.auth!;
      if (a.legacy || !d.mover) return { mode: "none", needed: false, can_move: false };
      return (await d.mover.info(a.address!)) ?? { mode: "none", needed: false, can_move: false };
    });
    priv.post("/treasury/vault-change", async (req, reply) => {
      const a = req.auth!;
      if (a.legacy) return reply.code(403).send({ error: "wallet_required" });
      if (!d.mover) return reply.code(503).send({ error: "move_disabled" });
      try { return await d.mover.advance(a.address!); } catch (e) {
        if (e instanceof MoveError) return reply.code(e.status).send({ error: e.code, detail: e.detail });
        throw e;
      }
    });

    priv.post("/treasury/name", S, async (req, reply) => {
      const b = z.object({ name: z.string().max(200) }).safeParse(req.body);
      const name = b.success ? b.data.name.replace(/\s+/g, " ").trim() : "";
      if (name.length < 2 || name.length > 50) return reply.code(400).send({ error: "bad_name", detail: "2 to 50 characters" });
      const m = req.shop!;
      // Free? (the shop's own current name, e.g. a capitalisation change, never conflicts). Checked BEFORE building the tx so the owner is not asked to sign a doomed one.
      try {
        const s = await names.check(name, m.treasury_id);
        if (!s.valid) return reply.code(400).send({ error: "bad_name", detail: "2 to 50 characters" });
        if (!s.available) return reply.code(409).send({ error: "name_taken", detail: "another shop already uses this name" });
      } catch (e) { if (e instanceof NameCheckError) return reply.code(503).send({ error: e.code }); throw e; }
      return { xdr: await d.chain.buildUnsigned(m.owner_pk, m.treasury_id, "set_name", [nativeToScVal(name, { type: "string" })]), name };
    });

    priv.post("/treasury/withdraw", S, async (req, reply) => {
      const b = z.object({ to: z.string().regex(/^[GC][A-Z2-7]{55}$/), amount: z.union([z.string(), z.number()]), reference: z.number().int().nonnegative().optional() }).safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "bad_request", detail: b.error.issues });
      let amount: bigint; try { amount = parseUsdc(String(b.data.amount)); } catch (e: any) { return reply.code(400).send({ error: "bad_amount", detail: e.message }); }
      const m = req.shop!;
      return { xdr: await d.chain.buildUnsigned(m.owner_pk, m.treasury_id, "withdraw", [new Address(b.data.to).toScVal(), i128(amount), u64(b.data.reference ?? 0)]), to: b.data.to, amount: amount.toString() };
    });

    priv.get("/activity", S, async (req) => {
      const limit = Math.min(200, Math.max(1, Number((req.query as any).limit ?? 20)));
      const m = req.shop!;
      return { items: repo.activity(d.db, limit, m.id) };
    });

    /** Financial report (wallet session only; the shop is always the session wallet's own). Period = [from, to) epoch seconds, at most 366 days. */
    const reportQuery = (req: FastifyRequest, reply: FastifyReply) => {
      if (req.auth!.legacy) { reply.code(403).send({ error: "wallet_session_required" }); return null; }
      const q = parseReportQuery(req.query as Record<string, unknown>);
      if (!q.ok) { reply.code(400).send({ error: "bad_period", detail: q.detail }); return null; }
      return q;
    };
    priv.get("/reports/summary", S, async (req, reply) => {
      const q = reportQuery(req, reply); if (!q) return;
      const page = z.object({ limit: z.coerce.number().int().min(1).max(500).default(50), offset: z.coerce.number().int().min(0).default(0) }).safeParse(req.query);
      if (!page.success) return reply.code(400).send({ error: "bad_request", detail: page.error.issues });
      const m = req.shop!;
      let position: Position | null = null;
      try { const s = (await freshState(m)).row; position = { op: s.op, vault_value: s.vault_value, total: s.total, ledger: s.ledger }; } catch { /* chain unreachable and no cache: the report still shows what the DB knows */ }
      const report = buildReport(d.db, m, q, { now: d.now(), apyMinWindowSec: d.cfg.APY_MIN_WINDOW_SEC, position });
      return { ...report, filename: reportFilename(m.name, q, "csv"), rows: reportRows(d.db, m, q.from, q.to).slice(page.data.offset, page.data.offset + page.data.limit), offset: page.data.offset };
    });
    priv.get("/reports/export.csv", S, async (req, reply) => {
      const q = reportQuery(req, reply); if (!q) return;
      const m = req.shop!;
      reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${reportFilename(m.name, q, "csv")}"`).header("cache-control", "no-store");
      return reportCsv(reportRows(d.db, m, q.from, q.to), q.tz);
    });
  });
  return app;
}

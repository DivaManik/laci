import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import QRCode from "qrcode";
import { z } from "zod";
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { formatUsdc, parseUsdc, presetParams, validateParams, type Params, type PresetName } from "@laci/shared";
import type { Db } from "../db/migrate.js";
import * as repo from "../db/repo.js";
import type { Chain } from "../chain.js";
import type { Config } from "../config.js";
import { apiKeyGuard } from "./auth.js";
import { StateRefresher } from "../indexer/state.js";
import { apyEstimate, earnedSeries, flowsOf, putIn } from "../yield.js";

export interface Deps {
  db: Db; cfg: Config; chain: Chain; now: () => number;
  indexerStatus: () => { rpc_ok: boolean; last_indexed_ledger: number; lag_ledgers: number };
  /** 🧪 optional labelled fallback payer (gate G5). Only wired when DEMO_PAY_ENABLED=1 and DEMO_PAYER_SECRET is set. */
  demoPay?: (inv: { w_address: string; amount: bigint }) => Promise<{ hash: string }>;
  keeperStatus: () => { state: "idle" | "ok" | "degraded" | "disabled"; failures: number };
  /** Cached chain state (spec 8.3). Defaults to a refresher over `chain`. */
  state?: StateRefresher;
}

const u64 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
/** Params struct -> ScMap with symbol keys in alphabetical order (soroban contracttype struct encoding). */
export function paramsToScVal(p: Params): xdr.ScVal {
  const entries: [string, bigint][] = [["max_in_vault", p.max_in_vault], ["min_action", p.min_action], ["refill_below", p.refill_below], ["sweep_above", p.sweep_above], ["target_op", p.target_op]];
  return xdr.ScVal.scvMap(entries.map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: i128(v) })));
}
const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)));

const CreateInvoice = z.object({
  amount: z.union([z.string(), z.number()]),
  description: z.string().max(200).optional(),
  due_hours: z.number().positive().max(24 * 30).optional(),
});

export async function buildApp(d: Deps): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });
  // A contract call that fails in simulation (e.g. withdrawing more than the treasury holds -> Error(Contract, #5)) is a client-side problem, not a server crash.
  app.setErrorHandler((err: any, _req, reply) => {
    const m = String(err?.message ?? err);
    if (/^HostError|^simulate/.test(m)) return reply.code(422).send({ error: "simulation_failed", detail: m });
    const code = Number(err?.statusCode) >= 400 ? Number(err.statusCode) : 500;
    return reply.code(code).send({ statusCode: code, error: code >= 500 ? "Internal Server Error" : "Bad Request", message: m });
  });
  const guard = apiKeyGuard(d.cfg.MERCHANT_API_KEY);
  const merchant = () => repo.getMerchantByTreasury(d.db, d.cfg.TREASURY_ID) ?? repo.getMerchant(d.db)!;
  const state = d.state ?? new StateRefresher(d.db, d.chain, d.now);
  /** Cache first; older than TREASURY_CACHE_MAX_AGE_SEC (or missing) -> read the chain. If the chain is unreachable a stale cache is returned, flagged. */
  const freshState = async (m: repo.Merchant) => {
    const cur = repo.getTreasuryState(d.db, m.id);
    if (cur && d.now() - cur.updated_at <= d.cfg.TREASURY_CACHE_MAX_AGE_SEC) return { row: cur, cached: true, stale: false };
    try { return { row: await state.refresh(m), cached: false, stale: false }; } catch (e) { if (cur) return { row: cur, cached: true, stale: true }; throw e; }
  };
  const invoiceView = (i: repo.InvoiceRow) => ({ ...i, amount_due_usdc: formatUsdc(BigInt(i.amount_due)), paid_total_usdc: formatUsdc(BigInt(i.paid_total)) });

  // ---- public ----
  app.get("/config", async () => ({ network: "testnet", treasury_id: d.cfg.TREASURY_ID, usdc_sac: d.cfg.USDC_SAC, vault: d.cfg.DEFINDEX_VAULT, owner: d.cfg.OWNER_PUBLIC, merchant_name: merchant().name, demo_pay_enabled: d.demoPay !== undefined && d.cfg.DEMO_PAY_ENABLED === "1", mocks: [] as string[], explorer: "https://stellar.expert/explorer/testnet" }));
  app.get("/health", async () => {
    const ix = d.indexerStatus(); const k = d.keeperStatus(); const last = repo.lastKeeperRun(d.db);
    return { rpc_ok: ix.rpc_ok, last_indexed_ledger: ix.last_indexed_ledger, lag_ledgers: ix.lag_ledgers, keeper_state: k.state, last_keeper_run: last ? { ts: last.ts, decision: last.decision, ok: !!last.ok } : null };
  });

  app.get("/pay/:id", async (req, reply) => {
    const id = Number((req.params as any).id);
    const i = Number.isInteger(id) ? repo.getInvoice(d.db, id) : undefined;
    if (!i) return reply.code(404).send({ error: "not_found" });
    // public view: ONLY these fields (T-API-01)
    return { id: i.id, merchant_name: (d.db.prepare("SELECT name FROM merchants WHERE id=?").get(i.merchant_id) as { name: string }).name, w_address: i.w_address, amount_due: i.amount_due, paid_total: i.paid_total, status: i.status, due_at: i.due_at, usdc_sac: d.cfg.USDC_SAC };
  });

  app.post("/demo/pay/:id", async (req, reply) => {
    if (!d.demoPay || d.cfg.DEMO_PAY_ENABLED !== "1") return reply.code(404).send({ error: "demo_pay_disabled" });
    const id = Number((req.params as any).id); const i = Number.isInteger(id) ? repo.getInvoice(d.db, id) : undefined;
    if (!i) return reply.code(404).send({ error: "not_found" });
    const remaining = BigInt(i.amount_due) - BigInt(i.paid_total);
    if (remaining <= 0n) return reply.code(409).send({ error: "already_paid" });
    try { return { ...(await d.demoPay({ w_address: i.w_address, amount: remaining })), label: "DEMO payer script (not a wallet)" }; } catch (e: any) { return reply.code(502).send({ error: "demo_pay_failed", detail: String(e.message ?? e) }); }
  });

  // ---- merchant (API key) ----
  app.register(async (priv) => {
    priv.addHook("onRequest", guard);

    /** Cheap key check for the web login gate (no chain/DB access): 200 with a valid x-api-key, else 401 from the guard. */
    priv.get("/auth/check", async () => ({ ok: true }));

    priv.post("/invoices", async (req, reply) => {
      const body = CreateInvoice.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: "bad_request", detail: body.error.issues });
      let amount: bigint;
      try { amount = parseUsdc(String(body.data.amount)); } catch (e: any) { return reply.code(400).send({ error: "bad_amount", detail: e.message }); }
      const inv = repo.createInvoice(d.db, { merchant: merchant(), amount_due: amount, description: body.data.description, due_hours: body.data.due_hours, now: d.now(), startId: d.cfg.INVOICE_ID_START });
      const pay_url = `${d.cfg.PUBLIC_BASE_URL}/pay/${inv.id}`;
      return reply.code(201).send({ id: inv.id, w_address: inv.w_address, amount_due: inv.amount_due, pay_url, qr_png_data_url: await QRCode.toDataURL(pay_url) });
    });

    priv.get("/invoices", async (req) => repo.listInvoices(d.db, (req.query as any).status, merchant().id).map(invoiceView));

    priv.get("/invoices/:id", async (req, reply) => {
      const id = Number((req.params as any).id); const i = repo.getInvoice(d.db, id);
      if (!i) return reply.code(404).send({ error: "not_found" });
      const refund = d.db.prepare("SELECT * FROM refunds WHERE invoice_id=?").get(id);
      return { ...invoiceView(i), payments: repo.listPayments(d.db, id), refund: refund ?? null };
    });

    priv.post("/invoices/:id/refund", async (req, reply) => {
      const id = Number((req.params as any).id);
      const r = d.db.prepare("SELECT * FROM refunds WHERE invoice_id=?").get(id) as { to_addr: string; amount: string; status: string } | undefined;
      if (!r || r.status !== "proposed") return reply.code(409).send({ error: "no_refund_proposed" });
      const m = merchant();
      // UNSIGNED: backend never holds the owner key (spec 8.6)
      const xdrB64 = await d.chain.buildUnsigned(m.owner_pk, m.treasury_id, "refund", [new Address(r.to_addr).toScVal(), i128(BigInt(r.amount)), u64(id)]);
      return { xdr: xdrB64, invoice_id: id, to: r.to_addr, amount: r.amount };
    });

    priv.post("/tx/submit", async (req, reply) => {
      const b = z.object({ xdr: z.string().min(10) }).safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "bad_request" });
      try { return await d.chain.submitSigned(b.data.xdr); } catch (e: any) { return reply.code(502).send({ error: "submit_failed", detail: String(e.message ?? e) }); }
    });

    priv.get("/treasury", async () => {
      const m = merchant();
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

    priv.get("/yield", async (req, reply) => {
      const q = z.object({ limit: z.coerce.number().int().min(1).max(5000).default(500), window_hours: z.coerce.number().positive().max(24 * 365).optional() }).safeParse(req.query);
      if (!q.success) return reply.code(400).send({ error: "bad_request", detail: q.error.issues });
      const m = merchant();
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
        series: earnedSeries(snaps, actions), apy_estimate: apyEstimate(snaps),
      };
    });

    priv.post("/treasury/params", async (req, reply) => {
      const b = z.object({ preset: z.enum(["conservative", "balanced", "aggressive", "custom"]), weekly_outflow: z.string().optional(),
        custom: z.object({ target_op: z.string(), refill_below: z.string(), sweep_above: z.string(), min_action: z.string(), max_in_vault: z.string() }).optional() }).safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "bad_request", detail: b.error.issues });
      const m = merchant(); let p: Params;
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

    priv.post("/treasury/pause", async (req, reply) => {
      const b = z.object({ paused: z.boolean() }).safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "bad_request" });
      const m = merchant();
      return { xdr: await d.chain.buildUnsigned(m.owner_pk, m.treasury_id, "set_paused", [nativeToScVal(b.data.paused, { type: "bool" })]), paused: b.data.paused };
    });

    priv.post("/treasury/withdraw", async (req, reply) => {
      const b = z.object({ to: z.string().regex(/^[GC][A-Z2-7]{55}$/), amount: z.union([z.string(), z.number()]), reference: z.number().int().nonnegative().optional() }).safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "bad_request", detail: b.error.issues });
      let amount: bigint; try { amount = parseUsdc(String(b.data.amount)); } catch (e: any) { return reply.code(400).send({ error: "bad_amount", detail: e.message }); }
      const m = merchant();
      return { xdr: await d.chain.buildUnsigned(m.owner_pk, m.treasury_id, "withdraw", [new Address(b.data.to).toScVal(), i128(amount), u64(b.data.reference ?? 0)]), to: b.data.to, amount: amount.toString() };
    });

    priv.get("/activity", async (req) => {
      const limit = Math.min(200, Math.max(1, Number((req.query as any).limit ?? 20)));
      const m = merchant();
      return { items: repo.activity(d.db, limit, m.id), unmatched: repo.listUnmatched(d.db, m.id) };
    });
  });
  return app;
}

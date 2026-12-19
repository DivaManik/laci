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

export interface Deps {
  db: Db; cfg: Config; chain: Chain; now: () => number;
  indexerStatus: () => { rpc_ok: boolean; last_indexed_ledger: number; lag_ledgers: number };
  /** 🧪 optional labelled fallback payer (gate G5). Only wired when DEMO_PAY_ENABLED=1 and DEMO_PAYER_SECRET is set. */
  demoPay?: (inv: { w_address: string; amount: bigint }) => Promise<{ hash: string }>;
  keeperStatus: () => { state: "idle" | "ok" | "degraded" | "disabled"; failures: number };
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
  const merchant = () => repo.getMerchant(d.db)!;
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
    return { id: i.id, merchant_name: merchant().name, w_address: i.w_address, amount_due: i.amount_due, paid_total: i.paid_total, status: i.status, due_at: i.due_at, usdc_sac: d.cfg.USDC_SAC };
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

    priv.get("/invoices", async (req) => repo.listInvoices(d.db, (req.query as any).status).map(invoiceView));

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
      const [balances, config, preview] = await Promise.all([d.chain.read(m.treasury_id, "balances"), d.chain.read(m.treasury_id, "config"), d.chain.read(m.treasury_id, "preview")]);
      return json({ treasury_id: m.treasury_id, balances, config, preview, preset: m.preset, weekly_outflow: m.weekly_outflow });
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
      return { items: repo.activity(d.db, limit), unmatched: repo.listUnmatched(d.db) };
    });
  });
  return app;
}

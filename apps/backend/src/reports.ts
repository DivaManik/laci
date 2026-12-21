// Financial report of one shop for one period (docs/reports-2026-12-21.md). Everything comes from what Laci already records:
// invoice payments (payments), treasury contract events (treasury_actions), vault snapshots (vault_snapshots), invoices. Money is bigint stroops, never floats.
// Period = [from, to): `from` inclusive, `to` exclusive, epoch seconds.
import { formatUsdc, slugName } from "@laci/shared";
import type { Db } from "./db/migrate.js";
import { listSnapshots, type Merchant, type SnapshotRow } from "./db/repo.js";
import { apyEstimate, earnedSeries, type FlowAction } from "./yield.js";

export const MAX_REPORT_DAYS = 366;
/** 366 days, plus one hour so that 366 local calendar days across a daylight-saving change still fit. */
export const MAX_REPORT_SEC = MAX_REPORT_DAYS * 86400 + 3600;
export const EXPLORER_TX = "https://stellar.expert/explorer/testnet/tx/";

export type RowType = "Invoice payment" | "Refund" | "Withdraw" | "Sweep to vault" | "Refill from vault" | "Vault exit" | "Vault change" | "Pause" | "Resume" | "Cash rules" | "Name change" | "Contract upgrade";
export interface ReportRow {
  ts: number; ledger: number; type: RowType; direction: "in" | "out" | "internal" | null;
  invoice_id: number | null; description: string | null;
  /** stroops as a decimal string; null for rows that move no money */
  amount: string | null; from: string | null; to: string | null; tx_hash: string;
}
export interface Position { op: string; vault_value: string; total: string; ledger: number }
export interface Balance { ts: number; ledger: number; op: string; vault_value: string; total: string }
export interface Count { count: number; total: string }
export interface Report {
  shop: { name: string; treasury_id: string; vault_id: string | null };
  period: { from: number; to: number; tz: string };
  generated_at: number;
  income: Count;
  invoices: { created: number; paid: number; pending: number; expired: number; needs_review: number };
  refunds: Count; withdrawals: Count; to_vault: Count; from_vault: Count;
  /** earned in the period = (vault value - net put in) at the last snapshot before `to` minus the same at the last snapshot before `from`; null = not measurable */
  yield: { earned: string | null; from_ts: number | null; to_ts: number | null };
  apy: { percent: string | null; window_seconds: number | null };
  balance_start: Balance | null; balance_end: Balance | null;
  /** chain read at generation time (the latest cached state), for the "position now" card */
  position: Position | null;
  check: { needs_check: boolean; reasons: string[]; other_change: string | null };
  by_type: { type: RowType; count: number; total: string }[];
  rows_total: number;
}

export type QueryResult = { ok: true; from: number; to: number; tz: string } | { ok: false; detail: string };
/** from < to, at most 366 days, a real IANA time zone. */
export function parseReportQuery(q: { from?: unknown; to?: unknown; tz?: unknown }): QueryResult {
  const num = (v: unknown) => (typeof v === "string" && /^\d{1,12}$/.test(v) ? Number(v) : null);
  const from = num(q.from), to = num(q.to);
  if (from === null || to === null) return { ok: false, detail: "from and to must be epoch seconds" };
  if (from >= to) return { ok: false, detail: "from must be before to" };
  if (to - from > MAX_REPORT_SEC) return { ok: false, detail: `the period is at most ${MAX_REPORT_DAYS} days` };
  const tz = typeof q.tz === "string" && q.tz ? q.tz : "UTC";
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { return { ok: false, detail: "unknown time zone" }; }
  return { ok: true, from, to, tz };
}

const zero = (): { count: number; total: bigint } => ({ count: 0, total: 0n });
const out = (c: { count: number; total: bigint }): Count => ({ count: c.count, total: c.total.toString() });
const bal = (s: SnapshotRow): Balance => ({ ts: s.ts, ledger: s.ledger, op: s.op, vault_value: s.vault_value, total: (BigInt(s.op) + BigInt(s.vault_value)).toString() });

interface PayRow { event_id: string; ledger: number; tx_hash: string; from_addr: string; to_contract: string; amount: string; ts: number; invoice_id: number; description: string | null }
interface ActRow { event_id: string; kind: string; amount: string | null; data_json: string; tx_hash: string; ledger: number; ts: number }

/** Every row of the period in chronological order (ties: ledger, then event id). Old 'unmatched' payments are never included. */
export function reportRows(db: Db, m: Merchant, from: number, to: number): ReportRow[] {
  const pays = db.prepare(`SELECT p.event_id, p.ledger, p.tx_hash, p.from_addr, p.to_contract, p.amount, p.ts, p.invoice_id, i.description
    FROM payments p JOIN invoices i ON i.id = p.invoice_id AND i.merchant_id = p.merchant_id
    WHERE p.merchant_id=? AND p.match_status<>'unmatched' AND p.ts>=? AND p.ts<? ORDER BY p.ts, p.ledger, p.event_id`).all(m.id, from, to) as PayRow[];
  const acts = db.prepare("SELECT event_id, kind, amount, data_json, tx_hash, ledger, ts FROM treasury_actions WHERE merchant_id=? AND ts>=? AND ts<? ORDER BY ts, ledger, event_id").all(m.id, from, to) as ActRow[];
  const keyed: { ts: number; ledger: number; id: string; row: ReportRow }[] = [];
  for (const p of pays) keyed.push({ ts: p.ts, ledger: p.ledger, id: p.event_id, row: { ts: p.ts, ledger: p.ledger, type: "Invoice payment", direction: "in", invoice_id: p.invoice_id, description: p.description, amount: p.amount, from: p.from_addr, to: p.to_contract, tx_hash: p.tx_hash } });
  for (const a of acts) {
    const d = JSON.parse(a.data_json) as Record<string, unknown>; const s = (v: unknown) => (v === undefined || v === null ? null : String(v));
    const base = { ts: a.ts, ledger: a.ledger, invoice_id: null as number | null, description: null as string | null, amount: a.amount, tx_hash: a.tx_hash };
    let row: ReportRow | null = null;
    switch (a.kind) {
      case "refund": row = { ...base, type: "Refund", direction: "out", invoice_id: Number.isFinite(Number(d.invoice_id)) ? Number(d.invoice_id) : null, from: m.treasury_id, to: s(d.to) }; break;
      case "withdraw": row = { ...base, type: "Withdraw", direction: "out", description: s(d.reference) && s(d.reference) !== "0" ? `Reference ${s(d.reference)}` : null, from: m.treasury_id, to: s(d.to) }; break;
      case "swept": row = { ...base, type: "Sweep to vault", direction: "internal", from: m.treasury_id, to: m.vault_id }; break;
      case "refilled": row = { ...base, type: "Refill from vault", direction: "internal", from: m.vault_id, to: m.treasury_id }; break;
      case "exit": row = { ...base, type: "Vault exit", direction: "internal", from: m.vault_id, to: m.treasury_id }; break;
      case "vault": row = { ...base, type: "Vault change", direction: null, description: `${s(d.old_vault) ?? "?"} -> ${s(d.new_vault) ?? "?"}`, from: s(d.old_vault), to: s(d.new_vault) }; break;
      case "paused": row = { ...base, type: d.paused ? "Pause" : "Resume", direction: null, from: null, to: null }; break;
      case "params": row = { ...base, type: "Cash rules", direction: null, from: null, to: null }; break;
      case "name": row = { ...base, type: "Name change", direction: null, description: s(d.name), from: null, to: null }; break;
      case "upgraded": row = { ...base, type: "Contract upgrade", direction: null, from: null, to: null }; break;
      default: break;
    }
    if (row) keyed.push({ ts: a.ts, ledger: a.ledger, id: a.event_id, row });
  }
  keyed.sort((x, y) => x.ts - y.ts || x.ledger - y.ledger || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return keyed.map((k) => k.row);
}

export interface BuildCtx { now: number; apyMinWindowSec: number; position?: Position | null }

export function buildReport(db: Db, m: Merchant, q: { from: number; to: number; tz: string }, ctx: BuildCtx): Report {
  const rows = reportRows(db, m, q.from, q.to);
  const income = zero(), refunds = zero(), withdrawals = zero(), toVault = zero(), fromVault = zero();
  const byType = new Map<RowType, { count: number; total: bigint }>();
  for (const r of rows) {
    const amt = BigInt(r.amount ?? "0");
    const t = byType.get(r.type) ?? zero(); t.count++; t.total += amt; byType.set(r.type, t);
    const bump = (c: { count: number; total: bigint }) => { c.count++; c.total += amt; };
    if (r.type === "Invoice payment") bump(income); else if (r.type === "Refund") bump(refunds); else if (r.type === "Withdraw") bump(withdrawals);
    else if (r.type === "Sweep to vault") bump(toVault); else if (r.type === "Refill from vault" || r.type === "Vault exit") bump(fromVault);
  }

  // invoices: created/paid by their dates in the period; pending/expired/needs_review = current status of the invoices created in the period
  const inv = db.prepare(`SELECT
      SUM(CASE WHEN created_at>=@f AND created_at<@t THEN 1 ELSE 0 END) created,
      SUM(CASE WHEN paid_at IS NOT NULL AND paid_at>=@f AND paid_at<@t THEN 1 ELSE 0 END) paid,
      SUM(CASE WHEN created_at>=@f AND created_at<@t AND status IN ('pending','partial') THEN 1 ELSE 0 END) pending,
      SUM(CASE WHEN created_at>=@f AND created_at<@t AND status='expired' THEN 1 ELSE 0 END) expired,
      SUM(CASE WHEN created_at>=@f AND created_at<@t AND status='needs_review' THEN 1 ELSE 0 END) needs_review
    FROM invoices WHERE merchant_id=@m`).get({ f: q.from, t: q.to, m: m.id }) as Record<string, number | null>;

  // vault snapshots: start = last snapshot before `from`, end = last snapshot before `to`
  const snaps = listSnapshots(db, m.id, { limit: 1_000_000 });
  const before = (t: number) => snaps.filter((x) => x.ts < t).at(-1) ?? null;   // snapshots come ordered by ledger
  const endSnap = before(q.to);
  const startBefore = before(q.from);
  const startSnap = startBefore ?? (endSnap && endSnap.ts >= q.from ? snaps.find((x) => x.ts >= q.from) ?? null : null); // no snapshot before the period: the first one inside it
  const actions = db.prepare("SELECT kind, amount, data_json, ledger FROM treasury_actions WHERE merchant_id=? AND kind IN ('swept','refilled','exit','withdraw','refund') ORDER BY ledger, event_id").all(m.id) as FlowAction[];
  let earned: bigint | null = null; let apy: ReturnType<typeof apyEstimate> = null;
  if (startSnap && endSnap && endSnap.ledger >= startSnap.ledger && !(startBefore === null && startSnap.id === endSnap.id)) {
    const [a, b] = earnedSeries([startSnap, endSnap], actions);
    earned = BigInt(b.earned) - BigInt(a.earned);
    apy = apyEstimate(snaps.filter((x) => x.ts >= startSnap.ts && x.ts <= endSnap.ts), ctx.apyMinWindowSec);
  }

  // checks: (1) money that left without a recorded reason, (2) the end balance vs the chain read when the period reaches the latest snapshot
  const reasons: string[] = []; let other: bigint | null = null;
  if (startBefore && endSnap && earned !== null) {
    const sum = (sql: string, ...args: unknown[]) => (db.prepare(sql).all(...args) as { amount: string | null }[]).reduce((t, r) => t + BigInt(r.amount ?? "0"), 0n);
    const win = (kind: string) => sum("SELECT amount FROM treasury_actions WHERE merchant_id=? AND kind=? AND ledger>? AND ledger<=?", m.id, kind, startBefore.ledger, endSnap.ledger);
    const paid = sum("SELECT amount FROM payments WHERE merchant_id=? AND match_status<>'unmatched' AND invoice_id IS NOT NULL AND ledger>? AND ledger<=?", m.id, startBefore.ledger, endSnap.ledger);
    const dTotal = BigInt(bal(endSnap).total) - BigInt(bal(startBefore).total);
    other = dTotal - paid + win("withdraw") + win("refund") - earned;
    if (other < 0n) reasons.push("Money left the treasury without a recorded reason");
  }
  const latest = snaps.length ? snaps[snaps.length - 1] : null;
  if (ctx.position && endSnap && latest && endSnap.id === latest.id && BigInt(bal(endSnap).total) !== BigInt(ctx.position.total)) reasons.push("End balance differs from the chain");

  return {
    shop: { name: m.name, treasury_id: m.treasury_id, vault_id: m.vault_id },
    period: { from: q.from, to: q.to, tz: q.tz }, generated_at: ctx.now,
    income: out(income),
    invoices: { created: inv.created ?? 0, paid: inv.paid ?? 0, pending: inv.pending ?? 0, expired: inv.expired ?? 0, needs_review: inv.needs_review ?? 0 },
    refunds: out(refunds), withdrawals: out(withdrawals), to_vault: out(toVault), from_vault: out(fromVault),
    yield: { earned: earned === null ? null : earned.toString(), from_ts: earned === null ? null : startSnap!.ts, to_ts: earned === null ? null : endSnap!.ts },
    apy: { percent: apy?.apy_percent ?? null, window_seconds: apy?.window_seconds ?? null },
    balance_start: startBefore ? bal(startBefore) : null, balance_end: endSnap ? bal(endSnap) : null,
    position: ctx.position ?? null,
    check: { needs_check: reasons.length > 0, reasons, other_change: other === null ? null : other.toString() },
    by_type: [...byType.entries()].map(([type, v]) => ({ type, count: v.count, total: v.total.toString() })),
    rows_total: rows.length,
  };
}

// ---------------- CSV ----------------
const dtf = new Map<string, Intl.DateTimeFormat>();
/** "2026-12-21 14:05:09" in the given IANA zone. */
export function localTime(ts: number, tz: string): string {
  let f = dtf.get(tz);
  if (!f) { f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }); dtf.set(tz, f); }
  const p = Object.fromEntries(f.formatToParts(new Date(ts * 1000)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
export const isoUtc = (ts: number) => new Date(ts * 1000).toISOString().replace(".000Z", "Z");

/** Text cell: quoted when it holds a comma, quote or line break; a leading = + - @ (or tab/CR) gets a quote mark in front so a spreadsheet never runs it as a formula. */
export function csvText(v: string | null | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function reportCsv(rows: ReportRow[], tz: string): string {
  const head = ["Date (UTC)", `Local time (${tz})`, "Type", "Direction", "Invoice", "Description", "Amount (USDC)", "From", "To", "Tx hash", "Explorer link"];
  const lines = [head.map(csvText).join(",")];
  for (const r of rows) {
    lines.push([isoUtc(r.ts), localTime(r.ts, tz), r.type, r.direction ?? "", r.invoice_id === null ? "" : String(r.invoice_id), r.description ?? "",
      r.amount === null ? "" : formatUsdc(BigInt(r.amount)), r.from ?? "", r.to ?? "", r.tx_hash, `${EXPLORER_TX}${r.tx_hash}`].map((c) => csvText(c)).join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

const ymd = (ts: number, tz: string) => localTime(ts, tz).slice(0, 10);
/** laci-<shop-slug>-<first day>_<last day>.csv  (days in the report's time zone; the last day is the one before the exclusive `to`) */
export const reportFilename = (shopName: string, q: { from: number; to: number; tz: string }, ext: "csv" | "pdf") => `laci-${slugName(shopName)}-${ymd(q.from, q.tz)}_${ymd(q.to - 1, q.tz)}.${ext}`;

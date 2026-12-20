import type { InvoiceDetail, TreasuryView } from "./api";
import { dateTime, fmt, short } from "./format";

/** The "Next action" sentence, from the live balances and the keeper's own preview. */
export function nextActionText(t: TreasuryView, empty: boolean): string {
  const { op, vault_value } = t.balances; const p = t.config.params;
  if (t.config.paused) return "Autopilot is paused. No sweeps or refills run until you resume it in Settings.";
  if (empty) return "Your treasury is empty. Create an invoice and share its pay link to receive your first payment.";
  const [kind, amt] = t.preview;
  if (kind === "Sweep") return `Sweep due: operating balance is above the ${fmt(p.sweep_above, 0)} USDC threshold. The keeper moves ${fmt(amt ?? "0")} USDC to the vault on its next check.`;
  if (kind === "Refill") return `Refill due: operating balance is below ${fmt(p.refill_below, 0)} USDC. The keeper pulls ${fmt(amt ?? "0")} USDC from the vault.`;
  if (BigInt(op) < BigInt(p.refill_below)) return BigInt(vault_value) > 0n ? `Operating balance is below ${fmt(p.refill_below, 0)} USDC. The keeper pulls from the vault on its next check.` : `Operating balance is below ${fmt(p.refill_below, 0)} USDC and the vault is empty, so there is nothing to refill.`;
  return `No sweep needed yet: operating balance is below the ${fmt(p.sweep_above, 0)} USDC threshold`;
}

export interface TimelineItem { tone: "ok" | "warn" | "bad" | "idle"; title: string; when: string }
/** Timeline from what is on record: the invoice, each payment, the refund, expiry. */
export function timelineOf(i: InvoiceDetail): TimelineItem[] {
  const items: TimelineItem[] = [{ tone: "ok", title: "Invoice created", when: dateTime(i.created_at) }];
  for (const p of i.payments) items.push({ tone: "ok", title: `Payment received ${fmt(p.amount)} USDC`, when: dateTime(p.ts) });
  const diff = BigInt(i.paid_total) - BigInt(i.amount_due);
  if (i.status === "expired") items.push({ tone: "bad", title: "Invoice expired", when: dateTime(i.due_at) });
  if (i.refund) items.push(i.refund.status === "done" ? { tone: "ok", title: `Refund sent ${fmt(i.refund.amount)} USDC`, when: i.refund.tx_hash ? `Tx ${short(i.refund.tx_hash, 6, 6)}` : "" } : { tone: "warn", title: `Refund proposed ${fmt(i.refund.amount)} USDC`, when: i.payments.length ? dateTime(i.payments[i.payments.length - 1].ts) : "" });
  else if (diff > 0n && i.status === "overpaid") items.push({ tone: "warn", title: `Overpaid by ${fmt(diff)} USDC`, when: "" });
  if (i.status === "pending" || i.status === "partial") items.push({ tone: "idle", title: "Waiting for payment", when: `Due ${dateTime(i.due_at)}` });
  return items;
}

/** Remaining time as "2d 3h", "05:12:09" or "14:32". */
export function remaining(sec: number): string {
  if (sec <= 0) return "00:00";
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${p(h)}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}

/** Invoice lifetime choices (hours). Backend accepts 0 < due_hours <= 720; 24 is its default. */
export const DUE_PRESETS = [{ h: 1, label: "1 hour" }, { h: 6, label: "6 hours" }, { h: 24, label: "24 hours" }, { h: 72, label: "3 days" }, { h: 168, label: "7 days" }, { h: 720, label: "30 days" }] as const;
export const DUE_DEFAULT_HOURS = 24; export const DUE_MAX_HOURS = 720;
/** Hours for a typed custom value (whole number, 1..720), or null when it is not valid. Blank is not valid here: the caller falls back to the quick pick. */
export function parseDueHours(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,4}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= DUE_MAX_HOURS ? n : null;
}

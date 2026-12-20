// Turns API activity items into the rows the dashboard shows (English text built from the chain data; the keeper's stored Indonesian reason is not displayed).
import type { ActivityItem, PaymentRow } from "./api";
import { fmt } from "./format";

export type ActType = "Payment" | "Sweep" | "Refill" | "Refund" | "Withdraw" | "Exit" | "Rules" | "Pause" | "Resume" | "Unmatched";
export interface ActRow {
  key: string; type: ActType; ts: number;
  /** Signed stroops from the treasury's point of view: + into the operating balance / treasury, − out of it. null = no amount. */
  amt: bigint | null; detail: string; reason?: string;
  from: string; to: string; hash: string | null; ledger: number | null;
}
const num = (v: unknown): bigint | null => { try { return v === undefined || v === null ? null : BigInt(String(v)); } catch { return null; } };

export function activityRows(items: ActivityItem[]): ActRow[] {
  const out: ActRow[] = [];
  for (const a of items) {
    const base = { key: `${a.source}:${a.id}`, ts: a.ts, hash: a.tx_hash, ledger: a.ledger };
    const amount = num(a.amount);
    const d: Record<string, unknown> = a.data_json ? JSON.parse(a.data_json) : {};
    if (a.source === "payment") {
      if (a.detail === "unmatched") continue; // shown in the Unmatched payments card
      out.push({ ...base, type: "Payment", amt: amount, detail: a.detail === "late" ? `Late payment for invoice #${a.ref}` : `Payment for invoice #${a.ref}`, from: a.from_addr ?? "", to: "Treasury" });
    } else if (a.source === "treasury") {
      const op = num(d.op_before);
      switch (a.detail) {
        case "swept": out.push({ ...base, type: "Sweep", amt: amount === null ? null : -amount, detail: "Operating balance rose above the sweep limit", from: "Treasury", to: "Vault (Blend)",
          reason: `Operating balance was ${op === null ? "above the sweep limit" : `${fmt(op)} USDC, above the sweep limit`}. The keeper moved ${amount === null ? "the surplus" : `${fmt(amount)} USDC`} to the vault to earn yield.` }); break;
        case "refilled": out.push({ ...base, type: "Refill", amt: amount, detail: "Operating balance fell below the refill limit", from: "Vault (Blend)", to: "Treasury",
          reason: `Operating balance was ${op === null ? "below the refill limit" : `${fmt(op)} USDC, below the refill limit`}. The keeper moved ${amount === null ? "cash" : `${fmt(amount)} USDC`} back from the vault.` }); break;
        case "withdraw": out.push({ ...base, type: "Withdraw", amt: amount === null ? null : -amount, detail: "Manual withdrawal by owner", from: "Treasury", to: String(d.to ?? "") }); break;
        case "refund": out.push({ ...base, type: "Refund", amt: amount === null ? null : -amount, detail: `Overpayment on invoice #${d.invoice_id ?? "?"} sent back`, from: "Treasury", to: String(d.to ?? "") }); break;
        case "exit": out.push({ ...base, type: "Exit", amt: amount, detail: "Vault withdrawn in full by owner", from: "Vault (Blend)", to: "Treasury" }); break;
        case "params": out.push({ ...base, type: "Rules", amt: null, detail: "Cash rules updated on-chain", from: "Owner", to: "Treasury" }); break;
        case "paused": out.push({ ...base, type: d.paused ? "Pause" : "Resume", amt: null, detail: d.paused ? "Autopilot paused by owner" : "Autopilot resumed by owner", from: "Owner", to: "Treasury" }); break;
        default: break; // name changes etc. are not cash movements
      }
    }
  }
  return out;
}

export const unmatchedRows = (list: PaymentRow[]): ActRow[] => list.map((u) => ({ key: `u:${u.event_id}`, type: "Unmatched" as const, ts: u.ts, amt: BigInt(u.amount), detail: "No matching invoice for this payment", from: u.from_addr, to: "Treasury", hash: u.tx_hash, ledger: u.ledger ?? null }));

/** Badge CSS class suffix per type (mockup has t-payment/sweep/refill/refund/withdraw/unmatched/yield). */
export const typeClass = (t: ActType) => ({ Payment: "t-payment", Sweep: "t-sweep", Refill: "t-refill", Refund: "t-refund", Withdraw: "t-withdraw", Exit: "t-withdraw", Rules: "t-withdraw", Pause: "t-withdraw", Resume: "t-withdraw", Unmatched: "t-unmatched" } as const)[t];

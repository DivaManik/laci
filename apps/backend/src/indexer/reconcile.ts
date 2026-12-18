// Pure invoice reconciliation (spec 8.4). Status is ALWAYS recomputed from the full payment list (rule 8: chain = truth).
import type { InvoiceStatus } from "@laci/shared";

export interface PaymentLite { event_id: string; from_addr: string; amount: bigint; ts: number }
export interface InvoiceLite { amount_due: bigint; due_at: number }
export interface Reconciled {
  status: InvoiceStatus;
  paid_total: bigint;          // sum of counted (matched) payments
  paid_at: number | null;
  match: Record<string, "matched" | "late">;
  refund_proposal: { amount: bigint; to: string } | null;
}

/**
 * `payments` must be ordered by (ledger, event_id) = chain order. `refunded` = total already refunded on-chain for this invoice.
 * A payment arriving after `due_at` while the invoice is not yet fully paid is 'late' and is not counted; the invoice needs review.
 */
export function reconcileInvoice(inv: InvoiceLite, payments: PaymentLite[], now: number, refunded = 0n): Reconciled {
  let paid = 0n; let paidAt: number | null = null; let anyLate = false; let last: PaymentLite | null = null;
  const match: Reconciled["match"] = {};
  for (const p of payments) {
    if (paid < inv.amount_due && p.ts > inv.due_at) { match[p.event_id] = "late"; anyLate = true; continue; }
    match[p.event_id] = "matched"; paid += p.amount; last = p;
    if (paidAt === null && paid >= inv.amount_due) paidAt = p.ts;
  }
  let status: InvoiceStatus; let refund: Reconciled["refund_proposal"] = null;
  if (anyLate) status = "needs_review";
  else if (paid === 0n) status = now > inv.due_at ? "expired" : "pending";
  else if (paid < inv.amount_due) status = now > inv.due_at ? "needs_review" : "partial";
  else if (paid === inv.amount_due) status = "paid";
  else {
    const excess = paid - inv.amount_due;
    if (refunded >= excess) status = "paid";
    else { status = "overpaid"; refund = { amount: excess - refunded, to: last!.from_addr }; }
  }
  return { status, paid_total: paid, paid_at: paidAt, match, refund_proposal: refund };
}

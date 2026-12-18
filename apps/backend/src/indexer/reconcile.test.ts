import { describe, expect, it } from "vitest";
import { reconcileInvoice, type PaymentLite } from "./reconcile.js";

const U = 10_000_000n;
const due = 1000; // due_at
const inv = (n: bigint) => ({ amount_due: n * U, due_at: due });
const pay = (id: string, n: bigint, ts: number, from = "GPAYER"): PaymentLite => ({ event_id: id, from_addr: from, amount: n * U, ts });

describe("T-REC reconcile (spec 8.4)", () => {
  it("T-REC-01 pending: no payments, before due", () => expect(reconcileInvoice(inv(300n), [], 500).status).toBe("pending"));
  it("T-REC-02 partial: 0 < paid < due", () => { const r = reconcileInvoice(inv(300n), [pay("a", 100n, 600)], 700); expect(r.status).toBe("partial"); expect(r.paid_total).toBe(100n * U); });
  it("T-REC-03 paid: exact", () => { const r = reconcileInvoice(inv(300n), [pay("a", 300n, 600)], 700); expect(r.status).toBe("paid"); expect(r.paid_at).toBe(600); expect(r.refund_proposal).toBeNull(); });
  it("T-REC-04 overpaid + refund proposal to last payer, amount = excess", () => {
    const r = reconcileInvoice(inv(400n), [pay("a", 450n, 600, "GBIG")], 700);
    expect(r.status).toBe("overpaid"); expect(r.refund_proposal).toEqual({ amount: 50n * U, to: "GBIG" });
  });
  it("T-REC-04b refunded on-chain -> paid, no more proposal", () => {
    const r = reconcileInvoice(inv(400n), [pay("a", 450n, 600)], 700, 50n * U);
    expect(r.status).toBe("paid"); expect(r.refund_proposal).toBeNull();
  });
  it("T-REC-05 expired: nothing paid after due", () => expect(reconcileInvoice(inv(250n), [], 1001).status).toBe("expired"));
  it("T-REC-06 late payment (after due, invoice unpaid) -> needs_review, payment 'late' and not counted", () => {
    const r = reconcileInvoice(inv(250n), [pay("a", 250n, 1500)], 2000);
    expect(r.status).toBe("needs_review"); expect(r.match["a"]).toBe("late"); expect(r.paid_total).toBe(0n);
  });
  it("partial and past due -> needs_review", () => expect(reconcileInvoice(inv(300n), [pay("a", 100n, 600)], 1500).status).toBe("needs_review"));
  it("T-REC-08 two payments 600 then 200 for 800: partial -> paid", () => {
    const p1 = pay("a", 600n, 100), p2 = pay("b", 200n, 200);
    expect(reconcileInvoice(inv(800n), [p1], 300).status).toBe("partial");
    const r = reconcileInvoice(inv(800n), [p1, p2], 300);
    expect(r.status).toBe("paid"); expect(r.paid_total).toBe(800n * U); expect(r.paid_at).toBe(200);
  });
  it("recompute is replayable: same inputs -> same output", () => {
    const ps = [pay("a", 600n, 100), pay("b", 200n, 200)];
    expect(reconcileInvoice(inv(800n), ps, 300)).toEqual(reconcileInvoice(inv(800n), ps, 300));
  });
  it("a payment after the invoice is already fully paid is counted (excess -> overpaid), even if after due", () => {
    const r = reconcileInvoice(inv(100n), [pay("a", 100n, 500), pay("b", 20n, 1500)], 2000);
    expect(r.status).toBe("overpaid"); expect(r.refund_proposal!.amount).toBe(20n * U);
  });
});

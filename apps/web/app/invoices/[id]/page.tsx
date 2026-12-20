"use client";
import Link from "next/link";
import { use, useEffect } from "react";
import { api, ApiError, type InvoiceDetail } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { dateTime, expertTx, fmt, short } from "@/lib/format";
import { ownerRun, useGuard, useLaci } from "@/components/LaciProvider";
import { Ico, StatusBadge, useRise, useToast } from "@/components/ui";

interface Item { tone: "ok" | "warn" | "bad" | "idle"; title: string; when: string }
/** Timeline from what is on record: the invoice, each payment, the refund, expiry. */
export function timelineOf(i: InvoiceDetail): Item[] {
  const items: Item[] = [{ tone: "ok", title: "Invoice created", when: dateTime(i.created_at) }];
  for (const p of i.payments) items.push({ tone: "ok", title: `Payment received ${fmt(p.amount)} USDC`, when: dateTime(p.ts) });
  const diff = BigInt(i.paid_total) - BigInt(i.amount_due);
  if (i.status === "expired") items.push({ tone: "bad", title: "Invoice expired", when: dateTime(i.due_at) });
  if (i.refund) items.push(i.refund.status === "done" ? { tone: "ok", title: `Refund sent ${fmt(i.refund.amount)} USDC`, when: i.refund.tx_hash ? `Tx ${short(i.refund.tx_hash, 6, 6)}` : "" } : { tone: "warn", title: `Refund proposed ${fmt(i.refund.amount)} USDC`, when: i.payments.length ? dateTime(i.payments[i.payments.length - 1].ts) : "" });
  else if (diff > 0n && i.status === "overpaid") items.push({ tone: "warn", title: `Overpaid by ${fmt(diff)} USDC`, when: "" });
  if (i.status === "pending" || i.status === "partial") items.push({ tone: "idle", title: "Waiting for payment", when: `Due ${dateTime(i.due_at)}` });
  return items;
}

export default function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const ok = useGuard(); const a = useLaci(); const toast = useToast();
  const d = usePoll(() => api.invoice(id), 4000, [id]);
  const rise = useRise(d.data?.id);
  useEffect(() => { document.title = `Invoice #${id} · Laci`; }, [id]);
  if (!ok) return <div className="page-loading" />;
  if (d.error && !d.data) {
    const nf = d.error instanceof ApiError && (d.error.status === 404 || d.error.status === 400);
    return <div className="page"><div className="page-head rise"><h1>{nf ? "Invoice not found" : "Invoice unavailable"}</h1></div><section className="card rise"><p className="empty">{nf ? "This store has no invoice with that number." : "The invoice could not be loaded right now."}</p><p style={{ textAlign: "center" }}><Link className="btn btn-primary" href="/invoices">Back to invoices</Link></p></section></div>;
  }
  if (!d.data) return <div className="page-loading" />;
  const i = d.data; const amount = BigInt(i.amount_due), paid = BigInt(i.paid_total), diff = paid - amount;
  const pills: Record<string, React.ReactNode> = {
    overpaid: <span className="badge overpaid">Overpaid by {fmt(diff)} USDC</span>, partial: <span className="badge partial">{fmt(-diff)} USDC remaining</span>,
    paid: <span className="badge paid">Settled</span>, expired: <span className="badge expired">Expired unpaid</span>, pending: <span className="badge pending">Awaiting payment</span>,
    needs_review: <span className="badge warn">Needs review</span>,
  };
  const scale = amount > paid ? amount : paid || 1n;
  const inPct = Number(((paid < amount ? paid : amount) * 10000n) / scale) / 100, overPct = Number(((diff > 0n ? diff : 0n) * 10000n) / scale) / 100;
  const pct = amount > 0n ? Number((paid * 100n) / amount) : 0;
  const items = timelineOf(i);
  const refund = i.refund; const open = i.status === "pending" || i.status === "partial";

  async function doRefund() {
    if (!refund) return;
    const r = await a.signTx({
      title: `Refund ${fmt(refund.amount)} USDC`, approve: "Approve refund", expectAddress: a.address ?? undefined,
      rows: [["From", <>Treasury <span className="mono">{short(a.shop!.treasury_id, 6, 6)}</span></>], ["To", <span className="mono" key="t">{short(refund.to_addr, 6, 6)}</span>], ["Amount", `${fmt(refund.amount)} USDC`], ["Invoice", `#${i.id}`]],
      run: ownerRun(async () => (await api.refundXdr(i.id)).xdr),
    });
    if (!r) return;
    toast(`Refund of ${fmt(refund.amount)} USDC sent to ${short(refund.to_addr, 6, 6)}`);
    for (let n = 0; n < 6; n++) { await d.reload(); await new Promise((x) => setTimeout(x, 2000)); } // the indexer marks the refund done a few seconds after the tx
  }
  return (
    <div className="page" ref={rise}>
      <nav className="crumbs rise" aria-label="Breadcrumb"><Link href="/invoices">Invoices</Link><span aria-hidden="true">/</span><span>Invoice #{i.id}</span></nav>
      <div className="page-head rise"><h1>Invoice #{i.id}</h1><StatusBadge status={i.status} /><span className="muted">{i.description}</span></div>
      <div className="phi" style={{ marginTop: 0 }}>
        <div className="stack">
          <section className="card rise"><div className="card-head"><h2>Payment summary</h2></div>
            <div className="paybar" aria-hidden="true"><i className="p-in" style={{ width: `${inPct}%` }} />{overPct > 0 && <i className="p-over" style={{ width: `${overPct}%` }} />}</div>
            <div className="paybar-cap"><span>{fmt(paid)} of {fmt(amount)} USDC received</span><span>{pct}%</span></div>
            <div className="sum">
              <div className="line"><span>Invoiced</span><b>{fmt(amount)} USDC</b></div>
              <div className="line"><span>Paid</span><b>{fmt(paid)} USDC</b></div>
              <div className="line"><span>Difference</span>{pills[i.status]}</div>
            </div></section>
          <section className="card rise"><div className="card-head"><h2>Timeline</h2></div>
            <ol className="timeline" id="timeline">{items.map((it, n) => <li key={n} style={{ "--r": n } as React.CSSProperties}><span className={`node ${it.tone}`}><Ico name={it.tone === "warn" || it.tone === "bad" ? "bang" : it.tone === "idle" ? "dash" : "tick"} /></span><strong>{it.title}</strong><small>{it.when}</small></li>)}</ol></section>
        </div>
        {refund ? (
          <section className="card refund rise" id="refund-card" data-testid="refund-card">
            <div className="card-head"><h2>Refund</h2><span className={`badge ${refund.status === "done" ? "paid" : "warn"}`}>{refund.status === "done" ? "Refunded" : "Proposed"}</span></div>
            <dl className="kv"><dt>Recipient</dt><dd className="mono">{short(refund.to_addr, 8, 8)}</dd><dt>Amount</dt><dd>{fmt(refund.amount)} USDC</dd><dt>Reason</dt><dd>Paid {fmt(refund.amount)} over</dd></dl>
            {refund.status === "done"
              ? <div className="tx-chip"><span>Refund transaction</span>{refund.tx_hash ? <a className="mono" href={expertTx(refund.tx_hash)} target="_blank" rel="noopener noreferrer"><code>{short(refund.tx_hash, 6, 6)}</code></a> : <code>—</code>}</div>
              : <><button className="btn btn-primary btn-block" type="button" data-testid="refund-btn" onClick={doRefund}>Refund (sign with owner wallet)</button>
                <p className="fine">Laci never holds your keys. You approve this refund in your owner wallet.</p></>}
          </section>
        ) : (
          <section className="card rise"><div className="card-head"><h2>Customer payment page</h2></div>
            <p className="muted" style={{ marginBottom: "var(--f3)" }}>{open ? "Share this link with your customer. Payments are matched to this invoice automatically." : "This invoice no longer needs a payment."}</p>
            {open && <Link className="btn btn-outline btn-block" href={`/pay/${i.id}`} data-testid="open-pay">Open payment page</Link>}</section>
        )}
      </div>
    </div>
  );
}

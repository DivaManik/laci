"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { Badge } from "@/components/Badge";
import { ApiKeyGate } from "@/components/ApiKeyGate";
import { when } from "@/lib/labels";

function Invoices() {
  const inv = usePoll(api.invoices, 4000);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(""); const [desc, setDesc] = useState(""); const [due, setDue] = useState("24");
  const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState<Awaited<ReturnType<typeof api.createInvoice>> | null>(null);
  const [copied, setCopied] = useState(false);
  async function create() {
    setErr(null);
    try { setCreated(await api.createInvoice(amount, desc || undefined, Number(due) || undefined)); inv.reload(); } catch (e: any) { setErr(e?.body?.detail ?? e?.body?.error ?? e.message); }
  }
  return (
    <div>
      <div className="mb-4 flex items-center justify-between"><h1 className="text-xl font-semibold">Invoice</h1><button className="btn" data-testid="new-invoice" onClick={() => { setOpen(true); setCreated(null); }}>Buat invoice</button></div>
      {open && (
        <div className="card mb-4" data-testid="invoice-modal">
          {!created ? (<div className="grid gap-2 sm:grid-cols-3">
            <input className="input" placeholder="Jumlah USDC (mis. 300)" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="amount-input" inputMode="decimal" />
            <input className="input" placeholder="Deskripsi (opsional)" value={desc} onChange={(e) => setDesc(e.target.value)} />
            <input className="input" placeholder="Jatuh tempo (jam)" value={due} onChange={(e) => setDue(e.target.value)} />
            <div className="flex gap-2 sm:col-span-3"><button className="btn" onClick={create} data-testid="create-submit">Buat</button><button className="btn-sec" onClick={() => setOpen(false)}>Batal</button></div>
            {err && <p className="text-sm text-rose-700 sm:col-span-3" data-testid="create-error">{String(err)}</p>}
          </div>) : (
            <div className="flex flex-col items-start gap-4 sm:flex-row" data-testid="created">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={created.qr_png_data_url} alt={`QR invoice ${created.id}`} className="h-40 w-40" data-testid="qr" />
              <div className="space-y-2 text-sm">
                <p>Invoice <b>#{created.id}</b> dibuat. QR membuka halaman bayar:</p>
                <p className="mono" data-testid="pay-url">{created.pay_url}</p>
                <p>Alamat bayar unik (W-address):</p><p className="mono" data-testid="w-address">{created.w_address}</p>
                <button className="btn-sec" onClick={() => { navigator.clipboard.writeText(created.w_address); setCopied(true); }}>{copied ? "Tersalin ✓" : "Salin W-address"}</button>{" "}
                <button className="btn-sec" onClick={() => { navigator.clipboard.writeText(created.pay_url); }}>Salin link bayar</button>
              </div>
            </div>)}
        </div>)}
      <div className="card overflow-x-auto">
        {inv.error && !inv.data ? <p className="text-rose-700">{inv.error}</p> : !inv.data ? <p>Memuat…</p> : inv.data.length === 0 ? <p className="text-sm text-slate-500">Belum ada invoice.</p> : (
          <table className="w-full text-left text-sm" data-testid="invoice-table"><thead className="text-xs uppercase text-slate-500"><tr><th className="py-1">#</th><th>Jumlah</th><th>Dibayar</th><th>Status</th><th>Jatuh tempo</th><th>Deskripsi</th></tr></thead>
            <tbody>{inv.data.map((i) => (
              <tr key={i.id} className="border-t border-slate-100" data-testid="invoice-row"><td className="py-1.5"><Link className="underline" href={`/invoices/${i.id}`}>{i.id}</Link></td><td>{i.amount_due_usdc.replace(/\.?0+$/, "")}</td><td>{i.paid_total_usdc.replace(/\.?0+$/, "") || "0"}</td><td><Badge status={i.status} /></td><td className="text-xs">{when(i.due_at)}</td><td className="text-xs text-slate-600">{i.description}</td></tr>))}</tbody></table>)}
      </div>
    </div>
  );
}
export default function Page() { return <ApiKeyGate><Invoices /></ApiKeyGate>; }

"use client";
import { use } from "react";
import { formatUsdc } from "@laci/shared";
import { api } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { Badge } from "@/components/Badge";
import { ApiKeyGate } from "@/components/ApiKeyGate";
import { SignButton } from "@/components/SignButton";
import { expertTx, short, when } from "@/lib/labels";

function Detail({ id }: { id: string }) {
  const d = usePoll(() => api.invoice(id), 3000, [id]);
  const cfg = usePoll(api.config, 60_000);
  if (d.error && !d.data) return <p className="text-rose-700">{d.error}</p>;
  if (!d.data) return <p>Memuat…</p>;
  const i = d.data; const r = i.refund;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3"><h1 className="text-xl font-semibold">Invoice #{i.id}</h1><Badge status={i.status} /></div>
      <div className="card text-sm"><p>Jumlah: <b>{formatUsdc(BigInt(i.amount_due), 2)} USDC</b> · Dibayar: <b>{formatUsdc(BigInt(i.paid_total), 2)}</b> · Jatuh tempo: {when(i.due_at)}</p>
        {i.description && <p className="text-slate-600">{i.description}</p>}<p className="mono mt-2" data-testid="w-address">{i.w_address}</p></div>
      {r && (
        <div className="card" data-testid="refund-card"><h2 className="mb-1 font-semibold">Refund</h2>
          <p className="text-sm">Kelebihan <b>{formatUsdc(BigInt(r.amount), 2)} USDC</b> dikembalikan ke <span className="mono">{r.to_addr}</span> — status: <b data-testid="refund-status">{r.status}</b>{r.tx_hash && <> · <a className="underline" href={expertTx(r.tx_hash)} target="_blank" rel="noreferrer">tx</a></>}</p>
          {r.status === "proposed" && <div className="mt-2"><SignButton testId="refund-btn" label="Refund (tanda tangan dompet owner)" config={cfg.data} getXdr={async () => (await api.refundXdr(i.id)).xdr} onDone={() => d.reload()} /></div>}
        </div>)}
      <div className="card"><h2 className="mb-2 font-semibold">Pembayaran</h2>
        {i.payments.length === 0 ? <p className="text-sm text-slate-500">Belum ada pembayaran.</p> : (
          <table className="w-full text-left text-sm" data-testid="payments-table"><thead className="text-xs uppercase text-slate-500"><tr><th>Waktu</th><th>Dari</th><th>USDC</th><th>Status</th><th>Tx</th></tr></thead>
            <tbody>{i.payments.map((p) => <tr key={p.event_id} className="border-t border-slate-100"><td className="py-1 text-xs">{when(p.ts)}</td><td className="mono">{short(p.from_addr, 6)}</td><td>{formatUsdc(BigInt(p.amount), 2)}</td><td>{p.match_status}</td><td><a className="underline" href={expertTx(p.tx_hash)} target="_blank" rel="noreferrer">{short(p.tx_hash, 4)}</a></td></tr>)}</tbody></table>)}
      </div>
    </div>
  );
}
export default function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = use(params); return <ApiKeyGate><Detail id={id} /></ApiKeyGate>; }

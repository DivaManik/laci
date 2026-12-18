"use client";
import { use, useEffect, useState } from "react";
import QRCode from "qrcode";
import { formatUsdc } from "@laci/shared";
import { api } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { Badge } from "@/components/Badge";
import { buildPayXdr, sendAndWait } from "@/lib/tx";
import { connect, sign } from "@/lib/wallet";
import { expertTx } from "@/lib/labels";

function Pay({ id }: { id: string }) {
  const p = usePoll(() => api.pay(id), 3000, [id]);
  const cfg = usePoll(api.config, 60_000);
  const [qr, setQr] = useState<string>(""); const [state, setState] = useState<{ kind: "idle" | "busy" | "sent" | "error"; text?: string; hash?: string }>({ kind: "idle" });
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (p.data?.w_address) QRCode.toDataURL(p.data.w_address, { margin: 1, width: 220 }).then(setQr); }, [p.data?.w_address]);
  if (p.error && !p.data) return <p className="card text-rose-700" data-testid="not-found">Invoice tidak ditemukan.</p>;
  if (!p.data) return <p>Memuat…</p>;
  const v = p.data; const remaining = BigInt(v.amount_due) - BigInt(v.paid_total);
  const settled = v.status === "paid" || v.status === "overpaid";
  const closed = v.status === "expired" || v.status === "needs_review";

  async function payWithWallet() {
    setState({ kind: "busy", text: "Menghubungkan dompet…" });
    try {
      const from = await connect();
      setState({ kind: "busy", text: "Menyiapkan transaksi…" });
      const xdr = await buildPayXdr(from, v.w_address, remaining, v.usdc_sac);
      setState({ kind: "busy", text: "Menunggu tanda tangan di dompet…" });
      const signed = await sign(xdr, from);
      setState({ kind: "busy", text: "Mengirim ke jaringan…" });
      const hash = await sendAndWait(signed);
      setState({ kind: "sent", hash, text: "Terkirim, menunggu konfirmasi indexer…" });
    } catch (e: any) { setState({ kind: "error", text: e?.message ?? String(e) }); }
  }
  async function payDemo() {
    setState({ kind: "busy", text: "🧪 Demo: dibayar dari skrip…" });
    try { const r = await api.demoPay(id); setState({ kind: "sent", hash: r.hash, text: "Terkirim (🧪 skrip demo), menunggu konfirmasi indexer…" }); } catch (e: any) { setState({ kind: "error", text: e?.body?.error ?? e.message }); }
  }
  return (
    <div className="mx-auto max-w-md space-y-4">
      <div className="card text-center">
        <p className="text-sm text-slate-500">{v.merchant_name}</p>
        <p className="my-1 text-3xl font-bold" data-testid="amount">{formatUsdc(BigInt(v.amount_due), 2)} <span className="text-base font-medium">USDC</span></p>
        <p className="text-xs text-slate-500">Invoice #{v.id}</p>
        <div className="mt-2" aria-live="polite"><Badge status={v.status} /></div>
        {BigInt(v.paid_total) > 0n && <p className="mt-1 text-xs text-slate-600">Sudah dibayar {formatUsdc(BigInt(v.paid_total), 2)} USDC</p>}
      </div>
      {settled ? <div className="card border-emerald-300 bg-emerald-50 text-center text-emerald-900" data-testid="paid-banner">✅ Pembayaran diterima. Terima kasih!</div>
        : closed ? <div className="card text-center text-slate-700" data-testid="closed-banner">Invoice ini {v.status === "expired" ? "sudah kedaluwarsa" : "perlu ditinjau merchant"}. Hubungi merchant.</div>
        : (<div className="card space-y-3">
          <button className="btn w-full py-3 text-base" disabled={state.kind === "busy"} onClick={payWithWallet} data-testid="pay-wallet">Bayar {formatUsdc(remaining, 2)} USDC dengan dompet</button>
          {cfg.data?.demo_pay_enabled && <button className="btn-sec w-full" disabled={state.kind === "busy"} onClick={payDemo} data-testid="pay-demo">🧪 Bayar via skrip demo (bukan dompet)</button>}
          {state.text && <p className={`text-sm ${state.kind === "error" ? "text-rose-700" : "text-slate-700"}`} data-testid="pay-state">{state.text}{state.hash && <> · <a className="underline" href={expertTx(state.hash)} target="_blank" rel="noreferrer">tx</a></>}</p>}
        </div>)}
      {!settled && !closed && (
        <details className="card text-sm" open>
          <summary className="cursor-pointer font-medium">Bayar manual dari dompet apa pun</summary>
          <p className="mt-2 text-slate-600">Kirim <b>{formatUsdc(remaining, 2)} USDC</b> (aset <code>USDC</code> testnet) ke alamat unik invoice ini. Alamat ini mengenali invoice otomatis — tidak perlu memo.</p>
          {qr && /* eslint-disable-next-line @next/next/no-img-element */ <img src={qr} alt="QR alamat bayar" className="mx-auto my-2 h-44 w-44" data-testid="w-qr" />}
          <p className="mono rounded bg-slate-50 p-2" data-testid="w-address">{v.w_address}</p>
          <button className="btn-sec mt-2 w-full" onClick={() => { navigator.clipboard.writeText(v.w_address); setCopied(true); }}>{copied ? "Tersalin ✓" : "Salin alamat"}</button>
          <p className="mt-2 text-xs text-slate-500">Catatan: tidak semua dompet sudah mendukung alamat W (CAP-84). Jika dompet menolak, gunakan tombol di atas atau hubungi merchant.</p>
        </details>)}
    </div>
  );
}
export default function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = use(params); return <Pay id={id} />; }

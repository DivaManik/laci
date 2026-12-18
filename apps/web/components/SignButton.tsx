"use client";
import { useState } from "react";
import { api, type Config } from "@/lib/api";
import { connect, sign } from "@/lib/wallet";
import { expertTx } from "@/lib/labels";

/** Owner action: backend returns UNSIGNED xdr -> owner wallet signs -> backend submits. Backend never holds the owner key. */
export function SignButton({ label, getXdr, config, onDone, className = "btn", testId }: { label: string; getXdr: () => Promise<string>; config: Config | null; onDone?: (hash: string) => void; className?: string; testId?: string }) {
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string; hash?: string } | null>(null);
  async function run() {
    setBusy(true); setMsg(null);
    try {
      const xdr = await getXdr();
      const addr = await connect();
      if (config && addr !== config.owner) throw new Error(`Dompet terhubung ${addr.slice(0, 6)}… bukan owner treasury (${config.owner.slice(0, 6)}…). Hubungkan akun owner.`);
      const signed = await sign(xdr, addr);
      const { hash } = await api.submit(signed);
      setMsg({ ok: true, text: "Terkirim & terkonfirmasi", hash }); onDone?.(hash);
    } catch (e: any) { setMsg({ ok: false, text: e?.body?.detail ?? e?.message ?? String(e) }); } finally { setBusy(false); }
  }
  return (
    <span className="inline-flex flex-col gap-1">
      <button className={className} disabled={busy} onClick={run} data-testid={testId}>{busy ? "Menunggu dompet…" : label}</button>
      {msg && <span className={`text-xs ${msg.ok ? "text-emerald-700" : "text-rose-700"}`} data-testid="sign-result">{msg.text}{msg.hash && <> · <a className="underline" href={expertTx(msg.hash)} target="_blank" rel="noreferrer">tx</a></>}</span>}
    </span>
  );
}

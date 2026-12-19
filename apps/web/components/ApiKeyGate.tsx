"use client";
import { useEffect, useState } from "react";
import { checkKey, getKey, setKey } from "@/lib/api";

/** Demo auth (spec 8.6): merchant pages need the MERCHANT_API_KEY. Stored only in this browser, and only after the backend accepted it. */
export function ApiKeyGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false); const [val, setVal] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const saved = getKey();
    if (!saved) return;
    let alive = true;
    checkKey(saved).then((r) => {
      if (!alive) return;
      if (r === "ok") setReady(true);
      else if (r === "invalid") { window.localStorage.removeItem("laci_api_key"); setErr("API key tersimpan tidak valid lagi (ditolak backend). Masukkan key yang benar."); }
      else setReady(true); // backend unreachable: let the page show its own error instead of locking the owner out
    });
    return () => { alive = false; };
  }, []);
  async function save() {
    const k = val.trim(); setErr(null);
    if (!k) { setErr("API key kosong. Isi MERCHANT_API_KEY dari .env backend."); return; }
    setBusy(true);
    const r = await checkKey(k);
    setBusy(false);
    if (r === "ok") { setKey(k); setReady(true); }
    else if (r === "invalid") setErr("API key salah (ditolak backend). Periksa MERCHANT_API_KEY di .env backend. Key tidak disimpan.");
    else setErr("Backend tidak dapat dihubungi. Pastikan backend berjalan, lalu coba lagi.");
  }
  if (ready) return <>{children}</>;
  return (
    <div className="card mx-auto max-w-md" data-testid="apikey-gate">
      <h2 className="mb-2 text-lg font-semibold">Masuk merchant (demo auth)</h2>
      <p className="mb-3 text-sm text-slate-600">Masukkan <code>MERCHANT_API_KEY</code> dari <code>.env</code> backend. Disimpan hanya di browser ini, dan hanya jika backend menerimanya. (Demo auth; SEP-10 = P2.)</p>
      <input className="input mb-3" placeholder="API key" value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(); }} data-testid="apikey-input" />
      {err && <p className="mb-3 text-sm text-rose-700" role="alert" data-testid="apikey-error">{err}</p>}
      <button className="btn" onClick={save} disabled={busy} data-testid="apikey-save">{busy ? "Memeriksa…" : "Simpan"}</button>
    </div>
  );
}

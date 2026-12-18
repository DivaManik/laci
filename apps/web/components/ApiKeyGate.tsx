"use client";
import { useEffect, useState } from "react";
import { getKey, setKey } from "@/lib/api";

/** Demo auth (spec 8.6): merchant pages need the MERCHANT_API_KEY. Stored only in this browser. */
export function ApiKeyGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false); const [val, setVal] = useState("");
  useEffect(() => { setReady(!!getKey()); }, []);
  if (ready) return <>{children}</>;
  return (
    <div className="card mx-auto max-w-md" data-testid="apikey-gate">
      <h2 className="mb-2 text-lg font-semibold">Masuk merchant (demo auth)</h2>
      <p className="mb-3 text-sm text-slate-600">Masukkan <code>MERCHANT_API_KEY</code> dari <code>.env</code> backend. Disimpan hanya di browser ini. (Demo auth; SEP-10 = P2.)</p>
      <input className="input mb-3" placeholder="API key" value={val} onChange={(e) => setVal(e.target.value)} data-testid="apikey-input" />
      <button className="btn" onClick={() => { setKey(val.trim()); setReady(true); }} data-testid="apikey-save">Simpan</button>
    </div>
  );
}

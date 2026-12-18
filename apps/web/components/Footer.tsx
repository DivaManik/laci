"use client";
import { api } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { expertContract, short } from "@/lib/labels";

/** Spec 9.1: footer on every page = "Testnet only", contract IDs, mock/fallback labels. */
export function Footer() {
  const { data: c } = usePoll(api.config, 60_000);
  return (
    <footer data-testid="footer" className="mt-10 border-t border-slate-200 bg-white px-4 py-4 text-xs text-slate-600">
      <p><b>TESTNET ONLY</b> — Stellar testnet, tidak ada uang sungguhan. Autopilot keputusan = angka deterministik, tanpa AI.</p>
      {c ? (
        <p className="mt-1">
          Treasury <a className="underline" href={expertContract(c.treasury_id)} target="_blank" rel="noreferrer">{short(c.treasury_id, 8)}</a>{" · "}
          Vault DeFindex <a className="underline" href={expertContract(c.vault)} target="_blank" rel="noreferrer">{short(c.vault, 8)}</a>{" · "}
          USDC SAC <a className="underline" href={expertContract(c.usdc_sac)} target="_blank" rel="noreferrer">{short(c.usdc_sac, 8)}</a>
        </p>
      ) : <p className="mt-1">Memuat contract ID…</p>}
      <p className="mt-1" data-testid="mock-label">
        Mock/fallback: {c ? (c.mocks.length ? c.mocks.join(", ") : "tidak ada mock") : "…"}
        {c?.demo_pay_enabled ? " · 🧪 tombol “Bayar via skrip demo” aktif (fallback gate G5: dompet belum terverifikasi untuk W-address; bukan dompet)." : ""}
      </p>
    </footer>
  );
}

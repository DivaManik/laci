"use client";
import { useEffect, useState } from "react";
import { formatUsdc, parseUsdc, presetParams, type PresetName } from "@laci/shared";
import { api } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { ApiKeyGate } from "@/components/ApiKeyGate";
import { SignButton } from "@/components/SignButton";

const PRESETS: { id: PresetName | "custom"; label: string; hint: string }[] = [
  { id: "conservative", label: "Konservatif", hint: "target 2W · refill <1W · sweep >3W" },
  { id: "balanced", label: "Seimbang", hint: "target 1W · refill <0,5W · sweep >1,5W" },
  { id: "aggressive", label: "Agresif", hint: "target 0,5W · refill <0,25W · sweep >0,75W" },
  { id: "custom", label: "Custom", hint: "isi 5 angka sendiri" },
];
const f2 = (v: bigint) => formatUsdc(v, 2);

function Settings() {
  const t = usePoll(api.treasury, 5000); const cfg = usePoll(api.config, 60_000);
  const [weekly, setWeekly] = useState("500"); const [preset, setPreset] = useState<PresetName | "custom">("balanced");
  const [custom, setCustom] = useState({ target_op: "500", refill_below: "250", sweep_above: "750", min_action: "10", max_in_vault: "0" });
  const [wTo, setWTo] = useState(""); const [wAmt, setWAmt] = useState("");
  useEffect(() => { if (t.data) { setWeekly(t.data.weekly_outflow); if (["conservative", "balanced", "aggressive", "custom"].includes(t.data.preset)) setPreset(t.data.preset as PresetName); } }, [!!t.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (cfg.data && !wTo) setWTo(cfg.data.owner); }, [cfg.data, wTo]);

  let preview: Record<string, string> | null = null; let err: string | null = null;
  try {
    if (preset === "custom") preview = custom; else { const p = presetParams(preset, parseUsdc(weekly)); preview = { target_op: f2(p.target_op), refill_below: f2(p.refill_below), sweep_above: f2(p.sweep_above), min_action: f2(p.min_action), max_in_vault: "0" }; }
  } catch (e: any) { err = "Pengeluaran mingguan tidak valid"; }

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Pengaturan kas</h1>
      <div className="card space-y-3">
        <h2 className="font-semibold">Aturan kas (5 angka)</h2>
        <label className="block text-sm">Perkiraan pengeluaran mingguan W (USDC)
          <input className="input mt-1 max-w-xs" value={weekly} onChange={(e) => setWeekly(e.target.value)} data-testid="weekly-input" inputMode="decimal" /></label>
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup">
          {PRESETS.map((p) => (
            <label key={p.id} className={`cursor-pointer rounded-lg border p-3 text-sm ${preset === p.id ? "border-slate-900 bg-slate-50" : "border-slate-200"}`}>
              <input type="radio" name="preset" className="mr-2" checked={preset === p.id} onChange={() => setPreset(p.id)} data-testid={`preset-${p.id}`} /><b>{p.label}</b><br /><span className="text-xs text-slate-500">{p.hint}</span></label>))}
        </div>
        {preset === "custom" && <div className="grid gap-2 sm:grid-cols-5">{Object.keys(custom).map((k) => <label key={k} className="text-xs">{k}<input className="input mt-1" value={(custom as any)[k]} onChange={(e) => setCustom({ ...custom, [k]: e.target.value })} /></label>)}</div>}
        {err ? <p className="text-sm text-rose-700">{err}</p> : preview && (
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5" data-testid="preview">
            {([["target_op", "Target operasional"], ["refill_below", "Refill bila <"], ["sweep_above", "Sweep bila >"], ["min_action", "Aksi minimum"], ["max_in_vault", "Maks di vault (0=bebas)"]] as const).map(([k, l]) => <div key={k} className="rounded bg-slate-50 p-2"><dt className="text-xs text-slate-500">{l}</dt><dd className="font-semibold" data-testid={`pv-${k}`}>{preview![k]}</dd></div>)}
          </dl>)}
        <SignButton testId="save-params" label="Simpan (tanda tangan dompet owner)" config={cfg.data} onDone={() => t.reload()}
          getXdr={async () => (await api.paramsXdr(preset === "custom" ? { preset, custom } : { preset, weekly_outflow: weekly })).xdr} />
        {t.data && <p className="text-xs text-slate-600" data-testid="onchain-params">On-chain sekarang: target {f2(BigInt(t.data.config.params.target_op))} · refill &lt; {f2(BigInt(t.data.config.params.refill_below))} · sweep &gt; {f2(BigInt(t.data.config.params.sweep_above))} · min {f2(BigInt(t.data.config.params.min_action))}</p>}
      </div>
      <div className="card space-y-2">
        <h2 className="font-semibold">Jeda autopilot</h2>
        <p className="text-sm text-slate-600">Saat dijeda, keeper tidak melakukan sweep/refill. Owner tetap bisa menarik dana.</p>
        <p className="text-sm">Status: <b data-testid="paused-state">{t.data ? (t.data.config.paused ? "DIJEDA" : "Aktif") : "…"}</b></p>
        {t.data && <SignButton testId="toggle-pause" label={t.data.config.paused ? "Lanjutkan autopilot" : "Jeda autopilot"} config={cfg.data} onDone={() => t.reload()} getXdr={async () => (await api.pauseXdr(!t.data!.config.paused)).xdr} />}
      </div>
      <div className="card space-y-2">
        <h2 className="font-semibold">Tarik dana</h2>
        <p className="text-sm text-slate-600">Jika saldo operasional kurang, kekurangan otomatis ditarik dari vault dalam transaksi yang sama.</p>
        <input className="input" placeholder="Alamat tujuan (G… / C…)" value={wTo} onChange={(e) => setWTo(e.target.value)} data-testid="withdraw-to" />
        <input className="input max-w-xs" placeholder="Jumlah USDC" value={wAmt} onChange={(e) => setWAmt(e.target.value)} data-testid="withdraw-amount" inputMode="decimal" />
        <SignButton testId="withdraw-btn" label="Tarik (tanda tangan dompet owner)" config={cfg.data} onDone={() => t.reload()} getXdr={async () => (await api.withdrawXdr(wTo, wAmt)).xdr} />
      </div>
    </div>
  );
}
export default function Page() { return <ApiKeyGate><Settings /></ApiKeyGate>; }

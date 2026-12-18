"use client";
import { formatUsdc } from "@laci/shared";
import { api } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { opSeries } from "@/lib/series";
import { ApiKeyGate } from "@/components/ApiKeyGate";
import { ActivityTable } from "@/components/ActivityTable";
import { Chart } from "@/components/Chart";

const f = (s: string) => formatUsdc(BigInt(s), 2);

function Dashboard() {
  const t = usePoll(api.treasury, 5000);
  const a = usePoll(() => api.activity(200), 5000);
  const h = usePoll(api.health, 10000);
  if (t.error && !t.data) return <p className="text-rose-700" data-testid="error">Gagal memuat treasury: {t.error}</p>;
  if (!t.data) return <p>Memuat…</p>;
  const { balances: b, config, preview } = t.data;
  const next = preview[0] === "None" ? "Tidak ada aksi — saldo dalam rentang aman." : preview[0] === "Sweep" ? `Keeper akan menyimpan ${f(preview[1]!)} USDC ke vault.` : `Keeper akan menarik ${f(preview[1]!)} USDC dari vault.`;
  const series = opSeries(a.data?.items ?? []);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="card"><p className="text-xs text-slate-500">Saldo operasional</p><p className="text-xl font-semibold" data-testid="bal-op">{f(b.op)}</p><p className="text-xs">USDC</p></div>
        <div className="card"><p className="text-xs text-slate-500">Di vault (nilai)</p><p className="text-xl font-semibold" data-testid="bal-vault">{f(b.vault_value)}</p><p className="text-xs">USDC · DeFindex/Blend</p></div>
        <div className="card"><p className="text-xs text-slate-500">Total</p><p className="text-xl font-semibold" data-testid="bal-total">{f(b.total)}</p><p className="text-xs">USDC</p></div>
        <div className="card"><p className="text-xs text-slate-500">Aksi berikutnya</p><p className="text-sm font-medium" data-testid="next-action">{config.paused ? "Autopilot DIJEDA oleh owner." : next}</p></div>
      </div>
      <div className="card">
        <div className="mb-2 flex flex-wrap items-center gap-x-4 text-xs text-slate-600">
          <span>Batas: refill &lt; {f(config.params.refill_below)} · target {f(config.params.target_op)} · sweep &gt; {f(config.params.sweep_above)}</span>
          <span data-testid="health">Keeper: {h.data?.keeper_state ?? "…"} · lag indexer: {h.data?.lag_ledgers ?? "…"} ledger</span>
        </div>
        <Chart points={series} params={config.params} />
      </div>
      <div className="card"><h2 className="mb-2 font-semibold">Aktivitas terakhir</h2><ActivityTable items={(a.data?.items ?? []).slice(0, 10)} /></div>
      {a.data && a.data.unmatched.length > 0 && (
        <div className="card" data-testid="unmatched"><h2 className="mb-2 font-semibold">Tidak dikenal ({a.data.unmatched.length})</h2>
          <p className="mb-2 text-xs text-slate-600">USDC yang masuk ke treasury tanpa ID invoice yang valid. Dana tetap aman di treasury; owner bisa menariknya.</p>
          <ul className="space-y-1 text-sm">{a.data.unmatched.map((p) => <li key={p.event_id}>{f(p.amount)} USDC dari <span className="mono">{p.from_addr.slice(0, 8)}…</span></li>)}</ul></div>
      )}
    </div>
  );
}
export default function Page() { return <ApiKeyGate><Dashboard /></ApiKeyGate>; }

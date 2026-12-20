"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, type TreasuryView } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { activityRows, typeClass, unmatchedRows, type ActRow } from "@/lib/activity";
import { apyShort, dayPoints, yieldDays } from "@/lib/chart";
import { clamp, dateLabel, fmt, fmtInt, short } from "@/lib/format";
import { useGuard, useLaci } from "@/components/LaciProvider";
import { CountUp, Ico, useInk, useRise } from "@/components/ui";
import { BalanceChart } from "@/components/charts";
import { TxDrawer, YieldPanel } from "@/components/DashboardParts";

const PRESET_LABEL: Record<string, string> = { conservative: "Conservative", balanced: "Balanced", aggressive: "Aggressive", custom: "Custom" };

/** The "Next action" sentence, from the live balances and the keeper's own preview. */
export function nextActionText(t: TreasuryView, empty: boolean): string {
  const { op, vault_value } = t.balances; const p = t.config.params;
  if (t.config.paused) return "Autopilot is paused. No sweeps or refills run until you resume it in Settings.";
  if (empty) return "Your treasury is empty. Create an invoice and share its pay link to receive your first payment.";
  const [kind, amt] = t.preview;
  if (kind === "Sweep") return `Sweep due: operating balance is above the ${fmt(p.sweep_above, 0)} USDC threshold. The keeper moves ${fmt(amt ?? "0")} USDC to the vault on its next check.`;
  if (kind === "Refill") return `Refill due: operating balance is below ${fmt(p.refill_below, 0)} USDC. The keeper pulls ${fmt(amt ?? "0")} USDC from the vault.`;
  if (BigInt(op) < BigInt(p.refill_below)) return BigInt(vault_value) > 0n ? `Operating balance is below ${fmt(p.refill_below, 0)} USDC. The keeper pulls from the vault on its next check.` : `Operating balance is below ${fmt(p.refill_below, 0)} USDC and the vault is empty, so there is nothing to refill.`;
  return `No sweep needed yet: operating balance is below the ${fmt(p.sweep_above, 0)} USDC threshold`;
}
const ago = (s: number) => (s < 60 ? `${Math.max(0, s)}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`);

export default function DashboardPage() {
  const ok = useGuard(); const a = useLaci();
  const t = usePoll(api.treasury, 5000), act = usePoll(() => api.activity(200), 5000), h = usePoll(api.health, 5000), y = usePoll(api.yield, 15000);
  const [range, setRange] = useState<7 | 30>(7);
  const [drawer, setDrawer] = useState<ActRow | null>(null); const [yieldOpen, setYieldOpen] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { const i = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000); return () => clearInterval(i); }, []);
  useEffect(() => { document.title = "Dashboard · Laci"; }, []);
  const rows = useMemo(() => activityRows(act.data?.items ?? []), [act.data]);
  const um = useMemo(() => unmatchedRows(act.data?.unmatched ?? []), [act.data]);
  const seg = useInk('[aria-selected="true"]', range);
  const rise = useRise(!!t.data);
  if (!ok) return <div className="page-loading" />;
  if (t.error && !t.data) return <div className="page"><section className="card rise"><p className="empty" role="alert" data-testid="error">The treasury could not be loaded right now. Check your connection and try again.</p></section></div>;
  if (!t.data) return <div className="page-loading" />;
  const T = t.data; const p = T.config.params; const b = T.balances;
  const name = T.name ?? a.shop?.name ?? "Your";
  const yd = y.data ? yieldDays(y.data.series, b.vault_value, y.data.put_in, now) : [];
  const hasYield = !!y.data && (BigInt(y.data.put_in) > 0n || BigInt(b.vault_value) > 0n) && yd.length > 0;
  const earned = hasYield && y.data!.earned !== null ? (BigInt(y.data!.earned) < 0n ? 0n : BigInt(y.data!.earned)) : 0n;
  const apy = y.data?.apy_estimate?.apy_percent ?? null;
  const empty = BigInt(b.op) === 0n && BigInt(b.vault_value) === 0n && !rows.length;
  const pts = dayPoints(range, y.data?.series ?? [], { op: b.op, vault: b.vault_value }, now);
  const op = BigInt(b.op), lo = BigInt(p.refill_below), hi = BigInt(p.sweep_above);
  const pct = hi > lo ? clamp(Number(((op - lo) * 10000n) / (hi - lo)) / 100, 0, 100) : 0;
  const last = h.data?.last_keeper_run;
  const lag = h.data?.lag_ledgers ?? 0;
  const keeperText = T.config.paused ? "Paused by owner" : h.data?.keeper_state === "degraded" ? "Keeper needs attention" : h.data?.keeper_state === "disabled" ? "Keeper is off" : lag <= 1 ? `In sync, ${lag} ledger lag` : `${lag} ledgers behind`;
  const paused = T.config.paused;
  return (
    <div className="page" ref={rise}>
      <div className="page-head rise"><h1 data-testid="page-title">{name} cash</h1>
        <span className={`badge ${paused ? "warn" : "ok"}`}><span className="dot" />{paused ? "Autopilot paused" : "Autopilot on"}</span><span className="spacer" /></div>
      <div className="grid-3">
        <article className="card stat stat-op rise"><h2 className="label">Operating balance</h2><p className="money"><CountUp value={b.op} testId="bal-op" /><span className="unit">USDC</span></p><p className="sub">Refill below {fmt(p.refill_below, 0)} USDC · Target {fmt(p.target_op, 0)} USDC</p></article>
        <article className="card stat stat-vault rise" onClick={hasYield ? () => setYieldOpen(true) : undefined}><h2 className="label">Vault balance (Blend)</h2><p className="money"><CountUp value={b.vault_value} dur={1220} testId="bal-vault" /><span className="unit">USDC</span></p>
          {hasYield
            ? <div className="yield-row"><span className="yield-chip"><Ico name="upSm" />+{fmt(earned)} USDC</span>{apy && <span className="apy-chip">{apyShort(apy)}% APY</span>}<button className="yield-more" type="button" aria-label="Vault yield details" onClick={(e) => { e.stopPropagation(); setYieldOpen(true); }}><Ico name="trend" /></button></div>
            : <div className="yield-row"><span className="yield-chip is-empty">No yield yet</span></div>}</article>
        <article className="card stat golden rise"><h2 className="label">Total cash</h2><p className="money"><CountUp value={b.total} dur={1340} testId="bal-total" /><span className="unit">USDC</span></p><p className="sub">Operating + vault</p></article>
      </div>
      <div className="phi">
        <section className="card rise">
          <div className="card-head"><h2>Operating vs vault balance, last <span id="range-label">{range} days</span></h2>
            <div className="seg" role="tablist" aria-label="Chart range" ref={seg}>{([7, 30] as const).map((r) => <button key={r} type="button" role="tab" aria-selected={range === r} onClick={() => setRange(r)}>{r}D</button>)}<span className="seg-ink" /></div></div>
          <BalanceChart key={range} days={pts} year={new Date(now * 1000).getFullYear()} />
        </section>
        <div className="stack">
          <article className={`card note rise ${paused ? "paused" : ""}`} id="next-action">
            <div className="note-top"><span className="ico"><Ico name={paused ? "pause" : "info"} /></span><div><h2>Next action</h2><p data-testid="next-action">{nextActionText(T, empty)}</p></div></div>
            <div className="meter"><div className="meter-track"><i className="meter-fill" style={{ "--w": `${pct}%` } as React.CSSProperties} /><span className="meter-dot" style={{ "--w": `${pct}%` } as React.CSSProperties} /></div>
              <div className="meter-legend"><span>Refill {fmt(p.refill_below, 0)}</span><b>{op > hi ? "Above the sweep limit" : `${fmt(hi - op)} USDC until sweep`}</b><span>Sweep {fmt(p.sweep_above, 0)}</span></div></div>
          </article>
          <article className="card keeper rise" data-testid="health">
            <div className="card-head"><h2>Keeper health</h2><span className="chip">Preset: {PRESET_LABEL[T.preset] ?? T.preset}</span></div>
            <span className="state"><span className={`live-dot ${paused ? "off" : ""}`} />{keeperText}</span>
            <div className="keeper-meta"><span>Ledger <b className="ticker" id="ledger">{h.data ? `#${fmtInt(h.data.last_indexed_ledger)}` : "—"}</b></span><span>Checked <b id="checked">{last ? ago(now - last.ts) : "—"}</b> ago</span></div>
          </article>
        </div>
      </div>
      <section className="card table-card rise" style={{ marginTop: "var(--f3)" }}>
        <div className="card-head" style={{ padding: "var(--f2) 12px 0" }}><h2>Recent activity</h2></div>
        <table className="table act stagger" data-testid="activity-table"><thead><tr><th>Type</th><th>Date</th><th className="r">Amount</th><th>Reason</th><th /></tr></thead>
          <tbody>
            {hasYield && <tr className="clickable" tabIndex={0} style={{ "--r": 0 } as React.CSSProperties} onClick={() => setYieldOpen(true)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setYieldOpen(true); } }}>
              <td className="c-type"><span className="badge t-yield">Yield</span></td><td className="c-date">{dateLabel(now)}</td><td className="c-amt r pos"><span className="num">+{fmt(earned)} USDC</span></td><td className="c-detail">Vault yield, since the first deposit</td><td className="c-link r"><button className="link-btn" type="button">View</button></td></tr>}
            {rows.slice(0, 10).map((r, i) => (
              <tr key={r.key} className="clickable" tabIndex={0} data-testid="activity-row" style={{ "--r": i + (hasYield ? 1 : 0) } as React.CSSProperties} onClick={() => setDrawer(r)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setDrawer(r); } }}>
                <td className="c-type"><span className={`badge ${typeClass(r.type)}`}>{r.type}</span></td>
                <td className="c-date">{dateLabel(r.ts)}</td>
                <td className={`c-amt r ${r.amt !== null && r.amt > 0n ? "pos" : r.type === "Withdraw" || r.type === "Refund" ? "neg" : ""}`}><span className="num">{r.amt === null ? "—" : `${r.amt > 0n ? "+" : "−"}${fmt(r.amt < 0n ? -r.amt : r.amt)} USDC`}</span></td>
                <td className="c-detail" data-testid="reason">{r.detail}</td>
                <td className="c-link r"><button className="link-btn" type="button">View tx</button></td></tr>))}
            {!rows.length && !hasYield && <tr><td colSpan={5} className="empty">No activity yet. Payments, sweeps and refunds will appear here. <Link href="/invoices">Create your first invoice</Link></td></tr>}
          </tbody></table>
      </section>
      {um.length > 0 && (
        <section className="card unmatched rise" id="unmatched" data-testid="unmatched">
          <div className="card-head"><h2>Unmatched payments <span className="um-count">{um.length}</span></h2><Link className="btn btn-outline btn-sm" href="/settings">Withdraw</Link></div>
          <p className="muted um-note">{fmt(um.reduce((s, u) => s + (u.amt ?? 0n), 0n))} USDC arrived without a matching invoice. It is safe in your treasury.</p>
          <ul className="um-list">{um.map((u) => (
            <li key={u.key} className="um-row" tabIndex={0} onClick={() => setDrawer(u)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setDrawer(u); } }}>
              <span className="badge t-unmatched">Unmatched</span><b className="um-amt">+{fmt(u.amt ?? 0n)} USDC</b>
              <span className="um-from">from <span className="mono">{short(u.from)}</span></span><span className="um-date">{dateLabel(u.ts).replace(/, \d{4}$/, "")}</span>
              <button className="link-btn" type="button">View tx</button></li>))}</ul>
        </section>)}
      <TxDrawer row={drawer} onClose={() => setDrawer(null)} />
      <YieldPanel open={yieldOpen} onClose={() => setYieldOpen(false)} y={y.data} days={yd} apy={apy} vaultNow={b.vault_value} year={new Date(now * 1000).getFullYear()} />
    </div>
  );
}

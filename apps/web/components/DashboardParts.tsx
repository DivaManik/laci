"use client";
import { useState } from "react";
import type { ActRow } from "@/lib/activity";
import { typeClass } from "@/lib/activity";
import { apyShort, earnedOf, weekEarned, type YieldDay } from "@/lib/chart";
import type { YieldPoolView, YieldView } from "@/lib/api";
import { dateLabel, dayLabel, timeLabel, expertContract, expertTx, fmt, fmtInt, short } from "@/lib/format";
import { CloseBtn, CopyButton, Ico, Layer, useInk } from "./ui";
import { YieldChart } from "./charts";

/** Transaction details drawer (activity row or unmatched payment). */
export function TxDrawer({ row, onClose }: { row: ActRow | null; onClose: () => void }) {
  const [last, setLast] = useState<ActRow | null>(null);
  if (row && row !== last) setLast(row);
  const a = row ?? last;
  return (
    <Layer open={!!row} kind="drawer" label={a ? `${a.type} details` : "Details"} onDismiss={onClose}>
      {a && <>
        <div className="drawer-head"><div><span className={`badge ${typeClass(a.type)}`}>{a.type}</span>
          {a.amt !== null && <p className={`drawer-amt ${a.amt < 0n ? "" : "pos"}`}>{a.amt < 0n ? "−" : "+"}{fmt(a.amt < 0n ? -a.amt : a.amt)} USDC</p>}
          <p className="muted">{a.detail}</p></div><CloseBtn onClick={onClose} /></div>
        <div className="drawer-status"><span className="live-dot" />Confirmed on Stellar testnet</div>
        <dl className="kv">
          <dt>Date</dt><dd>{dateLabel(a.ts)}, {timeLabel(a.ts)}</dd>
          {a.ledger !== null && <><dt>Ledger</dt><dd>#{fmtInt(a.ledger)}</dd></>}
          <dt>From</dt><dd className="mono">{a.from.startsWith("G") || a.from.startsWith("C") ? short(a.from, 6, 6) : a.from}</dd>
          <dt>To</dt><dd className="mono">{a.to.startsWith("G") || a.to.startsWith("C") ? short(a.to, 6, 6) : a.to}</dd>
          {a.hash && <><dt>Transaction</dt><dd><span className="mono">{short(a.hash, 8, 8)}</span><CopyButton className="icon-btn" aria="Copy transaction hash" text={a.hash} /></dd></>}
        </dl>
        {a.reason && <div className="reason"><h3>Why the keeper did this</h3><p>{a.reason}</p></div>}
        {a.hash && <a className="btn btn-outline btn-block" href={expertTx(a.hash)} target="_blank" rel="noopener noreferrer" data-testid="tx-link">Open in Stellar Expert</a>}
      </>}
    </Layer>
  );
}

/** Vault yield details drawer. */
export function YieldPanel({ open, onClose, y, days, apy, vaultNow, pool, year }: { open: boolean; onClose: () => void; y: YieldView | null; days: YieldDay[]; apy: string | null; vaultNow: string; pool?: YieldPoolView | null; year: number }) {
  const [mode, setMode] = useState<"earned" | "value">("earned");
  const seg = useInk('[aria-selected="true"]', `${mode}${open}`);
  if (!y || !days.length) return <Layer open={false} kind="drawer" label="Vault yield" onDismiss={onClose}>{null}</Layer>;
  const earned = earnedOf(days[days.length - 1]);
  return (
    <Layer open={open} kind="drawer" label="Vault yield" onDismiss={onClose}>
      <div className="drawer-head"><div><span className="badge t-yield">Yield</span><p className="drawer-amt pos">+{fmt(earned)} USDC</p></div><CloseBtn onClick={onClose} /></div>
      <div className="yield-tiles yield-panel">
        <div><span>Vault value</span><b>{fmt(vaultNow)}</b></div>
        <div><span>Put in</span><b>{fmt(BigInt(y.put_in) < 0n ? "0" : y.put_in)}</b></div>
        {apy || !pool?.pool ? <div><span>APY</span><b>{apy ? `${apyShort(apy)}%` : "—"}</b></div>
          : <div data-testid="pool-rate-tile"><span>Blend pool rate</span><b>{pool.pool.lender_apr_percent}%</b></div>}
      </div>
      {pool?.shop && <div className="yield-tiles yield-panel two" data-testid="vault-split">
        <div><span>Idle</span><b>{fmt(pool.shop.idle)}</b></div>
        <div><span>In Blend</span><b>{fmt(pool.shop.in_blend)}</b></div>
      </div>}
      <div className="yield-chart-head"><h3>Growth</h3>
        <div className="seg" role="tablist" aria-label="Chart view" ref={seg}>
          {(["earned", "value"] as const).map((m) => <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}>{m === "earned" ? "Earned" : "Value"}</button>)}<span className="seg-ink" /></div></div>
      <YieldChart days={days} mode={mode} year={year} />
      <dl className="kv yield-kv">
        <dt>Last 7 days</dt><dd className="pos">+{fmt(weekEarned(days))} USDC</dd>
        <dt>Since {dayLabel(days[0].t)}</dt><dd className="pos">+{fmt(earned)} USDC</dd>
        {pool?.pool && apy && <><dt>Blend pool rate</dt><dd>{pool.pool.lender_apr_percent}%</dd></>}
        {pool?.pool && <><dt>Pool utilisation</dt><dd>{pool.pool.utilization_percent}%</dd></>}
        {pool?.vault && <><dt>Vault</dt><dd><a className="xlink mono" href={expertContract(pool.vault.id)} target="_blank" rel="noopener noreferrer" data-testid="vault-link">{short(pool.vault.id, 6, 6)}</a></dd></>}
        {pool?.vault?.strategies[0] && <><dt>Strategy</dt><dd><a className="xlink mono" href={expertContract(pool.vault.strategies[0].address)} target="_blank" rel="noopener noreferrer" data-testid="strategy-link">{short(pool.vault.strategies[0].address, 6, 6)}</a></dd></>}
      </dl>
    </Layer>
  );
}
export { Ico };

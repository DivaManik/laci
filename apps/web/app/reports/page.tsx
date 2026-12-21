"use client";
import { useEffect, useState } from "react";
import { api, errText, type ReportRow, type ReportView } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { dateTime, expertTx, fmt, short } from "@/lib/format";
import { PERIOD_OPTIONS, REPORT_PAGE, customBounds, customError, periodRange, periodText, tzName, type PeriodKey } from "@/lib/reports";
import { useGuard } from "@/components/LaciProvider";
import { Select } from "@/components/Select";
import { DateTimePicker } from "@/components/DateTimePicker";
import { useRise, useToast } from "@/components/ui";

const nowSec = () => Math.floor(Date.now() / 1000);
const dash = "—";
const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const noNegZero = (s: string) => (/^-0(\.0+)?$/.test(s) ? s.slice(1) : s);   // a loss smaller than the shown precision reads 0.00, not -0.00
const usd = (v: string | null | undefined, d = 2) => (v === null || v === undefined ? dash : noNegZero(fmt(v, d)));
const BADGE: Record<string, string> = { "Invoice payment": "t-payment", Refund: "t-refund", "Sweep to vault": "t-sweep", "Refill from vault": "t-refill" };
const signed = (r: ReportRow) => (r.amount === null ? dash : `${r.direction === "in" ? "+" : r.direction === "out" ? "−" : ""}${fmt(r.amount, 4)} USDC`);

function Card({ id, label, value, unit = "USDC", sub, cls = "", extra }: { id: string; label: string; value: string; unit?: string | null; sub?: string; cls?: string; extra?: React.ReactNode }) {
  return (
    <article className={`card stat rise ${cls}`} data-testid={id}>
      <h2 className="label">{label}{extra}</h2>
      <p className="money"><span className="amt-num" data-testid={`${id}-v`}>{value}</span>{unit && value !== dash && <span className="unit">{unit}</span>}</p>
      {sub !== undefined && <p className="sub" data-testid={`${id}-s`}>{sub}</p>}
    </article>
  );
}

export default function ReportsPage() {
  const ok = useGuard(); const toast = useToast(); const tz = tzName();
  const [period, setPeriod] = useState<PeriodKey>("7d");
  const [cFrom, setCFrom] = useState<number | null>(null); const [cTo, setCTo] = useState<number | null>(null);
  const [page, setPage] = useState(0); const [busy, setBusy] = useState(false);
  const rangeOf = () => periodRange(period, nowSec(), { from: cFrom, to: cTo });
  const rep = usePoll<ReportView | null>(async () => { const r = rangeOf(); return r ? api.report(r.from, r.to, tz, REPORT_PAGE, page * REPORT_PAGE) : null; }, 30000, [period, cFrom, cTo, page]);
  const rise = useRise(ok);
  useEffect(() => { document.title = "Reports · Laci"; }, []);
  useEffect(() => { setPage(0); }, [period, cFrom, cTo]);
  if (!ok) return <div className="page-loading" />;
  const R = rep.data; const bounds = customBounds;
  const cErr = period === "custom" ? customError(cFrom, cTo) : null;
  const pages = R ? Math.max(1, Math.ceil(R.rows_total / REPORT_PAGE)) : 1;
  const when = R ? periodText(R.period.from, R.period.to) : "";

  async function csv() {
    const r = rangeOf(); if (!r || busy) return;
    setBusy(true);
    try {
      const blob = await api.reportCsv(r.from, r.to, tz); const url = URL.createObjectURL(blob); const a = document.createElement("a");
      a.href = url; a.download = R?.filename ?? "laci-report.csv"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast(errText(e)); } finally { setBusy(false); }
  }
  function pdf() {
    if (!R) return;
    const was = document.title; document.title = R.filename.replace(/\.csv$/, "");   // Chrome and Edge propose the page title as the PDF file name
    const back = () => { document.title = was; window.removeEventListener("afterprint", back); };
    window.addEventListener("afterprint", back); window.print();
  }

  return (
    <div className="page" ref={rise} data-testid="reports-page">
      <div className="page-head rise no-print"><h1 data-testid="page-title">Reports</h1><span className="spacer" />
        <div className="rep-actions">
          <button className="btn btn-outline" type="button" data-testid="download-csv" disabled={!R || busy} onClick={csv}>Download CSV</button>
          <button className="btn btn-primary" type="button" data-testid="download-pdf" disabled={!R} onClick={pdf}>Download PDF</button>
        </div></div>
      <section className="card rep-controls rise no-print">
        <div className="field"><label id="period-l" htmlFor="period">Period</label><Select id="period" labelId="period-l" value={period} options={PERIOD_OPTIONS} onChange={setPeriod} testid="period-select" /></div>
        {period === "custom" && (
          <div className="rep-range">
            <div className="field"><label id="from-l" htmlFor="from-date">From</label><DateTimePicker id="from-date" labelId="from-l" value={cFrom} onChange={setCFrom} bounds={bounds} dateOnly label="Choose the first day" placeholder="Pick a date" testid="from-date" /></div>
            <div className="field"><label id="to-l" htmlFor="to-date">To</label><DateTimePicker id="to-date" labelId="to-l" value={cTo} onChange={setCTo} bounds={bounds} dateOnly label="Choose the last day" placeholder="Pick a date" invalid={!!cErr} testid="to-date" /></div>
          </div>)}
        {cErr && <p className="err" role="alert" data-testid="range-error">{cErr}</p>}
      </section>

      {rep.error && !R && <section className="card rise"><p className="empty" role="alert" data-testid="error">The report could not be loaded right now. Try again in a moment.</p></section>}
      {!R && !rep.error && !(period === "custom") && <div className="page-loading" />}
      {R && <>
        <div className="print-only rep-print-head" data-testid="print-head">
          <h1>Laci financial report</h1>
          <p><b>{R.shop.name}</b> · {when} · {R.period.tz}</p>
          <p>Treasury {R.shop.treasury_id}</p><p>Created {dateTime(R.generated_at)} · Testnet</p>
        </div>
        <p className="rep-when" data-testid="period-text">{when}</p>
        <div className="rep-grid">
          <Card id="rep-income" label="Income from invoices" value={usd(R.income.total)} sub={pl(R.income.count, "payment", "payments")} cls="stat-op" />
          <Card id="rep-invoices" label="Invoices" value={String(R.invoices.created)} unit="created" sub={`Paid ${R.invoices.paid} · Waiting ${R.invoices.pending} · Expired ${R.invoices.expired}`} />
          <Card id="rep-yield" label="Yield earned" value={usd(R.yield.earned, 4)} sub={R.yield.earned === null ? "Not enough vault data" : "Vault gain in the period"} cls="stat-vault" />
          <Card id="rep-refunds" label="Refunds" value={usd(R.refunds.total)} sub={`${R.refunds.count} sent`} />
          <Card id="rep-withdrawals" label="Withdrawals" value={usd(R.withdrawals.total)} sub={pl(R.withdrawals.count, "to another address", "to other addresses")} />
          <Card id="rep-apy" label="Average APY" value={R.apy.percent === null ? dash : `${R.apy.percent}`} unit="%" sub={R.apy.percent === null ? "Needs 1 hour of vault data" : "Linear, from share price"} />
          <Card id="rep-to-vault" label="Sent to vault" value={usd(R.to_vault.total)} sub={pl(R.to_vault.count, "sweep", "sweeps")} />
          <Card id="rep-from-vault" label="Back from vault" value={usd(R.from_vault.total)} sub={pl(R.from_vault.count, "refill or exit", "refills or exits")} />
          <Card id="rep-now" label="Position now" value={usd(R.position?.total)} sub={R.position ? `Cash ${fmt(R.position.op)} · Vault ${fmt(R.position.vault_value)}` : "Chain not reachable"} cls="golden" />
          <Card id="rep-open" label="Opening balance" value={usd(R.balance_start?.total)} sub={R.balance_start ? `Cash ${fmt(R.balance_start.op)} · Vault ${fmt(R.balance_start.vault_value)}` : "No snapshot before the period"} />
          <Card id="rep-close" label="Closing balance" value={usd(R.balance_end?.total)} sub={R.balance_end ? `Cash ${fmt(R.balance_end.op)} · Vault ${fmt(R.balance_end.vault_value)}` : "No snapshot yet"}
            extra={R.check.needs_check ? <span className="badge warn rep-check" data-testid="needs-check" title={R.check.reasons.join(". ")}>Needs check</span> : undefined} />
          <Card id="rep-other" label="Other balance change" value={usd(R.check.other_change)} sub="Not from invoices" />
        </div>

        <section className="card table-card rise rep-types" data-testid="rep-types">
          <div className="card-head" style={{ padding: "var(--f2) 12px 0" }}><h2>By type</h2></div>
          <table className="table rep-bt"><thead><tr><th>Type</th><th className="r">Count</th><th className="r">Total</th></tr></thead>
            <tbody>{R.by_type.map((t) => <tr key={t.type}><td>{t.type}</td><td className="r">{t.count}</td><td className="r">{BigInt(t.total) === 0n ? dash : `${fmt(t.total, 4)} USDC`}</td></tr>)}
              {!R.by_type.length && <tr><td colSpan={3} className="empty">Nothing recorded in this period.</td></tr>}</tbody></table>
        </section>

        <section className="card table-card rise rep-detail no-print" style={{ marginTop: "var(--f3)" }}>
          <div className="card-head" style={{ padding: "var(--f2) 12px 0" }}><h2>Transactions <span className="muted" data-testid="rows-total" style={{ fontSize: 13, fontWeight: 500 }}>{R.rows_total} {R.rows_total === 1 ? "row" : "rows"}</span></h2></div>
          <table className="table rep-tx" data-testid="rep-table"><thead><tr><th>Date</th><th>Type</th><th>Invoice</th><th className="r">Amount</th><th>From → To</th><th /></tr></thead>
            <tbody>
              {R.rows.map((r, i) => (
                <tr key={`${r.tx_hash}-${R.offset + i}`} data-testid="rep-row">
                  <td className="c-date">{dateTime(r.ts)}</td>
                  <td className="c-type"><span className={`badge ${BADGE[r.type] ?? "t-withdraw"}`}>{r.type}</span></td>
                  <td className="c-inv">{r.invoice_id === null ? dash : `#${r.invoice_id}${r.description ? ` · ${r.description}` : ""}`}</td>
                  <td className={`c-amt r ${r.direction === "in" ? "pos" : r.direction === "out" ? "neg" : ""}`}><span className="num">{signed(r)}</span></td>
                  <td className="c-ft mono">{r.from || r.to ? `${r.from ? short(r.from) : dash} → ${r.to ? short(r.to) : dash}` : dash}</td>
                  <td className="c-link r"><a className="link-btn" href={expertTx(r.tx_hash)} target="_blank" rel="noreferrer">View tx</a></td>
                </tr>))}
              {!R.rows.length && <tr><td colSpan={6} className="empty">No transactions in this period.</td></tr>}
            </tbody></table>
          {R.rows_total > REPORT_PAGE && (
            <div className="rep-pager" data-testid="rep-pager">
              <button className="btn btn-outline btn-sm" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
              <span data-testid="rep-page">{page * REPORT_PAGE + 1}–{Math.min(R.rows_total, (page + 1) * REPORT_PAGE)} of {R.rows_total}</span>
              <button className="btn btn-outline btn-sm" type="button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button>
            </div>)}
        </section>
      </>}
    </div>
  );
}

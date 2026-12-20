"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { parseUsdc } from "@laci/shared";
import { api, errText, type Invoice } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { dateLabel, fmt, STATUS } from "@/lib/format";
import { DUE_DEFAULT_HOURS, DUE_PRESETS } from "@/lib/view";
import { dueAtValid } from "@/lib/datepick";
import { Select } from "@/components/Select";
import { DateTimePicker } from "@/components/DateTimePicker";
import { useGuard } from "@/components/LaciProvider";
import { Ico, StatusBadge, shake, useInk, useRise, useToast } from "@/components/ui";

const KEYS = ["pending", "paid", "partial", "overpaid", "expired"] as const;

export default function InvoicesPage() {
  const ok = useGuard(); const router = useRouter(); const toast = useToast();
  const inv = usePoll(api.invoices, 5000);
  const [filter, setFilter] = useState<string>("all");
  const [amount, setAmount] = useState(""); const [desc, setDesc] = useState(""); const [err, setErr] = useState("");
  const [dueH, setDueH] = useState<number | "custom">(DUE_DEFAULT_HOURS); const [dueAt, setDueAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false); const [done, setDone] = useState(false); const [fresh, setFresh] = useState<number | null>(null);
  const form = useRef<HTMLFormElement>(null); const amountEl = useRef<HTMLInputElement>(null); const descEl = useRef<HTMLInputElement>(null); const dueEl = useRef<HTMLButtonElement>(null);
  const list = inv.data ?? [];
  const keys = ["all", ...KEYS, ...(list.some((i) => i.status === "needs_review") ? ["needs_review"] : [])];
  const tabs = useInk('[aria-selected="true"]', `${filter}${list.length}`, true);
  const rise = useRise(ok);
  useEffect(() => { document.title = "Invoices · Laci"; }, []);
  if (!ok) return <div className="page-loading" />;
  const count = (k: string) => (k === "all" ? list.length : list.filter((i) => i.status === k).length);
  const shown = list.filter((i) => filter === "all" || i.status === filter);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    let valid = true; try { parseUsdc(amount.replace(/,/g, "")); } catch { valid = false; }
    if (!valid) { setErr("Enter an amount greater than 0."); shake(form.current); amountEl.current?.focus(); return; }
    if (!desc.trim()) { setErr("Add a short description so you can recognize this invoice."); shake(form.current); descEl.current?.focus(); return; }
    if (dueH === "custom" && !dueAtValid(dueAt, Math.floor(Date.now() / 1000))) { setErr("Pick an expiry between 1 hour and 30 days from now."); shake(form.current); dueEl.current?.focus(); return; }
    setErr(""); setBusy(true);
    try {
      const r = await api.createInvoice(amount.replace(/,/g, ""), desc.trim(), dueH === "custom" ? { due_at: dueAt! } : { due_hours: dueH });
      setAmount(""); setDesc(""); setDueH(DUE_DEFAULT_HOURS); setDueAt(null); setFresh(r.id); setDone(true); setTimeout(() => setDone(false), 1600);
      if (filter !== "pending") setFilter("all");
      await inv.reload();
      toast(`Invoice #${r.id} created with its own pay-to address`);
    } catch (x) { setErr(errText(x)); shake(form.current); } finally { setBusy(false); }
  }
  return (
    <div className="page" ref={rise}>
      <div className="page-head rise"><h1>Invoices</h1><span className="spacer" />
        <button className="btn btn-primary" type="button" data-testid="new-invoice" onClick={() => { amountEl.current?.focus(); amountEl.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }}>+ Create invoice</button></div>
      <section className="card quick rise" aria-labelledby="qc">
        <div className="card-head"><h2 id="qc">Quick create invoice</h2><span className="muted" style={{ fontSize: 13 }}>Each invoice gets its own pay-to address</span></div>
        <form id="create" ref={form} className={dueH === "custom" ? "is-custom" : undefined} noValidate onSubmit={create}>
          <div className="field"><label htmlFor="amount">Amount (USDC)</label><div className="input-wrap"><input ref={amountEl} className={`input has-suffix${err && /amount/i.test(err) ? " bad" : ""}`} id="amount" data-testid="amount-input" inputMode="decimal" placeholder="4.00" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} /><span className="suffix">USDC</span></div></div>
          <div className="field"><label htmlFor="desc">Description</label><input ref={descEl} className={`input${err && /description/i.test(err) ? " bad" : ""}`} id="desc" data-testid="desc-input" placeholder="20 coffee cups order" autoComplete="off" maxLength={60} value={desc} onChange={(e) => setDesc(e.target.value)} /></div>
          <div className="field due"><label id="due-l" htmlFor="due-select">Expires in</label>
            <div className="due-row">
              <Select id="due-select" labelId="due-l" testid="due-select" value={dueH} onChange={(v) => { setDueH(v); if (v === "custom") setTimeout(() => dueEl.current?.focus(), 0); else setDueAt(null); }} options={[...DUE_PRESETS.map((o) => ({ value: o.h as number | "custom", label: o.label })), { value: "custom", label: "Custom…" }]} />
              {dueH === "custom" && <DateTimePicker id="due-custom" labelId="due-l" testid="due-custom" btnRef={dueEl} value={dueAt} onChange={setDueAt} invalid={!!err && /expiry/i.test(err)} />}
            </div></div>
          <button className={`btn btn-primary${done ? " is-done" : ""}`} type="submit" id="create-btn" data-testid="create-submit" disabled={busy}>{busy ? <><span className="spin" />Creating</> : done ? <><Ico name="tick" />Created</> : "Create"}</button>
        </form>
        <p className="err" id="create-err" role="alert" data-testid="create-error">{err}</p>
      </section>
      <section className="card table-card rise">
        <div className="tabs" role="tablist" aria-label="Filter by status" id="tabs" ref={tabs}>
          {keys.map((k) => <button key={k} className="tab" role="tab" type="button" aria-selected={filter === k} onClick={() => setFilter(k)}>{k === "all" ? "All" : STATUS[k]}<span className="count">{count(k)}</span></button>)}<span className="tab-ink" />
        </div>
        <table className="table inv stagger" data-testid="invoice-table" key={filter}><thead><tr><th>ID</th><th>Description</th><th className="r">Amount</th><th>Status</th><th>Due date</th><th /></tr></thead>
          <tbody id="inv-body">
            {!list.length && <tr><td colSpan={6} className="empty">No invoices yet. Create your first one above and share its pay link.</td></tr>}
            {!!list.length && !shown.length && <tr><td colSpan={6} className="empty">No {STATUS[filter].toLowerCase()} invoices right now.</td></tr>}
            {shown.map((i: Invoice, n) => (
              <tr key={i.id} className={`clickable${fresh === i.id ? " row-new" : ""}`} tabIndex={0} data-testid="invoice-row" style={{ "--r": n } as React.CSSProperties}
                onClick={(e) => { if (!(e.target as Element).closest("a")) router.push(`/invoices/${i.id}`); }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); router.push(`/invoices/${i.id}`); } }}>
                <td className="c-id id">#{i.id}</td><td className="c-desc">{i.description}</td><td className="c-amt r"><span className="num">{fmt(i.amount_due)} USDC</span></td>
                <td className="c-status"><StatusBadge status={i.status} /></td><td className="c-due">{dateLabel(i.due_at)}</td>
                <td className="c-act r"><Link className="btn btn-outline btn-sm" href={`/invoices/${i.id}`}>Open</Link></td></tr>))}
          </tbody></table>
      </section>
    </div>
  );
}

"use client";
import { useEffect, useId, useRef, useState } from "react";
import { dateLabel, dateTime } from "@/lib/format";
import { addDays, addMonths, clampEpoch, dayEnabled, defaultDue, dueBounds, hourEnabled, minuteEnabled, monthEnabled, monthGrid, monthLabel, parts, pickDay, pickHour, pickMinute, sameDay, type Bounds, type Ymd } from "@/lib/datepick";

const nowSec = () => Math.floor(Date.now() / 1000);
const WEEK = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"], HOURS = Array.from({ length: 24 }, (_, i) => i), MINUTES = Array.from({ length: 60 }, (_, i) => i);
const p2 = (n: number) => String(n).padStart(2, "0");
const key = (d: Ymd) => `${d.y}-${d.m}-${d.d}`;

/** One scrolling column (hour or minute): a listbox with a single tab stop; Up/Down move to the next allowed value. */
function Col({ label, values, selected, enabled, onPick, testid }: { label: string; values: number[]; selected: number; enabled: (v: number) => boolean; onPick: (v: number) => void; testid: string }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => { const c = el.current, o = c?.querySelector<HTMLElement>('[aria-selected="true"]'); if (c && o) c.scrollTop = o.offsetTop - (c.clientHeight - o.offsetHeight) / 2; }, [selected]);
  function onKey(e: React.KeyboardEvent) {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0; if (!step) return;
    e.preventDefault(); let v = selected + step; while (v >= 0 && v < values.length && !enabled(v)) v += step;
    if (v >= 0 && v < values.length) { onPick(v); requestAnimationFrame(() => el.current?.querySelector<HTMLElement>(`[data-v="${v}"]`)?.focus({ preventScroll: true })); }
  }
  return (
    <div className="dp-col" role="listbox" aria-label={label} data-testid={testid} ref={el} onKeyDown={onKey}>
      {values.map((v) => { const on = enabled(v); return <button key={v} type="button" role="option" data-v={v} aria-selected={v === selected} aria-disabled={!on} tabIndex={v === selected ? 0 : -1} onClick={() => on && onPick(v)}>{p2(v)}</button>; })}
    </div>
  );
}

/** Neo date + time picker for the "Custom" expiry (24 h clock, browser time zone, now+1 h .. now+30 d). Picking changes the value at once; Done only closes.
 *  The popover is positioned against the nearest positioned ancestor (.due-row), so it can use that row's full width on phones. Keys: arrows move the day, PageUp/PageDown the month, Enter picks, Esc closes. */
export function DateTimePicker({ id, labelId, value, onChange, invalid, btnRef, testid, bounds, dateOnly, label, placeholder }: { id: string; labelId: string; value: number | null; onChange: (epoch: number) => void; invalid?: boolean; btnRef?: React.RefObject<HTMLButtonElement | null>; testid: string; bounds?: (now: number) => Bounds; dateOnly?: boolean; label?: string; placeholder?: string }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [b, setB] = useState<Bounds>(() => (bounds ?? dueBounds)(nowSec()));
  const [draft, setDraft] = useState(0);
  const [cursor, setCursor] = useState<Ymd>({ y: 1970, m: 0, d: 1 });
  const own = useRef<HTMLButtonElement>(null); const btn = btnRef ?? own; const wrap = useRef<HTMLDivElement>(null); const pop = useRef<HTMLDivElement>(null); const moveFocus = useRef(false);
  const sel = parts(draft), selDay: Ymd = { y: sel.y, m: sel.m, d: sel.d };
  const today = (() => { const t = parts(nowSec()); return { y: t.y, m: t.m, d: t.d }; })();

  function show() { const nb = (bounds ?? dueBounds)(nowSec()), d = clampEpoch(value ?? (dateOnly ? Math.floor(new Date(new Date().setHours(0, 0, 0, 0)).getTime() / 1000) : defaultDue(nowSec(), nb)), nb), p = parts(d); setB(nb); setDraft(d); setCursor({ y: p.y, m: p.m, d: p.d }); moveFocus.current = true; setOpen(true); }
  const close = (refocus: boolean) => { setOpen(false); if (refocus) btn.current?.focus(); };
  const set = (ep: number) => { setDraft(ep); onChange(ep); const p = parts(ep); setCursor({ y: p.y, m: p.m, d: p.d }); };

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away); return () => document.removeEventListener("mousedown", away);
  }, [open]);
  useEffect(() => { if (open) pop.current?.scrollIntoView({ block: "nearest" }); }, [open]);
  useEffect(() => { if (open && moveFocus.current) { moveFocus.current = false; pop.current?.querySelector<HTMLElement>(`[data-ymd="${key(cursor)}"]`)?.focus({ preventScroll: true }); } }, [open, cursor]);

  function onDayKey(e: React.KeyboardEvent) {
    const wd = new Date(cursor.y, cursor.m, cursor.d).getDay();
    const next = e.key === "ArrowLeft" ? addDays(cursor, -1) : e.key === "ArrowRight" ? addDays(cursor, 1) : e.key === "ArrowUp" ? addDays(cursor, -7) : e.key === "ArrowDown" ? addDays(cursor, 7)
      : e.key === "Home" ? addDays(cursor, -wd) : e.key === "End" ? addDays(cursor, 6 - wd) : e.key === "PageUp" ? addMonths(cursor, e.shiftKey ? -12 : -1) : e.key === "PageDown" ? addMonths(cursor, e.shiftKey ? 12 : 1) : null;
    if (next) { e.preventDefault(); moveFocus.current = true; setCursor(next); }
  }
  const monthStep = (n: number) => setCursor(addMonths(cursor, n));
  const grid = open ? monthGrid(cursor.y, cursor.m) : [];
  const prevOk = monthEnabled(cursor.y, cursor.m - 1, b), nextOk = monthEnabled(cursor.y, cursor.m + 1, b);

  return (
    <div className="dp" ref={wrap}>
      <button ref={btn} type="button" id={id} className={`input sel-btn dp-btn${invalid ? " bad" : ""}`} data-testid={testid} aria-haspopup="dialog" aria-expanded={open} aria-controls={`${uid}-pop`} aria-labelledby={`${labelId} ${id}`}
        onClick={() => (open ? close(false) : show())} onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); show(); } }}>
        <span className={value === null ? "dp-ph" : undefined}>{value === null ? (placeholder ?? "Pick date & time") : dateOnly ? dateLabel(value) : dateTime(value)}</span>
        <svg className="dp-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
      </button>
      {open && (
        <div ref={pop} id={`${uid}-pop`} className="dp-pop" role="dialog" aria-label={label ?? "Choose expiry date and time"} data-testid={`${testid}-pop`}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); } }}
          onBlur={(e) => { const to = e.relatedTarget as Node | null; if (to && !wrap.current?.contains(to)) setOpen(false); }}>
          <div className="dp-head">
            <button type="button" className="dp-nav" aria-label="Previous month" aria-disabled={!prevOk} data-testid="dp-prev" onClick={() => prevOk && monthStep(-1)}>‹</button>
            <strong aria-live="polite" data-testid="dp-month">{monthLabel(cursor.y, cursor.m)}</strong>
            <button type="button" className="dp-nav" aria-label="Next month" aria-disabled={!nextOk} data-testid="dp-next" onClick={() => nextOk && monthStep(1)}>›</button>
          </div>
          <div className="dp-grid" role="grid" aria-label={monthLabel(cursor.y, cursor.m)}>
            <div role="row" className="dp-week">{WEEK.map((w) => <span key={w} role="columnheader">{w}</span>)}</div>
            {grid.map((week, wi) => (
              <div role="row" className="dp-row" key={wi}>
                {week.map((c) => {
                  const ok = dayEnabled(c, b), isSel = sameDay(c, selDay), isCur = sameDay(c, cursor);
                  return <button key={key(c)} type="button" role="gridcell" className="dp-day" data-ymd={key(c)} data-out={c.out} data-today={sameDay(c, today)} aria-selected={isSel} aria-disabled={!ok} aria-label={`${c.d} ${monthLabel(c.y, c.m)}`}
                    tabIndex={isCur ? 0 : -1} onKeyDown={onDayKey} onClick={() => { if (ok) set(pickDay(draft, c, b)); }}>{c.d}</button>;
                })}
              </div>
            ))}
          </div>
          <div className={dateOnly ? "dp-time dp-time-only" : "dp-time"}>
            {!dateOnly && <div className="dp-tcol"><span className="dp-tl">Hour</span><Col label="Hour" testid="dp-hour" values={HOURS} selected={sel.h} enabled={(h) => hourEnabled(selDay, h, b)} onPick={(h) => set(pickHour(draft, h, b))} /></div>}
            {!dateOnly && <div className="dp-tcol"><span className="dp-tl">Min</span><Col label="Minute" testid="dp-min" values={MINUTES} selected={sel.mi} enabled={(m) => minuteEnabled(selDay, sel.h, m, b)} onPick={(m) => set(pickMinute(draft, m, b))} /></div>}
            <button type="button" className="btn btn-primary dp-done" data-testid="dp-done" onClick={() => { set(draft); close(true); }}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";
import { useEffect, useId, useRef, useState } from "react";

export type SelectOption<V extends string | number> = { value: V; label: string };

/** Neo dropdown: a button (aria-haspopup=listbox) that opens a listbox. Keyboard: Up/Down/Home/End move, Enter/Space choose, Esc closes, Tab closes. Click outside closes. */
export function Select<V extends string | number>({ id, labelId, value, options, onChange, testid }: { id: string; labelId: string; value: V; options: readonly SelectOption<V>[]; onChange: (v: V) => void; testid?: string }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null); const btn = useRef<HTMLButtonElement>(null); const list = useRef<HTMLUListElement>(null);
  const cur = Math.max(0, options.findIndex((o) => o.value === value));

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away); return () => document.removeEventListener("mousedown", away);
  }, [open]);
  useEffect(() => { if (open) list.current?.focus({ preventScroll: true }); }, [open]);

  const show = () => { setActive(cur); setOpen(true); };
  const close = (refocus: boolean) => { setOpen(false); if (refocus) btn.current?.focus(); };
  const choose = (i: number) => { onChange(options[i].value); close(true); };
  function onBtnKey(e: React.KeyboardEvent) { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); show(); } }
  function onListKey(e: React.KeyboardEvent) {
    const n = options.length;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % n); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + n) % n); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(n - 1); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(active); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "Tab") setOpen(false);
  }
  return (
    <div className="sel" ref={wrap}>
      <button ref={btn} type="button" id={id} className="input sel-btn" data-testid={testid} aria-haspopup="listbox" aria-expanded={open} aria-controls={`${uid}-list`} onClick={() => (open ? close(false) : show())} onKeyDown={onBtnKey}>
        <span>{options[cur].label}</span>
        <svg className="sel-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <ul ref={list} id={`${uid}-list`} className="sel-list" role="listbox" tabIndex={-1} aria-labelledby={labelId} aria-activedescendant={`${uid}-o${active}`} onKeyDown={onListKey}>
          {options.map((o, i) => (
            <li key={o.value} id={`${uid}-o${i}`} role="option" aria-selected={i === cur} data-active={i === active} data-testid={testid ? `${testid}-${o.value}` : undefined} onMouseEnter={() => setActive(i)} onClick={() => choose(i)}>{o.label}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

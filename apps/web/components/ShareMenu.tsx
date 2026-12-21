"use client";
import { useEffect, useId, useRef, useState } from "react";
import { shareLinks, shareText } from "@/lib/share";
import { useToast } from "@/components/ui";

type Item = { key: string; label: string; href?: string; onPick?: () => void };

/** Neo share menu for the pay page: one button, a small menu (Share… on devices that have it, WhatsApp, Telegram, X, Email, Copy link). Esc / click outside / Tab close it; Up/Down/Home/End move. */
export function ShareMenu({ amount, merchant }: { amount: string; merchant: string }) {
  const uid = useId(); const toast = useToast();
  const [open, setOpen] = useState(false); const [active, setActive] = useState(0); const [native, setNative] = useState(false);
  const wrap = useRef<HTMLDivElement>(null); const btn = useRef<HTMLButtonElement>(null); const list = useRef<HTMLUListElement>(null);
  useEffect(() => setNative(typeof navigator !== "undefined" && typeof navigator.share === "function"), []);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away); return () => document.removeEventListener("mousedown", away);
  }, [open]);
  useEffect(() => { if (open) list.current?.focus({ preventScroll: true }); }, [open]);

  const close = (refocus: boolean) => { setOpen(false); if (refocus) btn.current?.focus(); };
  async function copy() {
    const url = window.location.href;
    try { await navigator.clipboard.writeText(url); toast("Link copied"); return; } catch { /* fall through to the old way */ }
    const t = document.createElement("textarea"); t.value = url; t.setAttribute("readonly", ""); t.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand("copy"); } catch { ok = false; } t.remove();
    toast(ok ? "Link copied" : "Could not copy the link", ok ? "ok" : "warn");
  }
  // Built while the menu is open, from this page's own address (so it is right on any host). WhatsApp / Telegram / X / Email are real links.
  const url = open ? window.location.href : "", text = shareText(amount, merchant), links = shareLinks(text, url);
  const items: Item[] = [
    ...(native ? [{ key: "native", label: "Share…", onPick: () => { navigator.share({ text, url }).catch(() => {}); } }] : []),
    { key: "whatsapp", label: "WhatsApp", href: links.whatsapp }, { key: "telegram", label: "Telegram", href: links.telegram }, { key: "x", label: "X", href: links.x }, { key: "email", label: "Email", href: links.email },
    { key: "copy", label: "Copy link", onPick: () => void copy() },
  ];
  const pick = (i: number) => {
    const it = items[i];
    if (it.href) document.getElementById(`${uid}-i${i}`)?.click(); // the link opens itself; its click handler closes the menu one tick later (removing the link inside the click would cancel the navigation)
    else { close(true); it.onPick?.(); }
  };
  function onBtnKey(e: React.KeyboardEvent) { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive(0); setOpen(true); } }
  function onListKey(e: React.KeyboardEvent) {
    const n = items.length;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % n); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + n) % n); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(n - 1); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(active); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "Tab") setOpen(false);
  }
  return (
    <div className="share" ref={wrap}>
      <button ref={btn} type="button" className="btn btn-outline btn-sm share-btn" data-testid="share-btn" aria-haspopup="menu" aria-expanded={open} aria-controls={`${uid}-menu`} onClick={() => { setActive(0); setOpen(!open); }} onKeyDown={onBtnKey}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 10.5 6.8-4M8.6 13.5l6.8 4" /></svg>
        <span>Share</span>
      </button>
      {open && (
        <ul ref={list} id={`${uid}-menu`} className="share-menu" role="menu" tabIndex={-1} aria-label="Share this payment link" aria-activedescendant={`${uid}-i${active}`} data-testid="share-menu" onKeyDown={onListKey}>
          {items.map((it, i) => it.href
            ? <li key={it.key} role="none" data-active={i === active} onMouseEnter={() => setActive(i)}><a id={`${uid}-i${i}`} role="menuitem" tabIndex={-1} href={it.href} data-testid={`share-${it.key}`} {...(it.key === "email" ? {} : { target: "_blank", rel: "noopener noreferrer" })} onClick={() => setTimeout(() => close(false), 0)}>{it.label}</a></li>
            : <li key={it.key} id={`${uid}-i${i}`} role="menuitem" data-active={i === active} data-testid={`share-${it.key}`} onMouseEnter={() => setActive(i)} onClick={() => pick(i)}>{it.label}</li>)}
        </ul>
      )}
    </div>
  );
}

"use client";
// Shared UI pieces ported from the Laci mockup (icons, toast, modal/drawer layers, stepper, count-up, confetti).
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { STATUS, fmt } from "@/lib/format";
import { prefersReducedMotion, sleep } from "@/lib/hooks";

/* ---------- icons ---------- */
export const icons = {
  logo: `<svg width="22" height="22" viewBox="0 0 256 256" fill="none" aria-hidden="true"><path d="M128 124 V84" stroke="#19B97A" stroke-width="26" stroke-linecap="round"/><path d="M128 94 C124 58 146 32 190 26 C194 66 168 92 128 94 Z" fill="#19B97A"/><path d="M128 94 C132 58 110 32 66 26 C62 66 88 92 128 94 Z" fill="#19B97A"/><rect x="30" y="128" width="196" height="94" rx="30" stroke="#FFFFFF" stroke-width="28"/><path d="M102 176 H154" stroke="#FFFFFF" stroke-width="28" stroke-linecap="round"/></svg>`,
  globe: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/></svg>`,
  copy: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="3"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>`,
  info: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>`,
  tick: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`,
  dash: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" aria-hidden="true"><path d="M6 12h12"/></svg>`,
  bang: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" aria-hidden="true"><path d="M12 6v7M12 18h.01"/></svg>`,
  x: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  wallet: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h12v4"/><rect x="3" y="7" width="18" height="13" rx="3"/><path d="M16 13.5h.01"/></svg>`,
  up: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V6M6 11l6-6 6 6"/></svg>`,
  down: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v13M6 13l6 6 6-6"/></svg>`,
  hold: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`,
  check: `<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22"/><path pathLength="1" d="m14 25 7 7 13-15"/></svg>`,
  stepTick: `<svg viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="m5 12.5 4.5 4.5L19 7.5"/></svg>`,
  pause: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>`,
  trend: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>`,
  upSm: `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V6M6 12l6-6 6 6"/></svg>`,
  infoSm: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.8" r=".6" fill="currentColor"/></svg>`,
  lock: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`,
} as const;
export type IconName = keyof typeof icons;
/** Static, trusted SVG strings only (never user data). `display: contents` keeps the layout of the mockup's raw-HTML icons. */
export function Ico({ name }: { name: IconName }) {
  return <span style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: icons[name] }} />;
}

/* ---------- toast ---------- */
type ToastKind = "ok" | "warn" | "info";
interface ToastItem { id: number; msg: string; kind: ToastKind; show: boolean; hide: boolean }
const ToastCtx = createContext<(msg: string, kind?: ToastKind) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const push = useCallback((msg: string, kind: ToastKind = "ok") => {
    const id = ++seq.current;
    setItems((l) => [...l.slice(-2), { id, msg, kind, show: false, hide: false }]);
    requestAnimationFrame(() => requestAnimationFrame(() => setItems((l) => l.map((t) => (t.id === id ? { ...t, show: true } : t)))));
    setTimeout(() => setItems((l) => l.map((t) => (t.id === id ? { ...t, hide: true } : t))), 3200);
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), 3450);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" id="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}${t.show ? " show" : ""}${t.hide ? " hide" : ""}`} role="status">
            <span className="t-ico"><Ico name={t.kind === "warn" ? "bang" : t.kind === "info" ? "dash" : "tick"} /></span><span>{t.msg}</span><i className="t-bar" />
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- clipboard ---------- */
export function useCopy() {
  const toast = useToast();
  return useCallback((text: string) => { const done = () => toast("Copied to clipboard"); if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, done); else done(); }, [toast]);
}
/** Button that copies `text`; shows the "Copied" state for 1.6 s like the mockup. */
export function CopyButton({ text, label, className = "btn btn-outline btn-sm", aria }: { text: string; label?: string; className?: string; aria: string }) {
  const copy = useCopy();
  const [done, setDone] = useState(false);
  return (
    <button className={`${className}${done ? " is-done" : ""}`} type="button" aria-label={aria}
      onClick={() => { copy(text); setDone(true); setTimeout(() => setDone(false), 1600); }}>
      {done ? <Ico name="tick" /> : <Ico name="copy" />}{label !== undefined && <span>{done ? "Copied" : label}</span>}
    </button>
  );
}

/* ---------- layers (modal / drawer) ---------- */
/** Mounted while `open`; plays the mockup's open/close transitions. `locked` blocks dismissing (mid-signing). */
export function Layer({ open, kind = "modal", label, onDismiss, locked = false, children }: { open: boolean; kind?: "modal" | "drawer"; label: string; onDismiss?: () => void; locked?: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const [cls, setCls] = useState<"" | "open" | "closing">("");
  const box = useRef<HTMLDivElement>(null);
  const prev = useRef<Element | null>(null);
  useEffect(() => {
    if (open) {
      prev.current = document.activeElement; setMounted(true);
      const a = requestAnimationFrame(() => requestAnimationFrame(() => setCls("open")));
      const f = setTimeout(() => ((box.current?.querySelector("[autofocus]") as HTMLElement | null) ?? box.current)?.focus({ preventScroll: true }), 80);
      return () => { cancelAnimationFrame(a); clearTimeout(f); };
    }
    setCls("closing");
    const t = setTimeout(() => { setMounted(false); setCls(""); (prev.current as HTMLElement | null)?.focus?.({ preventScroll: true }); }, 320);
    return () => clearTimeout(t);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !locked) { e.stopPropagation(); onDismiss?.(); } };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open, locked, onDismiss]);
  const [host, setHost] = useState<Element | null>(null);
  useLayoutEffect(() => setHost(document.getElementById("layer")), []);
  if (!mounted || !host) return null;
  return createPortal(
    <div className={`layer-wrap is-${kind} ${cls}`}>
      <div className="backdrop" onClick={() => { if (!locked) onDismiss?.(); }} />
      <div ref={box} className={kind} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>{children}</div>
    </div>, host);
}
export function CloseBtn({ onClick }: { onClick?: () => void }) {
  return <button className="icon-btn" type="button" aria-label="Close" onClick={onClick}><Ico name="x" /></button>;
}

/* ---------- stepper ---------- */
export type StepState = "todo" | "active" | "done" | "error";
export function Stepper({ steps, states }: { steps: string[]; states: StepState[] }) {
  return (
    <ol className="stepper">
      {steps.map((s, i) => (
        <li key={i} data-state={states[i] ?? "todo"}><span className="st-ico"><span className="spin" /><Ico name={states[i] === "error" ? "x" : "stepTick"} /></span><span>{s}</span></li>
      ))}
    </ol>
  );
}

/* ---------- badge ---------- */
export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${status === "needs_review" ? "warn" : status}`} data-testid="status-badge" data-status={status}>{STATUS[status] ?? status}</span>;
}

/* ---------- count-up (animation only; the final text is the exact formatted amount) ---------- */
export function CountUp({ value, dur = 1100, testId }: { value: string; dur?: number; testId?: string }) {
  const [text, setText] = useState(fmt("0"));
  useEffect(() => {
    const exact = fmt(value);
    if (prefersReducedMotion()) { setText(exact); return; }
    const to = Number(value) / 1e7, t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      if (k >= 1) { setText(exact); return; }
      setText((to * (1 - Math.pow(1 - k, 3))).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, dur]);
  return <span className="amt" data-testid={testId} data-value={value}>{text}</span>;
}

/* ---------- confetti ---------- */
export function confetti(x: number, y: number) {
  if (prefersReducedMotion()) return;
  const c = document.getElementById("confetti") as HTMLCanvasElement | null;
  const ctx = c?.getContext("2d");
  if (!c || !ctx) return;
  const dpr = window.devicePixelRatio || 1;
  c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  ctx.scale(dpr, dpr);
  const colors = ["#B4F03C", "#FF4D9D", "#3A86FF", "#0F1B3D", "#FFF8EC", "#FFFFFF"];
  const parts = Array.from({ length: 150 }, () => {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1, v = 6 + Math.random() * 9;
    return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: 5 + Math.random() * 6, h: 3 + Math.random() * 5, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4, col: colors[(Math.random() * colors.length) | 0] };
  });
  const t0 = performance.now();
  const frame = (t: number) => {
    const el = t - t0;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.32; p.vx *= 0.985; p.vy *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.globalAlpha = Math.max(0, 1 - el / 2200); ctx.translate(p.x, p.y); ctx.rotate(p.r);
      ctx.fillStyle = p.col; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1); ctx.restore();
    }
    if (el < 2200) requestAnimationFrame(frame); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  };
  requestAnimationFrame(frame);
}

/* ---------- misc ---------- */
/** Gives `.rise` children the staggered `--i` index the mockup CSS animates with. */
export function useRise(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelectorAll<HTMLElement>(".rise").forEach((el, i) => el.style.setProperty("--i", String(i))); }, [dep]);
  return ref;
}
export function shake(el: Element | null) { if (!el) return; el.classList.remove("shake"); void (el as HTMLElement).offsetWidth; el.classList.add("shake"); }
/** Sliding ink under tabs / segmented controls (mockup `moveInk`). */
export function useInk(selector: string, dep: unknown, inset = false) {
  const ref = useRef<HTMLDivElement>(null);
  // Runs after every render: the element is often not there on the first one (pages show a loading state until data arrives),
  // and moving the ink to an unchanged position is free (same left/width, no transition).
  useEffect(() => {
    const place = () => {
      const root = ref.current; if (!root) return;
      const ink = root.querySelector<HTMLElement>(".tab-ink, .seg-ink, .nav-ink"); const t = root.querySelector<HTMLElement>(selector);
      if (!ink) return; if (!t) { ink.style.opacity = "0"; return; }
      const pad = inset ? parseFloat(getComputedStyle(t).paddingLeft) || 0 : 0;
      ink.style.opacity = "1"; ink.style.left = `${t.offsetLeft + pad}px`; ink.style.width = `${t.offsetWidth - pad * 2}px`;
    };
    const r = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    document.fonts?.ready.then(place);
    return () => { cancelAnimationFrame(r); window.removeEventListener("resize", place); };
  }); // no dependency array on purpose (see above); `dep` only documents what moves the ink
  void dep;
  return ref;
}
export const useStable = <T,>(v: T): T => useMemo(() => v, [v]);
export { sleep };

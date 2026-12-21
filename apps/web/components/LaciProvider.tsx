"use client";
// Session + wallet dialogs: connect -> sign-in message -> session cookie (spec 8.6.2), and the review/sign/submit dialog for owner and payer transactions.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api, errText, type Me, type Shop } from "@/lib/api";
import { installE2ePrivy, loadWallets, WalletError, type WalletEntry, type WalletProvider } from "@/lib/wallet";
import { sleep } from "@/lib/hooks";
import { getPrivyApi, waitPrivy } from "@/lib/wallet/privy-bridge";
import { PrivyWalletProvider, PRIVY_ENTRY } from "@/lib/wallet/privy";
import { landingPath } from "@/lib/wallet/login-recovery";
import { forgetWallet, rememberWallet, restoreOwnerWallet, restoreTarget, WALLET_KIND_KEY, WALLET_NAME_KEY } from "@/lib/wallet/restore";
import { CloseBtn, Ico, Layer, Stepper, ToastProvider, shake, useToast, type StepState } from "./ui";
import { short } from "@/lib/format";

type Connected = { provider: WalletProvider; name: string; address: string };
export interface TxCfg {
  title: string; approve: string; rows: [string, ReactNode][];
  /** Runs after Approve: sign (and submit). `step(i)` marks step i finished. Returns the tx hash / ledger when known. */
  run: (w: Connected, step: (i: number) => void) => Promise<{ hash?: string; ledger?: number }>;
  steps?: string[];
  /** Wallet that must sign (the session wallet for owner actions). */
  expectAddress?: string;
}
let txSeq = 0; // a 2nd signature asked right after the 1st (create screen) must get a fresh dialog, not the finished one
type Dlg =
  | { k: "connect"; who: "login" | "switch" | "owner" | "payer"; resolve: (c: Connected | null) => void }
  | { k: "signin"; w: Connected; resolve: (me: Me | null) => void }
  | { k: "tx"; n: number; w: Connected; cfg: TxCfg; resolve: (r: { hash?: string; ledger?: number } | null) => void };

interface Ctx {
  status: "loading" | "out" | "in";
  address: string | null; shop: Shop | null; walletName: string | null;
  /** Connect + sign the login message; resolves to the session or null when the user backed out. */
  signIn: (kind: "login" | "switch" | "recover") => Promise<Me | null>;
  /** A sign-in is running (dialog open or Privy being checked). */
  busy: boolean;
  /** The user pressed Disconnect and has not signed in again since. */
  loggedOut: boolean;
  /** Disconnect is closing the session and heading to the landing page: the route guard must not send the page to /login meanwhile. */
  leaving: boolean;
  /** Disconnect: ends the session (cookie, wallet, Privy), then router.replace("/"): the landing page, never the dashboard or the connect screen. */
  signOut: () => Promise<void>;
  refresh: () => Promise<Me | null>;
  /** Connected wallet for signing (opens the connect dialog when none is connected). */
  connect: (who: "owner" | "payer") => Promise<Connected | null>;
  /** Review dialog -> wallet signature -> submit. Null when rejected/closed. */
  signTx: (cfg: TxCfg) => Promise<{ hash?: string; ledger?: number } | null>;
}
const C = createContext<Ctx | null>(null);
export const useLaci = () => { const c = useContext(C); if (!c) throw new Error("LaciProvider missing"); return c; };

const INTRO = { login: "Pick the wallet that owns your store. One wallet, one store.", switch: "Pick the wallet that owns your store. One wallet, one store.", owner: "Use the owner wallet of this treasury.", payer: "Pick the wallet you want to pay with." } as const;

export function LaciProvider({ children }: { children: ReactNode }) {
  return <ToastProvider><Inner>{children}</Inner></ToastProvider>;
}

function Inner({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [me, setMe] = useState<{ status: "loading" | "out" | "in"; address: string | null; shop: Shop | null }>({ status: "loading", address: null, shop: null });
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const wallet = useRef<Connected | null>(null);
  const [walletName, setWalletName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [loggedOut, setLoggedOut] = useState(false);
  const [leaving, setLeaving] = useState(false); const router = useRouter(); const pathname = usePathname();
  useEffect(() => { if (pathname === "/") setLeaving(false); }, [pathname]); // the landing page is reached: the guards are live again

  const apply = useCallback((m: Me | null) => setMe(m && m.address ? { status: "in", address: m.address, shop: m.merchant } : { status: "out", address: null, shop: null }), []);
  const refresh = useCallback(async () => { try { const m = await api.me(); apply(m); return m; } catch { apply(null); return null; } }, [apply]);
  useEffect(() => { installE2ePrivy(); refresh(); setWalletName(window.localStorage.getItem(WALLET_NAME_KEY)); }, [refresh]);

  const connect = useCallback((who: "login" | "switch" | "owner" | "payer") => new Promise<Connected | null>((resolve) => setDlg({ k: "connect", who, resolve })), []);
  const restoring = useRef<Promise<Connected | null> | null>(null);
  /** Session still valid but the wallet object is gone (reload / new tab): put the same wallet back without the dialog; null = could not, show the dialog. */
  const restore = useCallback((address: string) => {
    restoring.current ??= (async () => {
      try { return await restoreOwnerWallet({ address, kind: window.localStorage.getItem(WALLET_KIND_KEY), entries: await loadWallets(), privyReady: () => waitPrivy((a) => a.ready, 8_000).catch(() => null) }); }
      finally { restoring.current = null; }
    })();
    return restoring.current;
  }, []);
  const ask = useCallback(async (who: "owner" | "payer") => {
    if (wallet.current && (who === "payer" || wallet.current.address === me.address)) return wallet.current;
    let w: Connected | null = null;
    const target = restoreTarget(who, me); if (target) w = await restore(target);
    if (!w) w = await connect(who);
    if (w) { wallet.current = w; setWalletName(w.name); if (who === "owner" && w.address === me.address) rememberWallet(window.localStorage, w); }
    return w;
  }, [connect, restore, me]);

  const signInFlow = useCallback(async (kind: "login" | "switch" | "recover") => {
    let w: Connected | null;
    if (kind === "recover") { // back from Google's redirect (or an old Privy session): Privy is already logged in, so no dialog, no modal
      try { const provider = new PrivyWalletProvider(); w = { provider, name: PRIVY_ENTRY.name, address: await provider.connect() }; } catch { return null; }
    } else w = await connect(kind);
    if (!w) return null;
    setLoggedOut(false);
    if (kind === "login" && me.status === "in" && me.address === w.address) { toast("You are already using this wallet", "info"); return null; }
    let res: Me | null;
    if (w.provider.accessToken) { // Google / email (Privy): the Privy login already happened; the backend checks the token and that this address is the user's own wallet
      try { res = await api.privyLogin(await w.provider.accessToken(), w.address); }
      catch (e) { toast(errText(e) === "signin failed" ? "Sign-in failed. Please try again." : errText(e), "warn"); if (kind !== "recover") await w.provider.disconnect(); return null; } // a failed silent try keeps the Privy session: Connect wallet retries without another Google login
    } else res = await new Promise<Me | null>((resolve) => setDlg({ k: "signin", w, resolve }));
    if (!res) return null;
    wallet.current = w; setWalletName(w.name); rememberWallet(window.localStorage, w); apply(res);
    return res;
  }, [connect, me, apply, toast]);
  const signIn = useCallback(async (kind: "login" | "switch" | "recover") => { setBusy(true); try { return await signInFlow(kind); } finally { setBusy(false); } }, [signInFlow]);

  // Disconnect (the user chose to leave) ends on the landing page "/": not the dashboard and not the connect screen.
  // A session that simply expires is different: the route guard (useGuard) sends that page to /login?next=..., so the user can sign back in right there.
  const signOut = useCallback(async () => {
    setLoggedOut(true); // before anything async: /login must not sign the still-open Privy session back in
    setLeaving(true);   // before apply(null): the page the user is on must not bounce to /login while we head to "/"
    try {
      try { await api.logout(); } catch { /* cookie may already be gone */ }
      const w = wallet.current; wallet.current = null; setWalletName(null); forgetWallet(window.localStorage); apply(null);
      if (w) await w.provider.disconnect();
      const p = getPrivyApi(); if (p?.authenticated) { try { await p.logout(); } catch { /* Privy session already gone */ } } // also after a page reload, when no provider object is in memory
      toast("Disconnected", "info");
    } finally { router.replace("/"); }
  }, [apply, toast, router]);

  const signTx = useCallback(async (cfg: TxCfg) => {
    const w = await ask(cfg.expectAddress ? "owner" : "payer"); if (!w) return null;
    return new Promise<{ hash?: string; ledger?: number } | null>((resolve) => setDlg({ k: "tx", n: ++txSeq, w, cfg, resolve }));
  }, [ask]);

  const value = useMemo<Ctx>(() => ({ status: me.status, address: me.address, shop: me.shop, walletName, busy, loggedOut, leaving, signIn, signOut, refresh, connect: ask, signTx }), [me, walletName, busy, loggedOut, leaving, signIn, signOut, refresh, ask, signTx]);
  const close = () => setDlg(null);
  return (
    <C.Provider value={value}>
      {children}
      {dlg?.k === "connect" && <ConnectDialog who={dlg.who} onDone={(c) => { dlg.resolve(c); close(); }} />}
      {dlg?.k === "signin" && <SignInDialog w={dlg.w} onDone={(m) => { dlg.resolve(m); close(); }} />}
      {dlg?.k === "tx" && <TxDialog key={dlg.n} w={dlg.w} cfg={dlg.cfg} onDone={(r) => { dlg.resolve(r); close(); }} />}
    </C.Provider>
  );
}

/* ---------- connect ---------- */
function ConnectDialog({ who, onDone }: { who: "login" | "switch" | "owner" | "payer"; onDone: (c: Connected | null) => void }) {
  const [wallets, setWallets] = useState<WalletEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null); const [okId, setOkId] = useState<string | null>(null); const [err, setErr] = useState("");
  const title = who === "switch" ? "Switch account" : "Connect a wallet";
  const away = !!busy && wallets.find((w) => w.id === busy)?.ownUi === true; // Privy opens its own modal: step aside (a focus trap here would block its inputs)
  useEffect(() => { loadWallets().then(setWallets); }, []);
  async function pick(e: WalletEntry) {
    if (busy) return;
    setBusy(e.id); setErr("");
    try {
      const provider = e.create(); const address = await provider.connect();
      setOkId(e.id); await sleep(450);
      onDone({ provider, name: e.name, address });
    } catch (x: any) {
      setBusy(null);
      setErr(x instanceof WalletError && x.kind === "rejected" ? "The wallet request was declined. Nothing was shared." : x instanceof WalletError && x.kind === "unavailable" ? `${e.name} is not available in this browser.` : (x?.message ?? "Could not connect the wallet."));
    }
  }
  return (
    <Layer open={!away} label={title} onDismiss={() => onDone(null)} locked={!!busy}>
      <div className="modal-head"><h2>{title}</h2><CloseBtn onClick={() => !busy && onDone(null)} /></div>
      <p className="muted">{INTRO[who]}</p>
      <ul className="wallet-list">
        {wallets.map((w, i) => (
          <li key={w.id}>
            <button type="button" data-wallet={w.id} disabled={!!busy} className={busy === w.id ? "loading" : ""} autoFocus={i === 0} onClick={() => pick(w)}>
              <span className="w-av">{w.avatar ?? w.name[0]}</span>{w.name}
              <span className="w-end">{okId === w.id ? <span className="ok-dot"><Ico name="tick" /></span> : busy === w.id ? <span className="spin" style={{ color: "var(--teal)" }} /> : <>{w.note && <span className="chip">{w.note}</span>}›</>}</span>
            </button>
          </li>
        ))}
      </ul>
      {err && <p className="err" role="alert">{err}</p>}
    </Layer>
  );
}

/* ---------- sign-in message ---------- */
function WalletId({ w }: { w: Connected }) {
  return <div className="wallet-id"><span className="w-av">{w.name[0]}</span><div><strong>{w.name}</strong><small>{short(w.address)} · Testnet</small></div></div>;
}
function SignInDialog({ w, onDone }: { w: Connected; onDone: (m: Me | null) => void }) {
  const [view, setView] = useState<"ask" | "declined" | "working" | "error">("ask");
  const [steps, setSteps] = useState<StepState[]>(["todo", "todo"]);
  const [nonce, setNonce] = useState(""); const [err, setErr] = useState("");
  const msg = useRef(""); const cls = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    setNonce(""); setErr("");
    try { const n = await api.nonce(w.address); msg.current = n.message; setNonce(n.nonce); setView("ask"); } catch (e) { setErr(errText(e)); setView("error"); }
  }, [w.address]);
  useEffect(() => { load(); }, [load]);
  async function sign() {
    setView("working"); setSteps(["active", "todo"]);
    try {
      const signature = await w.provider.signMessage(msg.current, w.address);
      setSteps(["done", "active"]);
      const me = await api.verify(w.address, msg.current, signature);
      setSteps(["done", "done"]); await sleep(350);
      onDone(me);
    } catch (e: any) {
      if (e instanceof WalletError && e.kind === "rejected") { setView("declined"); return; }
      setErr(e instanceof WalletError ? e.message : errText(e)); setView("error");
    }
  }
  return (
    <Layer open label="Sign message" onDismiss={() => onDone(null)} locked={view === "working"}>
      <div className="modal-head"><WalletId w={w} /><CloseBtn onClick={() => onDone(null)} /></div>
      {view === "ask" && (
        <div className="sign-body swap" ref={cls}>
          <p className="muted">Laci asks you to sign a message</p><h2 className="sign-title">Sign in to Laci</h2>
          <p className="sign-note">Sign a free message to prove you own this wallet. No fee, no transaction.</p>
          <dl className="kv"><dt>Message</dt><dd className="mono sign-msg">Laci sign-in · nonce {nonce.slice(0, 8) || "…"}</dd><dt>Network fee</dt><dd>None</dd></dl>
          <div className="modal-actions"><button className="btn btn-outline" type="button" onClick={() => setView("declined")}>Cancel</button><button className="btn btn-primary" type="button" autoFocus disabled={!nonce} onClick={sign}>Sign</button></div>
        </div>)}
      {view === "working" && (
        <div className="sign-body swap"><p className="muted">Signing with {w.name}</p><h2 className="sign-title">Sign in to Laci</h2>
          <Stepper steps={["Message signed in your wallet", "Signature verified by Laci"]} states={steps} /></div>)}
      {view === "declined" && (
        <div className="sign-body swap"><h2 className="sign-title">Signature declined</h2>
          <p className="err sign-err" role="alert">You did not sign, so Laci cannot confirm this wallet is yours. Nothing was sent and no fee was charged.</p>
          <div className="modal-actions"><button className="btn btn-outline" type="button" onClick={() => onDone(null)}>Close</button><button className="btn btn-primary" type="button" autoFocus onClick={load}>Try again</button></div></div>)}
      {view === "error" && (
        <div className="sign-body swap"><h2 className="sign-title">Sign-in failed</h2>
          <p className="err sign-err" role="alert">{err}</p>
          <div className="modal-actions"><button className="btn btn-outline" type="button" onClick={() => onDone(null)}>Close</button><button className="btn btn-primary" type="button" autoFocus onClick={load}>Try again</button></div></div>)}
    </Layer>
  );
}

/* ---------- review + sign + submit ---------- */
function TxDialog({ w, cfg, onDone }: { w: Connected; cfg: TxCfg; onDone: (r: { hash?: string; ledger?: number } | null) => void }) {
  const [view, setView] = useState<"review" | "rejected" | "working" | "failed">("review");
  const base = cfg.steps ?? ["Signed in wallet", "Submitted to Stellar testnet", "Confirmed in Stellar testnet"];
  const [labels, setLabels] = useState(base);
  const [states, setStates] = useState<StepState[]>(base.map(() => "todo"));
  const [err, setErr] = useState("");
  const wrong = cfg.expectAddress && cfg.expectAddress !== w.address;
  async function approve() {
    if (wrong) { setErr("This wallet is not the owner wallet you signed in with. Connect that wallet and try again."); setView("failed"); setStates(base.map(() => "todo")); return; }
    setView("working"); setErr(""); setLabels(base);
    const st: StepState[] = base.map((_, i) => (i === 0 ? "active" : "todo")); setStates([...st]);
    const step = (i: number) => { st[i] = "done"; if (i + 1 < st.length) st[i + 1] = "active"; setStates([...st]); };
    try {
      const r = await cfg.run(w, step);
      if (r.ledger) setLabels((l) => l.map((x, i) => (i === l.length - 1 ? `Confirmed in ledger #${r.ledger!.toLocaleString("en-US")}` : x)));
      st.fill("done"); setStates([...st]); await sleep(420);
      onDone(r);
    } catch (e: any) {
      if (e instanceof WalletError && e.kind === "rejected") { setView("rejected"); return; }
      const i = st.findIndex((s) => s === "active"); if (i >= 0) st[i] = "error"; setStates([...st]);
      setErr(e instanceof WalletError ? e.message : errText(e)); setView("failed");
    }
  }
  return (
    <Layer open label={cfg.title} onDismiss={() => onDone(null)} locked={view === "working"}>
      <div className="modal-head"><WalletId w={w} /><CloseBtn onClick={() => onDone(null)} /></div>
      {view === "review" && (
        <div className="sign-body"><p className="muted">Laci asks you to review and sign</p><h2 className="sign-title">{cfg.title}</h2>
          <dl className="kv">{cfg.rows.map(([k, v], i) => <div key={i} style={{ display: "contents" }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          <div className="modal-actions"><button className="btn btn-outline" type="button" onClick={() => setView("rejected")}>Reject</button><button className="btn btn-primary" type="button" autoFocus onClick={approve} data-testid="tx-approve">{cfg.approve}</button></div></div>)}
      {view === "rejected" && (
        <div className="sign-body swap"><h2 className="sign-title">Signature rejected</h2>
          <p className="err sign-err" role="alert">You rejected the request in your wallet. Nothing was sent and no fee was charged.</p>
          <div className="modal-actions"><button className="btn btn-outline" type="button" onClick={() => onDone(null)}>Close</button><button className="btn btn-primary" type="button" autoFocus onClick={() => setView("review")}>Try again</button></div></div>)}
      {(view === "working" || view === "failed") && (
        <div className="sign-body swap"><p className="muted">Signing with {w.name}</p><h2 className="sign-title">{cfg.title}</h2>
          <Stepper steps={labels} states={states} />
          {view === "failed" && <>
            <p className="err sign-err" role="alert">{err}</p>
            <div className="modal-actions"><button className="btn btn-outline" type="button" onClick={() => onDone(null)}>Close</button><button className="btn btn-primary" type="button" autoFocus onClick={() => setView("review")}>Try again</button></div></>}
        </div>)}
    </Layer>
  );
}

/** Owner action: the backend returns an UNSIGNED XDR (source = session wallet), the wallet signs it, the backend only submits (it never holds the owner key). */
export const ownerRun = (getXdr: () => Promise<string>): TxCfg["run"] => async (w, step) => {
  const xdr = await getXdr();
  const signed = await w.provider.signTransaction(xdr, w.address);
  step(0);
  const r = await api.submit(signed);
  step(1);
  return { hash: r.hash, ledger: r.ledger };
};

/** Connect wallet -> sign the login message -> go where the session belongs (dashboard, or /register for a wallet without a shop). */
export function useLogin() {
  const a = useLaci(); const router = useRouter(); const toast = useToast(); const busy = useRef(false);
  return useCallback(async (kind: "login" | "switch" | "recover" = "login") => {
    if (busy.current) return null; busy.current = true;
    try {
      const me = await a.signIn(kind);
      if (!me) return null;
      if (!me.merchant) { toast("Wallet verified. One more step: register your business.", "info"); router.push("/register"); }
      else {
        toast(`Signed in as ${me.merchant.name}`);
        router.push(landingPath(me, window.location.search));
      }
      return me;
    } finally { busy.current = false; }
  }, [a, router, toast]);
}

/** Route guard for the merchant pages: signed out (expired session, never signed in) -> /login (remembers where to come back; not while Disconnect is heading to "/"), wallet without a shop -> /register. */
export function useGuard(opts: { needShop: boolean } = { needShop: true }) {
  const a = useLaci(); const router = useRouter();
  useEffect(() => {
    if (a.status === "out" && !a.leaving) router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
    else if (a.status === "in" && opts.needShop && !a.shop) router.replace("/register");
  }, [a.status, a.leaving, a.shop, opts.needShop, router]);
  return a.status === "in" && (!opts.needShop || !!a.shop);
}
export { shake };

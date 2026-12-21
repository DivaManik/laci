"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { LaciProvider, useLaci, useLogin } from "./LaciProvider";
import { CopyButton, Ico, useCopy, useInk } from "./ui";
import { short } from "@/lib/format";
import { brandHref } from "@/lib/brand";

/** Route key used by the mockup CSS (`body[data-route=...]`). */
export function routeKey(path: string): string {
  if (path === "/") return "home"; // the landing page: no app topbar
  if (path.startsWith("/pay")) return "pay";
  if (path.startsWith("/invoices/")) return "invoice";
  return path.split("/")[1] || "dashboard";
}
const NAV = [["dashboard", "/dashboard", "Dashboard"], ["invoices", "/invoices", "Invoices"], ["reports", "/reports", "Reports"], ["settings", "/settings", "Settings"]] as const;
const navKey = (key: string) => (key === "invoice" ? "invoices" : key);

export function Shell({ children }: { children: ReactNode }) {
  return <LaciProvider><Frame>{children}</Frame></LaciProvider>;
}

function Frame({ children }: { children: ReactNode }) {
  const path = usePathname(); const key = routeKey(path);
  useLayoutEffect(() => { document.body.dataset.route = key; }, [key]);
  if (key === "home") return <>{children}<div id="layer" /></>; // the landing page brings its own header, background and footer
  return (
    <>
      <div className="bg-grid" aria-hidden="true" />
      <div className="bg-shapes" aria-hidden="true"><i className="c1" /><i className="c2" /><i className="c3" /></div>
      <a className="skip" href="#view">Skip to content</a>
      {key !== "pay" && <Topbar routeKey={key} />}
      <main id="view" tabIndex={-1}>{children}</main>
      <div id="layer" />
      <canvas id="confetti" aria-hidden="true" />
    </>
  );
}

function Topbar({ routeKey: key }: { routeKey: string }) {
  const a = useLaci(); const copy = useCopy(); const login = useLogin();
  const [menu, setMenu] = useState<"" | "lang" | "wallet">("");
  const nav = useInk('a[aria-current="page"]', key, true);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!(e.target as Element).closest(".pop-wrap")) setMenu(""); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(""); };
    document.addEventListener("click", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("click", close); document.removeEventListener("keydown", esc); };
  }, []);
  const signed = a.status === "in";
  const name = a.shop?.name ?? null; const letter = (a.walletName ?? "G")[0];
  return (
    <header className="topbar" id="topbar">
      <div className="topbar-inner">
        <Link className="brand" href={brandHref(key, a.status)} aria-label="Laci home" data-testid="app-brand"><img className="brand-lockup" src="/assets/laci-lockup.svg" alt="Laci" width={75} height={32} /></Link>
        {key !== "login" && key !== "register" && (
          <nav className="mainnav" aria-label="Main" ref={nav}>
            {NAV.map(([k, href, label]) => <Link key={k} href={href} data-nav={k} aria-current={navKey(key) === k ? "page" : undefined}>{label}</Link>)}
            <span className="nav-ink" aria-hidden="true" />
          </nav>)}
        <div className="topbar-right">
          <span className="badge net"><span className="dot" />Testnet</span>
          <div className="pop-wrap">
            <button className="lang" type="button" id="lang" aria-haspopup="menu" aria-expanded={menu === "lang"} aria-label="Language: English" onClick={() => setMenu(menu === "lang" ? "" : "lang")}><Ico name="globe" /><span>EN</span></button>
            <div className="menu" id="lang-menu" role="menu" hidden={menu !== "lang"}>
              <button type="button" role="menuitemradio" aria-checked="true" className="menu-item">English <span className="menu-check"><Ico name="tick" /></span></button>
              <button type="button" role="menuitemradio" aria-checked="false" className="menu-item" disabled>Bahasa Indonesia <span className="menu-soon">Soon</span></button>
            </div>
          </div>
          {key !== "login" && (
            <div className="pop-wrap">
              {signed ? (
                <button className="btn btn-outline btn-sm acct" type="button" id="wallet" aria-haspopup="menu" aria-expanded={menu === "wallet"}
                  aria-label={`Account menu: ${name ?? "store not registered yet"}, wallet ${a.address}`} onClick={() => setMenu(menu === "wallet" ? "" : "wallet")}>
                  <span className="w-av sm">{letter}</span>{name && <span className="acct-biz">{name}</span>}<span className="acct-addr mono">{short(a.address!)}</span>
                </button>
              ) : <button className="btn btn-outline btn-sm" type="button" id="wallet" onClick={() => login("login")}>Connect wallet</button>}
              <div className="menu wallet-menu" id="wallet-menu" role="menu" hidden={menu !== "wallet" || !signed}>
                {signed && <>
                  <div className="menu-head"><span className="w-av">{letter}</span><div><strong>{name ?? "Store not registered yet"}</strong><small>{a.walletName ?? "Wallet"} · {short(a.address!)} · Testnet</small></div></div>
                  <button className="menu-item" type="button" onClick={() => { copy(a.address!); setMenu(""); }}>Copy address</button>
                  <button className="menu-item" type="button" onClick={() => { setMenu(""); login("switch"); }}>Switch account</button>
                  <button className="menu-item danger" type="button" onClick={async () => { setMenu(""); await a.signOut(); }}>Disconnect</button>
                </>}
              </div>
            </div>)}
        </div>
      </div>
    </header>
  );
}
export { CopyButton };

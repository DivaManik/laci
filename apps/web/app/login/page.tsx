"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLaci, useLogin } from "@/components/LaciProvider";
import { Ico, useRise } from "@/components/ui";
import { usePrivyState } from "@/lib/wallet/privy-bridge";
import { isOauthReturn, landingPath, loginRecovery } from "@/lib/wallet/login-recovery";

const PRIVY_WAIT_MS = 20_000;

export default function LoginPage() {
  const a = useLaci(); const router = useRouter(); const login = useLogin();
  const privy = usePrivyState();
  const [oauthReturn] = useState(() => typeof window !== "undefined" && isOauthReturn(window.location.search));
  const [waitedOut, setWaitedOut] = useState(false);
  const [attempted, setAttempted] = useState(false); const tried = useRef(false);
  const [working, setWorking] = useState<string | null>(null); // the silent sign-in is running (what it is doing)
  const step = loginRecovery({ session: a.status, privy, oauthReturn, attempted, loggedOut: a.loggedOut, busy: a.busy, waitedOut });
  const rise = useRise(a.status);
  // An existing session skips the screen (a signed-out view is only reached through Disconnect).
  useEffect(() => { if (a.status === "in") router.replace(landingPath({ merchant: a.shop }, window.location.search)); }, [a.status, a.shop, router]);
  // Privy already has a user (Google redirect came back, or an older Privy session) but there is no Laci session: sign in without any click.
  useEffect(() => {
    if ((step !== "sign-in" && step !== "create-wallet") || tried.current) return;
    tried.current = true; setAttempted(true); setWorking(step === "create-wallet" ? "Creating your wallet…" : "Signing you in…");
    login("recover").finally(() => setWorking(null));
  }, [step, login]);
  useEffect(() => { if (step !== "wait") return; const t = setTimeout(() => setWaitedOut(true), PRIVY_WAIT_MS); return () => clearTimeout(t); }, [step]);
  useEffect(() => { document.title = "Sign in · Laci"; }, []);
  const status = working ?? (step === "wait" ? "Signing you in…" : null);
  return (
    <div className="auth-wrap" ref={rise}><section className="card auth rise">
      <span className="logo-tile auth-logo"><Ico name="logo" /></span>
      <h1>Sign in to Laci</h1>
      {status ? <p className="muted" role="status" data-testid="login-status"><span className="spin" /> {status}</p> : <>
        <p className="muted">Connect your wallet to open your store.</p>
        <div className="form">
          <button className="btn btn-primary btn-block btn-lg" type="button" id="connect-btn" data-testid="connect-btn" autoFocus onClick={() => login("login")}><Ico name="wallet" />Connect wallet</button>
        </div></>}
    </section></div>
  );
}

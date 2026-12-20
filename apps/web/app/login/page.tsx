"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useLaci, useLogin } from "@/components/LaciProvider";
import { Ico, useRise } from "@/components/ui";

export default function LoginPage() {
  const a = useLaci(); const router = useRouter(); const login = useLogin();
  const rise = useRise(a.status);
  // An existing session skips the screen (a signed-out view is only reached through Disconnect).
  useEffect(() => { if (a.status === "in") router.replace(a.shop ? "/dashboard" : "/register"); }, [a.status, a.shop, router]);
  useEffect(() => { document.title = "Sign in · Laci"; }, []);
  return (
    <div className="auth-wrap" ref={rise}><section className="card auth rise">
      <span className="logo-tile auth-logo"><Ico name="logo" /></span>
      <h1>Sign in to Laci</h1>
      <p className="muted">Connect your wallet to open your store.</p>
      <div className="form">
        <button className="btn btn-primary btn-block btn-lg" type="button" id="connect-btn" data-testid="connect-btn" autoFocus onClick={() => login("login")}><Ico name="wallet" />Connect wallet</button>
      </div>
    </section></div>
  );
}

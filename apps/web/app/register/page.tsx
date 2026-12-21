"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLaci, useGuard } from "@/components/LaciProvider";
import { Ico, shake, useRise } from "@/components/ui";
import { cleanName, nameError, PENDING_NAME } from "@/lib/shop-name";
import { short } from "@/lib/format";
import { useNameAvailability } from "@/lib/name-check";
import { NameStatus } from "@/components/NameStatus";
import { MoveVaultCard } from "@/components/MoveVault";

export default function RegisterPage() {
  const ok = useGuard({ needShop: false });
  const a = useLaci(); const router = useRouter();
  const [name, setName] = useState(""); const [err, setErr] = useState(""); const form = useRef<HTMLFormElement>(null);
  const nameState = useNameAvailability(name);
  const rise = useRise(ok);
  useEffect(() => { document.title = "Register your business · Laci"; }, []);
  useEffect(() => { if (a.status === "in" && a.shop) router.replace("/dashboard"); }, [a.status, a.shop, router]);
  if (!ok || a.shop) return <div className="page-loading" />;
  const n = cleanName(name).length;
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const msg = nameError(name);
    if (!msg && nameState === "taken") { setErr("Name already taken."); shake(form.current); return; }
    if (msg) { setErr(msg); shake(form.current); return; }
    sessionStorage.setItem(PENDING_NAME, cleanName(name));
    router.push("/treasury");
  }
  return (
    <div className="auth-wrap" ref={rise}><section className="card auth rise">
      <span className="logo-tile auth-logo"><Ico name="logo" /></span>
      <h1>Register your business</h1>
      <p className="muted">This store belongs to <span className="chip">{a.walletName ?? "Wallet"} · {short(a.address!, 6, 6)}</span></p>
      <MoveVaultCard onMoved={() => router.replace("/dashboard")} />
      <form className="form" id="register" ref={form} noValidate onSubmit={submit}>
        <div className="field"><label htmlFor="bizname">Business name</label>
          <input className={`input${n > 50 || (err && !n) ? " bad" : ""}`} id="bizname" autoComplete="organization" spellCheck={false} maxLength={60} placeholder="e.g. Warung Sari" aria-describedby="reg-hint reg-err" autoFocus
            value={name} onChange={(e) => { setName(e.target.value); setErr(cleanName(e.target.value).length > 50 ? "Use 50 characters or fewer." : ""); }} /></div>
        <small className="muted reg-hint" id="reg-hint">2 to 50 characters. <span id="reg-count">{n}/50</span></small>
        <NameStatus state={nameState} id="reg-status" />
        <p className="err" id="reg-err" role="alert">{err}</p>
        <button className="btn btn-primary btn-block btn-lg" type="submit" id="reg-btn" disabled={nameState === "taken" || nameState === "checking"}>Create my store</button>
      </form>
    </section></div>
  );
}

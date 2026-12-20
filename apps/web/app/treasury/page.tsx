"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useLaci, useGuard } from "@/components/LaciProvider";
import { CopyButton, Ico, shake, useRise } from "@/components/ui";
import { PENDING_NAME } from "@/lib/shop-name";
import { expertContract } from "@/lib/format";

export default function TreasuryPage() {
  const ok = useGuard({ needShop: false });
  const a = useLaci(); const rise = useRise(ok);
  const [pending, setPending] = useState(""); const [err, setErr] = useState("");
  useEffect(() => { document.title = "Create your treasury · Laci"; setPending(sessionStorage.getItem(PENDING_NAME) ?? ""); }, []);
  if (!ok) return <div className="page-loading" />;
  const shop = a.shop;
  if (shop) {
    return (
      <div className="auth-wrap" ref={rise}><section className="card auth tr-card tr-done rise" aria-labelledby="tr-h">
        <span className="tr-ok" aria-hidden="true"><Ico name="tick" /></span>
        <h1 id="tr-h">Your treasury</h1>
        <p className="muted">Your store treasury.</p>
        <dl className="kv tr-sum">
          <dt>Business name</dt><dd><span className="tr-name">{shop.name}</span> {shop.name_source === "chain" && <span className="onchain">On-chain</span>}</dd>
          <dt>Contract</dt><dd className="tr-id"><span className="mono" title={shop.treasury_id}>{shop.treasury_id}</span><CopyButton className="icon-btn" aria="Copy contract address" text={shop.treasury_id} /></dd>
          <dt>Network</dt><dd>Stellar testnet</dd>
        </dl>
        <div className="tr-explorer"><a className="btn btn-outline btn-sm" href={expertContract(shop.treasury_id)} target="_blank" rel="noopener noreferrer">View on explorer<span className="sr-only"> (opens in a new tab)</span></a></div>
        <Link className="btn btn-primary btn-block btn-lg" href="/dashboard" id="tr-go">Go to dashboard</Link>
      </section></div>
    );
  }
  return (
    <div className="auth-wrap" ref={rise}><section className="card auth tr-card rise">
      <span className="logo-tile auth-logo"><Ico name="logo" /></span>
      <h1>Create your treasury</h1>
      <p className="muted">Your business name is stored in your treasury. Only your wallet can change it.</p>
      <dl className="kv tr-sum">
        <dt>Business name</dt><dd className="tr-name">{pending || "Not set"}</dd>
        <dt>Owner wallet</dt><dd className="mono">{a.address}</dd>
        <dt>Network</dt><dd>Stellar testnet</dd>
        <dt>Network fee</dt><dd>Small, paid in testnet XLM</dd>
      </dl>
      <p className="err" id="tr-err" role="alert">{err}</p>
      <button className="btn btn-primary btn-block btn-lg" type="button" id="tr-create" data-testid="tr-create"
        onClick={(e) => { setErr("Creating a treasury from the web is not available yet. Nothing was sent."); shake(e.currentTarget.closest(".tr-card")); }}>Create treasury</button>
      <small className="muted auth-foot">You sign one transaction in {a.walletName ?? "your wallet"}.</small>
    </section></div>
  );
}

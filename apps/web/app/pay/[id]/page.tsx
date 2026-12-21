"use client";
import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { decodeW } from "@laci/shared";
import { api, errText, type PayView } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { buildPayXdr, sendAndWait } from "@/lib/tx";
import { expertAccount, expertContract, expertTx, fmt, short } from "@/lib/format";
import { useLaci } from "@/components/LaciProvider";
import { remaining } from "@/lib/view";
import { brandHref } from "@/lib/brand";
import { canShare } from "@/lib/share";
import { ShareMenu } from "@/components/ShareMenu";
import { CopyButton, CountUp, Ico, Stepper, confetti, useRise, type StepState } from "@/components/ui";

const storeInitial = (n: string) => (n.match(/[A-Za-z0-9]/) ?? ["?"])[0].toUpperCase();
const storeTone = (n: string) => [...n].reduce((t, c) => t + c.charCodeAt(0), 0) % 3;
function Tip({ id, label, text, children }: { id: string; label: string; text: string; children: React.ReactNode }) {
  return <span className="tip"><button className="tip-btn" type="button" aria-label={label} aria-describedby={id}>{children}</button><span className="tip-bubble" id={id} role="tooltip">{text}</span></span>;
}
function Payee({ label, name, contract }: { label: string; name: string; contract: string | null }) {
  return (
    <div className="payee">
      <div className="payee-id">
        <span className={`payee-av tone-${storeTone(name)}`} aria-hidden="true">{storeInitial(name)}</span>
        <div className="payee-txt">
          <small className="payee-label">{label}</small>
          <div className="payee-namerow"><h2 className="payee-name" title={name} data-testid="payee-name">{name}</h2></div>
          {contract && <div className="payee-addr"><span className="mono" aria-label="Store treasury address">{short(contract, 6, 6)}</span><CopyButton className="btn btn-outline btn-sm payee-copy" aria="Copy store treasury address" text={contract} label="Copy" /></div>}
        </div>
      </div>
      {contract && <div className="payee-check"><a className="payee-link" href={expertContract(contract)} target="_blank" rel="noopener noreferrer">Check on explorer<span className="sr-only"> (opens in a new tab)</span></a>
        <Tip id="tip-info" label="About this payment" text="Funds go straight to this store's account on Stellar testnet."><Ico name="infoSm" /></Tip></div>}
    </div>
  );
}

function Pay({ id }: { id: string }) {
  const p = usePoll(() => api.pay(id), 3000, [id]);
  const cfg = usePoll(api.config, 60_000);
  const a = useLaci();
  const [qr, setQr] = useState(""); const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [prog, setProg] = useState<{ steps: string[]; states: StepState[] } | null>(null);
  const [paidBy, setPaidBy] = useState<{ hash?: string; from?: string } | null>(null);
  const [err, setErr] = useState("");
  const wasPaid = useRef<boolean | null>(null);
  const rise = useRise(p.data?.status);
  const v = p.data;
  useEffect(() => { const i = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000); return () => clearInterval(i); }, []);
  useEffect(() => { if (v?.w_address) QRCode.toDataURL(v.w_address, { margin: 1, width: 220, color: { dark: "#0F1B3D", light: "#0000" } }).then(setQr); }, [v?.w_address]);
  useEffect(() => { if (v) document.title = `Pay ${v.merchant_name} · Laci`; }, [v]);
  const settled = v ? v.status === "paid" || v.status === "overpaid" : false;
  useEffect(() => {
    if (!v) return;
    if (wasPaid.current === false && settled) setTimeout(() => { const c = document.getElementById("paid-check"); if (c) { const r = c.getBoundingClientRect(); confetti(r.left + r.width / 2, r.top + r.height / 2); } }, 520);
    wasPaid.current = settled;
  }, [settled, v]);

  if (p.error && !v) return <div className="pay-page"><div className="pay-frame"><section className="card pay-card"><h1 className="pay-amount" data-testid="not-found">Invoice not found</h1></section></div></div>;
  if (!v) return <div className="page-loading" />;
  const contract = (() => { try { return decodeW(v.w_address).contractId; } catch { return null; } })();
  const due = BigInt(v.amount_due), paid = BigInt(v.paid_total), left = due > paid ? due - paid : 0n;
  const closed = v.status === "expired" || v.status === "needs_review";
  const secs = v.due_at - now;

  async function payWallet(vw: PayView) {
    setErr("");
    const r = await a.signTx({
      title: `Send ${fmt(left)} USDC`, approve: "Approve and send", steps: ["Signed in wallet", "Submitted to Stellar testnet", "Payment confirmed on chain"],
      rows: [["To", vw.merchant_name], ["Address", <span className="mono" key="a">{short(vw.w_address, 6, 6)}</span>], ["Amount", `${fmt(left)} USDC`], ["Memo", "Not needed"], ["Network", "Stellar testnet"]],
      run: async (w, step) => {
        const xdr = await buildPayXdr(w.address, vw.w_address, left, vw.usdc_sac);
        const signed = await w.provider.signTransaction(xdr, w.address); step(0);
        const hash = await sendAndWait(signed); step(1);
        setPaidBy({ hash, from: w.address });
        return { hash };
      },
    });
    if (r) setProg({ steps: ["Payment confirmed on chain", "Matching it to this invoice"], states: ["done", "active"] });
  }
  async function payDemo(vw: PayView) {
    setErr("");
    const steps = ["Demo payer script started", "Submitted to Stellar testnet", "Payment found on chain", "Matching it to this invoice"];
    setProg({ steps, states: ["active", "todo", "todo", "todo"] });
    try {
      const r = await api.demoPay(String(vw.id));
      setPaidBy({ hash: r.hash });
      setProg({ steps, states: ["done", "done", "done", "active"] });
    } catch (e) { setProg(null); setErr(errText(e)); }
  }

  if (settled) {
    return (
      <div className="pay-page" ref={rise}><div className="pay-frame">
        <div className="pay-head"><Link className="brand" href={brandHref("pay", a.status)} aria-label="Laci home" data-testid="pay-brand"><span className="logo-tile"><Ico name="logo" /></span><span>Laci</span></Link></div>
        <section className="card paid-card" id="paid-card" data-testid="paid-banner">
          <Payee label="Paid to" name={v.merchant_name} contract={contract} />
          <div className="paid-hero">
            <div className="burst-wrap"><span className="burst" /><span className="burst b2" /><div className="check-big golden done" id="paid-check"><Ico name="check" /></div></div>
            <span className="badge paid pop" data-testid="status-badge" data-status={v.status}><span className="dot" />Paid</span>
            <p className="paid-amt"><CountUp value={v.paid_total} dur={1200} /><small>USDC</small></p>
            <p className="paid-msg">Payment detected automatically! {fmt(v.paid_total)} USDC received.</p>
          </div>
          <ol className="checkpoints">
            <li style={{ "--d": 0 } as React.CSSProperties}><span className="cp"><Ico name="tick" /></span><b>Sent</b></li>
            <li style={{ "--d": 1 } as React.CSSProperties}><span className="cp"><Ico name="tick" /></span><b>Confirmed</b></li>
            <li style={{ "--d": 2 } as React.CSSProperties}><span className="cp"><Ico name="tick" /></span><b>Matched</b><small>No memo needed</small></li>
          </ol>
          {paidBy?.hash && <>
            <div className="tx-chip"><span className="muted">Transaction</span><code>{short(paidBy.hash, 6, 6)}</code><CopyButton className="icon-btn" aria="Copy transaction hash" text={paidBy.hash} /></div>
            <div className="paid-actions"><a className="btn btn-primary btn-lg" href={expertTx(paidBy.hash)} target="_blank" rel="noopener noreferrer">View on-chain transaction</a></div></>}
          <div className={`acc${open ? " open" : ""}`}><button className="acc-btn" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Receipt details<i className="chev" /></button>
            <div className="acc-body"><div><dl className="kv"><dt>Amount</dt><dd>{fmt(v.paid_total)} USDC</dd><dt>Paid to</dt><dd>{v.merchant_name}</dd>{paidBy?.from && <><dt>From</dt><dd className="mono"><a href={expertAccount(paidBy.from)} target="_blank" rel="noopener noreferrer">{short(paidBy.from, 6, 6)}</a></dd></>}<dt>Network</dt><dd>Stellar testnet</dd></dl></div></div></div>
        </section>
        <p className="pay-foot">You can close this page. {v.merchant_name} sees the payment right away.</p>
      </div></div>
    );
  }
  return (
    <div className="pay-page" ref={rise}><div className="pay-frame">
      <div className="pay-head"><Link className="brand" href={brandHref("pay", a.status)} aria-label="Laci home" data-testid="pay-brand"><span className="logo-tile"><Ico name="logo" /></span><span>Laci</span></Link>{canShare(v.status) && <ShareMenu amount={fmt(left)} merchant={v.merchant_name} />}</div>
      <div className="pay-grid">
        <section className="card pay-card rise" id="pay-card">
          <Payee label="Paying" name={v.merchant_name} contract={contract} />
          <h1 className="pay-amount" data-testid="amount">Pay {fmt(left)} USDC</h1>
          {closed
            ? <><span className="badge expired" data-testid="status-badge" data-status={v.status}>{v.status === "expired" ? "Expired" : "Needs review"}</span><p className="pay-desc" data-testid="closed-banner">This invoice is no longer open for payment.</p></>
            : <>
              <span className="badge wait listening" data-testid="status-badge" data-status={v.status}><span className="dot" />{prog ? "Detecting payment" : "Awaiting payment"}</span>
              <span className="countdown"><svg viewBox="0 0 20 20" aria-hidden="true"><circle className="bg" cx="10" cy="10" r="8" /><circle className="fg" cx="10" cy="10" r="8" strokeDasharray="50.27" strokeDashoffset={50.27 * (1 - Math.max(0, Math.min(1, secs / 86400)))} /></svg>Expires in <b id="cd">{remaining(secs)}</b></span>
              {!prog && <div className="pay-actions" id="pay-actions">
                <button className="btn btn-primary btn-lg" type="button" data-testid="pay-wallet" onClick={() => payWallet(v)}><Ico name="wallet" />Pay {fmt(left)} USDC with wallet</button>
                {cfg.data?.demo_pay_enabled && <button className="btn btn-outline btn-lg" type="button" data-testid="pay-demo" onClick={() => payDemo(v)}>🧪 Pay with demo script <span className="tag">demo</span></button>}
              </div>}
              {err && <p className="err" role="alert" data-testid="pay-error">{err}</p>}
              {prog && <div className="pay-progress" id="pay-progress" data-testid="pay-state"><Stepper steps={prog.steps} states={prog.states} /></div>}
            </>}
        </section>
        <section className="card qr-card rise">
          <div className="qr-frame golden"><span className="qr-scan" />{qr && <img src={qr} alt="QR code of the pay-to address" data-testid="w-qr" style={{ width: "100%", height: "100%" }} />}</div>
          <p className="qr-hint">Scan with a Stellar wallet, or copy the address</p>
          <div className="addr"><code data-testid="w-address">{v.w_address}</code><CopyButton aria="Copy pay-to address" text={v.w_address} label="Copy" /></div>
          <div className={`acc${open ? " open" : ""}`} id="manual"><button className="acc-btn" type="button" aria-expanded={open} aria-controls="manual-body" onClick={() => setOpen(!open)}>Pay manually<i className="chev" /></button>
            <div className="acc-body" id="manual-body"><div><ol><li>Open a Stellar wallet that holds USDC on testnet.</li><li>Send exactly {fmt(left)} USDC to the address above.</li><li>No memo needed. This address belongs to this payment only, and Laci detects it automatically.</li></ol></div></div></div>
        </section>
      </div>
      <p className="pay-foot">Stellar testnet. No real money moves.</p>
    </div></div>
  );
}
export default function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = use(params); return <Pay id={id} />; }

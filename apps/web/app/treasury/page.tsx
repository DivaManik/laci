"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ownerRun, useLaci, useGuard } from "@/components/LaciProvider";
import { CopyButton, Ico, Stepper, shake, useInk, useRise, type StepState } from "@/components/ui";
import { Select } from "@/components/Select";
import { api, errText, type CreateResult, type CreateRules } from "@/lib/api";
import { PENDING_NAME } from "@/lib/shop-name";
import { expertContract } from "@/lib/format";
import { createStates, parseWeeklyWhole, rulesLine, CREATE_PRESETS, CREATE_STEPS, DEFAULT_CREATE_PRESET, DEFAULT_CREATE_WEEKLY, PAUSE_STEP, WEEKLY_ERROR } from "@/lib/create";
import type { PresetName } from "@laci/shared";

export default function TreasuryPage() {
  const ok = useGuard({ needShop: false });
  const a = useLaci(); const rise = useRise(ok); const router = useRouter();
  const [pending, setPending] = useState<string | null>(null); const [err, setErr] = useState("");
  const [taken, setTaken] = useState(false); const [busy, setBusy] = useState(false); const [states, setStates] = useState<StepState[] | null>(null);
  const [preset, setPreset] = useState<PresetName>(DEFAULT_CREATE_PRESET); const [weekly, setWeekly] = useState(DEFAULT_CREATE_WEEKLY); const [autopilot, setAutopilot] = useState(true);
  const seg = useInk('[aria-selected="true"]', autopilot);
  const fresh = useRef(false); // true once this page created the treasury, so the summary stays instead of redirecting
  useEffect(() => { document.title = "Create your treasury · Laci"; setPending(sessionStorage.getItem(PENDING_NAME) ?? ""); }, []);
  // A wallet that already has a store goes to its dashboard; a wallet without a name typed goes back to register.
  useEffect(() => {
    if (!ok || pending === null) return;
    if (a.shop && !fresh.current) router.replace("/dashboard");
    else if (!a.shop && !pending) router.replace("/register");
  }, [ok, pending, a.shop, router]);
  if (!ok || pending === null || (!a.shop && !pending) || (a.shop && !fresh.current)) return <div className="page-loading" />;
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

  /** One idempotent backend call per round: fund -> (you sign the USDC trustline) -> deploy -> register. A failed round can simply be repeated. */
  async function create(card: Element | null) {
    if (busy) return;
    const w = parseWeeklyWhole(weekly);
    if (w === null) { setErr(WEEKLY_ERROR); shake(card); return; }
    const rules: CreateRules = { preset, weekly_outflow: w, autopilot }; const stp = !autopilot; // stp: the store starts paused (the owner signs set_paused once more)
    setBusy(true); setErr(""); setTaken(false); setStates(createStates(null, stp));
    try {
      let res: CreateResult = await api.createTreasury(pending!, rules);
      if (res.status === "needs_signature" && res.step === "trustline") {
        setStates(createStates(res.steps, stp));
        const first = res; let last: CreateResult | null = null;
        const signed = await a.signTx({
          title: "Add USDC to your account", approve: "Sign", expectAddress: a.address ?? undefined,
          rows: [["Asset", "USDC (test)"], ["Network", "Stellar testnet"], ["Network fee", "Tiny, from your account"]],
          steps: ["Signed in your wallet", "Treasury deployed"],
          run: async (w, step) => {
            const signedXdr = await w.provider.signTransaction(first.xdr, w.address);
            step(0);
            last = await api.createTreasury(pending!, rules, signedXdr);
            step(1);
            return { hash: last.status === "done" ? last.deploy_tx ?? undefined : undefined };
          },
        });
        if (!signed || !last) { setStates(createStates(first.steps, stp)); setErr("Nothing was sent. Press Create treasury to continue."); setBusy(false); return; }
        res = last;
      }
      if (res.status === "needs_signature" && res.step === "pause") {
        setStates(createStates(res.steps, true)); const pauseXdr = res.xdr;
        const paused = await a.signTx({
          title: "Pause autopilot", approve: "Sign", expectAddress: a.address ?? undefined,
          rows: [["Call", <span className="mono" key="c">set_paused(true)</span>], ["Network", "Stellar testnet"]],
          run: ownerRun(async () => pauseXdr),
        });
        if (!paused) { setErr("Your treasury is ready but Autopilot is still on. Press Create treasury to pause it."); setBusy(false); return; }
        res = await api.createTreasury(pending!, rules);
      }
      if (res.status !== "done") throw new Error("The treasury was not finished. Try again.");
      setStates(createStates(res.steps, stp));
      fresh.current = true; sessionStorage.removeItem(PENDING_NAME);
      await a.refresh();
    } catch (e) {
      const nameTaken = (e as { body?: { error?: string } })?.body?.error === "name_taken"; // lost a race: somebody took the name after the check on /register
      setTaken(nameTaken); setErr(nameTaken ? "Name already taken. Choose another name." : errText(e)); setStates(null); shake(card);
    } finally { setBusy(false); }
  }
  const wk = parseWeeklyWhole(weekly);
  return (
    <div className="auth-wrap" ref={rise}><section className="card auth tr-card rise">
      <span className="logo-tile auth-logo"><Ico name="logo" /></span>
      <h1>Create your treasury</h1>
      <p className="muted">Your business name is stored in your treasury. Only your wallet can change it.</p>
      <dl className="kv tr-sum">
        <dt>Business name</dt><dd className="tr-name">{pending}</dd>
        <dt>Owner wallet</dt><dd className="mono">{a.address}</dd>
        <dt>Network</dt><dd>Stellar testnet</dd>
        <dt>Network fee</dt><dd>Small, paid in testnet XLM</dd>
      </dl>
      <div className="tr-rules">
        <div className="field"><label id="tr-preset-l">Preset</label>
          <Select id="tr-preset" labelId="tr-preset-l" testid="tr-preset" value={preset} onChange={setPreset} options={CREATE_PRESETS} /></div>
        <div className="field"><label htmlFor="tr-weekly">Weekly spending</label>
          <div className="input-wrap"><input className={`input has-suffix${wk === null ? " bad" : ""}`} id="tr-weekly" data-testid="tr-weekly" inputMode="numeric" autoComplete="off" disabled={busy} value={weekly} onChange={(e) => setWeekly(e.target.value)} aria-invalid={wk === null} /><span className="suffix">USDC</span></div></div>
        <p className="tr-line" data-testid="tr-rules-line" aria-live="polite">{wk === null ? <span className="err">{WEEKLY_ERROR}</span> : rulesLine(preset, wk)}</p>
        <div className="tr-auto"><span id="tr-auto-l">Autopilot</span>
          <div className="seg" role="tablist" aria-labelledby="tr-auto-l" ref={seg}>
            {([true, false] as const).map((on) => <button key={String(on)} type="button" role="tab" data-testid={`tr-autopilot-${on ? "on" : "off"}`} aria-selected={autopilot === on} disabled={busy} onClick={() => setAutopilot(on)}>{on ? "On" : "Off"}</button>)}<span className="seg-ink" />
          </div></div>
      </div>
      {states && <Stepper steps={autopilot ? CREATE_STEPS : [...CREATE_STEPS, PAUSE_STEP]} states={states} />}
      <p className="err" id="tr-err" role="alert">{err}</p>
      {taken && <Link className="btn btn-outline btn-block" href="/register" id="tr-rename" data-testid="tr-rename">Change name</Link>}
      <button className="btn btn-primary btn-block btn-lg" type="button" id="tr-create" data-testid="tr-create" disabled={busy || wk === null}
        onClick={(e) => create(e.currentTarget.closest(".tr-card"))}>{busy ? "Creating…" : "Create treasury"}</button>
      <small className="muted auth-foot">You sign one transaction in {a.walletName ?? "your wallet"}.</small>
    </section></div>
  );
}

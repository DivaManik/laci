"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatUsdc, parseUsdc } from "@laci/shared";
import { api, type TreasuryView } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { cleanName, nameError } from "@/lib/shop-name";
import { normalizeName } from "@laci/shared";
import { useNameAvailability } from "@/lib/name-check";
import { NameStatus } from "@/components/NameStatus";
import { fmt, fmtNum, short, timeLabel } from "@/lib/format";
import { PRESET_INFO, PRESET_KEYS, RULE_FIELDS, matchPreset, parseWeekly, rulesOf, sameParams, summary, toParams, toText, type PresetKey, type RuleKey } from "@/lib/rules";
import { ownerRun, useGuard, useLaci } from "@/components/LaciProvider";
import { CloseBtn, Ico, Layer, shake, useRise, useToast } from "@/components/ui";
import { ZoneBar } from "@/components/ZoneBar";
import { MoveVaultCard } from "@/components/MoveVault";

const emptyCustom = (): Record<RuleKey, string> => ({ target_op: "", refill_below: "", sweep_above: "", min_action: "", max_in_vault: "0" });

export default function SettingsPage() {
  const ok = useGuard(); const a = useLaci(); const toast = useToast();
  const t = usePoll(api.treasury, 5000); const act = usePoll(() => api.activity(100), 15000);
  const [init, setInit] = useState(false);
  const [weekly, setWeekly] = useState("500"); const [preset, setPreset] = useState<PresetKey>("balanced");
  const [custom, setCustom] = useState(emptyCustom()); const [tryVal, setTryVal] = useState<number | null>(null);
  const [flash, setFlash] = useState(false); const [popOpen, setPopOpen] = useState(false);
  const [dest, setDest] = useState(""); const [wamt, setWamt] = useState(""); const [werr, setWerr] = useState(""); const wform = useRef<HTMLFormElement>(null);
  const [nameOpen, setNameOpen] = useState(false); const [nameResult, setNameResult] = useState<string | null>(null); const [nameShown, setNameShown] = useState<string | null>(null);
  const rise = useRise(init);
  useEffect(() => { document.title = "Settings · Laci"; }, []);
  const T = t.data;
  // Start from what is on-chain (once).
  useEffect(() => {
    if (!T || init) return;
    const on = toParams(T.config.params); const w = parseWeekly(T.weekly_outflow);
    const k = matchPreset(on, w);
    setPreset(k); setWeekly(T.weekly_outflow); setCustom({ target_op: toText(on.target_op), refill_below: toText(on.refill_below), sweep_above: toText(on.sweep_above), min_action: toText(on.min_action), max_in_vault: toText(on.max_in_vault) });
    setInit(true);
  }, [T, init]);
  useEffect(() => { if (!popOpen) return; const c = (e: MouseEvent) => { if (!(e.target as Element).closest(".cf-pop")) setPopOpen(false); }; const k = (e: KeyboardEvent) => { if (e.key === "Escape") setPopOpen(false); }; document.addEventListener("click", c); document.addEventListener("keydown", k); return () => { document.removeEventListener("click", c); document.removeEventListener("keydown", k); }; }, [popOpen]);
  const W = parseWeekly(weekly);
  const draft = useMemo(() => rulesOf(preset, W, custom), [preset, W, custom]);
  if (!ok) return <div className="page-loading" />;
  if (!T) return <div className="page-loading" />;
  const on = toParams(T.config.params);
  const same = !!draft.params && sameParams(draft.params, on) && matchPreset(on, W) === preset;
  const shown = draft.params ?? on;
  const paused = T.config.paused; const avail = BigInt(T.balances.total);
  const pausedAt = paused ? act.data?.items.find((i) => i.source === "treasury" && i.detail === "paused" && i.data_json && JSON.parse(i.data_json).paused === true) : undefined;
  const treasuryName = nameShown ?? T.name ?? a.shop?.name ?? "";
  const onchainName = T.name_source === "chain";
  const preview = (k: PresetKey) => (k === "custom" ? null : rulesOf(k, W, custom).params);
  const label = PRESET_INFO[preset].label;
  const onKey = matchPreset(on, W);

  async function saveRules() {
    if (!draft.params) return;
    const p = draft.params;
    const r = await a.signTx({
      title: `Save ${label} rules`, approve: "Approve and save", expectAddress: a.address ?? undefined,
      rows: [["Call", <span className="mono" key="c">set_params</span>], ["Target", `${fmtNum(p.target_op)} USDC`], ["Refill below", `${fmtNum(p.refill_below)} USDC`], ["Sweep above", `${fmtNum(p.sweep_above)} USDC`], ["Minimum move", `${fmtNum(p.min_action)} USDC`], ["Max in vault", p.max_in_vault ? `${fmtNum(p.max_in_vault)} USDC` : "No limit"]],
      run: ownerRun(async () => (await api.paramsXdr(preset === "custom" ? { preset, custom: { target_op: toText(p.target_op), refill_below: toText(p.refill_below), sweep_above: toText(p.sweep_above), min_action: toText(p.min_action), max_in_vault: toText(p.max_in_vault) } } : { preset, weekly_outflow: weekly.replace(/,/g, "") })).xdr),
    });
    if (!r) return;
    setFlash(true); setTimeout(() => setFlash(false), 900); toast(`${label} rules saved on-chain`);
    await t.reload();
  }
  async function togglePause() {
    const pausing = !paused;
    const r = await a.signTx({
      title: pausing ? "Pause autopilot" : "Resume autopilot", approve: pausing ? "Approve pause" : "Approve resume", expectAddress: a.address ?? undefined,
      rows: [["Contract", <>Treasury <span className="mono">{short(T!.treasury_id, 6, 6)}</span></>], ["Call", <span className="mono" key="c">set_paused({String(pausing)})</span>], ["Effect", pausing ? "Sweeps and refills stop" : "Sweeps and refills start again"]],
      run: ownerRun(async () => (await api.pauseXdr(pausing)).xdr),
    });
    if (!r) return;
    toast(pausing ? "Autopilot paused" : "Autopilot resumed", pausing ? "warn" : "ok");
    await t.reload(); act.reload();
  }
  async function withdrawVault() {
    const v = BigInt(T!.balances.vault_value);
    const r = await a.signTx({
      title: "Withdraw from vault", approve: "Approve withdrawal", expectAddress: a.address ?? undefined,
      rows: [["Contract", <>Treasury <span className="mono">{short(T!.treasury_id, 6, 6)}</span></>], ["Call", <span className="mono" key="c">vault_withdraw_all</span>], ["Amount", `About ${fmt(v)} USDC`], ["Effect", "All vault money returns to your treasury cash"]],
      run: ownerRun(async () => (await api.vaultWithdrawXdr()).xdr),
    });
    if (!r) return;
    toast(`Withdrew ${fmt(v)} USDC from the vault`);
    await t.reload(); act.reload();
  }
  async function withdraw(e: React.FormEvent) {
    e.preventDefault(); setWerr("");
    const d = dest.trim();
    if (!/^G[A-Z2-7]{55}$/.test(d)) { setWerr("Enter a destination address that starts with G."); shake(wform.current); return; }
    let v: bigint | null = null; try { v = parseUsdc(wamt.replace(/,/g, "")); } catch { v = null; }
    if (v === null || v > avail) { setWerr(avail > 0n ? `Enter an amount between 0.01 and ${fmt(avail)} USDC.` : "Nothing to withdraw yet. Your treasury is empty."); shake(wform.current); return; }
    const amt = formatUsdc(v).replace(/\.?0+$/, "");
    const r = await a.signTx({
      title: `Withdraw ${fmt(v)} USDC`, approve: "Approve withdrawal", expectAddress: a.address ?? undefined,
      rows: [["From", <>Treasury <span className="mono">{short(T!.treasury_id, 6, 6)}</span></>], ["To", <span className="mono" key="t">{short(d, 6, 6)}</span>], ["Amount", `${fmt(v)} USDC`]],
      run: ownerRun(async () => (await api.withdrawXdr(d, amt)).xdr),
    });
    if (!r) return;
    toast(`Withdrawal of ${fmt(v)} USDC confirmed`); setWamt(""); setDest("");
    await t.reload();
  }
  async function renamed(name: string, hash?: string) {
    setNameShown(name); setNameResult(`Name updated.${hash ? ` Transaction ${short(hash, 6, 6)}` : ""}`); toast("Business name updated");
    for (let n = 0; n < 5; n++) { await new Promise((x) => setTimeout(x, 2500)); await a.refresh(); await t.reload(); }
  }
  const customErr = preset === "custom" ? draft.error : "";
  return (
    <div className="page" ref={rise}>
      <div className="page-head rise"><div><h1>Settings</h1><p className="page-sub">Cash autopilot rules</p></div></div>
      <div className="phi" style={{ marginTop: 0 }}>
        <div className="stack">
          <section className="card rise" id="tr-name-card" aria-labelledby="tr-name-h">
            <div className="card-head"><h2 id="tr-name-h">Business name</h2></div>
            <div className="tr-name-row"><div className="tr-name-main"><strong className="tr-name" id="tr-name-val" data-testid="biz-name">{treasuryName}</strong>{onchainName && <span className="onchain">On-chain</span>}</div>
              <button className="btn btn-outline btn-sm" type="button" id="tr-edit" data-testid="edit-name" onClick={() => setNameOpen(true)}>Edit</button></div>
            {onchainName && <p className="muted tr-name-note">Only your wallet can change it.</p>}
            <p className="tr-result" id="tr-result" role="status" aria-live="polite">{nameResult && <><Ico name="tick" /><span>{nameResult}</span></>}</p>
          </section>
          <section className="card rise"><div className="card-head"><h2>Cash rules</h2></div>
            <div className={`field weekly${preset === "custom" ? " off" : ""}`}><label htmlFor="weekly">Weekly spending</label>
              <div className="input-wrap"><input className={`input has-suffix${W === null ? " bad" : ""}`} id="weekly" data-testid="weekly-input" inputMode="decimal" autoComplete="off" disabled={preset === "custom"} value={weekly} onChange={(e) => setWeekly(e.target.value)} /><span className="suffix">USDC</span></div></div>
            <fieldset className="presets" id="presets"><legend>Preset</legend>
              {PRESET_KEYS.map((k) => { const pv = k === "custom" ? (draft.params && preset === "custom" ? draft.params : on) : preview(k); const sel = preset === k;
                return (
                  <label key={k} className={`preset ${sel ? "sel golden" : ""}`} data-preset={k}>
                    <input type="radio" name="preset" value={k} checked={sel} data-testid={`preset-${k}`} onChange={() => { setPreset(k); setTryVal(null); }} />
                    <span className="body">
                      <span className="p-top"><strong>{PRESET_INFO[k].label}{onKey === k && <span className="onchain">On-chain</span>}</strong><span className="radio" aria-hidden="true" /></span>
                      <span className="d">{PRESET_INFO[k].desc}</span>
                      <span className="p-nums"><span>Keep <b>{pv ? fmtNum(pv.target_op) : "—"}</b></span><span>Save above <b>{pv ? fmtNum(pv.sweep_above) : "—"}</b></span></span>
                    </span></label>); })}
            </fieldset>
            <div className="custom-fields" id="custom-fields" hidden={preset !== "custom"}>
              <div className="cf-head"><span className="cf-title">Custom</span>
                <span className={`cf-pop${popOpen ? " open" : ""}`}><button className="tip-btn" type="button" aria-label="What the custom values mean" aria-describedby="cf-pop-box" onClick={() => setPopOpen(!popOpen)}><Ico name="infoSm" /></button>
                  <span className="cf-pop-box" id="cf-pop-box" role="tooltip">{RULE_FIELDS.map(([k, l, tx]) => <span className="cf-pop-row" key={k}><b>{l}</b><span>{tx}</span></span>)}</span></span></div>
              <div className="cf-grid">{RULE_FIELDS.map(([k, l]) => (
                <div className="field" key={k}><label htmlFor={`cf-${k}`}>{l}</label><div className="input-wrap"><input className={`input has-suffix${customErr && !custom[k].trim() ? " bad" : ""}`} id={`cf-${k}`} data-testid={`cf-${k}`} inputMode="decimal" autoComplete="off" value={custom[k]} onChange={(e) => setCustom({ ...custom, [k]: e.target.value })} /><span className="suffix">USDC</span></div></div>))}</div>
              <p className="err" id="cf-err" role="alert">{customErr}</p>
              <p className="cf-summary" id="cf-summary" aria-live="polite" hidden={!(preset === "custom" && draft.params)}>{draft.params && preset === "custom" ? summary(draft.params) : ""}</p>
            </div></section>
          <section className="card rise" id="numbers">
            <div className="card-head"><h2>Numbers preview</h2><span className="muted" style={{ fontSize: 13 }}>Values in USDC</span></div>
            <div className="nums">
              {(["target_op", "refill_below", "sweep_above", "min_action"] as const).map((k) => <div className="n" key={k}><span>{RULE_FIELDS.find((f) => f[0] === k)![1]}</span><b data-num={k} data-testid={`pv-${k}`}>{fmtNum(shown[k])}</b><small>USDC</small></div>)}
              <div className="n"><span>Vault limit</span><b data-num="max_in_vault" data-testid="pv-max_in_vault">{shown.max_in_vault ? fmtNum(shown.max_in_vault) : "No limit"}</b><small hidden={!shown.max_in_vault}>USDC</small></div>
            </div>
            <ZoneBar p={shown} now={BigInt(T.balances.op)} tryVal={tryVal} setTry={setTryVal} />
            <div className={`onchain-row${same ? "" : " diff"}${flash ? " flash" : ""}`} id="onchain-row" data-testid="onchain-row">
              <span className="ok-ico"><Ico name={same ? "tick" : "bang"} /></span>
              <span>On-chain now: <b>{PRESET_INFO[onKey].label}</b>{same ? "" : `. ${preset === onKey ? `Save to update ${label}.` : `Save to switch to ${label}.`}`}</span></div>
            <button className="btn btn-primary btn-block btn-lg" type="button" id="save" data-testid="save-params" disabled={same || !draft.params} onClick={saveRules}>Save (sign with owner wallet)</button>
          </section>
        </div>
        <div className="stack">
          <MoveVaultCard onMoved={async () => { await t.reload(); act.reload(); }} />
        <section className="card emerg rise" id="emerg">
          <div className="card-head"><h2>Emergency controls</h2></div>
          {paused ? <div className="pause-banner"><Ico name="pause" />Autopilot paused{pausedAt ? ` at ${timeLabel(pausedAt.ts)}` : ""}. Cash stays where it is.</div>
            : <p className="muted" style={{ marginBottom: "var(--f2)" }}>Pause stops all sweeps and refills. Your cash stays where it is.</p>}
          <button className={`btn ${paused ? "btn-primary" : "btn-danger"} btn-block`} type="button" data-testid="toggle-pause" onClick={togglePause}>{paused ? "Resume autopilot" : "Pause autopilot"}</button>
          <button className="btn btn-outline btn-block" type="button" data-testid="vault-withdraw" style={{ marginTop: "var(--f2)" }} disabled={BigInt(T.balances.vault_shares) <= 0n} onClick={withdrawVault}><span style={{ display: "grid", gap: 2, textAlign: "center" }}>Withdraw from vault<small className="muted" data-testid="vault-withdraw-value">{fmt(T.balances.vault_value)} USDC in vault</small></span></button>
          <hr />
          <h3>Withdraw funds</h3>
          <form className="form" id="withdraw" ref={wform} noValidate onSubmit={withdraw}>
            <div className="field"><label htmlFor="dest">Destination address</label><input className={`input${werr && /address/i.test(werr) ? " bad" : ""}`} id="dest" data-testid="withdraw-to" placeholder="G… address" autoComplete="off" spellCheck={false} value={dest} onChange={(e) => setDest(e.target.value)} /></div>
            <div className="field"><label htmlFor="wamt">Amount (USDC)</label><div className="input-wrap"><input className={`input has-suffix has-max${werr && !/address/i.test(werr) ? " bad" : ""}`} id="wamt" data-testid="withdraw-amount" inputMode="decimal" placeholder="0.00" autoComplete="off" value={wamt} onChange={(e) => setWamt(e.target.value)} /><button className="max" type="button" onClick={() => setWamt(formatUsdc(avail).replace(/\.?0+$/, "") || "0")}>Max</button><span className="suffix">USDC</span></div>
              <small className="muted">Available {fmt(avail)} USDC</small></div>
            <p className="err" id="w-err" role="alert">{werr}</p>
            <button className="btn btn-outline btn-block" type="submit" data-testid="withdraw-btn">Withdraw funds</button>
          </form>
        </section>
        </div>
      </div>
      <NameDialog open={nameOpen} current={treasuryName} onClose={() => setNameOpen(false)} treasury={T} onSaved={renamed} />
    </div>
  );
}

function NameDialog({ open, current, onClose, treasury, onSaved }: { open: boolean; current: string; onClose: () => void; treasury: TreasuryView; onSaved: (name: string, hash?: string) => void }) {
  const a = useLaci(); const toast = useToast();
  const [name, setName] = useState(current); const [err, setErr] = useState(""); const form = useRef<HTMLFormElement>(null);
  useEffect(() => { if (open) { setName(current); setErr(""); } }, [open, current]);
  const n = cleanName(name).length;
  const nameState = useNameAvailability(open ? name : "", (c) => normalizeName(c) === normalizeName(current)); // the shop's own name never conflicts with itself
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const msg = nameError(name);
    if (!msg && nameState === "taken") { setErr("Name already taken."); shake(form.current); return; }
    if (msg) { setErr(msg); shake(form.current); return; }
    const next = cleanName(name);
    if (next === current) { onClose(); toast("Name is unchanged", "info"); return; }
    onClose();
    const r = await a.signTx({
      title: "Change your business name", approve: "Approve and save", expectAddress: a.address ?? undefined,
      rows: [["Call", <span className="mono" key="c">set_name</span>], ["Contract", <span className="mono" key="k">{short(treasury.treasury_id, 6, 6)}</span>], ["Change", <>{current} → <span className="tr-name">{next}</span></>], ["Signer", <span className="mono" key="s">{short(a.address ?? "", 6, 6)}</span>], ["Network fee", "Small, in testnet XLM"]],
      run: ownerRun(async () => (await api.nameXdr(next)).xdr),
    });
    if (r) onSaved(next, r.hash);
  }
  return (
    <Layer open={open} label="Edit business name" onDismiss={onClose}>
      <div className="modal-head"><h2>Edit business name</h2><CloseBtn onClick={onClose} /></div>
      <form className="form tr-name-form" id="tr-name-form" ref={form} noValidate onSubmit={submit}>
        <div className="field"><label htmlFor="tr-newname">Business name</label><input className={`input${n > 50 ? " bad" : ""}`} id="tr-newname" data-testid="name-input" autoComplete="organization" spellCheck={false} maxLength={60} autoFocus value={name} onChange={(e) => { setName(e.target.value); setErr(cleanName(e.target.value).length > 50 ? "Use 50 characters or fewer." : ""); }} /></div>
        <small className="muted" id="tr-hint">2 to 50 characters. <span id="tr-count">{n}/50</span></small>
        <NameStatus state={nameState} id="tr-status" />
        <p className="err" id="tr-newerr" role="alert">{err}</p>
        <p className="fine tr-edit-note">Saving signs one transaction with your wallet. Only your wallet can change this name.</p>
        <div className="modal-actions"><button className="btn btn-outline" type="button" onClick={onClose}>Cancel</button><button className="btn btn-primary" type="submit" data-testid="name-continue" disabled={nameState === "taken" || nameState === "checking"}>Continue to sign</button></div>
      </form>
    </Layer>
  );
}

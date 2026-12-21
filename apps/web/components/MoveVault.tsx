"use client";
import { useState } from "react";
import { api, errText, type VaultMoveInfo, type VaultMoveStep } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { fmt, short } from "@/lib/format";
import { ownerRun, useLaci } from "@/components/LaciProvider";
import { useToast } from "@/components/ui";

const LABEL: Record<string, string> = { exit: "Exit", empty: "Withdraw", release: "Name", create: "Create", fund: "Fund", set_vault: "Switch" };

/** What the wallet shows for each owner step (one line each, no prose). */
function rowsFor(r: Extract<VaultMoveStep, { status: "needs_signature" }>, info: VaultMoveInfo | null) {
  const call = (fn: string) => ["Call", <span className="mono" key="c">{fn}</span>] as [string, React.ReactNode];
  const amount = r.amount ? (["Amount", `${fmt(r.amount)} USDC`] as [string, React.ReactNode]) : null;
  switch (r.step) {
    case "exit": return { title: "Leave the old vault", rows: [call("vault_withdraw_all"), ...(amount ? [amount] : [])] };
    case "empty": return { title: "Take your cash out", rows: [call("withdraw"), ...(amount ? [amount] : []), ["To", "Your wallet"] as [string, React.ReactNode]] };
    case "fund": return { title: "Fund the new treasury", rows: [call("transfer"), ...(amount ? [amount] : []), ["To", <span className="mono" key="t">{short(info?.migration?.new_treasury ?? "", 6, 6)}</span>] as [string, React.ReactNode]] };
    default: return { title: "Switch vault", rows: [call("set_vault"), ["Vault", <span className="mono" key="v">{short(info?.target_vault ?? "", 6, 6)}</span>] as [string, React.ReactNode]] };
  }
}

/** "Move to new vault" (spec 8.8.3): shown only when this wallet's shop sits on another vault than the one new shops use. One button; "Continue" when a move is half done. */
export function MoveVaultCard({ onMoved }: { onMoved?: () => void | Promise<void> }) {
  const a = useLaci(); const toast = useToast();
  const poll = usePoll(api.vaultInfo, 10000);
  const [busy, setBusy] = useState(false);
  const info = poll.data;
  if (!info || !info.needed || !info.can_move) return null;
  const open = !!info.migration;

  async function run() {
    setBusy(true);
    try {
      for (let i = 0; i < 12; i++) {
        const r = await api.vaultChange();
        if (r.status === "done") { toast("Moved to the new vault"); await a.refresh(); await poll.reload(); await onMoved?.(); return; }
        const v = rowsFor(r, info);
        const signed = await a.signTx({ title: v.title, approve: "Approve", expectAddress: a.address ?? undefined, rows: v.rows, run: ownerRun(async () => r.xdr) });
        if (!signed) { await poll.reload(); return; } // cancelled: the button says Continue
        await poll.reload();
      }
    } catch (e) { toast(errText(e), "warn"); await poll.reload(); } finally { setBusy(false); }
  }

  return (
    <section className="card rise" data-testid="move-vault">
      <div className="card-head"><h2>Vault</h2>{open && <span className="chip" data-testid="move-state">{LABEL[info.migration!.step] ?? info.migration!.step}</span>}</div>
      <ol className="move-steps" data-testid="move-steps">{info.steps.map((s) => <li key={s.id} data-state={s.state}>{LABEL[s.id] ?? s.id}</li>)}</ol>
      {open && info.migration!.error && <p className="err" role="alert" data-testid="move-error">{info.migration!.error}</p>}
      <button className="btn btn-primary btn-block" type="button" data-testid="move-btn" disabled={busy} onClick={run}>{busy ? "Working…" : open ? "Continue" : "Move to new vault"}</button>
    </section>
  );
}

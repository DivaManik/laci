import { formatUsdc } from "@laci/shared";
import type { ActivityItem } from "@/lib/api";
import { ACTION_LABEL, expertTx, short, when } from "@/lib/labels";

export function ActivityTable({ items }: { items: ActivityItem[] }) {
  if (!items.length) return <p className="text-sm text-slate-500">Belum ada aktivitas.</p>;
  return (
    <div className="overflow-x-auto"><table className="w-full text-left text-sm" data-testid="activity-table">
      <thead className="text-xs uppercase text-slate-500"><tr><th className="py-1 pr-2">Waktu</th><th className="pr-2">Aksi</th><th className="pr-2">USDC</th><th className="pr-2">Alasan</th><th>Tx</th></tr></thead>
      <tbody>{items.map((a) => (
        <tr key={a.source + a.id} className="border-t border-slate-100 align-top" data-testid="activity-row">
          <td className="py-1.5 pr-2 whitespace-nowrap text-xs">{when(a.ts)}</td>
          <td className="pr-2">{ACTION_LABEL[a.detail] ?? a.detail}{a.source === "payment" && a.ref ? ` → #${a.ref}` : ""}{a.source === "payment" && a.detail === "unmatched" ? " (tak dikenal)" : ""}</td>
          <td className="pr-2 whitespace-nowrap">{a.amount ? formatUsdc(BigInt(a.amount), 2) : "—"}</td>
          <td className="pr-2 text-xs text-slate-600" data-testid="reason">{a.reason ?? (a.source === "payment" ? "Pembayaran USDC masuk ke treasury." : "")}</td>
          <td>{a.tx_hash ? <a className="text-xs underline" href={expertTx(a.tx_hash)} target="_blank" rel="noreferrer" data-testid="tx-link">{short(a.tx_hash, 4)}</a> : "—"}</td>
        </tr>))}</tbody>
    </table></div>
  );
}

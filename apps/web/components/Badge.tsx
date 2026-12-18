import { STATUS_COLOR, STATUS_LABEL } from "@/lib/labels";
export function Badge({ status }: { status: string }) {
  return <span data-testid="status-badge" data-status={status} className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_COLOR[status] ?? "bg-slate-100"}`}>{STATUS_LABEL[status] ?? status}</span>;
}

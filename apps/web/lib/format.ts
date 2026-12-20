// Display helpers. Money stays bigint stroops / decimal strings; only animations touch Number.
import { formatUsdc } from "@laci/shared";

const group = (whole: string) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
/** stroops -> "1,234.50" (2 decimals, truncated like the reason templates; never rounded up). */
export function fmt(v: string | bigint, decimals = 2): string {
  const s = formatUsdc(BigInt(v), decimals);
  const neg = s.startsWith("-"); const [w, f] = (neg ? s.slice(1) : s).split(".");
  return `${neg ? "-" : ""}${group(w)}${f ? "." + f : ""}`;
}
/** Whole-number form for rule values: 500.00 -> "500", 12.50 -> "12.50". */
export function fmtNum(v: string | bigint): string {
  const b = BigInt(v);
  return b % 10_000_000n === 0n ? fmt(b, 0) : fmt(b, 2);
}
export const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");
export const esc = (s: string) => s; // React escapes; kept for parity with the mockup helpers
export const short = (s: string, a = 4, b = 4) => (s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const d2 = (n: number) => String(n).padStart(2, "0");
/** "Dec 19, 2026" in the viewer's timezone. */
export const dateLabel = (ts: number) => { const d = new Date(ts * 1000); return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`; };
export const timeLabel = (ts: number) => { const d = new Date(ts * 1000); return `${d2(d.getHours())}:${d2(d.getMinutes())}`; };
export const dateTime = (ts: number) => `${dateLabel(ts)}, ${timeLabel(ts)}`;
export const dayLabel = (ts: number) => { const d = new Date(ts * 1000); return `${MONTHS[d.getMonth()]} ${d.getDate()}`; };
export const dayStart = (ts: number) => { const d = new Date(ts * 1000); return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000); };

export const EXPLORER = "https://stellar.expert/explorer/testnet";
export const expertTx = (h: string) => `${EXPLORER}/tx/${h}`;
export const expertAccount = (a: string) => `${EXPLORER}/account/${a}`;
export const expertContract = (a: string) => `${EXPLORER}/contract/${a}`;

export const STATUS: Record<string, string> = { pending: "Pending", paid: "Paid", partial: "Partial", overpaid: "Overpaid", expired: "Expired", needs_review: "Needs review" };
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

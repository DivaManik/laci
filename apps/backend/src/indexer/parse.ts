// Parse raw getEvents entries (base64 XDR) into typed records. Pure; fixtures from gate G2 (docs/gates/g2-event.json).
import { scValToNative, xdr } from "@stellar/stellar-sdk";

export interface RawEvent {
  type?: string; ledger: number; ledgerClosedAt: string; contractId: string; id: string; txHash: string;
  topic: string[]; value: string; pagingToken?: string;
}
export interface TransferEvent {
  event_id: string; ledger: number; tx_hash: string; ts: number;
  from: string; to: string; amount: bigint; muxed_id: bigint | null; asset: string | null;
}
export type TreasuryKind = "swept" | "refilled" | "exit" | "withdraw" | "refund" | "params" | "paused" | "name" | "vault" | "upgraded";
export interface TreasuryEvent {
  event_id: string; ledger: number; tx_hash: string; ts: number; kind: TreasuryKind;
  amount: bigint | null; data: Record<string, unknown>; // JSON-safe (bigint -> decimal string)
}

const dec = (b64: string) => scValToNative(xdr.ScVal.fromXDR(b64, "base64"));
const tsOf = (e: RawEvent) => Math.floor(Date.parse(e.ledgerClosedAt) / 1000);

/** u64 may arrive as bigint, number, decimal string or big-endian bytes. */
export function normalizeMuxId(v: unknown): bigint | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return Number.isInteger(v) && v >= 0 ? BigInt(v) : null;
  if (typeof v === "string") return /^\d+$/.test(v) ? BigInt(v) : null;
  if (v instanceof Uint8Array) { let n = 0n; for (const b of v) n = (n << 8n) | BigInt(b); return n; }
  return null;
}

/**
 * Returns a TransferEvent only for: contract == usdc, topics == [transfer, from, to == treasury, asset], and data being
 * i128 (no muxed id) or map{amount:i128, to_muxed_id}. Anything else -> null (ignored: T-IDX-05, T-IDX-06).
 */
export function parseTransferEvent(e: RawEvent, opts: { usdc: string; treasury: string }): TransferEvent | null {
  if (e.contractId !== opts.usdc) return null;
  let topics: unknown[];
  try { topics = e.topic.map(dec); } catch { return null; }
  if (topics[0] !== "transfer" || topics.length < 3) return null;
  if (topics[2] !== opts.treasury) return null;
  let data: unknown;
  try { data = dec(e.value); } catch { return null; }
  let amount: bigint; let muxed: bigint | null = null;
  if (typeof data === "bigint") amount = data;
  else if (data && typeof data === "object" && typeof (data as any).amount === "bigint") {
    amount = (data as any).amount; muxed = normalizeMuxId((data as any).to_muxed_id);
  } else return null;
  return {
    event_id: e.id, ledger: e.ledger, tx_hash: e.txHash, ts: tsOf(e),
    from: String(topics[1]), to: String(topics[2]), amount, muxed_id: muxed,
    asset: typeof topics[3] === "string" ? topics[3] : null,
  };
}

const KINDS = new Set<string>(["swept", "refilled", "exit", "withdraw", "refund", "params", "paused", "name", "vault", "upgraded"]);
const jsonSafe = (v: unknown): unknown =>
  typeof v === "bigint" ? v.toString()
  : Array.isArray(v) ? v.map(jsonSafe)
  : v && typeof v === "object" && !(v instanceof Uint8Array) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, jsonSafe(x)]))
  : v;

/** Events emitted by the treasury contract itself (spec 7.8). */
export function parseTreasuryEvent(e: RawEvent, treasury: string): TreasuryEvent | null {
  if (e.contractId !== treasury) return null;
  let topics: unknown[]; let data: any;
  try { topics = e.topic.map(dec); data = dec(e.value); } catch { return null; }
  const kind = topics[0];
  if (typeof kind !== "string" || !KINDS.has(kind)) return null;
  const obj: Record<string, unknown> = { ...(jsonSafe(data) as object) };
  if (topics[1] !== undefined) obj[kind === "refund" ? "invoice_id" : kind === "withdraw" ? "reference" : "nonce"] = String(topics[1]);
  const amount = typeof data?.amount === "bigint" ? (data.amount as bigint) : null;
  return { event_id: e.id, ledger: e.ledger, tx_hash: e.txHash, ts: tsOf(e), kind: kind as TreasuryKind, amount, data: obj };
}

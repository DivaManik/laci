// Decode an UNSIGNED owner-action XDR (as returned by the backend) and describe what the owner's wallet would be asked to sign.
// Used by the external-owner E2E and by the owner-wallet guide: proves the tx targets the right contract/function/args/source.
import { Address, Transaction, scValToNative } from "@stellar/stellar-sdk";

export interface DecodedCall { source: string; signatures: number; ops: number; opType: string; contract: string; fn: string; args: unknown[]; authCredentials: string[]; maxTime: string; fee: string }
const addr = (a: any) => (typeof a === "string" ? a : Address.fromScAddress(a).toString());
/** SDK 17 symbols can be a string, bytes, or an object whose JSON form is the string. */
const text = (v: any) => { if (typeof v === "string") return v; if (v instanceof Uint8Array) return Buffer.from(v).toString(); const j = JSON.parse(JSON.stringify(v)); return typeof j === "string" ? j : String(v); };

export function decodeOwnerXdr(xdrB64: string, passphrase: string): DecodedCall {
  const tx = new Transaction(xdrB64, passphrase);
  const op: any = tx.operations[0];
  const ic = op?.func?.invokeContract;
  if (op?.type !== "invokeHostFunction" || !ic) throw new Error(`not a single invokeContract op (type=${op?.type})`);
  return {
    source: tx.source, signatures: tx.signatures.length, ops: tx.operations.length, opType: op.type, fee: tx.fee,
    contract: addr(ic.contractAddress), fn: text(ic.functionName), args: ic.args.map((a: any) => scValToNative(a)),
    authCredentials: (op.auth ?? []).map((a: any) => JSON.stringify(a.credentials)),
    maxTime: String(tx.timeBounds?.maxTime ?? "0"),
  };
}
/** Throws with a precise message if the XDR is not exactly: unsigned, source = owner, one call `fn` on `contract` with `args` (bigint/string compared via String), source-account auth only. */
export function assertOwnerCall(d: DecodedCall, exp: { owner: string; contract: string; fn: string; args?: unknown[] }) {
  const bad: string[] = [];
  if (d.source !== exp.owner) bad.push(`source ${d.source} != owner`);
  if (d.signatures !== 0) bad.push(`already has ${d.signatures} signature(s)`);
  if (d.ops !== 1) bad.push(`${d.ops} operations`);
  if (d.contract !== exp.contract) bad.push(`contract ${d.contract}`);
  if (d.fn !== exp.fn) bad.push(`function ${d.fn}`);
  const norm = (v: unknown): unknown => (typeof v === "bigint" ? v.toString() : Array.isArray(v) ? v.map(norm) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort().map(([k, x]) => [k, norm(x)])) : v);
  if (exp.args && JSON.stringify(norm(d.args)) !== JSON.stringify(norm(exp.args))) bad.push(`args ${JSON.stringify(norm(d.args))} != ${JSON.stringify(norm(exp.args))}`);
  if (!d.authCredentials.every((c) => c.includes("source_account"))) bad.push(`non-source-account auth: ${d.authCredentials.join(",")}`);
  if (Number(d.maxTime) * 1000 < Date.now()) bad.push("already expired");
  if (bad.length) throw new Error("owner XDR check failed: " + bad.join("; "));
}

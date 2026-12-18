// Dev helper: move test USDC back to the owner so demos/E2E can be re-run. Testnet only.
// - drains the given treasuries (owner withdraw; pulls from vault as needed)  - sends supplier + payer balances to owner
// Usage: tsx scripts/recycle.ts <treasuryId...>
import "dotenv/config";
import { Address, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { envKeypair, invoke, simulateRead, log } from "./gates/_common.js";
const USDC = process.env.USDC_SAC!;
const A = (s: string) => new Address(s).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const owner = envKeypair("OWNER_SECRET");
const read = async (c: string, fn: string, a: any[] = []) => scValToNative((await simulateRead(owner.publicKey(), c, fn, a))!) as any;
for (const T of process.argv.slice(2)) {
  const b = await read(T, "balances");
  if (b.total > 0n) { const r = await invoke(owner, T, "withdraw", [A(owner.publicKey()), i128(b.total), nativeToScVal(0n, { type: "u64" })]); log("RECYCLE", `drain ${T} ${b.total} stroops -> owner tx=${r.hash}`); }
}
for (const role of ["SUPPLIER", "DEMO_PAYER"]) {
  const kp = envKeypair(`${role}_SECRET`); const v = await read(USDC, "balance", [A(kp.publicKey())]);
  if (v > 0n) { const r = await invoke(kp, USDC, "transfer", [A(kp.publicKey()), A(owner.publicKey()), i128(v)]); log("RECYCLE", `${role} ${v} stroops -> owner tx=${r.hash}`); }
}
log("RECYCLE", `owner balance now ${await read(USDC, "balance", [A(owner.publicKey())])} stroops`);

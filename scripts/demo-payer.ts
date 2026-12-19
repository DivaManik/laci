// 🧪 DEMO PAYER (script, not a wallet): pays an invoice from DEMO_PAYER_SECRET (local .env). This is the documented fallback
// for gate G5 (wallet support for W-addresses unverified) and the way E2E/demo traffic is generated. Labelled everywhere.
// Usage: tsx scripts/demo-payer.ts <invoiceId> [amountUSDC]   (default amount = remaining amount from /pay/:id)
// Offline mode: if the backend API is unreachable (e.g. the "backend down" test, spec 12.2), the W-address is computed from
// TREASURY_ID + invoice id (the invoice id IS the muxed id) and the amount argument is required.
import "dotenv/config";
import { Address, nativeToScVal } from "@stellar/stellar-sdk";
import { encodeW, parseUsdc } from "@laci/shared";
import { envKeypair, invoke } from "./gates/_common.js";

const API = process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.PORT ?? 8787}`;
const id = process.argv[2]; if (!id) throw new Error("usage: demo-payer.ts <invoiceId> [amountUSDC]");
let inv: { w_address: string; amount_due: string; paid_total: string; usdc_sac: string } | undefined;
try {
  const r: any = await (await fetch(`${API}/pay/${id}`)).json();
  if (!r.w_address) throw new Error("invoice not found: " + JSON.stringify(r));
  inv = r;
} catch (e: any) {
  if (/invoice not found/.test(String(e.message))) throw e;
  if (!process.argv[3]) throw new Error(`backend API unreachable at ${API}: pass the amount explicitly for offline mode`);
  console.error(`(backend API unreachable — offline mode: computing the W-address from TREASURY_ID + ${id})`);
}
const w = inv?.w_address ?? encodeW(process.env.TREASURY_ID!, BigInt(id));
const usdc = inv?.usdc_sac ?? process.env.USDC_SAC!;
const amount = process.argv[3] ? parseUsdc(process.argv[3]) : BigInt(inv!.amount_due) - BigInt(inv!.paid_total);
if (amount <= 0n) throw new Error("nothing to pay");
const payer = envKeypair("DEMO_PAYER_SECRET");
const r = await invoke(payer, usdc, "transfer", [new Address(payer.publicKey()).toScVal(), Address.fromString(w).toScVal(), nativeToScVal(amount, { type: "i128" })]);
console.log(JSON.stringify({ paid_invoice: Number(id), amount_stroops: amount.toString(), to: w, tx: r.hash, ledger: r.ledger }));

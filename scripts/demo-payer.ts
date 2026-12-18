// 🧪 DEMO PAYER (script, not a wallet): pays an invoice from DEMO_PAYER_SECRET (local .env). This is the documented fallback
// for gate G5 (wallet support for W-addresses unverified) and the way E2E/demo traffic is generated. Labelled everywhere.
// Usage: tsx scripts/demo-payer.ts <invoiceId> [amountUSDC]   (default amount = remaining amount from /pay/:id)
import "dotenv/config";
import { Address, nativeToScVal } from "@stellar/stellar-sdk";
import { parseUsdc } from "@laci/shared";
import { envKeypair, invoke } from "./gates/_common.js";

const API = process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.PORT ?? 8787}`;
const id = process.argv[2]; if (!id) throw new Error("usage: demo-payer.ts <invoiceId> [amountUSDC]");
const inv: any = await (await fetch(`${API}/pay/${id}`)).json();
if (!inv.w_address) throw new Error("invoice not found: " + JSON.stringify(inv));
const remaining = BigInt(inv.amount_due) - BigInt(inv.paid_total);
const amount = process.argv[3] ? parseUsdc(process.argv[3]) : remaining;
if (amount <= 0n) throw new Error("nothing to pay");
const payer = envKeypair("DEMO_PAYER_SECRET");
const r = await invoke(payer, inv.usdc_sac, "transfer", [new Address(payer.publicKey()).toScVal(), Address.fromString(inv.w_address).toScVal(), nativeToScVal(amount, { type: "i128" })]);
console.log(JSON.stringify({ paid_invoice: Number(id), amount_stroops: amount.toString(), to: inv.w_address, tx: r.hash, ledger: r.ledger }));

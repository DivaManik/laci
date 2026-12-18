// Dev helper: owner -> ROLE USDC transfer (testnet). Usage: tsx scripts/top-up.ts DEMO_PAYER 2000
import "dotenv/config";
import { Address, nativeToScVal } from "@stellar/stellar-sdk";
import { parseUsdc } from "@laci/shared";
import { envKeypair, invoke, log } from "./gates/_common.js";
const [role, amt] = process.argv.slice(2);
const owner = envKeypair("OWNER_SECRET");
const to = process.env[`${role}_PUBLIC`]!;
const r = await invoke(owner, process.env.USDC_SAC!, "transfer", [new Address(owner.publicKey()).toScVal(), new Address(to).toScVal(), nativeToScVal(parseUsdc(amt), { type: "i128" })]);
log("TOPUP", `${amt} USDC owner -> ${role} tx=${r.hash}`);

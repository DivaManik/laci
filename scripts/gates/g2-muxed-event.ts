// G2: does a SAC transfer to a W-address (muxed contract address) emit an event carrying to_muxed_id?
// Receiver = the spike contract (CONTRACT env or docs/gates/g2-contract.txt). Payer = DEMO_PAYER. id = 1001, amount = 1 USDC.
// Saves the RAW getEvents JSON-RPC response to docs/gates/g2-event.json (fixture for T-IDX-02).
import { Address, StrKey, Keypair, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { envKeypair, invoke, log, RPC_URL, server } from "./_common.js";
import { writeFileSync } from "node:fs";

const USDC = process.env.USDC_SAC || "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU";
const RECEIVER = process.env.G2_RECEIVER ?? process.argv[2];
if (!RECEIVER) throw new Error("pass receiver contract id as argv[2]");
const MUX_ID = 1001n;

export function wAddress(contractId: string, id: bigint): string {
  const raw = new Uint8Array(40);
  raw.set(StrKey.decodeContract(contractId), 0);
  new DataView(raw.buffer).setBigUint64(32, id, false);
  return Address.muxedContract(raw).toString();
}

const W = wAddress(RECEIVER, MUX_ID);
log("G2", `receiver=${RECEIVER} W=${W}`);

const payer = envKeypair("DEMO_PAYER_SECRET");
const amount = 10_000_000n; // 1 USDC
const res = await invoke(payer, USDC, "transfer", [
  new Address(payer.publicKey()).toScVal(),
  Address.fromString(W).toScVal(),
  nativeToScVal(amount, { type: "i128" }),
]);
log("G2", `transfer to W SUCCESS hash=${res.hash} ledger=${res.ledger}`);

// raw getEvents (JSON-RPC) for that ledger
await new Promise((r) => setTimeout(r, 2000));
const body = {
  jsonrpc: "2.0", id: 1, method: "getEvents",
  params: { startLedger: res.ledger, endLedger: res.ledger + 1, filters: [{ type: "contract", contractIds: [USDC] }], pagination: { limit: 100 } },
};
const raw: any = await (await fetch(RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const ours = (raw.result?.events ?? []).filter((e: any) => e.txHash === res.hash);
writeFileSync(new URL("../../docs/gates/g2-event.json", import.meta.url), JSON.stringify({ request: body, tx: res.hash, receiver: RECEIVER, w_address: W, mux_id: String(MUX_ID), raw_response: raw, matching_events: ours }, null, 2));
log("G2", `raw events in ledger: ${raw.result?.events?.length}; matching our tx: ${ours.length}`);

// decode with SDK for the log
const bi = (_: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);
for (const e of ours) {
  const topics = e.topic.map((t: string) => scValToNative(xdr.ScVal.fromXDR(t, "base64")));
  const value = scValToNative(xdr.ScVal.fromXDR(e.value, "base64"));
  log("G2", `event id=${e.id} topics=${JSON.stringify(topics, bi)} value=${JSON.stringify(value, bi)}`);
}

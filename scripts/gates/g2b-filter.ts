// G2 addendum: verify the getEvents topic filter planned for the indexer (spec 8.3) matches the muxed transfer event.
import { Address, xdr, nativeToScVal } from "@stellar/stellar-sdk";
import { RPC_URL, log } from "./_common.js";
const j = JSON.parse((await import("node:fs")).readFileSync(new URL("../../docs/gates/g2-event.json", import.meta.url), "utf8"));
const USDC = process.env.USDC_SAC!;
const toB64 = (v: xdr.ScVal) => v.toXDR("base64");
const topics = [[toB64(xdr.ScVal.scvSymbol("transfer")), "*", toB64(new Address(j.receiver).toScVal()), "*"]];
const call = async (topicsArg: any) => (await (await fetch(RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getEvents", params: { startLedger: j.raw_response.result.events[0].ledger, filters: [{ type: "contract", contractIds: [USDC], topics: topicsArg }], pagination: { limit: 20 } } }) })).json() as any);
const r = await call(topics);
log("G2b", `filter [transfer,*,C(receiver),*] -> ${r.result?.events?.length} events, ids=${JSON.stringify(r.result?.events?.map((e: any) => e.id))} err=${JSON.stringify(r.error ?? null)}`);
const r2 = await call([[toB64(xdr.ScVal.scvSymbol("transfer")), "*", toB64(new Address(process.env.OWNER_PUBLIC!).toScVal()), "*"]]);
log("G2b", `negative filter (other 'to') -> ${r2.result?.events?.length} events`);

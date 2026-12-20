// On-chain verification of a treasury's name feature (testnet). Usage: tsx scripts/verify-treasury-name.ts <treasuryId> "<expected name>"
// Reads: name(), config(), instance TTL; real owner-signed set_name -> other name -> back; non-owner set_name rejected (enforce-mode simulation).
// Signs with OWNER_SECRET from .env (testnet only); never prints it. Writes the evidence JSON to docs/name-deploy-verification.json.
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { Address, Contract, TransactionBuilder, nativeToScVal, scValToNative, rpc } from "@stellar/stellar-sdk";
import { PASSPHRASE, envKeypair, invoke, retry, server, simulateRead } from "./gates/_common.js";

const [id, expected] = [process.argv[2], process.argv[3]];
if (!id || !expected) throw new Error('usage: tsx scripts/verify-treasury-name.ts <treasuryId> "<expected name>"');
const owner = envKeypair("OWNER_SECRET");
if (owner.publicKey() !== process.env.OWNER_PUBLIC) throw new Error("OWNER_SECRET != OWNER_PUBLIC");
const str = (s: string) => nativeToScVal(s, { type: "string" });
const read = async (fn: string) => scValToNative((await simulateRead(owner.publicKey(), id, fn))!);
const fee = async (hash: string) => { const r = await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`); const j: any = await r.json(); return { fee_charged: j.fee_charged, successful: j.successful, ledger: j.ledger }; };
const j = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));

const ev: Record<string, unknown> = { treasury_id: id, checked_at: new Date().toISOString() };
ev.name_before = await read("name");
ev.config = j(await read("config"));
ev.owner_fn = await read("owner");
const key = new Contract(id).getFootprint();
const entries = await server.getLedgerEntries(key);
const latest = (await server.getLatestLedger()).sequence;
ev.ttl = { latest_ledger: latest, live_until_ledger: entries.entries[0].liveUntilLedgerSeq, ledgers_left: (entries.entries[0].liveUntilLedgerSeq ?? 0) - latest };

// non-owner: (a) record-mode simulation must demand the OWNER's authorisation, (b) enforce-mode simulation without it must fail
const keeper = process.env.KEEPER_PUBLIC!;
const acct = await server.getAccount(keeper);
const tx = new TransactionBuilder(acct, { fee: "100000", networkPassphrase: PASSPHRASE }).addOperation(new Contract(id).call("set_name", str("Hacked"))).setTimeout(60).build();
const rec = await retry(() => server.simulateTransaction(tx));
const authAddr = (a: any): string => Address.fromScAddress((a.credentials.addressV2 ?? a.credentials.address).address).toString(); // protocol 30: SorobanCredentials addressV2
const needs = rpc.Api.isSimulationSuccess(rec) ? (rec.result?.auth ?? []).map(authAddr) : [];
const enf: any = await retry(() => (server as any).simulateTransaction(tx, undefined, "enforce"));
ev.non_owner = { source: keeper, record_mode_requires_auth_of: needs, enforce_mode_error: rpc.Api.isSimulationError(enf) ? String(enf.error).slice(0, 300) : null };
const txs: Record<string, unknown>[] = [];
for (const [label, nm] of [["set_name -> temporary", "Brew Test"], ["set_name -> restore", expected]] as const) {
  const r = await invoke(owner, id, "set_name", [str(nm)]);
  txs.push({ label, name: nm, hash: r.hash, ...(await fee(r.hash)), name_after: await read("name") });
}
ev.set_name_txs = txs;

ev.name_final = await read("name");
console.log(JSON.stringify(ev, null, 2));
writeFileSync(new URL("../docs/name-deploy-verification.json", import.meta.url), JSON.stringify(ev, null, 2));
if (ev.name_final !== expected || ev.name_before !== expected) throw new Error("name mismatch");

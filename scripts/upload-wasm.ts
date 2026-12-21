// Upload a contract wasm to testnet (once per build) and print its hash; the backend then deploys treasuries from that hash (TREASURY_WASM_HASH).
// The sponsor signs and pays (about 30 XLM for an 18 KB treasury). Refuses when the sponsor would be left with less than 20 XLM. Never prints a secret.
//   pnpm tsx scripts/upload-wasm.ts [path/to/treasury.wasm]       (default: $CARGO_TARGET_DIR/wasm32v1-none/release/treasury.wasm)
import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { PASSPHRASE, server, submit, retry } from "./gates/_common.js";

const path = process.argv[2] ?? `${process.env.CARGO_TARGET_DIR ?? "target"}/wasm32v1-none/release/treasury.wasm`;
const secret = process.env.SPONSOR_SECRET; if (!secret) throw new Error("SPONSOR_SECRET missing in .env");
if (PASSPHRASE !== "Test SDF Network ; September 2015") throw new Error("testnet only");
const kp = Keypair.fromSecret(secret);
const wasm = readFileSync(path);
const hash = createHash("sha256").update(wasm).digest("hex");
const j: any = await (await fetch(`https://horizon-testnet.stellar.org/accounts/${kp.publicKey()}`)).json();
const xlm = Number(j.balances.find((b: any) => b.asset_type === "native").balance);
console.log(`wasm ${path} (${wasm.length} bytes) sha256 ${hash}\nsponsor ${kp.publicKey()} holds ${xlm} XLM`);
if (xlm < 60) throw new Error("refusing: the sponsor must keep at least 20 XLM after a ~30 XLM upload");
const acct = await server.getAccount(kp.publicKey());
const tx = new TransactionBuilder(acct, { fee: "10000000", networkPassphrase: PASSPHRASE }).addOperation(Operation.uploadContractWasm({ wasm })).setTimeout(120).build();
const prepared = await retry(() => server.prepareTransaction(tx));
prepared.sign(kp);
const r = await submit(prepared);
console.log(`uploaded: tx ${r.hash} ledger ${r.ledger}\nTREASURY_WASM_HASH=${hash}`);

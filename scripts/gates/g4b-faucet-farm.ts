// G4 (cont.): Blend faucet gives 1000 USDC once per account. Create throwaway accounts (friendbot), claim,
// then pay the USDC to a target account. Secrets stay in .env (FAUCET_SECRET_n). Usage: tsx g4b-faucet-farm.ts <N> <TARGET_PUBLIC_VAR>
import { Keypair, Asset, Operation, TransactionBuilder, Transaction } from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { log, server, PASSPHRASE } from "./_common.js";

const N = Number(process.argv[2] ?? 2);
const TARGET = process.env[process.argv[3] ?? "OWNER_PUBLIC"]!;
const FAUCET = "https://ewqw4hx7oa.execute-api.us-east-1.amazonaws.com";
const USDC = new Asset("USDC", "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56");
const ENV = new URL("../../.env", import.meta.url);
let env = readFileSync(ENV, "utf8");
const get = (n: string) => env.match(new RegExp(`^${n}=(\\S+)`, "m"))?.[1];

async function waitTx(hash: string) {
  for (let i = 0; i < 40; i++) { const r = await server.getTransaction(hash); if (r.status === "SUCCESS") return r.ledger; if (r.status === "FAILED") throw new Error("failed " + hash); await new Promise((r) => setTimeout(r, 1500)); }
  throw new Error("timeout " + hash);
}

for (let i = 1; i <= N; i++) {
  let sec = get(`FAUCET_SECRET_${i}`);
  if (!sec) { sec = Keypair.random().secret(); env += `\nFAUCET_SECRET_${i}=${sec}`; writeFileSync(ENV, env); }
  const kp = Keypair.fromSecret(sec);
  try { await server.getAccount(kp.publicKey()); } catch { const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`); log("G4", `friendbot faucet#${i} HTTP ${r.status}`); }
  const text = await (await fetch(`${FAUCET}/getAssets?userId=${kp.publicKey()}`)).text();
  const tx = new Transaction(text, PASSPHRASE);
  for (const o of tx.operations as any[]) { if (!["changeTrust", "payment"].includes(o.type) || (o.type === "payment" && o.destination !== kp.publicKey())) throw new Error("unexpected op"); }
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") { log("G4", `faucet#${i} claim ERROR ${JSON.stringify(sent.errorResult)}`); continue; }
  log("G4", `faucet#${i} claim hash=${sent.hash} ledger=${await waitTx(sent.hash)}`);
  // forward the USDC
  const acct = await server.getAccount(kp.publicKey());
  const b = new TransactionBuilder(await server.getAccount(kp.publicKey()), { fee: "10000", networkPassphrase: PASSPHRASE })
    .addOperation(Operation.payment({ destination: TARGET, asset: USDC, amount: "1000" })).setTimeout(60).build();
  b.sign(kp);
  const s2 = await server.sendTransaction(b);
  log("G4", `faucet#${i} -> ${process.argv[3] ?? "OWNER_PUBLIC"} 1000 USDC hash=${s2.hash} status=${s2.status} ledger=${await waitTx(s2.hash)}`);
}

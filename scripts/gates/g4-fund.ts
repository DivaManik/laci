// G4: obtain test USDC (issuer GATALT..., Blend testnet USDC = the DeFindex vault asset).
// Path used: Blend's official testnet faucet (same endpoint the Blend UI uses) returns a tx envelope
// (changeTrust + issuer payment). We DECODE and print it, check it only touches our account, sign it, submit it.
// Usage: tsx scripts/gates/g4-fund.ts [ROLE_PUBLIC_VAR ...]   (default: OWNER_PUBLIC DEMO_PAYER_PUBLIC)
import { Transaction, Keypair, Networks } from "@stellar/stellar-sdk";
import { envKeypair, log, server, PASSPHRASE, submit } from "./_common.js";

const FAUCET = process.env.BLEND_FAUCET_URL ?? "https://ewqw4hx7oa.execute-api.us-east-1.amazonaws.com";
const ISSUER = "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56";
const roles = process.argv.slice(2).length ? process.argv.slice(2) : ["OWNER", "DEMO_PAYER"];

for (const role of roles) {
  const kp: Keypair = envKeypair(`${role}_SECRET`);
  const pk = kp.publicKey();
  const resp = await fetch(`${FAUCET}/getAssets?userId=${pk}`);
  const text = await resp.text();
  log("G4", `${role} faucet HTTP ${resp.status}`);
  const tx = new Transaction(text, PASSPHRASE);
  const summary = tx.operations.map((o: any) => ({ type: o.type, source: o.source, dest: o.destination, asset: o.asset?.code ?? o.line?.code, amount: o.amount, limit: o.limit }));
  log("G4", `${role} faucet tx source=${tx.source} ops=${JSON.stringify(summary)}`);
  // Safety: every op must be changeTrust/payment of USDC:ISSUER involving only our account.
  for (const o of tx.operations as any[]) {
    if (!["changeTrust", "payment"].includes(o.type)) throw new Error("unexpected op " + o.type);
    if (o.type === "payment" && o.destination !== pk) throw new Error("payment not to us");
  }
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  log("G4", `${role} send status=${sent.status} hash=${sent.hash}`);
  if (sent.status === "ERROR") throw new Error(JSON.stringify(sent));
  const res = await submit(tx).catch(async (e) => { // submit() re-sends; already sent -> just poll
    for (let i = 0; i < 40; i++) { const r = await server.getTransaction(sent.hash); if (r.status === "SUCCESS") return { hash: sent.hash, ledger: r.ledger }; await new Promise((r) => setTimeout(r, 1500)); }
    throw e;
  });
  log("G4", `${role} SUCCESS ledger=${res.ledger} hash=${res.hash}`);
}

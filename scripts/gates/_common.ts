// Shared helpers for gate scripts. Reads secrets ONLY from .env (gitignored). Never prints secrets.
import "dotenv/config";
import { Keypair, rpc, Networks, TransactionBuilder, Operation, Account, xdr, Address, scValToNative, nativeToScVal, Contract } from "@stellar/stellar-sdk";
import { writeFileSync, readFileSync, existsSync, appendFileSync } from "node:fs";

export const RPC_URL = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const server = new rpc.Server(RPC_URL);
export { Keypair, rpc, TransactionBuilder, Operation, Address, scValToNative, nativeToScVal, Contract, xdr, Networks };

export function envKeypair(name: string): Keypair {
  const s = process.env[name];
  if (!s) throw new Error(`${name} missing in .env (run scripts/gates/g4-fund.ts keys step first)`);
  return Keypair.fromSecret(s);
}

/** Build, simulate, prepare, sign, send and wait for a single-op contract call. Returns {hash, ledger, returnValue}. */
export async function invoke(kp: Keypair, contractId: string, fn: string, args: xdr.ScVal[], opts: { extraSigners?: Keypair[]; auth?: boolean } = {}) {
  const acct = await server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(fn, ...args))
    .setTimeout(120)
    .build();
  const prepared = await retry(() => server.prepareTransaction(tx));
  prepared.sign(kp);
  return submit(prepared);
}

/** Retry transient RPC errors (rate limit / preflight queue full). */
export async function retry<T>(fn: () => Promise<T>, tries = 6): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e: any) {
      const m = JSON.stringify(e?.message ?? e) + String(e);
      if (i >= tries - 1 || !/preflight queue full|429|timeout|ETIMEDOUT|ECONNRESET|fetch failed|try again/i.test(m)) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

export async function submit(tx: any) {
  const sent = await retry(() => server.sendTransaction(tx));
  if (sent.status === "ERROR") throw new Error("sendTransaction ERROR: " + JSON.stringify(sent.errorResult?.toXDR?.("base64") ?? sent));
  const hash = sent.hash;
  for (let i = 0; i < 60; i++) {
    const r = await server.getTransaction(hash);
    if (r.status === "SUCCESS") return { hash, ledger: r.ledger, returnValue: (r as any).returnValue as xdr.ScVal | undefined };
    if (r.status === "FAILED") throw new Error(`tx FAILED ${hash}: ${JSON.stringify((r as any).resultXdr?.toXDR?.("base64") ?? r)}`);
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("timeout waiting for " + hash);
}

export async function simulateRead(source: string, contractId: string, fn: string, args: xdr.ScVal[] = []) {
  const acct = await server.getAccount(source);
  const tx = new TransactionBuilder(acct, { fee: "100", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(fn, ...args)).setTimeout(60).build();
  const sim = await retry(() => server.simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) throw new Error("simulate error: " + sim.error);
  return (sim as rpc.Api.SimulateTransactionSuccessResponse).result?.retval;
}

export function log(gate: string, msg: string) {
  const line = `[${new Date().toISOString()}] ${gate}: ${msg}`;
  console.log(line);
  appendFileSync(new URL("../../docs/gates/run.txt", import.meta.url), line + "\n");
}

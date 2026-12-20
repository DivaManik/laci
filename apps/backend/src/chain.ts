// Chain access used by the API/keeper. Interface so tests can inject a fake; RpcChain is the real implementation.
import { Account, Contract, TransactionBuilder, rpc, scValToNative, xdr, Keypair, Transaction } from "@stellar/stellar-sdk";

export interface Chain {
  read(contractId: string, fn: string, args?: xdr.ScVal[]): Promise<unknown>;
  /** Same as read() plus the ledger the simulation ran at (for state snapshots). Optional so simple fakes need not implement it. */
  readWithLedger?(contractId: string, fn: string, args?: xdr.ScVal[]): Promise<{ value: unknown; ledger: number }>;
  /** Build + simulate + assemble an UNSIGNED tx for `sourcePk`; returns base64 XDR. */
  buildUnsigned(sourcePk: string, contractId: string, fn: string, args: xdr.ScVal[]): Promise<string>;
  submitSigned(xdrB64: string): Promise<{ hash: string; ledger?: number }>;
  /** Keeper path: build, sign with `kp`, send, poll (max 30 s). */
  invokeSigned(kp: Keypair, contractId: string, fn: string, args: xdr.ScVal[]): Promise<{ hash: string; ledger: number; returnValue?: unknown }>;
}

/** Pure: build the single-op invoke tx (used by RpcChain and by tests). */
export function buildInvokeTx(sourcePk: string, sequence: string, contractId: string, fn: string, args: xdr.ScVal[], passphrase: string, timeout = 600) {
  return new TransactionBuilder(new Account(sourcePk, sequence), { fee: "1000000", networkPassphrase: passphrase }).addOperation(new Contract(contractId).call(fn, ...args)).setTimeout(timeout).build();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class RpcChain implements Chain {
  readonly server: rpc.Server;
  constructor(private url: string, private passphrase: string) { this.server = new rpc.Server(url); }

  async read(contractId: string, fn: string, args: xdr.ScVal[] = []) { return (await this.readWithLedger(contractId, fn, args)).value; }

  async readWithLedger(contractId: string, fn: string, args: xdr.ScVal[] = []) {
    // any funded account works as a simulation source; use the zero-sequence dummy account (reads need no real account)
    const acct = new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0");
    const tx = new TransactionBuilder(acct, { fee: "100", networkPassphrase: this.passphrase }).addOperation(new Contract(contractId).call(fn, ...args)).setTimeout(30).build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error("simulate: " + sim.error);
    const rv = (sim as rpc.Api.SimulateTransactionSuccessResponse).result?.retval;
    return { value: rv ? scValToNative(rv) : undefined, ledger: (sim as { latestLedger: number }).latestLedger };
  }

  async buildUnsigned(sourcePk: string, contractId: string, fn: string, args: xdr.ScVal[]) {
    const acct = await this.server.getAccount(sourcePk);
    const tx = buildInvokeTx(sourcePk, acct.sequenceNumber(), contractId, fn, args, this.passphrase);
    return (await this.server.prepareTransaction(tx)).toXDR();
  }

  private async wait(hash: string) {
    for (let i = 0; i < 20; i++) {
      const r = await this.server.getTransaction(hash);
      if (r.status === "SUCCESS") return { hash, ledger: r.ledger, returnValue: (r as any).returnValue ? scValToNative((r as any).returnValue) : undefined };
      if (r.status === "FAILED") throw new Error(`tx failed ${hash}`);
      await sleep(1500);
    }
    throw new Error(`tx not confirmed in 30s ${hash}`);
  }

  async submitSigned(xdrB64: string) {
    const tx = new Transaction(xdrB64, this.passphrase);
    const sent = await this.server.sendTransaction(tx);
    if (sent.status === "ERROR") throw new Error("send error: " + JSON.stringify(sent.errorResult?.toXDR?.("base64")));
    const r = await this.wait(sent.hash);
    return { hash: r.hash, ledger: r.ledger };
  }

  async invokeSigned(kp: Keypair, contractId: string, fn: string, args: xdr.ScVal[]) {
    const acct = await this.server.getAccount(kp.publicKey());
    const tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: this.passphrase }).addOperation(new Contract(contractId).call(fn, ...args)).setTimeout(120).build();
    const prepared = await this.server.prepareTransaction(tx);
    prepared.sign(kp);
    const sent = await this.server.sendTransaction(prepared);
    if (sent.status === "ERROR") throw new Error("send error: " + JSON.stringify(sent.errorResult?.toXDR?.("base64")));
    return this.wait(sent.hash);
  }
}

// Browser-side tx building for the payer (spec 9.2). No secrets; the wallet signs.
import { Address, Contract, TransactionBuilder, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import { RPC } from "./api";

export const PASSPHRASE = "Test SDF Network ; September 2015";
const server = () => new rpc.Server(RPC);

/** USDC_SAC.transfer(from, to=W-address, amount) simulated + prepared, returned as unsigned XDR. */
export async function buildPayXdr(from: string, w: string, amount: bigint, usdc: string): Promise<string> {
  const s = server();
  const acct = await s.getAccount(from);
  const tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(usdc).call("transfer", new Address(from).toScVal(), Address.fromString(w).toScVal(), nativeToScVal(amount, { type: "i128" })))
    .setTimeout(300).build();
  return (await s.prepareTransaction(tx)).toXDR();
}

export async function sendAndWait(signedXdr: string): Promise<string> {
  const s = server();
  const tx = TransactionBuilder.fromXDR(signedXdr, PASSPHRASE);
  const sent = await s.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("The network rejected the transaction");
  for (let i = 0; i < 30; i++) {
    const r = await s.getTransaction(sent.hash);
    if (r.status === "SUCCESS") return sent.hash;
    if (r.status === "FAILED") throw new Error("The transaction failed on the network: " + sent.hash);
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("Not confirmed after 45 seconds: " + sent.hash);
}

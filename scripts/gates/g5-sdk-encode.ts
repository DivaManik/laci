// G5 (SDK half): @stellar/stellar-sdk 17.4.0 can encode/decode W-addresses, convert to ScVal and back, and build a
// SAC transfer tx whose `to` is a W-address. Also writes an UNSIGNED tx XDR for the manual wallet test (g5-wallet.md).
import { Address, StrKey, Account, TransactionBuilder, Contract, nativeToScVal, xdr, scValToNative } from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";
import { log, PASSPHRASE, server } from "./_common.js";
import { strict as assert } from "node:assert";

const C = "CA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJLGS2";
const enc = (c: string, id: bigint) => { const raw = new Uint8Array(40); raw.set(StrKey.decodeContract(c), 0); new DataView(raw.buffer).setBigUint64(32, id, false); return Address.muxedContract(raw).toString(); };
const dec = (w: string) => { const raw = StrKey.decodeMuxedContract(w); return { contract: StrKey.encodeContract(raw.slice(0, 32)), id: new DataView(raw.buffer, raw.byteOffset + 32, 8).getBigUint64(0, false) }; };

for (const id of [0n, 1n, 1001n, 2n ** 64n - 1n]) {
  const w = enc(C, id);
  assert(StrKey.isValidMuxedContract(w) && w.startsWith("W"));
  const d = dec(w); assert.equal(d.contract, C); assert.equal(d.id, id);
  const sc = Address.fromString(w).toScVal();
  assert.equal(sc.address!.type, "scAddressTypeMuxedContract");
  assert.equal(Address.fromScVal(sc).toString(), w);
  log("G5", `roundtrip OK id=${id} W=${w}`);
}
// unsigned transfer(from=payer, to=W, 300 USDC) for the wallet test
const payer = process.env.DEMO_PAYER_PUBLIC!;
const acct = await server.getAccount(payer);
const tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: PASSPHRASE })
  .addOperation(new Contract(process.env.USDC_SAC!).call("transfer", new Address(payer).toScVal(), Address.fromString(enc(C, 1001n)).toScVal(), nativeToScVal(10_000_000n, { type: "i128" })))
  .setTimeout(3600).build();
const prepared = await server.prepareTransaction(tx);
writeFileSync(new URL("../../docs/gates/g5-unsigned-transfer.xdr", import.meta.url), prepared.toXDR());
log("G5", `prepared unsigned tx (simulate OK) written to docs/gates/g5-unsigned-transfer.xdr (from ${payer})`);

// W-address (muxed contract address, CAP-84) helpers. SDK 17.4.0 has no (C, id) helper: Address.muxedContract takes
// 40 raw bytes = 32-byte contract id + 8-byte big-endian mux id (verified in gate G5, docs/gates.md).
import { Address, StrKey } from "@stellar/stellar-sdk";

const U64_MAX = (1n << 64n) - 1n;

export function encodeW(contractId: string, id: bigint): string {
  if (id < 0n || id > U64_MAX) throw new RangeError("mux id must fit u64");
  const raw = new Uint8Array(40);
  raw.set(StrKey.decodeContract(contractId), 0);
  new DataView(raw.buffer).setBigUint64(32, id, false);
  return Address.muxedContract(raw).toString();
}

export function decodeW(w: string): { contractId: string; id: bigint } {
  const raw = StrKey.decodeMuxedContract(w);
  return {
    contractId: StrKey.encodeContract(raw.slice(0, 32)),
    id: new DataView(raw.buffer, raw.byteOffset + 32, 8).getBigUint64(0, false),
  };
}

export const isW = (s: string) => StrKey.isValidMuxedContract(s);

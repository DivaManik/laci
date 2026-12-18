// G1: is the DeFindex USDC vault asset a Stellar Asset Contract (SAC)?
// 1) vault.get_assets() via simulation  2) read the asset's contract-instance executable type from the ledger
// 3) if SAC, decode the underlying classic asset (code:issuer) and recompute the contract id locally.
import { Asset, Address, xdr, StrKey } from "@stellar/stellar-sdk";
import { server, simulateRead, scValToNative, log, PASSPHRASE } from "./_common.js";
import { writeFileSync } from "node:fs";

const VAULT = process.env.DEFINDEX_VAULT ?? "CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN";
const SRC = process.env.OWNER_PUBLIC!;
const bi = (_: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

const ret = await simulateRead(SRC, VAULT, "get_assets");
const assets = scValToNative(ret!);
log("G1", "vault.get_assets() = " + JSON.stringify(assets, bi));
const out: any = { vault: VAULT, get_assets: JSON.parse(JSON.stringify(assets, bi)), assets: [] };

for (const a of assets) {
  const addr: string = a.address;
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(addr).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const res = await server.getLedgerEntries(key);
  const inst = (res.entries[0].val as any).contractData.val.instance;
  const execType: string = inst.executable.type; // contractExecutableStellarAsset | contractExecutableWasm
  const rec: any = { address: addr, executable: execType, strategies: a.strategies?.map((s: any) => s.address) };
  if (execType === "contractExecutableStellarAsset") {
    for (const e of inst.storage ?? []) {
      const k = scValToNative(e.key);
      if (k === "METADATA") rec.metadata = scValToNative(e.val);
      if (Array.isArray(k) && k[0] === "Admin") rec.admin = scValToNative(e.val);
      if (Array.isArray(k) && k[0] === "AssetInfo") {
        const [, body] = scValToNative(e.val) as [string, any];
        const code = String(body.asset_code);
        const issuer = StrKey.encodeEd25519PublicKey(Buffer.from(Object.values(body.issuer) as number[]));
        rec.classic_asset = `${code}:${issuer}`;
        rec.recomputed_contract_id = new Asset(code, issuer).contractId(PASSPHRASE);
        rec.matches_vault_asset = rec.recomputed_contract_id === addr;
      }
    }
  }
  out.assets.push(rec);
  log("G1", "asset " + JSON.stringify(rec, bi));
}
writeFileSync(new URL("../../docs/gates/g1-result.json", import.meta.url), JSON.stringify(out, null, 2));

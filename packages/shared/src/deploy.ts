// Shared by the CLI deploy script (scripts/lib/deploy.ts) and the backend sponsor flow (apps/backend/src/sponsor): one place that knows
// how a Laci treasury is constructed. Pure (no network, no node:crypto, so it is safe in the web bundle too).
import { Address, StrKey, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { presetParams, type Params, type PresetName } from "./presets.js";
import { STROOPS } from "./amount.js";

const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });

/** Params struct -> ScMap with symbol keys in alphabetical order (soroban contracttype struct encoding). */
export function paramsToScVal(p: Params): xdr.ScVal {
  const entries: [string, bigint][] = [["max_in_vault", p.max_in_vault], ["min_action", p.min_action], ["refill_below", p.refill_below], ["sweep_above", p.sweep_above], ["target_op", p.target_op]];
  return xdr.ScVal.scvMap(entries.map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: i128(v) })));
}

/** Params as decimal strings (the shape `stellar contract deploy -- --params` takes). */
export const paramsStrings = (p: Params) => ({ target_op: String(p.target_op), refill_below: String(p.refill_below), sweep_above: String(p.sweep_above), min_action: String(p.min_action), max_in_vault: String(p.max_in_vault) });

/** Preset + weekly outflow in whole USDC -> contract params. */
export const paramsForPreset = (preset: PresetName, weeklyUsdc: bigint): Params => presetParams(preset, weeklyUsdc * STROOPS);

/**
 * `__constructor(owner, usdc, vault, params, name, registry)`: no signature from `owner`, but the constructor claims `name` in the registry, which needs the
 * REGISTRY ADMIN's auth: the deployer (source account) must be the registry admin (the sponsor).
 */
export const treasuryConstructorArgs = (a: { owner: string; usdc: string; vault: string; params: Params; name: string; registry: string }): xdr.ScVal[] =>
  [new Address(a.owner).toScVal(), new Address(a.usdc).toScVal(), new Address(a.vault).toScVal(), paramsToScVal(a.params), nativeToScVal(a.name, { type: "string" }), new Address(a.registry).toScVal()];

/**
 * Deterministic salt for the treasury of one owner wallet: 1 wallet = 1 treasury, and a retried deploy lands on the SAME contract id
 * (so "already deployed" is detectable and a deploy is never duplicated).
 * `generation` (default 0 = the salt every treasury so far used) lets one wallet get a SECOND treasury when it moves a shop to a new vault (vault migration, spec 8.8.3).
 */
export const treasurySalt = (owner: string, generation = 0): Buffer => Buffer.from(hash(Buffer.from(generation === 0 ? `laci/treasury/v1/${owner}` : `laci/treasury/v1/${owner}/${generation}`, "utf8")));

/** Contract id a `createCustomContract` from `deployer` with `salt` produces (the same derivation the network uses). */
export function predictContractId(deployer: string, salt: Buffer, networkPassphrase: string): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: hash(Buffer.from(networkPassphrase)),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt })),
  }));
  return StrKey.encodeContract(Buffer.from(hash(preimage.toXDR())));
}

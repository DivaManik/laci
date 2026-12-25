// "Is this store name free?" (spec 8.7). Two sources, both must say yes: the active shops in our own DB, and the on-chain name registry
// (contracts/registry: the registry is the truth for shops created through it; the DB also covers legacy shops nobody registered).
// The key is `normalizeName` from @laci/shared (byte-identical to the contract). Never returns who holds a name.
import { nativeToScVal } from "@stellar/stellar-sdk";
import { normalizeName } from "@laci/shared";
import type { Db } from "./db/migrate.js";
import { listActiveMerchants } from "./db/repo.js";
import type { Chain } from "./chain.js";

export class NameCheckError extends Error {
  constructor(public code: "registry_unavailable", detail: string) { super(`${code}: ${detail}`); }
}

/** Treasury address that holds `name` in the on-chain registry (null = free). */
export type RegistryHolder = (name: string) => Promise<string | null>;

export const chainRegistryHolder = (chain: Chain, registryId: string): RegistryHolder => async (name) => {
  const v = await chain.read(registryId, "owner_of", [nativeToScVal(name, { type: "string" })]);
  return v ? String(v) : null;
};

export type NameStatus = { valid: false } | { valid: true; available: boolean };

export class NameChecker {
  constructor(private d: { db: Db; holder?: RegistryHolder | null }) {}

  /** Who holds `name` on chain: a treasury address, null = free, undefined = no registry configured. Throws when the registry cannot be read. Internal use (restore picks the treasury that holds its name); never exposed over HTTP. */
  async holderOf(name: string): Promise<string | null | undefined> { return this.d.holder ? this.d.holder(name) : undefined; }

  /**
   * `ownTreasury`: the shop asking (rename, or a create that is being retried after a half-done deploy) never conflicts with itself.
   * Throws NameCheckError when the registry cannot be read (we do not guess "free").
   */
  async check(raw: string, ownTreasury?: string): Promise<NameStatus> {
    const key = normalizeName(raw);
    if (key === null) return { valid: false };
    if (listActiveMerchants(this.d.db).some((m) => m.treasury_id !== ownTreasury && normalizeName(m.name) === key)) return { valid: true, available: false };
    if (this.d.holder) {
      let h: string | null;
      try { h = await this.d.holder(raw); } catch (e) { throw new NameCheckError("registry_unavailable", String((e as Error)?.message ?? e)); }
      if (h !== null && h !== ownTreasury) return { valid: true, available: false };
    }
    return { valid: true, available: true };
  }
}

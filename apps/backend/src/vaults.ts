// Which DeFindex vault does a shop's treasury use? The treasury fixes it in its constructor (no setter in the first wasm), so it is read from the chain
// (config().vault) and cached in merchants.vault_id. cfg.DEFINDEX_VAULT is only the vault for NEW shops; it says nothing about shops created earlier.
import type { Db } from "./db/migrate.js";
import type { Chain } from "./chain.js";
import { setMerchantVault, type Merchant } from "./db/repo.js";

export type VaultResolver = (m: Pick<Merchant, "id" | "treasury_id">) => Promise<string | null>;

/** DB value, else the cached treasury_state, else the chain (config().vault). Stores what it finds. null = unknown right now (chain unreachable). */
export function makeVaultResolver(db: Db, chain: Chain): VaultResolver {
  return async (m) => {
    const cur = db.prepare("SELECT vault_id FROM merchants WHERE id=?").get(m.id) as { vault_id: string | null } | undefined;
    if (cur?.vault_id) return cur.vault_id;
    const cached = db.prepare("SELECT vault FROM treasury_state WHERE merchant_id=?").get(m.id) as { vault: string } | undefined;
    let v = cached?.vault ?? null;
    if (!v) {
      try { const c = (await chain.read(m.treasury_id, "config")) as { vault?: unknown }; if (typeof c?.vault === "string") v = c.vault; } catch { return null; }
    }
    if (v) setMerchantVault(db, m.id, v);
    return v;
  };
}

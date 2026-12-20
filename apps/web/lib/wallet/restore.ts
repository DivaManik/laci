// Owner wallet restore: after a reload the backend session (cookie) is still valid but the wallet object in memory is gone.
// This puts the same wallet back WITHOUT the connect dialog: Privy from its own browser session, a browser wallet from the entry id kept in localStorage.
// Anything that does not work (locked wallet, missing extension, declined prompt, other account, Privy not logged in) returns null: the caller then shows the connect dialog.
import type { WalletEntry, WalletProvider } from "./types";
import type { PrivyApi } from "./privy-bridge";

/** localStorage key holding the entry id of the wallet used at sign-in ("privy", "freighter", ...). An id only: never a key or token. */
export const WALLET_KIND_KEY = "laci_wallet_kind";
export const WALLET_NAME_KEY = "laci_wallet_name";

export interface RestoredWallet { provider: WalletProvider; name: string; address: string }
export interface RestoreInput {
  /** The session (owner) address the restored wallet must have. */
  address: string;
  /** Entry id saved at sign-in; null for sessions that were created before it was saved. */
  kind: string | null;
  /** The entries of the connect dialog (privy only when configured, e2e only in the test build). */
  entries: WalletEntry[];
  /** Waits until Privy is ready (or gives up); null when Privy is not there. */
  privyReady: () => Promise<PrivyApi | null>;
}

export async function restoreOwnerWallet({ address, kind, entries, privyReady }: RestoreInput): Promise<RestoredWallet | null> {
  try {
    if (kind && kind !== "privy") { // a browser wallet: same module again, then it must be the session account
      const e = entries.find((x) => x.id === kind); if (!e) return null;
      const provider = e.create(); const got = await provider.connect();
      return got === address ? { provider, name: e.name, address: got } : null;
    }
    const e = entries.find((x) => x.id === "privy"); if (!e) return null; // Privy is not configured here
    const api = await privyReady(); // never decide "no wallet" before Privy has finished loading its session
    if (!api?.authenticated || api.stellarAddress() !== address) return null;
    const provider = e.create(); const got = await provider.connect(); // authenticated + wallet exist: returns the address without opening any modal
    return got === address ? { provider, name: e.name, address: got } : null;
  } catch { return null; }
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export const rememberWallet = (s: Store, w: { provider: { id: string }; name: string }) => { s.setItem(WALLET_NAME_KEY, w.name); s.setItem(WALLET_KIND_KEY, w.provider.id); };
export const forgetWallet = (s: Store) => { s.removeItem(WALLET_NAME_KEY); s.removeItem(WALLET_KIND_KEY); };

/** Only owner actions of a signed-in session are restored; the payer path (any wallet, no session) stays exactly as it was. Returns the address to restore, else null. */
export const restoreTarget = (who: "owner" | "payer", me: { status: string; address: string | null }): string | null => (who === "owner" && me.status === "in" && me.address ? me.address : null);

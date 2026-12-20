import type { WalletEntry } from "./types";
import { KIT_WALLETS } from "./kit";

export type { WalletEntry, WalletProvider } from "./types";
export { WalletError } from "./types";

/** The wallets offered in the connect dialog; the E2E test wallet (when given) comes first. */
export const selectWallets = (e2e?: WalletEntry): WalletEntry[] => (e2e ? [e2e, ...KIT_WALLETS] : KIT_WALLETS);

/**
 * Next inlines `process.env.NEXT_PUBLIC_E2E_WALLET` at build time. Without the flag the branch below is dead code and
 * the dynamic import (the only reference to ./e2e) is dropped, so the test provider is not in the production bundle.
 */
export function loadWallets(): Promise<WalletEntry[]> {
  if (process.env.NEXT_PUBLIC_E2E_WALLET === "1") return import("./e2e").then((m) => selectWallets(m.E2E_WALLET));
  return Promise.resolve(selectWallets());
}

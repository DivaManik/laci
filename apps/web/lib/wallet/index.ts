import type { WalletEntry } from "./types";
import { KIT_WALLETS } from "./kit";
import { PRIVY_APP_ID, PRIVY_ENTRY } from "./privy";

export type { WalletEntry, WalletProvider } from "./types";
export { WalletError } from "./types";

/** The wallets offered in the connect dialog: Google / email (Privy, only when configured) on top, then the E2E test wallet (only when given), then the browser wallets. */
export const selectWallets = (e2e?: WalletEntry, privy: WalletEntry | null = PRIVY_APP_ID ? PRIVY_ENTRY : null): WalletEntry[] => [...(privy ? [privy] : []), ...(e2e ? [e2e] : []), ...KIT_WALLETS];

/**
 * Next inlines `process.env.NEXT_PUBLIC_E2E_WALLET` at build time. Without the flag the branch below is dead code and
 * the dynamic import (the only reference to ./e2e) is dropped, so the test provider is not in the production bundle.
 */
export function loadWallets(): Promise<WalletEntry[]> {
  if (process.env.NEXT_PUBLIC_E2E_WALLET === "1") return import("./e2e").then((m) => selectWallets(m.E2E_WALLET));
  return Promise.resolve(selectWallets());
}

/** Test build only: a stand-in Privy session (see e2e.ts). Dead code in production builds, like loadWallets' test branch. */
export function installE2ePrivy(): void {
  if (process.env.NEXT_PUBLIC_E2E_WALLET === "1") void import("./e2e").then((m) => m.installFakePrivy());
}

// E2E_TEST_WALLET_PROVIDER: automated-test wallet. Only reachable when NEXT_PUBLIC_E2E_WALLET=1 at build time (see index.ts);
// production builds must not contain this file (checked by scripts/check-no-e2e-wallet.ts). The key is NOT in the bundle:
// Playwright puts a throwaway testnet secret into localStorage["laci_e2e_wallet_secret"]. Never a real owner key.
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import type { WalletEntry, WalletProvider } from "./types";
import { WalletError } from "./types";
import { PASSPHRASE } from "../tx";

/** Survives minification (a comment would not): scripts/check-no-e2e-wallet.ts looks for this exact string in build output. */
export const E2E_MARKER = "E2E_TEST_WALLET_PROVIDER";
const KEY = "laci_e2e_wallet_secret", REJECT = "laci_e2e_wallet_reject";
const sha256 = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

class E2eProvider implements WalletProvider {
  readonly id = "e2e"; readonly name = "Test wallet"; readonly marker = E2E_MARKER;
  private kp = () => {
    const s = window.localStorage.getItem(KEY);
    if (!s) throw new WalletError("No test key set", "unavailable");
    return Keypair.fromSecret(s);
  };
  private guard() { if (window.localStorage.getItem(REJECT) === "1") throw new WalletError("The request was declined in the test wallet", "rejected"); }
  async connect() { return this.kp().publicKey(); }
  async getAddress() { return this.kp().publicKey(); }
  async signMessage(message: string) {
    this.guard();
    const sig = this.kp().sign(Buffer.from(await sha256("Stellar Signed Message:\n" + message)));
    return Buffer.from(sig).toString("base64");
  }
  async signTransaction(xdr: string) {
    this.guard();
    const tx = TransactionBuilder.fromXDR(xdr, PASSPHRASE);
    tx.sign(this.kp());
    return tx.toXDR();
  }
  async disconnect() {}
}
export const E2E_WALLET: WalletEntry = { id: "e2e", name: "Test wallet", create: () => new E2eProvider() };

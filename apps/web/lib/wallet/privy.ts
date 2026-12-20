// Privy (Google / email) as a wallet provider. The Stellar key is a Privy embedded wallet owned by the USER: Laci's server never holds it.
// Transactions are signed in the browser with raw Ed25519 signing over the 32-byte transaction hash (the same flow as the server-side spike,
// docs/privy-spike-2026-12-20.md B2), then the signature is attached to the envelope with the wallet's key hint.
import { Keypair, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import type { WalletEntry, WalletProvider } from "./types";
import { WalletError } from "./types";
import { waitPrivy } from "./privy-bridge";
import { PASSPHRASE } from "../tx";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

function wrap(e: any, fallback: string): WalletError {
  if (e instanceof WalletError) return e;
  const msg = String(e?.message ?? e?.error ?? e ?? fallback);
  if (e === "exited_auth_flow" || e?.privyErrorCode === "exited_auth_flow" || /exited|closed|cancel|reject|denied|declin/i.test(msg)) return new WalletError("The sign-in window was closed", "rejected");
  return new WalletError(msg || fallback, "failed");
}

export class PrivyWalletProvider implements WalletProvider {
  readonly id = "privy"; readonly name = "Google / email";
  async connect() {
    try {
      let api = await waitPrivy((a) => a.ready, 30_000);
      if (!api.authenticated) await api.login();
      api = await waitPrivy((a) => a.authenticated);
      let address = api.stellarAddress();
      if (!address) {
        try { address = await api.createStellarWallet(); }
        catch (e) { api = await waitPrivy((a) => a.authenticated); address = api.stellarAddress(); if (!address) throw e; } // the wallet may have been created a moment ago
      }
      return address;
    } catch (e) { throw wrap(e, "Could not sign in"); }
  }
  async getAddress() {
    const a = (await waitPrivy((x) => x.ready, 30_000)).stellarAddress();
    if (!a) throw new WalletError("Not signed in", "unavailable");
    return a;
  }
  async signMessage(): Promise<string> { throw new WalletError("Google / email sign-in does not sign a message; it uses a Privy access token", "unsupported"); }
  async accessToken() {
    try { const t = await (await waitPrivy((a) => a.ready && a.authenticated, 30_000)).getAccessToken(); if (!t) throw new Error("no access token"); return t; }
    catch (e) { throw wrap(e, "Could not get a sign-in token"); }
  }
  async signTransaction(txXdr: string, address: string) {
    try {
      const api = await waitPrivy((a) => a.ready && a.authenticated, 30_000);
      if (api.stellarAddress() !== address) throw new WalletError("This wallet is not the signed-in Google / email account", "unavailable");
      const tx = TransactionBuilder.fromXDR(txXdr, PASSPHRASE);
      const sigHex = await api.signRawHash(address, `0x${hex(tx.hash())}`);
      const sig = Buffer.from(sigHex.replace(/^0x/, ""), "hex");
      const kp = Keypair.fromPublicKey(address);
      if (sig.length !== 64 || !kp.verify(Buffer.from(tx.hash()), sig)) throw new WalletError("The signature did not match this wallet", "failed");
      tx.addDecoratedSignature(new xdr.DecoratedSignature({ hint: kp.signatureHint(), signature: sig }));
      return tx.toXDR();
    } catch (e) { throw wrap(e, "The wallet could not sign the transaction"); }
  }
  async disconnect() { try { const a = await waitPrivy((x) => x.ready, 5_000); if (a.authenticated) await a.logout(); } catch { /* nothing to close */ } }
}

export const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";
export const PRIVY_ENTRY: WalletEntry = { id: "privy", name: "Continue with Google / email", avatar: "G", ownUi: true, create: () => new PrivyWalletProvider() };

// Stellar Wallets Kit provider (browser only). Freighter runs through the kit's `varial` module, which talks to the Freighter extension.
import type { WalletEntry, WalletProvider } from "./types";
import { WalletError } from "./types";
import { PASSPHRASE } from "../tx";

type Kit = typeof import("@creit.tech/stellar-wallets-kit").StellarWalletsKit;
let ready: Promise<Kit> | null = null;
async function kit(): Promise<Kit> {
  if (!ready) ready = (async () => {
    const m = await import("@creit.tech/stellar-wallets-kit");
    const { defaultModules } = await import("@creit.tech/stellar-wallets-kit/modules/utils");
    m.StellarWalletsKit.init({ modules: defaultModules(), network: m.Networks.TESTNET });
    return m.StellarWalletsKit;
  })();
  return ready;
}

/** Wallet errors arrive as `{code, message}` objects; -4 / "declined" = the user said no. */
function wrap(e: any, fallback: string): WalletError {
  if (e instanceof WalletError) return e;
  const msg = String(e?.message ?? e?.error ?? fallback);
  if (e?.code === -4 || /declin|reject|denied|cancel|closed/i.test(msg)) return new WalletError(msg, "rejected");
  if (/not (connected|installed|available)|no wallet|unavailable/i.test(msg)) return new WalletError(msg, "unavailable");
  if (e?.code === -3 || /not support/i.test(msg)) return new WalletError(msg, "unsupported");
  return new WalletError(msg, "failed");
}

class KitProvider implements WalletProvider {
  constructor(readonly id: string, readonly name: string, private moduleId: string) {}
  async connect() {
    try { const k = await kit(); k.setWallet(this.moduleId); return (await k.fetchAddress()).address; } catch (e) { throw wrap(e, `${this.name} did not connect`); }
  }
  async getAddress() { try { return (await (await kit()).getAddress()).address; } catch (e) { throw wrap(e, "No wallet connected"); } }
  async signMessage(message: string, address: string) {
    try { return (await (await kit()).signMessage(message, { address, networkPassphrase: PASSPHRASE })).signedMessage; } catch (e) { throw wrap(e, "The wallet could not sign the message"); }
  }
  async signTransaction(xdr: string, address: string) {
    try { return (await (await kit()).signTransaction(xdr, { networkPassphrase: PASSPHRASE, address })).signedTxXdr; } catch (e) { throw wrap(e, "The wallet could not sign the transaction"); }
  }
  async disconnect() { try { await (await kit()).disconnect(); } catch { /* already disconnected */ } }
}

// Albedo is left out: it cannot sign messages, so it cannot sign in. xBull and LOBSTR appear but are NOT tested by the owner yet.
export const KIT_WALLETS: WalletEntry[] = [
  { id: "freighter", name: "Freighter", note: "Tested on testnet", create: () => new KitProvider("freighter", "Freighter", "varial") },
  { id: "xbull", name: "xBull", create: () => new KitProvider("xbull", "xBull", "xbull") },
  { id: "lobstr", name: "LOBSTR", create: () => new KitProvider("lobstr", "LOBSTR", "lobstr") },
];

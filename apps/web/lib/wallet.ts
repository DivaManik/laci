// Stellar Wallets Kit wrapper (browser only). Gate G5: wallet support for W-address transfers is UNVERIFIED (docs/gates.md).
import { PASSPHRASE } from "./tx";

let ready: Promise<typeof import("@creit.tech/stellar-wallets-kit").StellarWalletsKit> | null = null;
async function kit() {
  if (!ready) ready = (async () => {
    const m = await import("@creit.tech/stellar-wallets-kit");
    const { defaultModules } = await import("@creit.tech/stellar-wallets-kit/modules/utils");
    m.StellarWalletsKit.init({ modules: defaultModules(), network: m.Networks.TESTNET });
    return m.StellarWalletsKit;
  })();
  return ready;
}
export async function connect(): Promise<string> { return (await (await kit()).authModal()).address; }
export async function sign(xdr: string, address: string): Promise<string> {
  return (await (await kit()).signTransaction(xdr, { networkPassphrase: PASSPHRASE, address })).signedTxXdr;
}

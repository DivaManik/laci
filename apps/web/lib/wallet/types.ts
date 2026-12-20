/**
 * Login layer: a small provider interface so another provider (for example a passkey / smart-account one) can be
 * added later without touching any screen. Only the Stellar Wallets Kit provider ships today (Freighter is the tested one).
 */
export interface WalletProvider {
  readonly id: string;
  readonly name: string;
  /** Opens the wallet's permission prompt and returns the G… address it exposes. */
  connect(): Promise<string>;
  /** The address of the already-connected account. */
  getAddress(): Promise<string>;
  /** SEP-53 message signature, base64. */
  signMessage(message: string, address: string): Promise<string>;
  /** Signs a transaction XDR and returns the signed XDR. */
  signTransaction(xdr: string, address: string): Promise<string>;
  disconnect(): Promise<void>;
}

export interface WalletEntry {
  id: string; name: string;
  /** Short chip shown beside the name in the connect dialog (only claims that were actually tested). */
  note?: string;
  create(): WalletProvider;
}

export class WalletError extends Error {
  constructor(message: string, public readonly kind: "rejected" | "unavailable" | "unsupported" | "failed" = "failed") { super(message); }
}

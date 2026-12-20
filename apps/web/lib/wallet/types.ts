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
  /**
   * Providers that sign users in with their own proof instead of a SEP-53 message (Privy: its access token) implement this.
   * The token goes to POST /auth/privy together with the address; the backend verifies both. Not set for wallet-signature providers.
   */
  accessToken?(): Promise<string>;
}

export interface WalletEntry {
  id: string; name: string;
  /** Short chip shown beside the name in the connect dialog (only claims that were actually tested). */
  note?: string;
  /** Letter in the round badge (defaults to the first letter of the name). */
  avatar?: string;
  /** The provider opens its own full-screen login UI (Privy), so the connect dialog steps aside while it runs. */
  ownUi?: boolean;
  create(): WalletProvider;
}

export class WalletError extends Error {
  constructor(message: string, public readonly kind: "rejected" | "unavailable" | "unsupported" | "failed" = "failed") { super(message); }
}

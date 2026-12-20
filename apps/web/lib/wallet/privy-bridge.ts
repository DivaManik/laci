// Privy's SDK is hooks-only. <PrivyBridge/> (inside <PrivyProvider/>) fills this registry with the hook functions, and the plain-class wallet
// provider (privy.ts) calls them from here. Browser only.
export interface PrivyApi {
  ready: boolean;
  authenticated: boolean;
  /** Opens the Privy modal. Resolves when the user is logged in, rejects when the modal is closed or login fails. */
  login(): Promise<void>;
  logout(): Promise<void>;
  getAccessToken(): Promise<string | null>;
  /** The user's Stellar wallet address if one exists on the Privy user. */
  stellarAddress(): string | null;
  createStellarWallet(): Promise<string>;
  signRawHash(address: string, hashHex: `0x${string}`): Promise<`0x${string}`>;
}

let api: PrivyApi | null = null;
const waiters = new Set<() => void>();
export const setPrivyApi = (a: PrivyApi) => { api = a; waiters.forEach((w) => w()); };
export const getPrivyApi = () => api;

/** Resolves when `pred(api)` holds (Privy's state is React state: the provider re-publishes the api on every change). Rejects after `ms`. */
export function waitPrivy(pred: (a: PrivyApi) => boolean, ms = 10 * 60_000): Promise<PrivyApi> {
  return new Promise((resolve, reject) => {
    const check = () => { if (api && pred(api)) { waiters.delete(check); clearTimeout(t); resolve(api); } };
    const t = setTimeout(() => { waiters.delete(check); reject(new Error("Privy did not respond in time")); }, ms);
    waiters.add(check); check();
  });
}

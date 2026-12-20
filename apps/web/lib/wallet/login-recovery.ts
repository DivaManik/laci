// Silent Privy sign-in on /login. Google login is a full-page redirect: the page that clicked "Continue with Google" is gone when Privy comes back to
// /login?privy_oauth_code=..., so no in-memory sign-in flow is left to finish. Privy then restores its own session, and this decides what /login does with it.
export interface PrivyState { ready: boolean; authenticated: boolean; hasStellar: boolean }
/** idle = show the normal Connect screen; wait = Privy is still finishing the redirect; sign-in / create-wallet = act now (create-wallet: the user has no Stellar wallet yet). */
export type Recovery = "idle" | "wait" | "sign-in" | "create-wallet";

export interface RecoveryInput {
  session: "loading" | "out" | "in";
  /** null = Privy is not configured in this build. */
  privy: PrivyState | null;
  /** The URL carries Privy's OAuth return parameters. */
  oauthReturn: boolean;
  /** Recovery already ran on this page (one try; a failure falls back to the Connect screen instead of looping). */
  attempted: boolean;
  /** The user pressed Disconnect: a Privy session that is still closing must not sign them back in. */
  loggedOut: boolean;
  /** The Connect dialog / sign-in is running: that flow finishes the login itself. */
  busy: boolean;
  /** Privy never finished the redirect (gave up waiting). */
  waitedOut: boolean;
}

export function loginRecovery(i: RecoveryInput): Recovery {
  if (!i.privy || i.session === "in" || i.attempted || i.loggedOut || i.busy) return "idle";
  const settling = i.oauthReturn && !i.waitedOut;
  if (i.session === "loading") return i.privy.authenticated || settling ? "wait" : "idle";
  if (!i.privy.ready || !i.privy.authenticated) return settling ? "wait" : "idle";
  return i.privy.hasStellar ? "sign-in" : "create-wallet";
}

export const isOauthReturn = (search: string): boolean => { const p = new URLSearchParams(search); return p.has("privy_oauth_code") || p.has("privy_oauth_state"); };

/** Where a session belongs after login: the safe `next` path, else the dashboard (or /register for a wallet without a shop). */
export function landingPath(me: { merchant: unknown | null }, search: string): string {
  if (!me.merchant) return "/register";
  const next = new URLSearchParams(search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

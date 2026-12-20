// T-LOGIN-01..03: what /login does when Privy already has a user (Google redirect came back) but Laci has no session. Logic only; the real Google login is MANUAL (docs/web-privy-login-test.md).
import { describe, expect, it } from "vitest";
import { isOauthReturn, landingPath, loginRecovery, type RecoveryInput } from "./login-recovery";

const base: RecoveryInput = { session: "out", privy: { ready: true, authenticated: true, hasStellar: true }, oauthReturn: false, attempted: false, loggedOut: false, busy: false, waitedOut: false };
const r = (o: Partial<RecoveryInput>) => loginRecovery({ ...base, ...o });
const priv = (o: Partial<NonNullable<RecoveryInput["privy"]>>) => ({ ...base.privy!, ...o });

describe("T-LOGIN-01 loginRecovery", () => {
  it("Privy logged in + wallet, no Laci session -> sign in silently (this is the Google redirect return)", () => {
    expect(r({})).toBe("sign-in");
    expect(r({ oauthReturn: true })).toBe("sign-in");
  });
  it("Privy logged in but the Stellar wallet is still being created -> create it, keep showing progress", () => { expect(r({ privy: priv({ hasStellar: false }) })).toBe("create-wallet"); });
  it("Privy still finishing the redirect (not ready / not authenticated yet) -> wait, never the Connect screen", () => {
    expect(r({ oauthReturn: true, privy: priv({ ready: false, authenticated: false }) })).toBe("wait");
    expect(r({ oauthReturn: true, privy: priv({ authenticated: false }) })).toBe("wait");
    expect(r({ session: "loading", oauthReturn: true, privy: priv({ ready: false, authenticated: false }) })).toBe("wait");
    expect(r({ session: "loading" })).toBe("wait"); // authenticated Privy: do not flash the Connect screen while /auth/me is loading
  });
  it("no OAuth return and Privy logged out -> the normal Connect screen; gave up waiting -> Connect screen", () => {
    expect(r({ privy: priv({ authenticated: false }) })).toBe("idle");
    expect(r({ session: "loading", privy: priv({ authenticated: false }) })).toBe("idle");
    expect(r({ oauthReturn: true, privy: priv({ authenticated: false }), waitedOut: true })).toBe("idle");
  });
  it("never acts when: a session exists, Privy is not configured, it already tried once, the user pressed Disconnect, or a sign-in is running", () => {
    expect(r({ session: "in" })).toBe("idle");
    expect(r({ privy: null, oauthReturn: true })).toBe("idle");
    expect(r({ attempted: true })).toBe("idle");
    expect(r({ loggedOut: true })).toBe("idle");
    expect(r({ busy: true })).toBe("idle");
  });
});

describe("T-LOGIN-02 landingPath", () => {
  const shop = { merchant: { id: 1 } };
  it("shop -> dashboard; no shop -> /register; next is honoured only for local paths", () => {
    expect(landingPath(shop, "")).toBe("/dashboard");
    expect(landingPath({ merchant: null }, "?next=%2Fsettings")).toBe("/register");
    expect(landingPath(shop, "?next=%2Fsettings")).toBe("/settings");
    expect(landingPath(shop, "?next=%2F%2Fevil.example")).toBe("/dashboard");
    expect(landingPath(shop, "?next=https%3A%2F%2Fevil.example")).toBe("/dashboard");
    expect(landingPath(shop, "?privy_oauth_code=x&next=%2Finvoices")).toBe("/invoices");
  });
});

describe("T-LOGIN-03 isOauthReturn", () => {
  it("detects Privy's return parameters", () => {
    expect(isOauthReturn("?privy_oauth_state=a&privy_oauth_provider=google&privy_oauth_code=b")).toBe(true);
    expect(isOauthReturn("?privy_oauth_code=b")).toBe(true);
    expect(isOauthReturn("")).toBe(false); expect(isOauthReturn("?next=%2Fdashboard")).toBe(false);
  });
});

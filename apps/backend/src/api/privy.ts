// Privy login (spec 8.6.2): verify the Privy access token (ES256, JWKS of this app) and read the user's Stellar wallets from the Privy API.
// The G address the browser claims is NEVER trusted: it is only accepted when it is one of the Stellar wallets that belong to the verified Privy user.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { StrKey } from "@stellar/stellar-sdk";

export interface PrivyAuth {
  /** Verifies signature, issuer, audience and expiry. Returns the Privy user id (the `sub` claim, `did:privy:...`). Throws on anything invalid. */
  verify(accessToken: string): Promise<{ userId: string }>;
  /** G addresses of the Stellar wallets linked to this Privy user (read with the app secret). */
  stellarWallets(userId: string): Promise<string[]>;
}

export interface PrivyOpts {
  appId: string; appSecret: string;
  /** Test hook: key source instead of the app's JWKS URL. */
  keys?: JWTVerifyGetKey;
  fetchImpl?: typeof fetch;
  apiBase?: string;
}

export const jwksUrl = (appId: string) => `https://auth.privy.io/api/v1/apps/${appId}/jwks.json`;

export function createPrivyAuth(o: PrivyOpts): PrivyAuth {
  const keys = o.keys ?? createRemoteJWKSet(new URL(jwksUrl(o.appId)));
  const f = o.fetchImpl ?? fetch;
  const base = o.apiBase ?? "https://api.privy.io";
  return {
    async verify(token) {
      const { payload } = await jwtVerify(token, keys, { issuer: "privy.io", audience: o.appId, algorithms: ["ES256"] });
      if (typeof payload.sub !== "string" || !payload.sub.startsWith("did:privy:")) throw new Error("token has no Privy user");
      return { userId: payload.sub };
    },
    async stellarWallets(userId) {
      const res = await f(`${base}/v1/users/${encodeURIComponent(userId)}`, { headers: { "privy-app-id": o.appId, authorization: `Basic ${Buffer.from(`${o.appId}:${o.appSecret}`).toString("base64")}` } });
      if (!res.ok) throw new Error(`Privy user lookup failed: HTTP ${res.status}`);
      const u = (await res.json()) as { linked_accounts?: { type?: string; chain_type?: string; address?: string }[] };
      return (u.linked_accounts ?? []).filter((a) => a.type === "wallet" && a.chain_type === "stellar" && typeof a.address === "string" && StrKey.isValidEd25519PublicKey(a.address)).map((a) => a.address!);
    },
  };
}

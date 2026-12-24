// Where the web app finds the backend. One place, so no other file reads these variables.
//
//  - Browser: NEXT_PUBLIC_API_URL. Either an absolute URL (local dev: http://localhost:8787) or a path on the web's own origin ("/api"),
//    which next.config.mjs rewrites to the backend (API_PROXY_TARGET) so the login cookie stays first-party.
//  - Server (SSR, generateMetadata): a relative path cannot be fetched there, so use API_INTERNAL_URL (the backend's direct address),
//    else NEXT_PUBLIC_API_URL when it is absolute, else the local default.
export const DEFAULT_API = "http://localhost:8787";

export interface ApiEnv { NEXT_PUBLIC_API_URL?: string; API_INTERNAL_URL?: string }

const clean = (v: string | undefined) => (v ?? "").trim().replace(/\/+$/, "");
const isAbsolute = (v: string) => /^https?:\/\//i.test(v);

export function apiBase(env: ApiEnv, server: boolean): string {
  const pub = clean(env.NEXT_PUBLIC_API_URL);
  if (!server) return pub || DEFAULT_API;
  const internal = clean(env.API_INTERNAL_URL);
  if (internal) return internal;
  return isAbsolute(pub) ? pub : DEFAULT_API;
}

/** Reads the real environment. The NEXT_PUBLIC_ name is spelled out so Next can inline it into the browser bundle. */
export const API = apiBase({ NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL, API_INTERNAL_URL: process.env.API_INTERNAL_URL }, typeof window === "undefined");

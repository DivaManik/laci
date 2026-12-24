import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
export default {
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)), // monorepo root (also silences the "multiple lockfiles" warning)
  transpilePackages: ["@laci/shared"],
  reactStrictMode: true,
  distDir: process.env.NEXT_DIST_DIR || ".next", // the test runner builds twice (with / without the E2E wallet)
  eslint: { ignoreDuringBuilds: true },
  // @laci/shared uses NodeNext-style "./x.js" imports of .ts sources
  webpack: (config) => { config.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] }; return config; },
  // Same-origin API: with API_PROXY_TARGET set (the Vercel deploy), the browser calls /api/* on the web's own domain and the server forwards it to the
  // backend, so the login cookie is first-party. Not set (local dev, tests) = no rewrite, the browser calls NEXT_PUBLIC_API_URL directly.
  async rewrites() {
    const target = (process.env.API_PROXY_TARGET ?? "").trim().replace(/\/+$/, "");
    return target ? [{ source: "/api/:path*", destination: `${target}/:path*` }] : [];
  },
};

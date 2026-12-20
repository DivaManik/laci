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
};

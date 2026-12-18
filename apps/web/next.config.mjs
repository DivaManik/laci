/** @type {import('next').NextConfig} */
export default {
  transpilePackages: ["@laci/shared"],
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  // @laci/shared uses NodeNext-style "./x.js" imports of .ts sources
  webpack: (config) => { config.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] }; return config; },
};

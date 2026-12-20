import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: { alias: { "@": fileURLToPath(new URL("./apps/web", import.meta.url)) } }, // the web app's "@/..." imports
  test: { include: ["packages/**/*.test.ts", "apps/**/*.test.{ts,tsx}"], exclude: ["**/node_modules/**", "**/.next*/**", "apps/web/e2e/**"], testTimeout: 20000 },
});

import { defineConfig } from "@playwright/test";
const shots = !!process.env.SHOTS_DIR;
export default defineConfig({
  testDir: "apps/web/e2e", timeout: 120_000, workers: 1, retries: 0, reporter: [["list"]],
  use: { baseURL: process.env.WEB_URL ?? "http://localhost:3100", trace: "off" },
  projects: process.env.PW_PROXY ? [{ name: "proxy", testMatch: /proxy\.spec/ }] : [ // PW_PROXY=1 (scripts/web-test.ts --proxy): only the /api rewrite spec
    { name: "web", testIgnore: /shots\.spec|proxy\.spec/ },
    // Edge screenshots only when SHOTS_DIR is set (scripts/web-test.ts passes it through)
    ...(shots ? [{ name: "edge-shots", testMatch: /shots\.spec/, use: { channel: "msedge" as const } }] : []),
  ],
});

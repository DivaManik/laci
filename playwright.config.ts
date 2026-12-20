import { defineConfig } from "@playwright/test";
const shots = !!process.env.SHOTS_DIR;
export default defineConfig({
  testDir: "apps/web/e2e", timeout: 120_000, workers: 1, retries: 0, reporter: [["list"]],
  use: { baseURL: process.env.WEB_URL ?? "http://localhost:3100", trace: "off" },
  projects: [
    { name: "web", testIgnore: /shots\.spec/ },
    // Edge screenshots only when SHOTS_DIR is set (scripts/web-test.ts passes it through)
    ...(shots ? [{ name: "edge-shots", testMatch: /shots\.spec/, use: { channel: "msedge" as const } }] : []),
  ],
});

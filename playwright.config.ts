import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "apps/web/e2e", timeout: 120_000, workers: 1, retries: 0, reporter: [["list"]],
  use: { baseURL: process.env.WEB_URL ?? "http://localhost:3000", trace: "off" },
});

// Runs the Playwright web tests (T-WEB-01,02,04,06,07 + labelled demo variant of 03) against REAL testnet:
// fresh treasury -> backend (DEMO_PAY_ENABLED=1, 🧪 labelled) -> `next start` -> playwright.  Usage: tsx scripts/web-test.ts
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { Address, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { deployTreasury } from "./lib/deploy.js";
import { start, stop, waitFor, type Managed } from "./lib/proc.js";
import { envKeypair, invoke, simulateRead } from "./gates/_common.js";

// Ports: default 8787/3000; set TEST_API_PORT / TEST_WEB_PORT to run next to a local dev server (e.g. the owner's `pnpm dev:all`).
const API_PORT = process.env.TEST_API_PORT ?? "8787", WEB_PORT = process.env.TEST_WEB_PORT ?? "3000";
const API_URL = `http://localhost:${API_PORT}`, WEB_URL = `http://localhost:${WEB_PORT}`;
const USDC = process.env.USDC_SAC!;
const payer = envKeypair("DEMO_PAYER_SECRET"), owner = envKeypair("OWNER_SECRET");
const bal = async () => scValToNative((await simulateRead(owner.publicKey(), USDC, "balance", [new Address(payer.publicKey()).toScVal()]))!) as bigint;
if ((await bal()) < 400n * 10_000_000n) await invoke(owner, USDC, "transfer", [new Address(owner.publicKey()).toScVal(), new Address(payer.publicKey()).toScVal(), nativeToScVal(1000n * 10_000_000n, { type: "i128" })]);

const t = await deployTreasury({ note: "web tests (scripts/web-test.ts)" });
console.log("treasury", t.treasury_id, "start", t.start_ledger);
rmSync("data/web-test.db", { force: true }); rmSync("data/web-test.db-wal", { force: true }); rmSync("data/web-test.db-shm", { force: true });
const procs: Managed[] = [];
let code = 1;
try {
  procs.push(start("backend", "npx", ["tsx", "apps/backend/src/index.ts"], { log: "data/web-test-backend.log", env: { TREASURY_ID: t.treasury_id, INDEXER_START_LEDGER: String(t.start_ledger), DB_PATH: "data/web-test.db", PORT: API_PORT, DEMO_PAY_ENABLED: "1", KEEPER_INTERVAL_MS: "10000", INDEXER_POLL_MS: "3000" } }));
  await waitFor(API_URL + "/health");
  const b = spawnSync("npx", ["next", "build"], { cwd: "apps/web", shell: true, encoding: "utf8", env: { ...process.env, NEXT_PUBLIC_API_URL: API_URL } });
  if (b.status !== 0) throw new Error("next build failed\n" + b.stdout + b.stderr);
  procs.push(start("web", "npx", ["next", "start", "-p", WEB_PORT], { cwd: "apps/web", log: "data/web-test-web.log" }));
  await waitFor(WEB_URL + "/");
  const r = spawnSync("npx", ["playwright", "test"], { shell: true, stdio: "inherit", env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "E:/Hackaton/tools/playwright-browsers", API_URL, WEB_URL, TREASURY_ID: t.treasury_id } });
  code = r.status ?? 1;
} finally {
  procs.forEach(stop);
  spawnSync("npx", ["tsx", "scripts/recycle.ts", t.treasury_id], { shell: true, stdio: "inherit" }); // return test USDC to owner
}
process.exit(code);

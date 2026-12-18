// Runs the Playwright web tests (T-WEB-01,02,04,06,07 + labelled demo variant of 03) against REAL testnet:
// fresh treasury -> backend (DEMO_PAY_ENABLED=1, 🧪 labelled) -> `next start` -> playwright.  Usage: tsx scripts/web-test.ts
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { Address, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { deployTreasury } from "./lib/deploy.js";
import { start, stop, waitFor, type Managed } from "./lib/proc.js";
import { envKeypair, invoke, simulateRead } from "./gates/_common.js";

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
  procs.push(start("backend", "npx", ["tsx", "apps/backend/src/index.ts"], { log: "data/web-test-backend.log", env: { TREASURY_ID: t.treasury_id, INDEXER_START_LEDGER: String(t.start_ledger), DB_PATH: "data/web-test.db", PORT: "8787", DEMO_PAY_ENABLED: "1", KEEPER_INTERVAL_MS: "10000", INDEXER_POLL_MS: "3000" } }));
  await waitFor("http://localhost:8787/health");
  const b = spawnSync("npx", ["next", "build"], { cwd: "apps/web", shell: true, encoding: "utf8", env: { ...process.env, NEXT_PUBLIC_API_URL: "http://localhost:8787" } });
  if (b.status !== 0) throw new Error("next build failed\n" + b.stdout + b.stderr);
  procs.push(start("web", "npx", ["next", "start", "-p", "3000"], { cwd: "apps/web", log: "data/web-test-web.log" }));
  await waitFor("http://localhost:3000/");
  const r = spawnSync("npx", ["playwright", "test"], { shell: true, stdio: "inherit", env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "E:/Hackaton/tools/playwright-browsers", API_URL: "http://localhost:8787", TREASURY_ID: t.treasury_id } });
  code = r.status ?? 1;
} finally {
  procs.forEach(stop);
  spawnSync("npx", ["tsx", "scripts/recycle.ts", t.treasury_id], { shell: true, stdio: "inherit" }); // return test USDC to owner
}
process.exit(code);

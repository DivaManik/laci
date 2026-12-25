// Playwright web tests (T-WEB-01,02,07..10) against the REAL testnet treasury, read-only: NO deploy, NO funds moved.
// Backend = fresh DB whose one shop is {owner: a throwaway key generated now, treasury: the active one from .env}; keeper and demo payer are OFF.
// The web app is built twice: without the test wallet (checked clean) and with NEXT_PUBLIC_E2E_WALLET=1 (served for the tests).
// Usage: tsx scripts/web-test.ts   (SHOTS_DIR=<dir> also takes the Edge screenshots; WEB_PORT/API_PORT override the ports)
//        tsx scripts/web-test.ts --proxy   = the Vercel setup only: ONE build with NEXT_PUBLIC_API_URL=/api + API_PROXY_TARGET=<local backend>, and only apps/web/e2e/proxy.spec.ts (T-PROXY-09..11)
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { parse } from "dotenv";
import { Keypair } from "@stellar/stellar-sdk";
import { start, stop, waitFor, type Managed } from "./lib/proc.js";

const API_PORT = process.env.TEST_API_PORT ?? "8791", WEB_PORT = process.env.TEST_WEB_PORT ?? "3100";
const API_URL = `http://localhost:${API_PORT}`, WEB_URL = `http://localhost:${WEB_PORT}`;
const envFile = parse(readFileSync(process.env.DOTENV_CONFIG_PATH ?? ".env", "utf8"));
const pick = (k: string) => { const v = envFile[k] ?? process.env[k]; if (!v) throw new Error(`${k} is missing from the env file`); return v; };
// The create spec deploys a REAL treasury on testnet through the sponsor (small cost). No SPONSOR_SECRET in the env file (or --no-create) = that spec is skipped.
const proxy = process.argv.includes("--proxy");
const sponsor = process.argv.includes("--no-create") ? "" : envFile.SPONSOR_SECRET ?? "";
const RPC = envFile.RPC_URL ?? "https://soroban-testnet.stellar.org";
// The test DB starts empty, so invoice numbers restart at 1001. Replaying the treasury's old payments (which carry earlier invoice ids) would
// "pay" the new invoices, so the indexer starts at the current ledger. Balances on screen still come from the live chain.
const latestLedger = async () => { const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }) }); return String(((await r.json()) as { result: { sequence: number } }).result.sequence); };
const owner = Keypair.random(), other = Keypair.random(), creator = Keypair.random(), creator2 = Keypair.random(); // throwaway: never saved, never a real owner key; `creator` is funded by the testnet sponsor during the create spec
const sh = (cmd: string, args: string[], cwd: string, env: Record<string, string>) => spawnSync(cmd, args, { cwd, shell: true, encoding: "utf8", env: { ...process.env, ...env } });

const build = (dist: string, e2e: boolean) => {
  const b = sh("npx", ["next", "build"], "apps/web", { NEXT_PUBLIC_API_URL: proxy ? "/api" : API_URL, ...(proxy ? { API_PROXY_TARGET: API_URL } : {}), NEXT_DIST_DIR: dist, ...(e2e ? { NEXT_PUBLIC_E2E_WALLET: "1" } : { NEXT_PUBLIC_E2E_WALLET: "" }) });
  if (b.status !== 0) throw new Error(`next build (${dist}) failed\n${b.stdout}\n${b.stderr}`);
};
const check = (dist: string, ...flags: string[]) => { const r = spawnSync("npx", ["tsx", "scripts/check-no-e2e-wallet.ts", `apps/web/${dist}`, ...flags], { shell: true, stdio: "inherit" }); if (r.status !== 0) throw new Error("test-wallet scan failed"); };

// Chromium: PLAYWRIGHT_BROWSERS_PATH if set, else the author's machine folder when it exists, else Playwright's default cache (run `npx playwright install chromium` once).
const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH ?? (existsSync("E:/Hackaton/Laci-Projek/tools/playwright-browsers") ? "E:/Hackaton/Laci-Projek/tools/playwright-browsers" : undefined);
for (const f of ["data/web-test.db", "data/web-test.db-wal", "data/web-test.db-shm"]) rmSync(f, { force: true });
const procs: Managed[] = []; let code = 1;
try {
  const dist = proxy ? ".next-proxy" : ".next-e2e";
  if (proxy) { console.log("▶ build: /api rewrite build WITH the test wallet"); build(dist, true); check(dist, "--expect-present"); }
  else {
    console.log("▶ build 1/2: production build WITHOUT the test wallet");
    build(".next-prod", false); check(".next-prod");
    console.log("▶ build 2/2: build WITH the test wallet (served for the tests)");
    build(dist, true); check(dist, "--expect-present");
  }
  procs.push(start("backend", "npx", ["tsx", "apps/backend/src/index.ts"], { log: "data/web-test-backend.log", env: {
    LACI_ENV_FILE: "none", RPC_URL: RPC, USDC_SAC: pick("USDC_SAC"), DEFINDEX_VAULT: pick("DEFINDEX_VAULT"), TREASURY_ID: pick("TREASURY_ID"),
    INDEXER_START_LEDGER: await latestLedger(), OWNER_PUBLIC: owner.publicKey(), MERCHANT_NAME: "Test shop", SESSION_SECRET: randomBytes(32).toString("hex"),
    DB_PATH: "data/web-test.db", PORT: API_PORT, PUBLIC_BASE_URL: WEB_URL, WEB_ORIGINS: WEB_URL, INDEXER_POLL_MS: "3000", PRESET: envFile.PRESET ?? "balanced", WEEKLY_OUTFLOW_USDC: envFile.WEEKLY_OUTFLOW_USDC ?? "500",
    MERCHANT_API_KEY: "", KEEPER_SECRET: "", DEMO_PAYER_SECRET: "", OWNER_SECRET: "", DEMO_PAY_ENABLED: "0",
    PRIVY_APP_ID: "", PRIVY_APP_SECRET: "", SPONSOR_SECRET: sponsor, REGISTRY_ID: envFile.REGISTRY_ID ?? "" } })); // blanks = off, even if the shell exports them
  await waitFor(API_URL + "/health");
  procs.push(start("web", "npx", ["next", "start", "-p", WEB_PORT], { cwd: "apps/web", log: "data/web-test-web.log", env: { NEXT_DIST_DIR: dist, ...(proxy ? { API_PROXY_TARGET: API_URL, API_INTERNAL_URL: API_URL } : {}) } }));
  await waitFor(WEB_URL + "/login");
  const r = spawnSync("npx", ["playwright", "test", ...(process.env.PW_ARGS ? process.env.PW_ARGS.split(" ") : [])], { shell: true, stdio: "inherit", env: { ...process.env, ...(proxy ? { PW_PROXY: "1" } : {}), ...(browsersPath ? { PLAYWRIGHT_BROWSERS_PATH: browsersPath } : {}),
    API_URL, WEB_URL, TREASURY_ID: pick("TREASURY_ID"), E2E_WALLET_SECRET: owner.secret(), E2E_OTHER_SECRET: other.secret(), E2E_CREATE_SECRET: creator.secret(), E2E_CREATE2_SECRET: creator2.secret(), E2E_CREATE: sponsor ? "1" : "", REGISTRY_ID: envFile.REGISTRY_ID ?? "" } });
  code = r.status ?? 1;
} catch (e) { console.error(String((e as Error).message ?? e)); } finally { procs.forEach(stop); }
process.exit(code);

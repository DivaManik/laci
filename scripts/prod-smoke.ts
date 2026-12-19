// Local PRODUCTION-mode smoke test (no deploy, no transactions): backend as plain Node (`node --import tsx`, NODE_ENV=production, NO owner/keeper/payer secrets in its
// environment) + `next build` / `next start` for the web, then HTTP and one headless-browser check through the public pay page.
// Read-only on chain: it indexes the treasury from a recent ledger and creates one invoice in its OWN throw-away SQLite DB (data/prod-smoke.db).
// Usage: tsx scripts/prod-smoke.ts   (needs TREASURY_ID, USDC_SAC, DEFINDEX_VAULT, OWNER_PUBLIC, MERCHANT_API_KEY in the environment/.env; PLAYWRIGHT_BROWSERS_PATH if needed)
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { chromium } from "@playwright/test";
import { start, stop, waitFor, type Managed } from "./lib/proc.js";
import { server } from "./gates/_common.js";

const API_PORT = process.env.SMOKE_API_PORT ?? "8798", WEB_PORT = process.env.SMOKE_WEB_PORT ?? "3198";
const API = `http://localhost:${API_PORT}`, WEB = `http://localhost:${WEB_PORT}`;
const KEY = process.env.MERCHANT_API_KEY!;
for (const f of ["data/prod-smoke.db", "data/prod-smoke.db-wal", "data/prod-smoke.db-shm"]) rmSync(f, { force: true });
const rows: [boolean, string][] = []; const chk = (ok: boolean, n: string) => { rows.push([ok, n]); console.log(`${ok ? "PASS" : "FAIL"} ${n}`); };
const procs: Managed[] = [];
try {
  const latest = (await server.getLatestLedger()).sequence;
  procs.push(start("backend", "node", ["--import", "tsx", "apps/backend/src/index.ts"], {
    log: "data/prod-smoke-backend.log",
    env: { NODE_ENV: "production", LACI_ENV_FILE: "none", PORT: API_PORT, DB_PATH: "data/prod-smoke.db", INDEXER_START_LEDGER: String(latest - 20), PUBLIC_BASE_URL: WEB, DEMO_PAY_ENABLED: "0",
      OWNER_SECRET: undefined, KEEPER_SECRET: undefined, DEMO_PAYER_SECRET: undefined, SUPPLIER_SECRET: undefined }, // production-like: no secrets, keeper disabled
  }));
  await waitFor(API + "/health", 90_000);
  const h = await (await fetch(API + "/health")).json() as any;
  chk(h.rpc_ok === true && h.lag_ledgers <= 10, `backend (node --import tsx, NODE_ENV=production) healthy: ${JSON.stringify(h).slice(0, 120)}`);
  const c = await (await fetch(API + "/config")).json() as any;
  chk(c.demo_pay_enabled === false && Array.isArray(c.mocks) && c.mocks.length === 0 && c.treasury_id === process.env.TREASURY_ID, "/config: demo-pay off, no mocks, treasury id as configured");
  chk(!/S[A-Z2-7]{55}/.test(JSON.stringify(c) + JSON.stringify(h)), "no secret-key pattern in /config or /health");
  chk((await fetch(API + "/invoices")).status === 401 && (await fetch(API + "/auth/check", { headers: { "x-api-key": KEY } })).status === 200, "private endpoints 401 without key; /auth/check 200 with key");
  console.log(`info: keeper state without KEEPER_SECRET = ${h.keeper_state} (keeper is disabled by design)`);
  const inv = await (await fetch(API + "/invoices", { method: "POST", headers: { "x-api-key": KEY, "content-type": "application/json" }, body: JSON.stringify({ amount: "5", description: "prod smoke" }) })).json() as any;
  chk(!!inv.id && inv.pay_url.startsWith(WEB), `invoice created; pay_url uses PUBLIC_BASE_URL (${inv.pay_url})`);

  const b = spawnSync("npx", ["next", "build"], { cwd: "apps/web", shell: true, encoding: "utf8", env: { ...process.env, NODE_ENV: "production", NEXT_PUBLIC_API_URL: API } });
  chk(b.status === 0, "next build (production)");
  if (b.status !== 0) throw new Error((b.stdout + b.stderr).slice(-600));
  procs.push(start("web", "npx", ["next", "start", "-p", WEB_PORT], { cwd: "apps/web", log: "data/prod-smoke-web.log" }));
  await waitFor(WEB + "/", 60_000);
  for (const p of ["/", "/invoices", "/settings", `/pay/${inv.id}`]) chk((await fetch(WEB + p)).status === 200, `next start serves ${p} (200)`);
  const br = await chromium.launch(); const page = await br.newPage();
  await page.goto(`${WEB}/pay/${inv.id}`);
  await page.getByTestId("amount").waitFor({ timeout: 30_000 });
  chk((await page.getByTestId("w-address").innerText()).trim() === inv.w_address && (await page.getByTestId("amount").innerText()).includes("5.00"), "public pay page in production build shows amount and W-address from the production backend");
  chk(await page.getByTestId("pay-demo").count() === 0, "no demo-pay button in production config (DEMO_PAY_ENABLED=0)");
  await br.close();
} catch (e: any) { chk(false, "smoke aborted: " + String(e.message ?? e).slice(0, 300)); }
finally { procs.forEach(stop); }
const ok = rows.every((r) => r[0]);
console.log(`PROD SMOKE: ${ok ? "ALL PASS" : "FAILURES"} (${rows.filter((r) => r[0]).length}/${rows.length})`);
process.exit(ok ? 0 : 1);

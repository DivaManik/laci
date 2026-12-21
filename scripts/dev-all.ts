// Run backend (API + indexer + keeper) and web together for LOCAL testing against Stellar testnet.
// Usage: pnpm dev:all [--prod] [--no-demo-pay]     (--prod = `next build` + `next start`; default = `next dev`)
// Needs a configured .env (run `pnpm setup:local` first). Ctrl+C stops both.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { start, stop, waitFor, type Managed } from "./lib/proc.js";

const need = ["USDC_SAC", "DEFINDEX_VAULT", "TREASURY_ID", "OWNER_PUBLIC", "SESSION_SECRET", "INDEXER_START_LEDGER", "KEEPER_SECRET"];
const missing = need.filter((k) => !process.env[k]);
if (missing.length) { console.error(`✖ .env is missing: ${missing.join(", ")}\n  Run: pnpm setup:local`); process.exit(1); }
const prod = process.argv.includes("--prod"), demo = !process.argv.includes("--no-demo-pay");
const API = `http://localhost:${process.env.PORT ?? 8787}`, WEB_PORT = process.env.WEB_PORT ?? "3000", WEB = `http://localhost:${WEB_PORT}`; // PORT=8851 WEB_PORT=3150 pnpm dev:all when 8787/3000 are taken
for (const u of [API + "/health", WEB]) { try { await fetch(u); console.error(`✖ something already answers on ${u} (port in use?)`); process.exit(1); } catch { /* free */ } }

const procs: Managed[] = [];
let stopping = false;
const shutdown = (code = 0) => { if (stopping) return; stopping = true; console.log("\nstopping…"); procs.forEach(stop); setTimeout(() => process.exit(code), 500); };
process.on("SIGINT", () => shutdown()); process.on("SIGTERM", () => shutdown());

const watch = (m: Managed) => m.child.on("exit", (c) => { if (!stopping) { console.error(`✖ ${m.name} exited (code ${c}); see ${m.log}`); shutdown(1); } });
const backend = start("backend", "npx", ["tsx", "apps/backend/src/index.ts"], { log: "data/dev-backend.log", prefix: "api", env: { DEMO_PAY_ENABLED: demo ? "1" : "0", PUBLIC_BASE_URL: WEB } });
procs.push(backend); watch(backend);
await waitFor(API + "/health", 60_000);
const h: any = await (await fetch(API + "/health")).json();
console.log(`✔ backend up: ${JSON.stringify(h)}`);

const webEnv = { NEXT_PUBLIC_API_URL: API };
if (prod) {
  console.log("▶ next build…");
  const b = spawnSync("npx", ["next", "build"], { cwd: "apps/web", shell: true, stdio: "inherit", env: { ...process.env, ...webEnv } });
  if (b.status !== 0) { shutdown(1); await new Promise(() => {}); }
}
const web = start("web", "npx", ["next", prod ? "start" : "dev", "-p", WEB_PORT], { cwd: "apps/web", log: "data/dev-web.log", prefix: "web", env: webEnv });
procs.push(web); watch(web);
await waitFor(WEB + "/", 180_000);
console.log(`
═══════════════════════════════════════════════════════
 Laci local (Stellar TESTNET)
 Web:       ${WEB}        (sign in with your wallet)
 API:       ${API}/health
 Treasury:  ${process.env.TREASURY_ID}
 Demo pay:  ${demo ? "ON — 🧪 'Pay with demo script' button / pnpm tsx scripts/demo-payer.ts <invoiceId> (not a wallet)" : "off"}
 Logs:      data/dev-backend.log, data/dev-web.log     Stop: Ctrl+C
═══════════════════════════════════════════════════════`);
await new Promise(() => {});

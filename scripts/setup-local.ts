// One-shot local setup on Stellar TESTNET (idempotent): .env, keys (+friendbot), test USDC (Blend faucet), treasury wasm, deploy.
// Usage: pnpm setup:local            Needs: Node 22, Rust + target wasm32v1-none, `stellar` CLI 30.x (STELLAR_BIN if not on PATH).
// Writes secrets ONLY to the gitignored .env and never prints them.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Address, scValToNative } from "@stellar/stellar-sdk";
import { ENV_PATH, getEnvVar, setEnvVar } from "./lib/envfile.js";

const sh = (cmd: string, args: string[], label: string) => {
  console.log(`\n▶ ${label}`);
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: true, env: process.env });
  if (r.status !== 0) { console.error(`✖ failed: ${label}`); process.exit(r.status ?? 1); }
};

if (!existsSync(ENV_PATH)) { copyFileSync(new URL("../.env.example", import.meta.url), ENV_PATH); console.log("▶ created .env from .env.example"); }
sh("npx", ["tsx", "scripts/gates/g0-keys.ts"], "keys: generate owner/keeper/payer/supplier + friendbot (XLM)");

// load .env into this process only now (g0 just wrote it)
const { config } = await import("dotenv"); config({ path: fileURLToPath(ENV_PATH), override: true });
const { envKeypair, simulateRead } = await import("./gates/_common.js");
const usdcBal = async (role: string) => {
  const pk = envKeypair(`${role}_SECRET`).publicKey();
  try { return scValToNative((await simulateRead(pk, process.env.USDC_SAC!, "balance", [new Address(pk).toScVal()]))!) as bigint; } catch { return 0n; }
};
for (const role of ["OWNER", "DEMO_PAYER"]) {
  if ((await usdcBal(role)) > 0n) console.log(`✔ ${role} already has test USDC`);
  else sh("npx", ["tsx", "scripts/gates/g4-fund.ts", role], `test USDC for ${role} (Blend official testnet faucet, 1000 USDC once per account)`);
}

if (!existsSync(new URL("../target/wasm32v1-none/release/treasury.wasm", import.meta.url))) {
  const { stellarBin } = await import("./lib/deploy.js");
  sh(`"${stellarBin()}"`, ["contract", "build", "--package", "treasury"], "build treasury wasm");
} else console.log("✔ treasury.wasm already built");

// Store names are unique through a registry contract whose ADMIN must authorise every treasury deploy (docs/spec.md 7.12).
// The registry in .env.example belongs to the project owner (its admin key is not yours), so setup deploys YOUR OWN registry,
// administered by the SPONSOR key just generated in .env. Idempotent: skipped once REGISTRY_ID is set.
if (!getEnvVar("REGISTRY_ID")) {
  const regWasm = new URL("../target/wasm32v1-none/release/registry.wasm", import.meta.url);
  const { stellarBin } = await import("./lib/deploy.js");
  if (!existsSync(regWasm)) sh(`"${stellarBin()}"`, ["contract", "build", "--package", "registry"], "build registry wasm");
  console.log("\n▶ deploy your own name registry (admin = your sponsor key)");
  const r = spawnSync(`"${stellarBin()}"`, ["contract", "deploy", "--wasm", `"${fileURLToPath(regWasm)}"`, "--network", "testnet", "--", "--admin", getEnvVar("SPONSOR_PUBLIC")],
    { encoding: "utf8", shell: true, env: { ...process.env, STELLAR_ACCOUNT: process.env.SPONSOR_SECRET } }); // source account from .env (never printed)
  const regId = (r.stdout + "\n" + r.stderr).trim().split(/\s+/).filter((t) => /^C[A-Z2-7]{55}$/.test(t)).at(-1);
  if (r.status !== 0 || !regId) { console.error("✖ registry deploy failed:\n" + (r.stderr || r.error)); process.exit(r.status ?? 1); }
  setEnvVar("REGISTRY_ID", regId); process.env.REGISTRY_ID = regId;
  console.log(`✔ registry ${regId} (saved to .env)`);
}

if (getEnvVar("TREASURY_ID")) console.log(`✔ TREASURY_ID already set in .env (${getEnvVar("TREASURY_ID")}) — not deploying`);
else {
  console.log("\n▶ deploy treasury (preset Seimbang W=500) to testnet");
  const { deployTreasury } = await import("./lib/deploy.js");
  const t = await deployTreasury({ note: "pnpm setup:local" });
  setEnvVar("TREASURY_ID", t.treasury_id); setEnvVar("INDEXER_START_LEDGER", String(t.start_ledger));
  console.log(`✔ treasury ${t.treasury_id}  deploy tx ${t.deploy_tx}  start ledger ${t.start_ledger}  (saved to .env)`);
}
console.log("\n✔ setup done. Next: pnpm dev:all");

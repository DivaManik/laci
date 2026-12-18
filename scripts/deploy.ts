// Deploy a Laci treasury to testnet (spec D3). Idempotent: if docs/deployments.testnet.json already has a treasury
// and --force is not given, it only prints it. Never writes secrets. Requires: `stellar` CLI on PATH, built wasm,
// and CLI identity `laci-owner` (created from .env by D1 setup).
// Usage: tsx scripts/deploy.ts [--force] [--weekly 500]
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { server } from "./gates/_common.js";

const OUT = new URL("../docs/deployments.testnet.json", import.meta.url);
const force = process.argv.includes("--force");
const wi = process.argv.indexOf("--weekly");
const W = BigInt(wi >= 0 ? process.argv[wi + 1] : "500");
const U = 10_000_000n;
const cli = process.env.STELLAR_BIN ?? "stellar";

const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { network: "testnet", treasuries: [] };
if (!force && prev.treasuries.length) { console.log("already deployed:", prev.treasuries.at(-1)); process.exit(0); }

// Preset "Seimbang" (spec 7.10): target 1W, refill < 0.5W, sweep > 1.5W, min_action max(10 USDC, 2% W)
const twoPct = (W * U * 2n) / 100n;
const minAction = twoPct > 10n * U ? twoPct : 10n * U;
const params = { target_op: String(W * U), refill_below: String((W * U) / 2n), sweep_above: String((W * U * 3n) / 2n), min_action: String(minAction), max_in_vault: "0" };

const owner = process.env.OWNER_PUBLIC!, usdc = process.env.USDC_SAC!, vault = process.env.DEFINDEX_VAULT!;
const startLedger = (await server.getLatestLedger()).sequence;
const res = spawnSync(cli, ["contract", "deploy", "--wasm", "target/wasm32v1-none/release/treasury.wasm", "--source-account", "laci-owner", "--network", "testnet", "--",
  "--owner", owner, "--usdc", usdc, "--vault", vault, "--params", JSON.stringify(params)], { encoding: "utf8" });
if (res.status !== 0) throw new Error(res.stderr);
const out = res.stdout + "\n" + res.stderr; // CLI prints tx url on stderr, contract id on stdout
console.log(out);
const id = out.trim().split(/\s+/).filter((t) => /^C[A-Z2-7]{55}$/.test(t)).at(-1)!;
const txHash = /tx\/([0-9a-f]{64})/.exec(out)?.[1];
const entry = { treasury_id: id, deploy_tx: txHash ?? null, start_ledger: startLedger, owner, usdc, vault, params, preset: "balanced", weekly_outflow_usdc: String(W), deployed_at: new Date().toISOString() };
prev.treasuries.push(entry);
prev.spike_gate_contract = "CA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJLGS2 (G2/G3 spike only; not product)";
writeFileSync(OUT, JSON.stringify(prev, null, 2));
console.log("deployed", entry);

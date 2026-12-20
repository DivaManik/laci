// Deploy a Laci treasury (preset Seimbang) to testnet via the stellar CLI and append it to docs/deployments.testnet.json.
// Needs: `stellar` on PATH (or STELLAR_BIN), built wasm, CLI identity `laci-owner`. Writes no secrets.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { presetParams, type PresetName } from "@laci/shared";
import { server } from "../gates/_common.js";

const OUT = new URL("../../docs/deployments.testnet.json", import.meta.url);
const LOCAL_CLI = "E:/Hackaton/tools/stellar-cli/stellar.exe"; // this machine; falls back to `stellar` on PATH
const U = 10_000_000n;
/** `stellar` CLI binary: STELLAR_BIN, else the local Windows path used on this machine, else PATH. */
export const stellarBin = () => process.env.STELLAR_BIN ?? (existsSync(LOCAL_CLI) ? LOCAL_CLI : "stellar");

export interface Deployed { treasury_id: string; deploy_tx: string | null; start_ledger: number; owner: string; usdc: string; vault: string; params: Record<string, string>; preset: string; weekly_outflow_usdc: string; deployed_at: string; note?: string; wasm_hash?: string; upload_tx?: string | null; name?: string; status?: string }

export async function deployTreasury(opts: { weekly?: bigint; note?: string; name?: string; preset?: PresetName; status?: string } = {}): Promise<Deployed> {
  const W = opts.weekly ?? 500n;
  const preset: PresetName = opts.preset ?? "balanced";
  const p = presetParams(preset, W * U); // same numbers as before for "balanced" (target W, refill W/2, sweep 1.5W, min max(10, 2% W))
  const params = { target_op: String(p.target_op), refill_below: String(p.refill_below), sweep_above: String(p.sweep_above), min_action: String(p.min_action), max_in_vault: String(p.max_in_vault) };
  const name = opts.name ?? "Laci demo";
  const owner = process.env.OWNER_PUBLIC!, usdc = process.env.USDC_SAC!, vault = process.env.DEFINDEX_VAULT!;
  // Guard: the deployer (source account = OWNER_SECRET) must be the owner (OWNER_PUBLIC). Refuse otherwise; never prints the secret.
  if (!process.env.OWNER_SECRET || !owner || Keypair.fromSecret(process.env.OWNER_SECRET).publicKey() !== owner) throw new Error("REFUSED: source account (derived from OWNER_SECRET) != OWNER_PUBLIC; the owner must be the deployer");
  const startLedger = (await server.getLatestLedger()).sequence;
  const res = spawnSync(stellarBin(), ["contract", "deploy", "--wasm", "target/wasm32v1-none/release/treasury.wasm", "--network", "testnet", "--",
    "--owner", owner, "--usdc", usdc, "--vault", vault, "--params", JSON.stringify(params), "--name", name], { encoding: "utf8", env: { ...process.env, STELLAR_ACCOUNT: process.env.OWNER_SECRET! } }); // source account from .env (no CLI identity needed)
  if (res.status !== 0) throw new Error("deploy failed: " + (res.stderr || res.error));
  const out = res.stdout + "\n" + res.stderr; // contract id on stdout, tx url on stderr
  const id = out.trim().split(/\s+/).filter((t) => /^C[A-Z2-7]{55}$/.test(t)).at(-1)!;
  const txs = [...out.matchAll(/tx\/([0-9a-f]{64})/g)].map((m) => m[1]);
  const wasmHash = createHash("sha256").update(readFileSync("target/wasm32v1-none/release/treasury.wasm")).digest("hex"); // = on-chain wasm hash
  const entry: Deployed = { treasury_id: id, deploy_tx: txs.at(-1) ?? null, start_ledger: startLedger, owner, usdc, vault, params, preset, weekly_outflow_usdc: String(W), deployed_at: new Date().toISOString(), note: opts.note, wasm_hash: wasmHash, name, ...(txs.length > 1 ? { upload_tx: txs[0] } : {}), ...(opts.status ? { status: opts.status } : {}) };
  const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { network: "testnet", treasuries: [] };
  prev.treasuries.push(entry);
  writeFileSync(OUT, JSON.stringify(prev, null, 2));
  return entry;
}

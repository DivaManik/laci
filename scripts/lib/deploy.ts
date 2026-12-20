// Deploy a Laci treasury (preset Seimbang) to testnet via the stellar CLI and append it to docs/deployments.testnet.json.
// Needs: `stellar` on PATH (or STELLAR_BIN), built wasm, CLI identity `laci-owner`. Writes no secrets.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { server } from "../gates/_common.js";

const OUT = new URL("../../docs/deployments.testnet.json", import.meta.url);
const LOCAL_CLI = "E:/Hackaton/tools/stellar-cli/stellar.exe"; // this machine; falls back to `stellar` on PATH
const U = 10_000_000n;
/** `stellar` CLI binary: STELLAR_BIN, else the local Windows path used on this machine, else PATH. */
export const stellarBin = () => process.env.STELLAR_BIN ?? (existsSync(LOCAL_CLI) ? LOCAL_CLI : "stellar");

export interface Deployed { treasury_id: string; deploy_tx: string | null; start_ledger: number; owner: string; usdc: string; vault: string; params: Record<string, string>; preset: string; weekly_outflow_usdc: string; deployed_at: string; note?: string; wasm_hash?: string }

export async function deployTreasury(opts: { weekly?: bigint; note?: string; name?: string } = {}): Promise<Deployed> {
  const W = opts.weekly ?? 500n;
  const twoPct = (W * U * 2n) / 100n;
  const minAction = twoPct > 10n * U ? twoPct : 10n * U;
  const params = { target_op: String(W * U), refill_below: String((W * U) / 2n), sweep_above: String((W * U * 3n) / 2n), min_action: String(minAction), max_in_vault: "0" };
  const owner = process.env.OWNER_PUBLIC!, usdc = process.env.USDC_SAC!, vault = process.env.DEFINDEX_VAULT!;
  // Guard: the deployer (source account = OWNER_SECRET) must be the owner (OWNER_PUBLIC). Refuse otherwise; never prints the secret.
  if (!process.env.OWNER_SECRET || !owner || Keypair.fromSecret(process.env.OWNER_SECRET).publicKey() !== owner) throw new Error("REFUSED: source account (derived from OWNER_SECRET) != OWNER_PUBLIC; the owner must be the deployer");
  const startLedger = (await server.getLatestLedger()).sequence;
  const res = spawnSync(stellarBin(), ["contract", "deploy", "--wasm", "target/wasm32v1-none/release/treasury.wasm", "--network", "testnet", "--",
    "--owner", owner, "--usdc", usdc, "--vault", vault, "--params", JSON.stringify(params), "--name", opts.name ?? "Laci demo"], { encoding: "utf8", env: { ...process.env, STELLAR_ACCOUNT: process.env.OWNER_SECRET! } }); // source account from .env (no CLI identity needed)
  if (res.status !== 0) throw new Error("deploy failed: " + (res.stderr || res.error));
  const out = res.stdout + "\n" + res.stderr; // contract id on stdout, tx url on stderr
  const id = out.trim().split(/\s+/).filter((t) => /^C[A-Z2-7]{55}$/.test(t)).at(-1)!;
  const txs = [...out.matchAll(/tx\/([0-9a-f]{64})/g)].map((m) => m[1]);
  const entry: Deployed = { treasury_id: id, deploy_tx: txs.at(-1) ?? null, start_ledger: startLedger, owner, usdc, vault, params, preset: "balanced", weekly_outflow_usdc: String(W), deployed_at: new Date().toISOString(), note: opts.note };
  const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { network: "testnet", treasuries: [] };
  prev.treasuries.push(entry);
  writeFileSync(OUT, JSON.stringify(prev, null, 2));
  return entry;
}

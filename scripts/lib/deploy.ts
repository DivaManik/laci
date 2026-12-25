// Deploy a Laci treasury (preset Seimbang) to testnet via the stellar CLI and append it to docs/deployments.testnet.json.
// Needs: `stellar` on PATH (or STELLAR_BIN), built wasm, CLI identity `laci-owner`. Writes no secrets.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { paramsForPreset, paramsStrings, type PresetName } from "@laci/shared";
import { server } from "../gates/_common.js";

const OUT = new URL("../../docs/deployments.testnet.json", import.meta.url);
const LOCAL_CLI = "E:/Hackaton/Laci-Projek/tools/stellar-cli/stellar.exe"; // this machine; falls back to `stellar` on PATH
/** `stellar` CLI binary: STELLAR_BIN, else the local Windows path used on this machine, else PATH. */
export const stellarBin = () => process.env.STELLAR_BIN ?? (existsSync(LOCAL_CLI) ? LOCAL_CLI : "stellar");

/** Built wasm; honours CARGO_TARGET_DIR (this machine builds on E:). */
const WASM = `${process.env.CARGO_TARGET_DIR ?? "target"}/wasm32v1-none/release/treasury.wasm`;

export interface Deployed { treasury_id: string; deploy_tx: string | null; start_ledger: number; owner: string; usdc: string; vault: string; params: Record<string, string>; preset: string; weekly_outflow_usdc: string; deployed_at: string; note?: string; wasm_hash?: string; upload_tx?: string | null; name?: string; status?: string }

export async function deployTreasury(opts: { weekly?: bigint; note?: string; name?: string; preset?: PresetName; status?: string } = {}): Promise<Deployed> {
  const W = opts.weekly ?? 500n;
  const preset: PresetName = opts.preset ?? "balanced";
  const params = paramsStrings(paramsForPreset(preset, W)); // same numbers as before for "balanced" (target W, refill W/2, sweep 1.5W, min max(10, 2% W))
  const name = opts.name ?? `Laci store ${new Date().toISOString().slice(0, 19).replace(/\D/g, "")}`; // names are unique across the registry: a fixed default would fail on the second deploy
  const owner = process.env.OWNER_PUBLIC!, usdc = process.env.USDC_SAC!, vault = process.env.DEFINDEX_VAULT!;
  // The constructor claims the name in the registry, which needs the REGISTRY ADMIN's auth: the deployer (source account) is the sponsor = registry admin.
  // The owner stays OWNER_PUBLIC (the constructor needs no owner signature). Never prints a secret.
  const registry = process.env.REGISTRY_ID;
  if (!registry || !process.env.SPONSOR_SECRET || !owner) throw new Error("REFUSED: REGISTRY_ID, SPONSOR_SECRET and OWNER_PUBLIC must be set (the sponsor is the registry admin and deploys)");
  void Keypair.fromSecret(process.env.SPONSOR_SECRET); // fails early on a malformed key
  const startLedger = (await server.getLatestLedger()).sequence;
  const res = spawnSync(stellarBin(), ["contract", "deploy", "--wasm", WASM, "--network", "testnet", "--",
    "--owner", owner, "--usdc", usdc, "--vault", vault, "--params", JSON.stringify(params), "--name", name, "--registry", registry], { encoding: "utf8", env: { ...process.env, STELLAR_ACCOUNT: process.env.SPONSOR_SECRET } }); // source account from .env (no CLI identity needed)
  if (res.status !== 0) throw new Error("deploy failed: " + (res.stderr || res.error));
  const out = res.stdout + "\n" + res.stderr; // contract id on stdout, tx url on stderr
  const id = out.trim().split(/\s+/).filter((t) => /^C[A-Z2-7]{55}$/.test(t)).at(-1)!;
  const txs = [...out.matchAll(/tx\/([0-9a-f]{64})/g)].map((m) => m[1]);
  const wasmHash = createHash("sha256").update(readFileSync(WASM)).digest("hex"); // = on-chain wasm hash
  const entry: Deployed = { treasury_id: id, deploy_tx: txs.at(-1) ?? null, start_ledger: startLedger, owner, usdc, vault, params, preset, weekly_outflow_usdc: String(W), deployed_at: new Date().toISOString(), note: opts.note, wasm_hash: wasmHash, name, ...(txs.length > 1 ? { upload_tx: txs[0] } : {}), ...(opts.status ? { status: opts.status } : {}) };
  const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { network: "testnet", treasuries: [] };
  prev.treasuries.push(entry);
  writeFileSync(OUT, JSON.stringify(prev, null, 2));
  return entry;
}

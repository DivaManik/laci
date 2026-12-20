// Deploy a Laci treasury to testnet (spec D3). Idempotent: if docs/deployments.testnet.json already has one and --force is not given, prints it.
// Usage: tsx scripts/deploy.ts [--force] [--weekly 500] [--note "text"] [--name "Store name"] [--preset conservative|balanced|aggressive] [--status active]
import { existsSync, readFileSync } from "node:fs";
import { deployTreasury } from "./lib/deploy.js";
import type { PresetName } from "@laci/shared";

const OUT = new URL("../docs/deployments.testnet.json", import.meta.url);
const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { treasuries: [] };
if (!process.argv.includes("--force") && prev.treasuries.length) { console.log("already deployed:", prev.treasuries.at(-1)); process.exit(0); }
const wi = process.argv.indexOf("--weekly");
const ni = process.argv.indexOf("--note");
const si = process.argv.indexOf("--name");
const pi = process.argv.indexOf("--preset");
const sti = process.argv.indexOf("--status");
console.log("deployed", await deployTreasury({ weekly: BigInt(wi >= 0 ? process.argv[wi + 1] : "500"), note: ni >= 0 ? process.argv[ni + 1] : undefined, name: si >= 0 ? process.argv[si + 1] : undefined, preset: pi >= 0 ? (process.argv[pi + 1] as PresetName) : undefined, status: sti >= 0 ? process.argv[sti + 1] : undefined }));

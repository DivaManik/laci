// D1 setup: generate local testnet keys (owner, keeper, payer, supplier) into .env and fund via friendbot.
// Secrets are written ONLY to .env (gitignored) and never printed. Idempotent: existing keys are kept.
import { Keypair } from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { log, server } from "./_common.js";

const ENV = new URL("../../.env", import.meta.url);
let env = existsSync(ENV) ? readFileSync(ENV, "utf8") : readFileSync(new URL("../../.env.example", import.meta.url), "utf8");

function setVar(name: string, value: string) {
  const re = new RegExp(`^${name}=.*$`, "m");
  env = re.test(env) ? env.replace(re, `${name}=${value}`) : env + `\n${name}=${value}`;
}
function getVar(name: string): string {
  const m = env.match(new RegExp(`^${name}=([^#\\s]*)`, "m"));
  return m?.[1] ?? "";
}

const roles: Array<[string, string]> = [
  ["OWNER_SECRET", "OWNER_PUBLIC"], ["KEEPER_SECRET", "KEEPER_PUBLIC"],
  ["DEMO_PAYER_SECRET", "DEMO_PAYER_PUBLIC"], ["SUPPLIER_SECRET", "SUPPLIER_PUBLIC"],
  ["SPONSOR_SECRET", "SPONSOR_PUBLIC"], // your own sponsor = admin of your own name registry (setup:local deploys it)
];
for (const [s, p] of roles) {
  let sec = getVar(s);
  if (!sec) { sec = Keypair.random().secret(); }
  setVar(s, sec);
  setVar(p, Keypair.fromSecret(sec).publicKey());
}
if (!getVar("MERCHANT_API_KEY")) setVar("MERCHANT_API_KEY", Keypair.random().publicKey().slice(0, 24).toLowerCase());
if (!getVar("SESSION_SECRET")) setVar("SESSION_SECRET", randomBytes(32).toString("hex")); // signs the wallet-login session cookie (spec 8.6.2)
writeFileSync(ENV, env);

for (const [s, p] of roles) {
  const pk = getVar(p) || Keypair.fromSecret(getVar(s)).publicKey();
  try { await server.getAccount(pk); log("G0", `${p} ${pk} already exists on testnet`); continue; } catch {}
  const r = await fetch(`https://friendbot.stellar.org/?addr=${pk}`);
  const j: any = await r.json().catch(() => ({}));
  log("G0", `friendbot ${p} ${pk} -> HTTP ${r.status} hash=${j.hash ?? j.id ?? "n/a"}`);
}

// Deploy a DeFindex vault (testnet) that invests USDC into Blend through the DeFindex "USDC Blend Strategy", with the KEEPER as every role (manager,
// rebalance manager, fee receiver, emergency manager), fee 0, not upgradable. Repeatable: testnet resets now and then, the vault then has to be created again.
// Any funded account may create a vault through the factory (no admin needed); here the keeper signs and pays the fee (~0.3 XLM).
// It prints the vault address and the env line to use. It does NOT touch .env (set DEFINDEX_VAULT yourself, see docs/deploy.md) and never prints a secret.
//
//   pnpm tsx scripts/deploy-vault.ts [--name="Laci USDC"] [--symbol=LUSDC] [--strategy=<C...>] [--dry-run]
//
// Env (from .env): KEEPER_SECRET (signer + all roles), USDC_SAC. Optional: DEFINDEX_FACTORY, DEFINDEX_STRATEGY, SOROSWAP_ROUTER.
// Name rule (found by bisect in docs/defindex-vault-spike-2026-12-21.md section 2): the factory prefixes the name with "DeFindex-Vault-" (15 chars) and the
// result must stay <= 32 bytes, otherwise the vault constructor traps without a message. So `name` is limited to 17 bytes here.
import "dotenv/config";
import { contract, Keypair, scValToNative } from "@stellar/stellar-sdk";
import { invoke, PASSPHRASE, RPC_URL, simulateRead } from "./gates/_common.js";

const FACTORY = process.env.DEFINDEX_FACTORY || "CDSCWE4GLNBYYTES2OCYDFQA2LLY4RBIAX6ZI32VSUXD7GO6HRPO4A32";
const ROUTER = process.env.SOROSWAP_ROUTER || "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD";   // Soroswap router testnet (DeFindex docs)
const STRATEGY_DEFAULT = process.env.DEFINDEX_STRATEGY || "CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY"; // "USDC Blend Strategy" -> Blend TestnetV2
const NAME_PREFIX = "DeFindex-Vault-";
const MAX_NAME_BYTES = 32 - NAME_PREFIX.length;

const flag = (name: string) => { const a = process.argv.find((x) => x === `--${name}` || x.startsWith(`--${name}=`)); return a === undefined ? undefined : a.includes("=") ? a.slice(a.indexOf("=") + 1) : "true"; };
const ID = /^C[A-Z2-7]{55}$/;

/** Throws a readable error when the name would make the vault constructor trap. */
export function checkVaultName(name: string): string {
  const bytes = Buffer.byteLength(name, "utf8");
  if (!name || bytes > MAX_NAME_BYTES) throw new Error(`vault name must be 1..${MAX_NAME_BYTES} bytes (got ${bytes}): the factory adds "${NAME_PREFIX}" and the total may not pass 32 bytes`);
  return name;
}

async function main() {
  const secret = process.env.KEEPER_SECRET; if (!secret) throw new Error("KEEPER_SECRET missing in .env");
  const usdc = process.env.USDC_SAC; if (!usdc || !ID.test(usdc)) throw new Error("USDC_SAC missing or invalid in .env");
  const name = checkVaultName(flag("name") ?? "Laci USDC");
  const symbol = flag("symbol") ?? "LUSDC";
  const strategy = flag("strategy") ?? STRATEGY_DEFAULT;
  if (!ID.test(strategy)) throw new Error("--strategy must be a C… contract id");
  if (PASSPHRASE !== "Test SDF Network ; September 2015") throw new Error("testnet only");
  const kp = Keypair.fromSecret(secret), pub = kp.publicKey();

  // arguments are encoded from the factory's own on-chain interface (nothing guessed)
  const spec = (await contract.Client.from({ contractId: FACTORY, rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE })).spec;
  const args = spec.funcArgsToScVals("create_defindex_vault", {
    roles: new Map<number, string>([[0, pub], [1, pub], [2, pub], [3, pub]]),   // 0 emergency, 1 fee receiver, 2 manager, 3 rebalance manager
    vault_fee: 0,
    assets: [{ address: usdc, strategies: [{ address: strategy, name: "USDC Blend Strategy", paused: false }] }],
    soroswap_router: ROUTER,
    name_symbol: new Map<string, string>([["name", name], ["symbol", symbol]]),
    upgradable: false,
  });
  console.log(`factory   ${FACTORY}\nstrategy  ${strategy}\nkeeper    ${pub} (all roles)\nname      ${NAME_PREFIX}${name} (${Buffer.byteLength(NAME_PREFIX + name)} bytes)`);

  if (flag("dry-run")) {
    // simulate only: proves the constructor does not trap and shows the address the vault would get
    const ret = await simulateRead(pub, FACTORY, "create_defindex_vault", args);
    console.log(`dry run ok, nothing sent. Would create vault ${String(scValToNative(ret!))}`);
    return;
  }
  const r = await invoke(kp, FACTORY, "create_defindex_vault", args);
  const vault = String(scValToNative(r.returnValue!));
  console.log(`\ncreate_defindex_vault  tx ${r.hash}  ledger ${r.ledger}`);
  console.log(`vault     ${vault}`);

  // read back what the chain says, so a wrong role or a missing strategy shows up now
  const read = async (fn: string) => String(scValToNative((await simulateRead(pub, vault, fn))!));
  const reb = await read("get_rebalance_manager"), mgr = await read("get_manager");
  const funds = scValToNative((await simulateRead(pub, vault, "fetch_total_managed_funds"))!) as { strategy_allocations: { strategy_address: string }[] }[];
  const strategies = funds[0].strategy_allocations.map((s) => s.strategy_address);
  console.log(`roles     manager ${mgr === pub ? "= keeper" : mgr}, rebalance manager ${reb === pub ? "= keeper" : reb}`);
  console.log(`strategies ${strategies.join(", ")}`);
  if (reb !== pub || mgr !== pub || !strategies.includes(strategy)) { console.error("WARNING: the vault does not look as intended, do not use it"); process.exitCode = 1; return; }
  console.log(`\nTo use it for NEW shops, put this line in .env and restart the backend (pnpm dev:all):\n\n  DEFINDEX_VAULT=${vault}\n`);
  console.log("Shops created earlier keep the vault they were deployed with (a treasury cannot change its vault).");
}

const isMain = process.argv[1]?.replace(/\\/g, "/").endsWith("deploy-vault.ts");
if (isMain) await main();

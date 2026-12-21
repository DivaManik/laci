// Single process: API + indexer (+ keeper in D5). Secrets only from env/.env.
import { config as loadEnv } from "dotenv";
// LACI_ENV_FILE=none -> do not read any .env file (hosted deployments / production smoke test: configuration comes only from the real environment)
if (process.env.LACI_ENV_FILE !== "none") loadEnv({ path: process.env.LACI_ENV_FILE ?? new URL("../../../.env", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1") });
import { loadConfig } from "./config.js";
import { openDb } from "./db/migrate.js";
import { upsertMerchant, recomputeOpenInvoices, listActiveMerchants } from "./db/repo.js";
import { HttpEventsRpc } from "./indexer/rpc.js";
import { IndexerSet } from "./indexer/poller.js";
import { StateRefresher } from "./indexer/state.js";
import { RpcChain } from "./chain.js";
import { createPrivyAuth } from "./api/privy.js";
import { StellarCreateNet } from "./sponsor/net.js";
import { TreasuryCreator } from "./sponsor/create.js";
import { VaultMover, sponsorRelease } from "./vault-move.js";
import { buildApp } from "./api/routes.js";
import { NameChecker, chainRegistryHolder } from "./names.js";
import { KeeperSet, horizonXlmBalance } from "./keeper/set.js";
import { makeVaultResolver } from "./vaults.js";
import { Address, Keypair, nativeToScVal } from "@stellar/stellar-sdk";

const cfg = loadConfig();
const db = openDb(cfg.DB_PATH);
upsertMerchant(db, { name: cfg.MERCHANT_NAME, owner_pk: cfg.OWNER_PUBLIC, treasury_id: cfg.TREASURY_ID, weekly_outflow: cfg.WEEKLY_OUTFLOW_USDC, preset: cfg.PRESET, start_ledger: cfg.INDEXER_START_LEDGER });
const now = () => Math.floor(Date.now() / 1000);
const chain = new RpcChain(cfg.RPC_URL, cfg.NETWORK_PASSPHRASE);
const state = new StateRefresher(db, chain, now);
// one indexer (own cursor + filters) per active shop; every treasury event / payment triggers a cached-state refresh (+ vault snapshot)
const resolveVault = makeVaultResolver(db, chain); // each shop's own vault (from the chain), NOT cfg.DEFINDEX_VAULT (= vault for new shops only)
const indexer = new IndexerSet(db, new HttpEventsRpc(cfg.RPC_URL), { usdc: cfg.USDC_SAC, resolveVault, defaultStartLedger: cfg.INDEXER_START_LEDGER }, now, (m) => void state.refresh(m));
indexer.start(cfg.INDEXER_POLL_MS);
void state.refreshAll(listActiveMerchants(db));                                      // warm the cache (name, balances) right away
setInterval(() => void state.refreshAll(listActiveMerchants(db)), cfg.STATE_REFRESH_SEC * 1000); // periodic snapshot for the yield chart / APY
recomputeOpenInvoices(db, now());                                  // at startup too (e.g. after a re-index: pending -> expired right away)
setInterval(() => recomputeOpenInvoices(db, now()), 60_000); // pending -> expired etc. as time passes
// One keeper loop for ALL active shops (new shops are picked up on the next pass, retired ones dropped); txs are sent one at a time (single keeper account = single sequence number)
const keeperKp = cfg.KEEPER_SECRET ? Keypair.fromSecret(cfg.KEEPER_SECRET) : null;
const keeper = keeperKp ? new KeeperSet(db, chain, keeperKp, { intervalMs: cfg.KEEPER_INTERVAL_MS, minXlm: cfg.KEEPER_MIN_XLM, xlmBalance: () => horizonXlmBalance(cfg.HORIZON_URL, keeperKp.publicKey()), invest: { resolveVault, minIdle: BigInt(cfg.VAULT_INVEST_MIN_IDLE), everySec: cfg.VAULT_INVEST_EVERY_SEC } }, now) : null;
keeper?.start();
const demoKp = cfg.DEMO_PAY_ENABLED === "1" && cfg.DEMO_PAYER_SECRET ? Keypair.fromSecret(cfg.DEMO_PAYER_SECRET) : null;
const demoPay = demoKp ? async (inv: { w_address: string; amount: bigint }) => { const r = await chain.invokeSigned(demoKp, cfg.USDC_SAC, "transfer", [new Address(demoKp.publicKey()).toScVal(), Address.fromString(inv.w_address).toScVal(), nativeToScVal(inv.amount, { type: "i128" })]); return { hash: r.hash }; } : undefined;
// Privy login + testnet sponsor: each is off (503) unless its secrets are in the env. The app secret / sponsor key stay in this process.
const privy = cfg.PRIVY_APP_ID && cfg.PRIVY_APP_SECRET ? createPrivyAuth({ appId: cfg.PRIVY_APP_ID, appSecret: cfg.PRIVY_APP_SECRET }) : undefined;
if (cfg.SPONSOR_SECRET && !cfg.REGISTRY_ID) console.warn("[create] SPONSOR_SECRET is set but REGISTRY_ID is not: creating treasuries is OFF (the treasury wasm needs the name registry)");
const net = cfg.SPONSOR_SECRET && cfg.REGISTRY_ID ? new StellarCreateNet({ sponsorSecret: cfg.SPONSOR_SECRET, passphrase: cfg.NETWORK_PASSPHRASE, horizonUrl: cfg.HORIZON_URL, rpcUrl: cfg.RPC_URL, wasmHash: cfg.TREASURY_WASM_HASH, usdcSac: cfg.USDC_SAC, chain, registryId: cfg.REGISTRY_ID }) : null;
const names = new NameChecker({ db, holder: cfg.REGISTRY_ID ? chainRegistryHolder(chain, cfg.REGISTRY_ID) : null }); // no REGISTRY_ID: DB-only check
const creator = new TreasuryCreator({ db, cfg, net, now, names, onRegistered: async (m) => { await state.refresh(m); } }); // the IndexerSet picks the new shop up on its next tick
const mover = new VaultMover({ db, cfg, chain, now, creator, releaseName: net ? sponsorRelease(net, cfg) : null, refresh: (m) => state.refresh(m) });
const app = await buildApp({ db, cfg, chain, now, demoPay, state, privy, creator, mover, names, indexerStatus: () => indexer.status, keeperStatus: () => (keeper ? keeper.status : { state: "disabled" as const, failures: 0, shops: 0, failing: 0, low_xlm: false }) });
await app.listen({ port: cfg.PORT, host: "0.0.0.0" });
console.log(`laci backend on :${cfg.PORT} treasury=${cfg.TREASURY_ID} startLedger=${cfg.INDEXER_START_LEDGER}`);

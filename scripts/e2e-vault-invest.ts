// Real-testnet end-to-end of "one vault per shop + the keeper invests idle vault money" (TESTNET ONLY). Prints public addresses and tx hashes only.
// It runs the REAL backend code in-process (buildApp, TreasuryCreator via the sponsor, IndexerSet, KeeperSet with invest, StateRefresher) on a throwaway
// SQLite file, with its own throwaway test wallets. It never uses OWNER_SECRET and never touches the main DB or any shop of the owner.
//   shop A: a FRESH vault made by scripts/deploy-vault.ts (nothing invested yet)        -> the keeper must send the first rebalance(Invest)
//   shop B: DEFINDEX_VAULT_NEW (our vault from the spike, allocation already on)        -> a sweep is invested by the vault itself
//   shop C: DEFINDEX_VAULT (the DeFindex team's vault, keeper is not its manager)       -> sweeps work, the keeper leaves it alone
// Usage: pnpm tsx scripts/e2e-vault-invest.ts [--observe-min=22] [--out=docs/vault-integration-2026-12-21.run.txt]
// Secrets come from .env (KEEPER_SECRET, SPONSOR_SECRET, SESSION_SECRET); nothing secret is printed or written.
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Address, Keypair, Transaction, nativeToScVal } from "@stellar/stellar-sdk";
import { loadConfig, type Config } from "../apps/backend/src/config.js";
import { openDb } from "../apps/backend/src/db/migrate.js";
import { RpcChain } from "../apps/backend/src/chain.js";
import { StellarCreateNet } from "../apps/backend/src/sponsor/net.js";
import { TreasuryCreator } from "../apps/backend/src/sponsor/create.js";
import { NameChecker, chainRegistryHolder } from "../apps/backend/src/names.js";
import { buildApp } from "../apps/backend/src/api/routes.js";
import { COOKIE, signSession } from "../apps/backend/src/api/session.js";
import { StateRefresher } from "../apps/backend/src/indexer/state.js";
import { IndexerSet } from "../apps/backend/src/indexer/poller.js";
import { HttpEventsRpc } from "../apps/backend/src/indexer/rpc.js";
import { KeeperSet } from "../apps/backend/src/keeper/set.js";
import { listActiveMerchants, listSnapshots, getMerchantByTreasury, type Merchant } from "../apps/backend/src/db/repo.js";
import { makeVaultResolver } from "../apps/backend/src/vaults.js";
import { readPool, readVaultFunds } from "../apps/backend/src/vault-read.js";
import { apyEstimate } from "../apps/backend/src/yield.js";
import { Networks } from "@stellar/stellar-sdk";
import { invoke, server } from "./gates/_common.js";

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} missing in .env`); return v; };
const flag = (n: string, d: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=")[1] ?? d;
const OBSERVE_MIN = Number(flag("observe-min", "22"));
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = resolve(ROOT, flag("out", "docs/vault-integration-2026-12-21.run.txt"));
const U = 10_000_000n;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);
const say = (s: string) => { const l = `[${new Date().toISOString().slice(11, 19)}] ${s}`; console.log(l); appendFileSync(OUT, l + "\n"); };
let failed = 0;
const ok = (c: boolean, m: string) => { say(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) { failed++; process.exitCode = 1; } };
const fmt = (s: bigint) => `${s / U}.${(s % U).toString().padStart(7, "0")}`;
async function until<T>(label: string, f: () => Promise<T | null | false | undefined>, timeoutMs: number, everyMs = 4000): Promise<T> {
  const t0 = Date.now();
  for (;;) { const v = await f(); if (v) return v as T; if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for ${label}`); await sleep(everyMs); }
}

const FAUCET = "https://ewqw4hx7oa.execute-api.us-east-1.amazonaws.com";
/** A brand-new account holding 1000 faucet USDC (friendbot + trustline + Blend faucet, same as the spike). */
async function faucetAccount(label: string): Promise<Keypair> {
  const kp = Keypair.random();
  await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`); await sleep(3000);
  const tx = new Transaction(await (await fetch(`${FAUCET}/getAssets?userId=${kp.publicKey()}`)).text(), Networks.TESTNET);
  for (const o of tx.operations as any[]) if (!["changeTrust", "payment"].includes(o.type) || (o.type === "payment" && o.destination !== kp.publicKey())) throw new Error("unexpected faucet op " + o.type);
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("faucet claim error");
  for (let i = 0; i < 40; i++) { const r = await server.getTransaction(sent.hash); if (r.status === "SUCCESS") break; if (r.status === "FAILED") throw new Error("faucet claim failed"); await sleep(1500); }
  say(`${label}: test payer ${kp.publicKey()} funded with 1000 faucet USDC (faucet tx ${sent.hash})`);
  return kp;
}

const cfgBase = { ...process.env, DB_PATH: ":memory:", NODE_ENV: "test", APY_MIN_WINDOW_SEC: "300", STATE_REFRESH_SEC: "60" } as NodeJS.ProcessEnv;
const cfgFor = (vault: string): Config => loadConfig({ ...cfgBase, DEFINDEX_VAULT: vault });
const OLD_VAULT = need("DEFINDEX_VAULT"), OUR_VAULT = need("DEFINDEX_VAULT_NEW");
if (OLD_VAULT === OUR_VAULT) throw new Error("DEFINDEX_VAULT and DEFINDEX_VAULT_NEW must differ for this test");
const base = cfgFor(OUR_VAULT);
if (base.NETWORK_PASSPHRASE !== Networks.TESTNET) throw new Error("testnet only");

writeFileSync(OUT, "");
say(`# vault-invest end-to-end, real testnet, ${new Date().toISOString()}`);
const tmp = mkdtempSync(join(tmpdir(), "laci-vault-e2e-"));
const db = openDb(join(tmp, "e2e.db"));
const chain = new RpcChain(base.RPC_URL, base.NETWORK_PASSPHRASE);
const state = new StateRefresher(db, chain, now);
const net = new StellarCreateNet({ sponsorSecret: need("SPONSOR_SECRET"), passphrase: base.NETWORK_PASSPHRASE, horizonUrl: base.HORIZON_URL, rpcUrl: base.RPC_URL, wasmHash: base.TREASURY_WASM_HASH, usdcSac: base.USDC_SAC, chain });
const names = new NameChecker({ db, holder: base.REGISTRY_ID ? chainRegistryHolder(chain, base.REGISTRY_ID) : null });
const keeperKp = Keypair.fromSecret(need("KEEPER_SECRET"));
const resolveVault = makeVaultResolver(db, chain);
const creators = (vault: string) => new TreasuryCreator({ db, cfg: cfgFor(vault), net, now, names, onRegistered: async (m) => { await state.refresh(m); } });
const app = await buildApp({ db, cfg: base, chain, now, state, creator: creators(OUR_VAULT), names, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 0, lag_ledgers: 0 }), keeperStatus: () => ({ state: "disabled", failures: 0 }) });
const cookieOf = (owner: string) => `${COOKIE}=${signSession(base.SESSION_SECRET, owner, now(), 6 * 3600)}`;

// ---------------------------------------------------------------- 0. a fresh vault from the deploy script
say("\n## 0. scripts/deploy-vault.ts makes a fresh vault (keeper = every role)");
const deployOut = execFileSync(process.execPath, ["--import", "tsx", "scripts/deploy-vault.ts", `--name=Laci E2E ${new Date().toISOString().slice(11, 16).replace(":", "")}`], { encoding: "utf8", cwd: ROOT });
const freshVault = /^vault\s+(C[A-Z2-7]{55})$/m.exec(deployOut)?.[1] ?? "";
const deployTx = /create_defindex_vault\s+tx (\w{64})/.exec(deployOut)?.[1] ?? "";
ok(/^C[A-Z2-7]{55}$/.test(freshVault) && freshVault !== OUR_VAULT && freshVault !== OLD_VAULT, `new vault ${freshVault}  (create_defindex_vault tx ${deployTx})`);
const f0 = await readVaultFunds(chain, freshVault);
ok(f0.total === 0n && f0.strategies.length === 1, `fresh vault is empty, one strategy ${f0.strategies[0]?.address}`);

// ---------------------------------------------------------------- 1. three shops through the sponsor path
interface Shop { key: string; vault: string; owner: Keypair; m: Merchant; payer: Keypair; weekly: string; pay: bigint; deployTx: string }
async function createShop(key: string, vault: string, weekly: string): Promise<Omit<Shop, "payer" | "pay">> {
  const owner = Keypair.random(); const cookie = cookieOf(owner.publicKey());
  const creator = creators(vault);
  const run = async (body: object) => { try { return { status: 200, json: await creator.run(owner.publicKey(), body as any) as any }; } catch (e: any) { return { status: e.status ?? 500, json: { error: e.code ?? String(e.message ?? e) } }; } };
  const name = `E2E ${key} ${Date.now().toString(36).slice(-5)}`;
  let r = await run({ name, preset: "balanced", weekly_outflow: weekly });
  if (r.json.status === "needs_signature") {
    const tx = new Transaction(r.json.xdr, base.NETWORK_PASSPHRASE); tx.sign(owner);
    r = await run({ name, preset: "balanced", weekly_outflow: weekly, signed_xdr: tx.toXDR() });
  }
  if (r.json.status !== "done") throw new Error(`create ${key}: ${JSON.stringify(r.json)}`);
  void cookie;
  const m = getMerchantByTreasury(db, r.json.merchant.treasury_id)!;
  return { key, vault, owner, m, weekly, deployTx: r.json.deploy_tx };
}
say("\n## 1. shops created through the sponsor path (TreasuryCreator, the code behind POST /treasury/create)");
const mk = async (key: string, vault: string, weekly: string) => {
  const s = await createShop(key, vault, weekly);
  const onChainVault = String(((await chain.read(s.m.treasury_id, "config")) as { vault: string }).vault);
  say(`shop ${key}: treasury ${s.m.treasury_id} owner ${s.owner.publicKey()} deploy tx ${s.deployTx}`);
  ok(onChainVault === vault && s.m.vault_id === vault, `shop ${key}: on-chain config().vault = ${vault.slice(0, 8)}… and merchants.vault_id agrees`);
  return s;
};
const A = await mk("A", freshVault, "500"), B = await mk("B", OUR_VAULT, "100"), C = await mk("C", OLD_VAULT, "100");
ok(new Set(listActiveMerchants(db).map((m) => m.vault_id)).size === 3, "three active shops on three different vaults in one DB");

// ---------------------------------------------------------------- 2. engines
const indexer = new IndexerSet(db, new HttpEventsRpc(base.RPC_URL), { usdc: base.USDC_SAC, resolveVault, defaultStartLedger: base.INDEXER_START_LEDGER }, now, (m) => void state.refresh(m).catch(() => undefined));
const stopIx = indexer.start(3000);
const keeperLog: string[] = [];
const keeper = new KeeperSet(db, chain, keeperKp, { intervalMs: 8000, log: (m) => { keeperLog.push(m); say(`keeper: ${m}`); }, invest: { resolveVault, minIdle: BigInt(base.VAULT_INVEST_MIN_IDLE), everySec: 30 } }, now);
const stopKeeper = keeper.start();
const refresher = setInterval(() => void state.refreshAll(listActiveMerchants(db)).catch(() => undefined), 60_000);

// ---------------------------------------------------------------- 3. pay one invoice per shop from a funded test account
const payer1 = await faucetAccount("A"), payer2 = await faucetAccount("B+C");
const shops: Shop[] = [{ ...A, payer: payer1, pay: 900n * U }, { ...B, payer: payer2, pay: 300n * U }, { ...C, payer: payer2, pay: 300n * U }];
say("\n## 2. invoices + payments (USDC transfer to the invoice's W-address; the keeper sweeps what is above the limit)");
for (const s of shops) {
  const inv = (await app.inject({ method: "POST", url: "/invoices", headers: { cookie: cookieOf(s.owner.publicKey()), origin: base.PUBLIC_BASE_URL }, payload: { amount: String(s.pay / U), description: `E2E ${s.key}` } })).json();
  if (!inv.w_address) throw new Error("invoice failed " + JSON.stringify(inv));
  const r = await invoke(s.payer, base.USDC_SAC, "transfer", [new Address(s.payer.publicKey()).toScVal(), Address.fromString(inv.w_address).toScVal(), nativeToScVal(s.pay, { type: "i128" })]);
  say(`shop ${s.key}: invoice #${inv.id} ${fmt(s.pay)} USDC paid, tx ${r.hash}`);
}

// ---------------------------------------------------------------- 4. wait for sweep + invest
const sweepTx = new Map<string, string>(), investTx = new Map<string, string>();
for (const s of shops) {
  await until(`sweep of shop ${s.key}`, async () => {
    const row = db.prepare("SELECT tx_hash, amount FROM treasury_actions WHERE merchant_id=? AND kind='swept'").get(s.m.id) as { tx_hash: string; amount: string } | undefined;
    if (row) sweepTx.set(s.key, row.tx_hash);
    return row;
  }, 6 * 60_000);
  const row = db.prepare("SELECT tx_hash, amount FROM treasury_actions WHERE merchant_id=? AND kind='swept'").get(s.m.id) as { tx_hash: string; amount: string };
  say(`shop ${s.key}: sweep ${fmt(BigInt(row.amount))} USDC into vault ${s.vault.slice(0, 8)}… tx ${row.tx_hash}`);
}
ok(true, "all three shops swept into their own vault");
const rowsA = await until("keeper invest on shop A", async () => (db.prepare("SELECT * FROM keeper_runs WHERE merchant_id=? AND decision='invest' AND ok=1").all(A.m.id) as any[])[0], 4 * 60_000);
investTx.set("A", rowsA.tx_hash);
const fA = await readVaultFunds(chain, freshVault);
ok(fA.invested > 0n, `shop A (fresh vault): keeper rebalance Invest ${fmt(BigInt(rowsA.amount))} USDC, tx ${rowsA.tx_hash}; vault now idle ${fmt(fA.idle)} / invested ${fmt(fA.invested)} (strategy ${fA.strategies[0]?.address.slice(0, 8)}…)`);
const fB = await readVaultFunds(chain, OUR_VAULT), fC = await readVaultFunds(chain, OLD_VAULT);
ok((db.prepare("SELECT COUNT(*) c FROM keeper_runs WHERE merchant_id=? AND decision='invest'").get(B.m.id) as { c: number }).c === 0 && fB.invested > 0n, `shop B (spike vault, allocation already on): swept money is invested by the vault itself, keeper had nothing to rebalance (idle ${fmt(fB.idle)} / invested ${fmt(fB.invested)})`);
await sleep(70_000); // let the invest checks of C run a few times
ok((db.prepare("SELECT COUNT(*) c FROM keeper_runs WHERE merchant_id=? AND decision IN ('invest','error') ").get(C.m.id) as { c: number }).c === 0 && fC.invested === 0n,
  `shop C (team vault, keeper is not its manager): swept, never rebalanced, no error rows (old vault idle ${fmt(fC.idle)} / invested ${fmt(fC.invested)}); keeper log lines about C: ${keeperLog.filter((l) => /rebalance manager/.test(l)).length}`);
for (const s of shops) {
  const t = (await chain.read(s.m.treasury_id, "balances")) as { op: bigint; vault_shares: bigint; vault_value: bigint };
  say(`shop ${s.key}: treasury op ${fmt(t.op)} USDC, vault value ${fmt(t.vault_value)} USDC (${t.vault_shares} shares)`);
  ok(t.vault_value > 0n, `shop ${s.key}: holds shares in ITS vault`);
}
await Promise.all(shops.map((s) => state.refresh(s.m)));
const apiA = (await app.inject({ method: "GET", url: "/yield/pool", headers: { cookie: cookieOf(A.owner.publicKey()) } })).json();
ok(apiA.vault?.id === freshVault && BigInt(apiA.shop.in_blend) > 0n && apiA.pool?.lender_apr_percent, `GET /yield/pool (shop A): vault ${apiA.vault?.id.slice(0, 8)}…, idle ${fmt(BigInt(apiA.shop.idle))} / in Blend ${fmt(BigInt(apiA.shop.in_blend))}, pool lender rate ${apiA.pool?.lender_apr_percent}% (utilisation ${apiA.pool?.utilization_percent}%)`);
const snapsA = () => listSnapshots(db, A.m.id);
say(`snapshots in DB for shop A: ${snapsA().length}`);

// ---------------------------------------------------------------- 5. observe the share price
say(`\n## 3. observing the share price for ${OBSERVE_MIN} min (sample every 2 min)`);
interface Sample { t: number; priceA: number; priceB: number; bRate: bigint }
const samples: Sample[] = [];
const price = (f: { total: bigint }, supply: bigint) => Number(f.total) / Number(supply);
const supplyOf = async (v: string) => (await chain.read(v, "total_supply")) as bigint;
for (let t0 = Date.now(); ; ) {
  const [fa, fb, p] = await Promise.all([readVaultFunds(chain, freshVault), readVaultFunds(chain, OUR_VAULT), readPool(chain, base.BLEND_POOL, base.USDC_SAC)]);
  const [sa, sb] = await Promise.all([supplyOf(freshVault), supplyOf(OUR_VAULT)]);
  const s: Sample = { t: now(), priceA: price(fa, sa), priceB: price(fb, sb), bRate: p.bRate };
  samples.push(s);
  say(`t+${((Date.now() - t0) / 60_000).toFixed(1)}min  fresh-vault price ${s.priceA.toFixed(10)} (total ${fmt(fa.total)}, invested ${fmt(fa.invested)})  spike-vault price ${s.priceB.toFixed(10)}  pool b_rate ${p.bRate} util ${(p.utilization * 100).toFixed(2)}%`);
  if (Date.now() - t0 >= OBSERVE_MIN * 60_000) break;
  await sleep(120_000);
}
const first = samples[0], last = samples[samples.length - 1], span = last.t - first.t;
const linear = (a: number, b: number) => ((b - a) / a) * (31_536_000 / span) * 100;
ok(last.priceA > first.priceA, `fresh vault share price rose ${first.priceA.toFixed(10)} -> ${last.priceA.toFixed(10)} in ${(span / 60).toFixed(1)} min  (linear ${linear(first.priceA, last.priceA).toFixed(2)}% APY)`);
ok(last.priceB > first.priceB, `spike vault share price rose ${first.priceB.toFixed(10)} -> ${last.priceB.toFixed(10)}  (linear ${linear(first.priceB, last.priceB).toFixed(2)}% APY)`);
await state.refresh(A.m);
const snaps = snapsA(); const est = apyEstimate(snaps, 300);
say(`shop A: ${snaps.length} snapshots, shop's own APY from its share price (APY_MIN_WINDOW_SEC=300): ${est ? est.apy_percent + "% over " + est.window_seconds + " s" : "not yet"}`);
const apiY = (await app.inject({ method: "GET", url: "/yield", headers: { cookie: cookieOf(A.owner.publicKey()) } })).json();
say(`GET /yield (shop A): put_in ${apiY.put_in_usdc}, earned ${apiY.earned_usdc} USDC, apy_estimate ${JSON.stringify(apiY.apy_estimate)}`);
ok(BigInt(apiY.earned) >= 0n, "GET /yield works for the shop on the fresh vault");

stopIx(); stopKeeper(); clearInterval(refresher);
await app.close();
db.close();
rmSync(tmp, { recursive: true, force: true });
say(`\nexplorer: https://stellar.expert/explorer/testnet/contract/${freshVault}`);
say(failed ? `\nSOME CHECKS FAILED (${failed})` : "\nALL CHECKS PASSED");
process.exit(process.exitCode ?? 0);

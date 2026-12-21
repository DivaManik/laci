// Real-testnet end-to-end of "move a shop to another vault" (TESTNET ONLY, spec 8.8.3). Prints public addresses and tx hashes only.
// It runs the REAL backend code in-process (buildApp + POST /treasury/vault-change, VaultMover, TreasuryCreator via the sponsor, IndexerSet, KeeperSet, StateRefresher)
// on a throwaway SQLite file, with its own throwaway test wallets. It never uses OWNER_SECRET and never touches the main DB or any shop of the owner.
//   shop S: NEW treasury wasm (has set_vault) deliberately on the OLD vault (DEFINDEX_VAULT)  -> "Move to new vault" = vault_withdraw_all + set_vault(DEFINDEX_VAULT_NEW)
//   shop M: FIRST treasury wasm (no set_vault) on the OLD vault                                 -> migration: exit, withdraw to the wallet, release name, new treasury (next generation) on a FRESH vault, fund
// The "owner wallet" signs with the throwaway test key held in this script, exactly what a browser wallet does with the unsigned XDR the backend returns.
// Usage: pnpm tsx scripts/e2e-vault-move.ts [--out=docs/vault-integration-2026-12-21.move-run.txt]
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Address, Keypair, Networks, Transaction, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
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
import { getActiveMerchantByOwner, getMerchantByTreasury, listActiveMerchants, listSnapshots, type Merchant } from "../apps/backend/src/db/repo.js";
import { makeVaultResolver } from "../apps/backend/src/vaults.js";
import { readVaultFunds } from "../apps/backend/src/vault-read.js";
import { VaultMover, sponsorRelease } from "../apps/backend/src/vault-move.js";
import { invoke, server } from "./gates/_common.js";

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} missing in .env`); return v; };
const flag = (n: string, d: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=")[1] ?? d;
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = resolve(ROOT, flag("out", "docs/vault-integration-2026-12-21.move-run.txt"));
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

const OLD_WASM = "180c51ac21d3ade6dc9eca10b3d056bd4f3f2b3c167b62a7f48a66a29fa2ca8a";
const NEW_WASM = (JSON.parse(readFileSync(resolve(ROOT, "docs/deployments.testnet.json"), "utf8")).treasury_wasm_v2_set_vault_upgrade?.wasm_hash as string) ?? "";
if (!/^[0-9a-f]{64}$/.test(NEW_WASM)) throw new Error("docs/deployments.testnet.json has no treasury_wasm_v2_set_vault_upgrade entry");
const cfgBase = { ...process.env, DB_PATH: ":memory:", NODE_ENV: "test", STATE_REFRESH_SEC: "60" } as NodeJS.ProcessEnv;
const cfgFor = (vault: string, wasm: string): Config => loadConfig({ ...cfgBase, DEFINDEX_VAULT: vault, TREASURY_WASM_HASH: wasm });
const OLD_VAULT = need("DEFINDEX_VAULT"), OUR_VAULT = need("DEFINDEX_VAULT_NEW");
if (OLD_VAULT === OUR_VAULT) throw new Error("DEFINDEX_VAULT and DEFINDEX_VAULT_NEW must differ for this test");
const base = cfgFor(OUR_VAULT, NEW_WASM);
if (base.NETWORK_PASSPHRASE !== Networks.TESTNET) throw new Error("testnet only");

writeFileSync(OUT, "");
say(`# vault-move end-to-end, real testnet, ${new Date().toISOString()}`);
say(`first wasm ${OLD_WASM.slice(0, 12)}… (no set_vault), new wasm ${NEW_WASM.slice(0, 12)}… (set_vault + upgrade); old vault ${OLD_VAULT}; vault for the S move ${OUR_VAULT}`);
const tmp = mkdtempSync(join(tmpdir(), "laci-vault-move-"));
const db = openDb(join(tmp, "e2e.db"));
const chain = new RpcChain(base.RPC_URL, base.NETWORK_PASSPHRASE);
const state = new StateRefresher(db, chain, now);
const netFor = (wasm: string) => new StellarCreateNet({ sponsorSecret: need("SPONSOR_SECRET"), passphrase: base.NETWORK_PASSPHRASE, horizonUrl: base.HORIZON_URL, rpcUrl: base.RPC_URL, wasmHash: wasm, usdcSac: base.USDC_SAC, chain, registryId: base.REGISTRY_ID });
const names = new NameChecker({ db, holder: base.REGISTRY_ID ? chainRegistryHolder(chain, base.REGISTRY_ID) : null });
const keeperKp = Keypair.fromSecret(need("KEEPER_SECRET"));
const resolveVault = makeVaultResolver(db, chain);
const creatorFor = (vault: string, wasm: string) => new TreasuryCreator({ db, cfg: cfgFor(vault, wasm), net: netFor(wasm), now, names, onRegistered: async (m) => { await state.refresh(m); } });
const cookieOf = (owner: string) => `${COOKIE}=${signSession(base.SESSION_SECRET, owner, now(), 6 * 3600)}`;
const ownerSign = async (kp: Keypair, xdrB64: string) => { const tx = TransactionBuilder.fromXDR(xdrB64, base.NETWORK_PASSPHRASE) as Transaction; if (tx.source !== kp.publicKey()) throw new Error("xdr source is not the owner"); if (tx.signatures.length) throw new Error("backend sent a signed xdr"); tx.sign(kp); return (await chain.submitSigned(tx.toXDR())).hash; };

// ---------------------------------------------------------------- 0. a fresh vault (target of the migration of shop M)
say("\n## 0. scripts/deploy-vault.ts makes a fresh vault (keeper = every role) = the vault new shops use in this run");
const deployOut = execFileSync(process.execPath, ["--import", "tsx", "scripts/deploy-vault.ts", `--name=Laci Mv ${new Date().toISOString().slice(11, 16).replace(":", "")}`], { encoding: "utf8", cwd: ROOT });
const freshVault = /^vault\s+(C[A-Z2-7]{55})$/m.exec(deployOut)?.[1] ?? "";
const deployTx = /create_defindex_vault\s+tx (\w{64})/.exec(deployOut)?.[1] ?? "";
ok(/^C[A-Z2-7]{55}$/.test(freshVault) && freshVault !== OUR_VAULT && freshVault !== OLD_VAULT, `fresh vault ${freshVault}  (create_defindex_vault tx ${deployTx})`);

// ---------------------------------------------------------------- 1. two test shops on the OLD vault
interface Shop { key: string; owner: Keypair; m: Merchant; payer: Keypair }
async function createShop(key: string, wasm: string, weekly: string): Promise<Omit<Shop, "payer">> {
  const owner = Keypair.random(); const creator = creatorFor(OLD_VAULT, wasm);
  const name = `E2E Move ${key} ${Date.now().toString(36).slice(-5)}`;
  let r: any = await creator.run(owner.publicKey(), { name, preset: "balanced", weekly_outflow: weekly });
  if (r.status === "needs_signature") { const tx = new Transaction(r.xdr, base.NETWORK_PASSPHRASE); tx.sign(owner); r = await creator.run(owner.publicKey(), { name, preset: "balanced", weekly_outflow: weekly, signed_xdr: tx.toXDR() }); }
  if (r.status !== "done") throw new Error(`create ${key}: ${JSON.stringify(r)}`);
  say(`shop ${key} (${wasm === OLD_WASM ? "FIRST wasm" : "NEW wasm"}): treasury ${r.merchant.treasury_id} owner ${owner.publicKey()} name "${name}" deploy tx ${r.deploy_tx}`);
  return { key, owner, m: r.merchant };
}
say("\n## 1. two test shops, both on the OLD vault (DeFindex team vault, APY 0)");
const Sg = await createShop("S", NEW_WASM, "100"), Mg = await createShop("M", OLD_WASM, "100");
for (const s of [Sg, Mg]) { const v = String(((await chain.read(s.m.treasury_id, "config")) as { vault: string }).vault); ok(v === OLD_VAULT, `shop ${s.key}: config().vault is the old vault`); }

// ---------------------------------------------------------------- 2. engines + payments
const indexer = new IndexerSet(db, new HttpEventsRpc(base.RPC_URL), { usdc: base.USDC_SAC, resolveVault, defaultStartLedger: base.INDEXER_START_LEDGER }, now, (m) => void state.refresh(m).catch(() => undefined));
const stopIx = indexer.start(3000);
const keeper = new KeeperSet(db, chain, keeperKp, { intervalMs: 8000, log: (m) => say(`keeper: ${m}`), invest: { resolveVault, minIdle: BigInt(base.VAULT_INVEST_MIN_IDLE), everySec: 30 } }, now);
const stopKeeper = keeper.start();
const refresher = setInterval(() => void state.refreshAll(listActiveMerchants(db)).catch(() => undefined), 60_000);
const payer = await faucetAccount("S+M");
const appStub = await buildApp({ db, cfg: base, chain, now, state, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 0, lag_ledgers: 0 }), keeperStatus: () => ({ state: "disabled", failures: 0 }) });
const invoiceAndPay = async (s: { owner: Keypair }, amount: bigint, label: string) => {
  const inv = (await appStub.inject({ method: "POST", url: "/invoices", headers: { cookie: cookieOf(s.owner.publicKey()), origin: base.PUBLIC_BASE_URL }, payload: { amount: String(amount / U), description: label } })).json();
  if (!inv.w_address) throw new Error("invoice failed " + JSON.stringify(inv));
  const r = await invoke(payer, base.USDC_SAC, "transfer", [new Address(payer.publicKey()).toScVal(), Address.fromString(inv.w_address).toScVal(), nativeToScVal(amount, { type: "i128" })]);
  say(`${label}: invoice #${inv.id} ${fmt(amount)} USDC paid, tx ${r.hash}`);
  return inv.id as number;
};
say("\n## 2. money into both shops (invoice paid from a faucet account; the keeper sweeps what is above the limit into the OLD vault)");
await invoiceAndPay(Sg, 400n * U, "shop S"); await invoiceAndPay(Mg, 300n * U, "shop M");
const openInvoice = (await appStub.inject({ method: "POST", url: "/invoices", headers: { cookie: cookieOf(Mg.owner.publicKey()), origin: base.PUBLIC_BASE_URL }, payload: { amount: "50", description: "shop M open invoice" } })).json();
say(`shop M: open (unpaid) invoice #${openInvoice.id} 50 USDC, due in 24 h, W-address ${String(openInvoice.w_address).slice(0, 8)}…`);
const shares = async (s: { m: { treasury_id: string } }) => (await chain.read(s.m.treasury_id, "balances")) as { op: bigint; vault_shares: bigint; vault_value: bigint; total: bigint };
for (const s of [Sg, Mg]) {
  await until(`sweep of shop ${s.key}`, async () => (db.prepare("SELECT 1 FROM treasury_actions WHERE merchant_id=? AND kind='swept'").get(s.m.id)), 6 * 60_000);
  const b = await shares(s); say(`shop ${s.key}: swept; treasury op ${fmt(b.op)}, in OLD vault ${fmt(b.vault_value)} (${b.vault_shares} shares)`);
  ok(b.vault_shares > 0n, `shop ${s.key} holds shares of the old vault`);
}

// ---------------------------------------------------------------- 3. scenario S: set_vault (same treasury)
say("\n## 3. shop S (new wasm): POST /treasury/vault-change = vault_withdraw_all + set_vault, same treasury address");
const moverS = new VaultMover({ db, cfg: cfgFor(OUR_VAULT, NEW_WASM), chain, now, creator: creatorFor(OUR_VAULT, NEW_WASM), releaseName: sponsorRelease(netFor(NEW_WASM), base) });
const appS = await buildApp({ db, cfg: base, chain, now, state, mover: moverS, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 0, lag_ledgers: 0 }), keeperStatus: () => ({ state: "disabled", failures: 0 }) });
const hdrS = { cookie: cookieOf(Sg.owner.publicKey()), origin: base.PUBLIC_BASE_URL };
const infoS = (await appS.inject({ method: "GET", url: "/treasury/vault-change", headers: hdrS })).json();
ok(infoS.mode === "set_vault" && infoS.needed && infoS.current_vault === OLD_VAULT && infoS.target_vault === OUR_VAULT, `GET /treasury/vault-change: mode ${infoS.mode}, current ${String(infoS.current_vault).slice(0, 8)}… -> target ${String(infoS.target_vault).slice(0, 8)}…`);
const hashesS: string[] = [];
for (let i = 0; i < 6; i++) {
  const r = (await appS.inject({ method: "POST", url: "/treasury/vault-change", headers: hdrS, payload: {} })).json();
  if (r.status === "done") { say(`S: done`); break; }
  if (r.status !== "needs_signature") throw new Error("S: " + JSON.stringify(r));
  const h = await ownerSign(Sg.owner, r.xdr); hashesS.push(h); say(`S: step ${r.step} (owner signed the UNSIGNED xdr from the backend) tx ${h}`);
}
const cfgS = (await chain.read(Sg.m.treasury_id, "config")) as { vault: string };
ok(cfgS.vault === OUR_VAULT, `S: on-chain config().vault is now ${OUR_VAULT.slice(0, 8)}… (same treasury ${Sg.m.treasury_id.slice(0, 8)}…)`);
ok(getMerchantByTreasury(db, Sg.m.treasury_id)!.vault_id === OUR_VAULT, "S: merchants.vault_id follows");
const sBefore = await shares(Sg); say(`S: after the move: op ${fmt(sBefore.op)}, shares ${sBefore.vault_shares}`);
await until("S sweep into the NEW vault", async () => { const b = await shares(Sg); return b.vault_shares > 0n ? b : null; }, 5 * 60_000);
const sAfter = await shares(Sg); const swS = db.prepare("SELECT tx_hash, amount FROM treasury_actions WHERE merchant_id=? AND kind='swept' ORDER BY ledger DESC LIMIT 1").get(Sg.m.id) as { tx_hash: string; amount: string };
const fOur = await readVaultFunds(chain, OUR_VAULT);
ok(sAfter.vault_value > 0n && fOur.invested > 0n, `S: next sweep went into the NEW vault: ${fmt(BigInt(swS.amount))} USDC, tx ${swS.tx_hash}; shop value in vault ${fmt(sAfter.vault_value)}, vault idle ${fmt(fOur.idle)} / invested ${fmt(fOur.invested)}`);
const oldShares = BigInt(String(await chain.read(OLD_VAULT, "balance", [new Address(Sg.m.treasury_id).toScVal()])));
ok(oldShares === 0n, `S: the old vault holds 0 shares of this treasury`);
await state.refresh(getMerchantByTreasury(db, Sg.m.treasury_id)!);
ok((db.prepare("SELECT COUNT(*) c FROM payments WHERE merchant_id=? AND match_status='unmatched'").get(Sg.m.id) as { c: number }).c === 0, "S: the money that came back from the old vault is not shown as a customer payment (indexer)");

// ---------------------------------------------------------------- 3b. upgrade()
say("\n## 3b. shop S: owner-signed upgrade() to the SAME wasm hash (no change of code, proves the entry point and its event)");
const upXdr = await chain.buildUnsigned(Sg.owner.publicKey(), Sg.m.treasury_id, "upgrade", [xdr.ScVal.scvBytes(Buffer.from(NEW_WASM, "hex"))]);
const upHash = await ownerSign(Sg.owner, upXdr); say(`S: upgrade(${NEW_WASM.slice(0, 12)}…) tx ${upHash}`);
const afterUp = await shares(Sg); const ownerAfter = String(await chain.read(Sg.m.treasury_id, "owner"));
ok(ownerAfter === Sg.owner.publicKey() && afterUp.vault_shares > 0n, `S: after upgrade the treasury still has its owner and ${fmt(afterUp.vault_value)} USDC in the vault (same address, same storage)`);
await until("upgraded event in the DB", async () => db.prepare("SELECT 1 FROM treasury_actions WHERE merchant_id=? AND kind='upgraded'").get(Sg.m.id), 90_000, 3000).then(() => ok(true, "S: the indexer recorded the 'upgraded' event"), () => ok(false, "S: no 'upgraded' event in the DB"));
const vcEv = db.prepare("SELECT tx_hash FROM treasury_actions WHERE merchant_id=? AND kind='vault'").get(Sg.m.id) as { tx_hash: string } | undefined;
ok(!!vcEv, `S: the indexer recorded the 'vault' (VaultChanged) event, tx ${vcEv?.tx_hash}`);

// ---------------------------------------------------------------- 4. scenario M: migration
say("\n## 4. shop M (first wasm, no set_vault): POST /treasury/vault-change = migration to the fresh vault");
const netNew = netFor(NEW_WASM);
const creatorM = creatorFor(freshVault, NEW_WASM);
const moverM = new VaultMover({ db, cfg: cfgFor(freshVault, NEW_WASM), chain, now, creator: creatorM, releaseName: sponsorRelease(netNew, base) });
const appM = await buildApp({ db, cfg: base, chain, now, state, creator: creatorM, mover: moverM, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 0, lag_ledgers: 0 }), keeperStatus: () => ({ state: "disabled", failures: 0 }) });
const hdrM = { cookie: cookieOf(Mg.owner.publicKey()), origin: base.PUBLIC_BASE_URL };
const infoM = (await appM.inject({ method: "GET", url: "/treasury/vault-change", headers: hdrM })).json();
ok(infoM.mode === "migrate" && infoM.needed && infoM.target_vault === freshVault, `GET /treasury/vault-change: mode ${infoM.mode} (first wasm has no set_vault)`);
const mBefore = await shares(Mg); const walletBefore = BigInt(String(await chain.read(base.USDC_SAC, "balance", [new Address(Mg.owner.publicKey()).toScVal()])));
say(`M before: op ${fmt(mBefore.op)}, in old vault ${fmt(mBefore.vault_value)}, total ${fmt(mBefore.total)}; owner wallet ${fmt(walletBefore)} USDC; treasury ${Mg.m.treasury_id}`);
const migRow = () => db.prepare("SELECT * FROM vault_migrations WHERE kind='migrate' AND owner_pk=?").get(Mg.owner.publicKey()) as { step: string; amount: string | null; new_treasury: string | null; txs_json: string; id: number } | undefined;
const hashesM: string[] = []; let doneM: any = null;
for (let i = 0; i < 10; i++) {
  const res = await appM.inject({ method: "POST", url: "/treasury/vault-change", headers: hdrM, payload: {} });
  const r = res.json();
  if (res.statusCode !== 200) throw new Error(`M: ${res.statusCode} ${JSON.stringify(r)}`);
  if (r.status === "done") { doneM = r; break; }
  const h = await ownerSign(Mg.owner, r.xdr); hashesM.push(h);
  say(`M: step ${r.step}${r.amount ? ` ${fmt(BigInt(r.amount))} USDC` : ""} (owner signed the UNSIGNED xdr from the backend) tx ${h}`);
  const row = migRow(); if (row) say(`M: migration row step=${row.step} amount=${row.amount} new_treasury=${row.new_treasury ?? "-"}`);
}
if (!doneM) throw new Error("M did not finish");
const mig = migRow()!; const txs = JSON.parse(mig.txs_json) as Record<string, string>;
say(`M: migration #${mig.id} state done; steps taken by the owner: ${hashesM.length}`);
say(`M: done. registry.release tx ${txs.release}; new treasury deploy tx ${txs.deploy}; new treasury ${doneM.new_treasury}`);
const newT = doneM.new_treasury as string; const oldT = Mg.m.treasury_id;
const oldB = await shares(Mg);
ok(oldB.total === 0n && oldB.vault_shares === 0n, `M: old treasury ${oldT.slice(0, 8)}… is empty (op ${fmt(oldB.op)}, vault ${fmt(oldB.vault_value)})`);
const holder = String(await chain.read(base.REGISTRY_ID!, "owner_of", [nativeToScVal(Mg.m.name, { type: "string" })]));
ok(holder === newT, `M: registry maps the shop name to the NEW treasury ${newT.slice(0, 8)}…`);
const newM = getActiveMerchantByOwner(db, Mg.owner.publicKey())!;
ok(newM.treasury_id === newT && newM.vault_id === freshVault && getMerchantByTreasury(db, oldT)!.retired_at !== null, `M: old shop retired, new shop active on the fresh vault (merchants.vault_id ${String(newM.vault_id).slice(0, 8)}…)`);
const cfgM = (await chain.read(newT, "config")) as { vault: string }; ok(cfgM.vault === freshVault, "M: new treasury config().vault = fresh vault");
const oi = db.prepare("SELECT status FROM invoices WHERE id=?").get(openInvoice.id) as { status: string };
ok(oi.status === "expired", `M: the open invoice #${openInvoice.id} of the old shop is now "${oi.status}" (kept in history)`);
const walletAfter = BigInt(String(await chain.read(base.USDC_SAC, "balance", [new Address(Mg.owner.publicKey()).toScVal()])));
const nb = await shares({ m: newM });
ok(nb.total + 100n >= mBefore.total && walletAfter === walletBefore, `M: new treasury holds ${fmt(nb.total)} USDC (old total ${fmt(mBefore.total)}); owner wallet back to ${fmt(walletAfter)}`);
// the keeper now works on the NEW shop: sweep into the fresh vault, then invest
await until("sweep of the new shop", async () => (db.prepare("SELECT 1 FROM treasury_actions WHERE merchant_id=? AND kind='swept'").get(newM.id)), 6 * 60_000);
const inv = await until("keeper invest on the new shop", async () => (db.prepare("SELECT * FROM keeper_runs WHERE merchant_id=? AND decision='invest' AND ok=1").get(newM.id) as any), 4 * 60_000);
const swM = db.prepare("SELECT tx_hash, amount FROM treasury_actions WHERE merchant_id=? AND kind='swept' ORDER BY ledger DESC LIMIT 1").get(newM.id) as { tx_hash: string; amount: string };
const fFresh = await readVaultFunds(chain, freshVault);
ok(fFresh.invested > 0n, `M: new shop's sweep ${fmt(BigInt(swM.amount))} USDC into the fresh vault (tx ${swM.tx_hash}); keeper rebalance Invest ${fmt(BigInt(inv.amount))} USDC (tx ${inv.tx_hash}); vault idle ${fmt(fFresh.idle)} / invested ${fmt(fFresh.invested)}`);
await state.refresh(newM);
const snaps = listSnapshots(db, newM.id); const last = snaps[snaps.length - 1];
ok(!!last && BigInt(last.vault_value) > 0n, `M: DB snapshot of the new shop: vault_value ${last ? fmt(BigInt(last.vault_value)) : "-"} (${snaps.length} snapshot(s))`);
const un = (db.prepare("SELECT COUNT(*) c, COALESCE(SUM(CAST(amount AS INTEGER)),0) s FROM payments WHERE merchant_id=? AND match_status='unmatched'").get(newM.id) as { c: number; s: number });
say(`M: unmatched incoming transfers recorded on the new shop (the owner's funding transfer): ${un.c} (${fmt(BigInt(un.s))} USDC)`);

stopIx(); stopKeeper(); clearInterval(refresher);
await appS.close(); await appM.close(); await appStub.close();
db.close();
rmSync(tmp, { recursive: true, force: true });
say(`\nexplorer: fresh vault https://stellar.expert/explorer/testnet/contract/${freshVault}`);
say(failed ? `\nSOME CHECKS FAILED (${failed})` : "\nALL CHECKS PASSED");
process.exit(process.exitCode ?? 0);

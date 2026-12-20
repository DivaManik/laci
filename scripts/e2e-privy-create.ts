// Real-testnet end-to-end of the Privy + sponsor create path (TESTNET ONLY). No browser: the "user" is a Privy wallet created through the API
// (app-owned, so the script can raw_sign for it; the real user wallet is user-owned and signed in the browser, see docs/web-privy-login-test.md).
// Runs the REAL backend code in-process: buildApp + RpcChain + StellarCreateNet + TreasuryCreator + IndexerSet, a throwaway in-memory DB.
// Also looks up a real Privy USER with a user-owned Stellar wallet through createPrivyAuth.stellarWallets (the address-mapping call).
// Usage: pnpm tsx scripts/e2e-privy-create.ts   (reads .env; prints public addresses and tx hashes only, never a secret)
import "dotenv/config";
import { Keypair, Transaction, xdr } from "@stellar/stellar-sdk";
import { loadConfig } from "../apps/backend/src/config.js";
import { openDb } from "../apps/backend/src/db/migrate.js";
import { RpcChain } from "../apps/backend/src/chain.js";
import { StellarCreateNet } from "../apps/backend/src/sponsor/net.js";
import { TreasuryCreator } from "../apps/backend/src/sponsor/create.js";
import { NameChecker, chainRegistryHolder } from "../apps/backend/src/names.js";
import { createPrivyAuth } from "../apps/backend/src/api/privy.js";
import { buildApp } from "../apps/backend/src/api/routes.js";
import { COOKIE, signSession } from "../apps/backend/src/api/session.js";
import { StateRefresher } from "../apps/backend/src/indexer/state.js";
import { IndexerSet } from "../apps/backend/src/indexer/poller.js";
import { HttpEventsRpc } from "../apps/backend/src/indexer/rpc.js";
import { listActiveMerchants, getMerchantByTreasury } from "../apps/backend/src/db/repo.js";

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} missing in .env`); return v; };
const APP_ID = need("PRIVY_APP_ID"), APP_SECRET = need("PRIVY_APP_SECRET");
const hdr = { "content-type": "application/json", "privy-app-id": APP_ID, authorization: `Basic ${Buffer.from(`${APP_ID}:${APP_SECRET}`).toString("base64")}` };
const privy = async <T>(path: string, body: unknown): Promise<T> => { const r = await fetch(`https://api.privy.io${path}`, { method: "POST", headers: hdr, body: JSON.stringify(body) }); const t = await r.text(); if (!r.ok) throw new Error(`Privy ${path} ${r.status}: ${t}`); return JSON.parse(t) as T; };
const out: string[] = []; const say = (s: string) => { console.log(s); out.push(s); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (c: boolean, m: string) => { say(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) process.exitCode = 1; };

const cfg = loadConfig({ ...process.env, DB_PATH: ":memory:", NODE_ENV: "test" } as NodeJS.ProcessEnv);
if (cfg.NETWORK_PASSPHRASE !== "Test SDF Network ; September 2015") throw new Error("testnet only");
const db = openDb(":memory:"); const now = () => Math.floor(Date.now() / 1000);
const chain = new RpcChain(cfg.RPC_URL, cfg.NETWORK_PASSPHRASE);
const state = new StateRefresher(db, chain, now);
const net = new StellarCreateNet({ sponsorSecret: need("SPONSOR_SECRET"), passphrase: cfg.NETWORK_PASSPHRASE, horizonUrl: cfg.HORIZON_URL, rpcUrl: cfg.RPC_URL, wasmHash: cfg.TREASURY_WASM_HASH, usdcSac: cfg.USDC_SAC, chain });
const names = new NameChecker({ db, holder: cfg.REGISTRY_ID ? chainRegistryHolder(chain, cfg.REGISTRY_ID) : null });
const creator = new TreasuryCreator({ db, cfg, net, now, names, onRegistered: async (m) => { await state.refresh(m); } });
const privyAuth = createPrivyAuth({ appId: APP_ID, appSecret: APP_SECRET });
const app = await buildApp({ db, cfg, chain, now, state, privy: privyAuth, creator, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 0, lag_ledgers: 0 }), keeperStatus: () => ({ state: "disabled", failures: 0 }) });
const indexers = new IndexerSet(db, new HttpEventsRpc(cfg.RPC_URL), { usdc: cfg.USDC_SAC, vault: cfg.DEFINDEX_VAULT, defaultStartLedger: cfg.INDEXER_START_LEDGER }, now);

say(`# Privy + sponsor create, real testnet run ${new Date().toISOString()}`);
say(`sponsor ${net.sponsorAddress}  wasm ${cfg.TREASURY_WASM_HASH}`);

// ---- A. address mapping against the real Privy API (user-owned wallet) ----
const user = await privy<{ id: string; linked_accounts: { type: string; chain_type?: string; address?: string; user_can_sign?: boolean }[] }>("/v1/users", { linked_accounts: [{ type: "custom_auth", custom_user_id: `laci-e2e-${Date.now()}` }], wallets: [{ chain_type: "stellar" }] });
const uw = user.linked_accounts.find((a) => a.type === "wallet" && a.chain_type === "stellar")!;
const found = await privyAuth.stellarWallets(user.id);
say(`\n## A. real Privy user ${user.id}: user-owned Stellar wallet ${uw.address} (user_can_sign=${uw.user_can_sign})`);
ok(found.length === 1 && found[0] === uw.address, "stellarWallets(user) returns exactly that user's G address (createPrivyAuth, real API)");
ok(!found.includes(Keypair.random().publicKey()), "an arbitrary G address is not in the user's wallets");

// ---- B. create flow with an app-owned Privy wallet as the 'user' ----
const w = await privy<{ id: string; address: string }>("/v1/wallets", { chain_type: "stellar", display_name: "laci-e2e-create" });
const owner = w.address; const kp = Keypair.fromPublicKey(owner);
say(`\n## B. create flow for Privy wallet ${w.id} / ${owner} (account does not exist yet)`);
const rawSign = async (hash: Buffer) => { const r = await privy<{ data: { signature: string } }>(`/v1/wallets/${w.id}/raw_sign`, { params: { hash: `0x${hash.toString("hex")}` } }); return Buffer.from(r.data.signature.replace(/^0x/, ""), "hex"); };
const cookie = `${COOKIE}=${signSession(cfg.SESSION_SECRET, owner, now(), 3600)}`;
const call = (payload: unknown) => app.inject({ method: "POST", url: "/treasury/create", headers: { cookie, origin: cfg.PUBLIC_BASE_URL }, payload: payload as object });
const NAME = `Privy E2E ${new Date().toISOString().slice(11, 19)}`;
ok((await net.account(owner, await net.usdcAsset())) === null, "account is absent on testnet before the call");
const t0 = Date.now(); const r1 = await call({ name: NAME, preset: "balanced", weekly_outflow: "500" }); const j1 = r1.json();
ok(r1.statusCode === 200 && j1.status === "needs_signature", `call 1 -> ${r1.statusCode} ${j1.status} (account funded by sponsor, trustline XDR returned unsigned) in ${Date.now() - t0} ms`);
const tx = new Transaction(j1.xdr, cfg.NETWORK_PASSPHRASE);
const sig = await rawSign(Buffer.from(tx.hash()));
ok(kp.verify(Buffer.from(tx.hash()), sig), "Privy raw_sign signature verifies against the wallet's public key");
tx.addDecoratedSignature(new xdr.DecoratedSignature({ hint: kp.signatureHint(), signature: sig }));
const t1 = Date.now(); const r2 = await call({ name: NAME, preset: "balanced", weekly_outflow: "500", signed_xdr: tx.toXDR() }); const j2 = r2.json();
ok(r2.statusCode === 200 && j2.status === "done", `call 2 -> ${r2.statusCode} ${j2.status} in ${Date.now() - t1} ms  ${r2.statusCode !== 200 ? JSON.stringify(j2) : ""}`);
say(`fund tx   ${j1.fund_tx}`);
say(`deploy tx ${j2.deploy_tx}`);
const shop = j2.shop as { treasury_id: string; name: string };
say(`treasury  ${shop.treasury_id}`);
const m = getMerchantByTreasury(db, shop.treasury_id)!;
ok(m.owner_pk === owner && m.start_ledger! > 0, `merchant row: owner = wallet, start_ledger ${m.start_ledger}`);
ok(String(await chain.read(shop.treasury_id, "name")) === NAME, `on-chain name() = "${NAME}"`);
ok(String(await chain.read(shop.treasury_id, "owner")) === owner, "on-chain owner() = the Privy wallet");
ok(shop.treasury_id === net.predictId(owner), "contract id = predicted id (salt per wallet)");
ok(m.name_source === "chain", "name read from the chain by the state refresher (name_source = chain)");
indexers.sync(); ok(listActiveMerchants(db).length === 1 && [...(indexers as any).indexers.keys()].length === 1, "IndexerSet picks the new treasury up without a restart");
await indexers.tick(); ok(indexers.status.rpc_ok, `indexer tick on the new treasury ok (last ledger ${indexers.status.last_indexed_ledger})`);
const me = (await app.inject({ method: "GET", url: "/auth/me", headers: { cookie } })).json();
ok(me.address === owner && me.merchant?.treasury_id === shop.treasury_id, "/auth/me for the session: shop = the new treasury");
const tr = (await app.inject({ method: "GET", url: "/treasury", headers: { cookie } })).json();
ok(tr.name === NAME && tr.config.owner === owner && tr.config.params.target_op === "5000000000", "GET /treasury: name, owner, balanced params for 500 USDC/week");

// ---- C. idempotency ----
say(`\n## C. idempotency`);
const r3 = await call({ name: "Something else" }); const j3 = r3.json();
ok(r3.statusCode === 200 && j3.status === "done" && j3.shop.treasury_id === shop.treasury_id && j3.deploy_tx === null && j3.fund_tx === null, "repeat call: same shop, no new fund/deploy tx");
// a wallet whose treasury exists on chain but is missing from the DB (simulates a crash before register) is adopted, not redeployed
const db2 = openDb(":memory:"); const creator2 = new TreasuryCreator({ db: db2, cfg, net, now });
const r4 = await creator2.run(owner, { name: "Typed again" });
ok(r4.status === "done" && r4.merchant.treasury_id === shop.treasury_id && r4.merchant.name === NAME && r4.deploy_tx === null, `fresh DB, treasury already on chain -> adopted (name from chain "${r4.status === "done" ? r4.merchant.name : ""}", start_ledger ${r4.status === "done" ? r4.merchant.start_ledger : ""}), no second deploy`);

say(`\nexplorer: https://stellar.expert/explorer/testnet/contract/${shop.treasury_id}`);
await sleep(100);
console.log(process.exitCode ? "\nSOME CHECKS FAILED" : "\nALL CHECKS PASSED");
if (process.argv.includes("--write")) { const { writeFileSync } = await import("node:fs"); writeFileSync(process.argv[process.argv.indexOf("--write") + 1], out.join("\n") + "\n"); }
process.exit(process.exitCode ?? 0);

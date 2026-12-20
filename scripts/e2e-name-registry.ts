// Real-testnet run of the unique-name flow (TESTNET ONLY; docs/name-registry-2026-12-20.md). Throwaway owner wallets are generated in-process (never printed).
// Runs the REAL backend code in-process: buildApp + RpcChain + StellarCreateNet + TreasuryCreator + NameChecker over the real registry contract.
// Usage: pnpm tsx scripts/e2e-name-registry.ts [--write docs/<file>.txt]   (reads .env; prints public data and tx hashes only)
import "dotenv/config";
import { Keypair, TransactionBuilder, Transaction, nativeToScVal } from "@stellar/stellar-sdk";
import { loadConfig } from "../apps/backend/src/config.js";
import { openDb } from "../apps/backend/src/db/migrate.js";
import { RpcChain } from "../apps/backend/src/chain.js";
import { StellarCreateNet } from "../apps/backend/src/sponsor/net.js";
import { TreasuryCreator } from "../apps/backend/src/sponsor/create.js";
import { NameChecker, chainRegistryHolder } from "../apps/backend/src/names.js";
import { buildApp } from "../apps/backend/src/api/routes.js";
import { COOKIE, signSession } from "../apps/backend/src/api/session.js";
import { StateRefresher } from "../apps/backend/src/indexer/state.js";

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} missing in .env`); return v; };
const out: string[] = []; const say = (s: string) => { console.log(s); out.push(s); };
const ok = (c: boolean, m: string) => { say(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) process.exitCode = 1; };
const cfg = loadConfig({ ...process.env, DB_PATH: ":memory:", NODE_ENV: "test" } as NodeJS.ProcessEnv);
if (cfg.NETWORK_PASSPHRASE !== "Test SDF Network ; September 2015") throw new Error("testnet only");
const REG = cfg.REGISTRY_ID ?? need("REGISTRY_ID");
const db = openDb(":memory:"); const now = () => Math.floor(Date.now() / 1000);
const chain = new RpcChain(cfg.RPC_URL, cfg.NETWORK_PASSPHRASE);
const net = new StellarCreateNet({ sponsorSecret: need("SPONSOR_SECRET"), passphrase: cfg.NETWORK_PASSPHRASE, horizonUrl: cfg.HORIZON_URL, rpcUrl: cfg.RPC_URL, wasmHash: cfg.TREASURY_WASM_HASH, usdcSac: cfg.USDC_SAC, chain });
const names = new NameChecker({ db, holder: chainRegistryHolder(chain, REG) });
const creator = new TreasuryCreator({ db, cfg, net, now, names });
const app = await buildApp({ db, cfg, chain, now, names, creator, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 0, lag_ledgers: 0 }), keeperStatus: () => ({ state: "disabled", failures: 0 }) });
const startBal = await net.sponsorBalance();

const regRead = async (fn: string, name: string) => chain.read(REG, fn, [nativeToScVal(name, { type: "string" })]);
const sign = (xdrB64: string, kp: Keypair) => { const t = TransactionBuilder.fromXDR(xdrB64, cfg.NETWORK_PASSPHRASE) as Transaction; t.sign(kp); return t.toXDR(); };
async function create(kp: Keypair, name: string) {
  const a = await creator.run(kp.publicKey(), { name });
  return a.status === "needs_signature" ? creator.run(kp.publicKey(), { name, signed_xdr: sign(a.xdr, kp) }) : a;
}
const cookieOf = (kp: Keypair) => `${COOKIE}=${signSession(cfg.SESSION_SECRET, kp.publicKey(), now(), 3600)}`;
const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, "");
const NAME = `Registry Test ${stamp}`; const NAME2 = `Registry Test ${stamp} Renamed`;

say(`# Unique store names, real testnet run ${new Date().toISOString()}`);
say(`registry ${REG}  treasury wasm ${cfg.TREASURY_WASM_HASH}  sponsor ${net.sponsorAddress}  sponsor XLM before ${Number(startBal) / 1e7}`);
const A = Keypair.random(), B = Keypair.random();

say(`\n## 1. free name -> create succeeds, claim lands in the registry`);
ok((await app.inject({ method: "GET", url: "/names/check", query: { name: NAME } })).json().available === true, `GET /names/check "${NAME}" -> available`);
const rA = await create(A, NAME);
ok(rA.status === "done", "create for wallet A done");
if (rA.status !== "done") process.exit(1);
const tA = rA.merchant.treasury_id; say(`A: treasury ${tA}  fund ${rA.fund_tx}  deploy ${rA.deploy_tx}`);
ok(String(await regRead("owner_of", NAME)) === tA, "registry.owner_of(name) = A's treasury");
ok(String(await chain.read(tA, "registry")) === REG, "treasury.registry() = the registry");
ok(String(await chain.read(REG, "name_of", [(await import("@stellar/stellar-sdk")).Address.fromString(tA).toScVal()])) === NAME.toLowerCase(), "registry.name_of(treasury) = normalized name");

say(`\n## 2. duplicate (different case / spacing) is refused BEFORE the sponsor spends anything`);
const dupName = `  ${NAME.toUpperCase().replace(/ /g, "   ")}  `;
const chk = await app.inject({ method: "GET", url: "/names/check", query: { name: dupName } });
ok(chk.json().available === false && !/[GC][A-Z2-7]{55}/.test(chk.body), `GET /names/check "${dupName}" -> {available:false}, no owner data`);
const balBefore = await net.sponsorBalance();
const rB = await app.inject({ method: "POST", url: "/treasury/create", headers: { cookie: cookieOf(B), origin: cfg.PUBLIC_BASE_URL }, payload: { name: dupName } });
ok(rB.statusCode === 409 && rB.json().error === "name_taken", `POST /treasury/create duplicate -> ${rB.statusCode} ${rB.json().error}`);
ok((await net.sponsorBalance()) === balBefore && (await net.account(B.publicKey(), await net.usdcAsset())) === null, "sponsor balance unchanged, wallet B was not even funded");

say(`\n## 3. the contract itself refuses a duplicate (backend check bypassed with a blind NameChecker): the deploy fails at simulation, nothing is registered`);
const blind = new TreasuryCreator({ db: openDb(":memory:"), cfg, net, now, names: new NameChecker({ db: openDb(":memory:") }) });
let contractErr = "";
try { const a = await blind.run(B.publicKey(), { name: dupName }); if (a.status === "needs_signature") await blind.run(B.publicKey(), { name: dupName, signed_xdr: sign(a.xdr, B) }); } catch (e) { contractErr = String((e as Error).message ?? e); }
ok(/InvalidAction|#10/.test(contractErr), `deploy of a duplicate name fails at simulation: ${contractErr.replace(/\s+/g, " ").slice(0, 120)}`);
ok(String(await regRead("owner_of", NAME)) === tA, "registry still maps the name to A (nothing changed)");
ok((await chain.read(net.predictId(B.publicKey()), "owner").catch(() => null)) === null, "no treasury exists at B's predicted id");

say(`\n## 4. rename: set_name to a free name moves the claim; the old name is free`);
const rn = await app.inject({ method: "POST", url: "/treasury/name", headers: { cookie: cookieOf(A), origin: cfg.PUBLIC_BASE_URL }, payload: { name: NAME2 } });
ok(rn.statusCode === 200 && !!rn.json().xdr, "POST /treasury/name (free name) -> unsigned xdr");
const sub = await chain.submitSigned(sign(rn.json().xdr, A)); say(`A: set_name(${NAME2}) tx ${sub.hash}`);
await new StateRefresher(db, chain, now).refresh(rA.merchant); // what the indexer does on the NameChanged event: our DB learns the new name
ok(String(await chain.read(tA, "name")) === NAME2, "treasury.name() = new name");
ok((await regRead("owner_of", NAME)) === null || (await regRead("owner_of", NAME)) === undefined, "registry: old name is free");
ok(String(await regRead("owner_of", NAME2)) === tA, "registry: new name -> A's treasury");
ok((await app.inject({ method: "GET", url: "/names/check", query: { name: NAME } })).json().available === true, "GET /names/check old name -> available again");

say(`\n## 5. rename to a name that is taken is refused (backend 409; contract #10 when bypassed)`);
const rt = await app.inject({ method: "POST", url: "/treasury/name", headers: { cookie: cookieOf(A), origin: cfg.PUBLIC_BASE_URL }, payload: { name: "Brew & Co." } });
ok(rt.statusCode === 409 && rt.json().error === "name_taken", `POST /treasury/name "Brew & Co." (legacy shop, registered by admin) -> ${rt.statusCode} ${rt.json().error}`);
let setErr = ""; try { await chain.buildUnsigned(A.publicKey(), tA, "set_name", [nativeToScVal("PT  Mencari cinta SEJATI", { type: "string" })]); } catch (e) { setErr = String((e as Error).message ?? e); }
ok(/Error\(Contract, #10\)/.test(setErr), `set_name to a taken name fails at simulation: ${setErr.replace(/\s+/g, " ").slice(0, 120)}`);

say(`\n## 6. the freed name can be used by another new shop`);
const rB2 = await create(B, NAME);
ok(rB2.status === "done", "create for wallet B with the old name of A done");
if (rB2.status === "done") { say(`B: treasury ${rB2.merchant.treasury_id}  fund ${rB2.fund_tx}  deploy ${rB2.deploy_tx}`); ok(String(await regRead("owner_of", NAME)) === rB2.merchant.treasury_id, "registry.owner_of(old name) = B's treasury"); }

const endBal = await net.sponsorBalance();
say(`\nsponsor XLM after ${Number(endBal) / 1e7}; spent in this run ${(Number(startBal - endBal) / 1e7).toFixed(4)} XLM`);
console.log(process.exitCode ? "\nSOME CHECKS FAILED" : "\nALL CHECKS PASSED");
if (process.argv.includes("--write")) { const { writeFileSync } = await import("node:fs"); writeFileSync(process.argv[process.argv.indexOf("--write") + 1], out.join("\n") + "\n"); }
process.exit(process.exitCode ?? 0);

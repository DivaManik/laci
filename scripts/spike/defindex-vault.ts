// SPIKE: our own DeFindex vault (testnet) that really invests into Blend through the DeFindex Blend strategy.
// Not application code. Every state-changing step logs its tx hash to docs/defindex-vault-spike-2026-12-21.run.txt.
// Secrets live only in .env (gitignored): KEEPER_SECRET (existing, vault roles + rebalance), SPIKE_DEPOSITOR_SECRET (created here).
// Never uses OWNER_SECRET, never touches the old vault (DEFINDEX_VAULT) or any treasury.
//
//   tsx scripts/spike/defindex-vault.ts create [--strategy=<ID>] [--force]   deploy a vault via the factory (keeper signs)
//   tsx scripts/spike/defindex-vault.ts fund-depositor                        new account: friendbot + trustline + Blend faucet 1000 USDC
//   tsx scripts/spike/defindex-vault.ts deposit <USDC> [--invest=false]       depositor deposits (min = 99.5%, same as treasury)
//   tsx scripts/spike/defindex-vault.ts invest <USDC|idle>                    keeper rebalance -> Invest(strategy, amount)
//   tsx scripts/spike/defindex-vault.ts withdraw <SHARES|NN%>                 depositor withdraws (min_out = 99.9% of value)
//   tsx scripts/spike/defindex-vault.ts watch <MINUTES> [<INTERVAL_MIN>]     poll share price, print linear APY vs pool supply APR
//   tsx scripts/spike/defindex-vault.ts status                                 = defindex-vault-read.ts for the new vault
import "dotenv/config";
import { appendFileSync } from "node:fs";
import { Address, contract, Keypair, nativeToScVal, Operation, scValToNative, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { invoke, retry, server, simulateRead, submit, PASSPHRASE } from "../gates/_common.js";
import { setEnvVar } from "../lib/envfile.js";
import { bi, fmtUsdc, linearApy, POOL_DEFAULT, printStatus, readPool, readVault, sharesOf, USDC_DEFAULT } from "./defindex-vault-read.js";

const FACTORY = process.env.DEFINDEX_FACTORY || "CDSCWE4GLNBYYTES2OCYDFQA2LLY4RBIAX6ZI32VSUXD7GO6HRPO4A32";
const ROUTER = "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD"; // Soroswap router testnet (DeFindex docs; also in the strategy config)
const STRATEGY_DEFAULT = "CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY"; // USDC Blend Strategy -> pool TestnetV2 (verified in its instance storage)
const USDC = process.env.USDC_SAC || USDC_DEFAULT;
const POOL = process.env.BLEND_POOL || POOL_DEFAULT;
const OLD_VAULT = process.env.DEFINDEX_VAULT;
const FAUCET = "https://ewqw4hx7oa.execute-api.us-east-1.amazonaws.com";
const RUNLOG = new URL("../../docs/defindex-vault-spike-2026-12-21.run.txt", import.meta.url);
const RPC = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";

const say = (msg: string) => { const l = `[${new Date().toISOString()}] ${msg}`; console.log(l); appendFileSync(RUNLOG, l + "\n"); };
const keeper = () => { const s = process.env.KEEPER_SECRET; if (!s) throw new Error("KEEPER_SECRET missing in .env"); return Keypair.fromSecret(s); };
const depositor = () => { const s = process.env.SPIKE_DEPOSITOR_SECRET; if (!s) throw new Error("run fund-depositor first (SPIKE_DEPOSITOR_SECRET)"); return Keypair.fromSecret(s); };
const newVault = () => {
  const v = process.env.DEFINDEX_VAULT_NEW;
  if (!v) throw new Error("DEFINDEX_VAULT_NEW not set: run `create` first");
  if (v === OLD_VAULT) throw new Error("refusing: DEFINDEX_VAULT_NEW equals the old vault");
  return v;
};
const A = (s: string) => new Address(s).toScVal();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const flag = (name: string) => process.argv.find((a) => a.startsWith(`--${name}`))?.split("=")[1] ?? (process.argv.includes(`--${name}`) ? "true" : undefined);
const usdcStroops = (s: string) => { const [i, f = ""] = s.split("."); return BigInt(i) * 10_000_000n + BigInt((f + "0000000").slice(0, 7)); }; // no floats for money

/** Spec-driven argument encoding (reads the contract's own on-chain interface, nothing guessed). */
const specs = new Map<string, contract.Spec>();
async function spec(id: string) {
  if (!specs.has(id)) specs.set(id, (await contract.Client.from({ contractId: id, rpcUrl: RPC, networkPassphrase: PASSPHRASE })).spec);
  return specs.get(id)!;
}
async function call(kp: Keypair, id: string, fn: string, args: Record<string, unknown>, label: string) {
  const sp = await spec(id);
  const r = await invoke(kp, id, fn, sp.funcArgsToScVals(fn, args));
  say(`${label}: ${fn} hash=${r.hash} ledger=${r.ledger}`);
  return { ...r, native: r.returnValue ? scValToNative(r.returnValue) : undefined };
}
async function usdcBalance(who: string) { try { return scValToNative((await simulateRead(keeper().publicKey(), USDC, "balance", [A(who)]))!) as bigint; } catch { return 0n; } } // 0 when no trustline yet

async function waitOk(hash: string) { for (let i = 0; i < 60; i++) { const r = await server.getTransaction(hash); if (r.status === "SUCCESS") return r.ledger; if (r.status === "FAILED") throw new Error("tx failed " + hash); await sleep(1500); } throw new Error("timeout " + hash); }

// ---------------------------------------------------------------- commands
async function create() {
  if (process.env.DEFINDEX_VAULT_NEW && !flag("force")) { console.log(`already created: ${process.env.DEFINDEX_VAULT_NEW} (use --force for a new one)`); return; }
  const k = keeper(), strategy = flag("strategy") || STRATEGY_DEFAULT, kpub = k.publicKey();
  const sp = await spec(FACTORY);
  // roles: 0 emergency manager, 1 fee receiver, 2 manager, 3 rebalance manager (DeFindex docs; all = keeper)
  const args = {
    roles: new Map<number, string>([[0, kpub], [1, kpub], [2, kpub], [3, kpub]]),
    vault_fee: 0,
    assets: [{ address: USDC, strategies: [{ address: strategy, name: "USDC Blend Strategy", paused: false }] }],
    soroswap_router: ROUTER,
    // name+15-char "DeFindex-Vault-" prefix must stay <= 32 bytes or the constructor traps (found by bisect, see doc)
    name_symbol: new Map<string, string>([["name", "Laci USDC"], ["symbol", "LUSDC"]]),
    upgradable: false,
  };
  const r = await invoke(k, FACTORY, "create_defindex_vault", sp.funcArgsToScVals("create_defindex_vault", args));
  const addr = String(scValToNative(r.returnValue!));
  say(`create_defindex_vault: hash=${r.hash} ledger=${r.ledger} -> vault=${addr} strategy=${strategy}`);
  setEnvVar("DEFINDEX_VAULT_NEW", addr);
  setEnvVar("SPIKE_STRATEGY", strategy);
}

async function fundDepositor() {
  let sec = process.env.SPIKE_DEPOSITOR_SECRET;
  if (!sec) { sec = Keypair.random().secret(); setEnvVar("SPIKE_DEPOSITOR_SECRET", sec); process.env.SPIKE_DEPOSITOR_SECRET = sec; }
  const kp = Keypair.fromSecret(sec);
  say(`depositor public = ${kp.publicKey()}`);
  try { await server.getAccount(kp.publicKey()); } catch { const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`); say(`friendbot HTTP ${r.status}`); await sleep(3000); }
  if ((await usdcBalance(kp.publicKey())) >= 1_000n * 10_000_000n) { console.log("depositor already holds >=1000 USDC"); return; }
  const text = await (await fetch(`${FAUCET}/getAssets?userId=${kp.publicKey()}`)).text();
  const tx = new Transaction(text, PASSPHRASE);
  for (const o of tx.operations as any[]) if (!["changeTrust", "payment"].includes(o.type) || (o.type === "payment" && o.destination !== kp.publicKey())) throw new Error("unexpected faucet op " + o.type);
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("faucet claim error");
  say(`blend faucet claim: hash=${sent.hash} ledger=${await waitOk(sent.hash)}`);
  say(`depositor USDC balance = ${fmtUsdc(await usdcBalance(kp.publicKey()))}`);
}

async function deposit(amountStr: string) {
  const d = depositor(), vault = newVault(), x = usdcStroops(amountStr), invest = flag("invest") !== "false";
  const min = (x * 995n) / 1000n; // identical to contracts/treasury/src/vault.rs::deposit
  const before = await readVault(vault);
  const r = await call(d, vault, "deposit", { amounts_desired: [x], amounts_min: [min], from: d.publicKey(), invest }, `deposit ${fmtUsdc(x)} USDC invest=${invest}`);
  const after = await readVault(vault);
  const [amounts, shares] = r.native as [bigint[], bigint, unknown];
  say(`  -> amounts=${JSON.stringify(amounts, bi)} minted_shares=${shares}`);
  say(`  idle ${fmtUsdc(before.idle)} -> ${fmtUsdc(after.idle)} | invested ${fmtUsdc(before.invested)} -> ${fmtUsdc(after.invested)} | supply ${before.totalSupply} -> ${after.totalSupply}`);
}

async function invest(amountStr: string) {
  const k = keeper(), vault = newVault(), strategy = process.env.SPIKE_STRATEGY || STRATEGY_DEFAULT;
  const v = await readVault(vault);
  const amount = amountStr === "idle" ? v.idle : usdcStroops(amountStr);
  if (amount <= 0n || amount > v.idle) throw new Error(`amount ${amount} not within idle ${v.idle}`);
  const p0 = await readPool(POOL, USDC);
  const r = await call(k, vault, "rebalance", { caller: k.publicKey(), instructions: [{ tag: "Invest", values: [strategy, amount] }] }, `rebalance Invest ${fmtUsdc(amount)} USDC -> ${strategy.slice(0, 8)}…`);
  const after = await readVault(vault);
  const p1 = await readPool(POOL, USDC);
  say(`  idle ${fmtUsdc(v.idle)} -> ${fmtUsdc(after.idle)} | invested ${fmtUsdc(v.invested)} -> ${fmtUsdc(after.invested)} | total ${fmtUsdc(after.total)}`);
  say(`  pool b_supply ${p0.bSupply} -> ${p1.bSupply} (delta ${p1.bSupply - p0.bSupply}) | tx=${r.hash}`);
}

async function withdraw(arg: string) {
  const d = depositor(), vault = newVault();
  const h = await sharesOf(vault, d.publicKey());
  const shares = arg.endsWith("%") ? (h.shares * BigInt(arg.slice(0, -1))) / 100n : BigInt(arg);
  if (shares <= 0n || shares > h.shares) throw new Error(`shares ${shares} not within holding ${h.shares}`);
  const value = ((await (async () => scValToNative((await simulateRead(d.publicKey(), vault, "get_asset_amounts_per_shares", [nativeToScVal(shares, { type: "i128" })]))!) as bigint[])())[0]);
  const minOut = (value * 999n) / 1000n; // identical to treasury vault.rs::pull
  const bal0 = await usdcBalance(d.publicKey()), v0 = await readVault(vault);
  const r = await call(d, vault, "withdraw", { withdraw_shares: shares, min_amounts_out: [minOut], from: d.publicKey() }, `withdraw ${shares} shares (expected ${fmtUsdc(value)} USDC, min ${fmtUsdc(minOut)})`);
  const bal1 = await usdcBalance(d.publicKey()), v1 = await readVault(vault);
  say(`  returned ${JSON.stringify(r.native, bi)} | depositor USDC ${fmtUsdc(bal0)} -> ${fmtUsdc(bal1)} (+${fmtUsdc(bal1 - bal0)})`);
  say(`  idle ${fmtUsdc(v0.idle)} -> ${fmtUsdc(v1.idle)} | invested ${fmtUsdc(v0.invested)} -> ${fmtUsdc(v1.invested)} | supply ${v0.totalSupply} -> ${v1.totalSupply}`);
}

async function watch(minutes: number, everyMin: number) {
  const vault = newVault();
  const samples: { t: number; price: bigint; total: bigint; bRate: bigint }[] = [];
  const end = Date.now() + minutes * 60_000;
  for (;;) {
    const v = await readVault(vault), p = await readPool(POOL, USDC);
    const t = Math.floor(Date.now() / 1000);
    samples.push({ t, price: v.priceE12!, total: v.total, bRate: p.bRate });
    const s0 = samples[0];
    const apy = linearApy(s0.price, v.priceE12!, s0.t, t);
    // vault price in e7 has 7 digits only; also report the exact (full precision) ratio total/supply
    const exact = Number(v.total) / Number(v.totalSupply);
    say(`watch t+${((t - s0.t) / 60).toFixed(1)}min price=${exact.toFixed(10)} (e12=${v.priceE12}) total=${v.total} invested=${v.invested} idle=${v.idle} | pool b_rate=${p.bRate} util=${(p.utilization * 100).toFixed(2)}% supplyAPR=${(p.supplyApr * 100).toFixed(3)}%` + (apy === null ? "" : ` | linear APY vs t0 = ${(apy * 100).toFixed(2)}%`));
    if (Date.now() + everyMin * 60_000 > end) break;
    await sleep(everyMin * 60_000);
  }
}

/**
 * Treasury-equivalent check: contracts/spike-vault makes the EXACT calls the treasury makes (deposit(&[x], &[x*995/1000], &self, &true)
 * with authorize_as_current_contract for the nested USDC transfer; withdraw(shares, [min], &self)). We instantiate the already-installed
 * spike-vault wasm (hash read from the G3 spike contract) with keeper as owner, so no owner key is needed.
 */
const SPIKE_WASM = "b3c6879b3702d16ae071af57bfd423a11b9ad74b4b5ca85fb05ac0cb36e3bf2c";
async function contractTest(amountStr: string) {
  const k = keeper(), d = depositor(), vault = newVault(), x = usdcStroops(amountStr);
  let spike = process.env.SPIKE_CONTRACT_TEST;
  if (!spike) {
    const acct = await server.getAccount(k.publicKey());
    const tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: PASSPHRASE })
      .addOperation(Operation.createCustomContract({ address: new Address(k.publicKey()), wasmHash: Buffer.from(SPIKE_WASM, "hex"), salt: Buffer.from(Keypair.random().rawPublicKey()), constructorArgs: [A(k.publicKey())] }))
      .setTimeout(120).build();
    const prepared = await retry(() => server.prepareTransaction(tx));
    prepared.sign(k);
    const r = await submit(prepared);
    spike = String(scValToNative(r.returnValue!));
    say(`deploy spike-vault instance (owner=keeper): hash=${r.hash} ledger=${r.ledger} -> ${spike}`);
    setEnvVar("SPIKE_CONTRACT_TEST", spike); process.env.SPIKE_CONTRACT_TEST = spike;
  }
  const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
  const t = await invoke(d, USDC, "transfer", [A(d.publicKey()), A(spike), i128(x)]);
  say(`fund spike contract with ${fmtUsdc(x)} USDC from depositor: hash=${t.hash} ledger=${t.ledger}`);
  const v0 = await readVault(vault);
  const dep = await invoke(k, spike, "vault_deposit", [A(vault), A(USDC), i128(x), A(vault)]);
  const v1 = await readVault(vault);
  const shares = scValToNative(dep.returnValue!) as bigint;
  say(`contract vault_deposit(invest=true) ${fmtUsdc(x)}: hash=${dep.hash} ledger=${dep.ledger} shares=${shares}`);
  say(`  idle ${fmtUsdc(v0.idle)} -> ${fmtUsdc(v1.idle)} | invested ${fmtUsdc(v0.invested)} -> ${fmtUsdc(v1.invested)} (auto-invested, no rebalance)`);
  const value = ((scValToNative((await simulateRead(k.publicKey(), vault, "get_asset_amounts_per_shares", [i128(shares)]))!)) as bigint[])[0];
  const wd = await invoke(k, spike, "vault_withdraw", [A(vault), i128(shares), i128((value * 999n) / 1000n)]);
  const v2 = await readVault(vault);
  say(`contract vault_withdraw all shares (min 99.9% of ${fmtUsdc(value)}): hash=${wd.hash} ledger=${wd.ledger} out=${JSON.stringify(scValToNative(wd.returnValue!), bi)}`);
  say(`  invested ${fmtUsdc(v1.invested)} -> ${fmtUsdc(v2.invested)} | supply ${v1.totalSupply} -> ${v2.totalSupply}`);
  const back = await usdcBalance(spike);
  if (back > 0n) { const p = await invoke(k, spike, "pay_out", [A(USDC), A(d.publicKey()), i128(back)]); say(`recover ${fmtUsdc(back)} USDC spike -> depositor: hash=${p.hash}`); }
}

const [cmd, a1, a2] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
switch (cmd) {
  case "create": await create(); break;
  case "fund-depositor": await fundDepositor(); break;
  case "deposit": await deposit(a1); break;
  case "invest": await invest(a1); break;
  case "withdraw": await withdraw(a1); break;
  case "contract-test": await contractTest(a1 ?? "30"); break;
  case "watch": await watch(Number(a1 ?? 30), Number(a2 ?? 5)); break;
  case "status": await printStatus(newVault(), a1); break;
  default: console.log("commands: create | fund-depositor | deposit <USDC> | invest <USDC|idle> | withdraw <SHARES|NN%> | watch <MIN> [<EVERY_MIN>] | status");
}

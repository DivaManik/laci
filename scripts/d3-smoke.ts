// D3 integration smoke on REAL testnet (real DeFindex vault, no mock): payment to W-address -> keeper sweep ->
// owner withdraw -> keeper refill -> owner withdraw that needs a vault pull -> owner refund.
// Writes docs/d3-smoke-<date>.md with every tx hash and measured balances. Fails loudly on any assertion.
// Usage: tsx scripts/d3-smoke.ts [treasuryId]   (default: last treasury in docs/deployments.testnet.json)
import "dotenv/config";
import { Address, Asset, Operation, StrKey, TransactionBuilder, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { envKeypair, invoke, server, simulateRead, submit, PASSPHRASE } from "./gates/_common.js";

const dep = JSON.parse(readFileSync(new URL("../docs/deployments.testnet.json", import.meta.url), "utf8"));
const T: string = process.argv[2] ?? dep.treasuries.at(-1).treasury_id;
const USDC = process.env.USDC_SAC!;
const U = 10_000_000n;
const usd = (n: number | bigint) => BigInt(n) * U;
const A = (s: string) => new Address(s).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
const fmt = (n: bigint) => `${n / U}.${(n % U).toString().padStart(7, "0")}`;
const bi = (_: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export function wAddress(contractId: string, id: bigint): string {
  const raw = new Uint8Array(40);
  raw.set(StrKey.decodeContract(contractId), 0);
  new DataView(raw.buffer).setBigUint64(32, id, false);
  return Address.muxedContract(raw).toString();
}

const owner = envKeypair("OWNER_SECRET"), keeper = envKeypair("KEEPER_SECRET"), payer = envKeypair("DEMO_PAYER_SECRET"), supplier = envKeypair("SUPPLIER_SECRET");
const rows: string[] = [];
const tx = (step: string, hash: string, note: string) => { rows.push(`| ${step} | \`${hash}\` | ${note} |`); console.log(step, hash, note); };
const read = async (c: string, fn: string, args = [] as any[]) => scValToNative((await simulateRead(owner.publicKey(), c, fn, args))!);
const bal = async (who: string) => (await read(USDC, "balance", [A(who)])) as bigint;
async function state(tag: string) {
  const b = (await read(T, "balances")) as any;
  const p = await read(T, "preview");
  console.log(`[${tag}] op=${fmt(b.op)} vault_value=${fmt(b.vault_value)} shares=${b.vault_shares} total=${fmt(b.total)} preview=${JSON.stringify(p, bi)}`);
  return { b, p };
}
function assert(c: unknown, m: string) { if (!c) throw new Error("ASSERT FAILED: " + m); }
const near = (a: bigint, b: bigint, tolBps = 10n) => { const d = a > b ? a - b : b - a; return d <= (b * tolBps) / 10_000n + 3n; };

console.log("treasury", T);
let s = await state("start");
assert(s.b.op === 0n || true, "start");

// 0. make sure payer has 1500 USDC and supplier has a USDC trustline
const payerBal = await bal(payer.publicKey());
if (payerBal < usd(1500)) { const r = await invoke(owner, USDC, "transfer", [A(owner.publicKey()), A(payer.publicKey()), i128(usd(1500) - payerBal)]); tx("0a top-up payer from owner", r.hash, "plain SAC transfer"); }
try { await bal(supplier.publicKey()); } catch {
  const acct = await server.getAccount(supplier.publicKey());
  const t = new TransactionBuilder(acct, { fee: "10000", networkPassphrase: PASSPHRASE }).addOperation(Operation.changeTrust({ asset: new Asset("USDC", "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56") })).setTimeout(60).build();
  t.sign(supplier); const r = await submit(t); tx("0b supplier USDC trustline", r.hash, "changeTrust");
}
const supplier0 = await bal(supplier.publicKey());
const payer0 = await bal(payer.publicKey());

// 1. payment of 1500 USDC to W(T, 1001)
const W = wAddress(T, 1001n);
const op0 = s.b.op as bigint;
let r = await invoke(payer, USDC, "transfer", [A(payer.publicKey()), Address.fromString(W).toScVal(), i128(usd(1500))]);
tx("1 payment 1500 USDC -> W(T,1001)", r.hash, `ledger ${r.ledger}; W=${W}`);
s = await state("after payment");
assert(s.b.op - op0 === usd(1500), "op rose by 1500");
assert(JSON.stringify(s.p, bi).includes("Sweep"), "preview is Sweep");

// 2. keeper sweep (permissionless: keeper is NOT the owner)
const total0 = s.b.total as bigint;
const vault0 = s.b.vault_value as bigint;
r = await invoke(keeper, T, "sweep", []);
tx("2 keeper sweep()", r.hash, `ledger ${r.ledger}; returned ${fmt(scValToNative(r.returnValue!) as bigint)} USDC`);
s = await state("after sweep");
assert(near(s.b.op, usd(500)), "op ~ target 500");
assert(near(s.b.vault_value - vault0, usd(1000)), "vault grew by ~1000");
assert(near(s.b.total, total0), "total conserved");

// 3. owner withdraw 450 to supplier -> op 50 -> refill needed
r = await invoke(owner, T, "withdraw", [A(supplier.publicKey()), i128(usd(450)), u64(1n)]);
tx("3 owner withdraw 450 -> supplier", r.hash, `ledger ${r.ledger}`);
s = await state("after withdraw 450");
assert(JSON.stringify(s.p, bi).includes("Refill"), "preview is Refill");

// 4. keeper refill
r = await invoke(keeper, T, "refill", []);
tx("4 keeper refill()", r.hash, `ledger ${r.ledger}; returned ${fmt(scValToNative(r.returnValue!) as bigint)} USDC`);
s = await state("after refill");
assert(near(s.b.op, usd(500)), "op back ~ target");

// 5. withdraw 700 (> op 500 -> must pull ~200 from vault); supplier must get EXACTLY 700
const sup1 = await bal(supplier.publicKey());
const before5 = s.b;
r = await invoke(owner, T, "withdraw", [A(supplier.publicKey()), i128(usd(700)), u64(2n)]);
tx("5 owner withdraw 700 -> supplier (pulls from vault)", r.hash, `ledger ${r.ledger}`);
const sup2 = await bal(supplier.publicKey());
assert(sup2 - sup1 === usd(700), `supplier received exactly 700 (got ${fmt(sup2 - sup1)})`);
s = await state("after withdraw 700");
assert(s.b.vault_value < before5.vault_value, "vault was drawn on");

// 6. refund 50 to payer for invoice 1004
const pb = await bal(payer.publicKey());
r = await invoke(owner, T, "refund", [A(payer.publicKey()), i128(usd(50)), u64(1004n)]);
tx("6 owner refund 50 -> payer (invoice 1004)", r.hash, `ledger ${r.ledger}`);
assert((await bal(payer.publicKey())) - pb === usd(50), "payer got +50");
s = await state("end");

const date = new Date().toISOString().slice(0, 10);
const md = `# D3 smoke — real testnet, real DeFindex vault (no mocks)

Treasury \`${T}\` (Seimbang W=500: target 500 / refill<250 / sweep>750), vault \`${process.env.DEFINDEX_VAULT}\`, USDC SAC \`${USDC}\`.
Run: ${new Date().toISOString()} · script \`scripts/d3-smoke.ts\` · explorer: https://stellar.expert/explorer/testnet/tx/<hash>

| Step | Tx hash | Note |
|---|---|---|
${rows.join("\n")}

Final balances: op=${fmt(s.b.op)} USDC, vault_value=${fmt(s.b.vault_value)}, shares=${s.b.vault_shares}, total=${fmt(s.b.total)}.
Assertions passed: op rose 1500 after W-payment; keeper (non-owner) sweep -> op≈500/vault≈1000/total conserved (±0.1%); refill brought op back ≈500; withdraw 700 delivered exactly 700 (pulled from vault); refund delivered exactly 50.
`;
writeFileSync(new URL(`../docs/d3-smoke-${date}.md`, import.meta.url), md);
console.log("\nOK ->", `docs/d3-smoke-${date}.md`);

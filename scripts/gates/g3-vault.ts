// G3: can a CONTRACT (spike-vault) deposit into and withdraw from the real DeFindex USDC vault?
// Steps: (0) owner funds spike with USDC via plain SAC transfer  (1) spike.vault_deposit  (2) read shares + value
// (3) spike.vault_withdraw all shares  (4) read balances again. Every step logs tx hash. No secrets printed.
// Usage: tsx scripts/gates/g3-vault.ts <SPIKE_CONTRACT_ID> [amount_usdc=100]
import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { envKeypair, invoke, log, simulateRead } from "./_common.js";

const SPIKE = process.argv[2];
const AMOUNT_USDC = BigInt(process.argv[3] ?? "100");
const USDC = process.env.USDC_SAC || "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU";
const VAULT = process.env.DEFINDEX_VAULT || "CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN";
if (!SPIKE) throw new Error("pass spike contract id");
const owner = envKeypair("OWNER_SECRET");
const src = owner.publicKey();
const A = (s: string) => new Address(s).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const amount = AMOUNT_USDC * 10_000_000n;
const bi = (_: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

async function state(tag: string) {
  const usdcBal = scValToNative((await simulateRead(src, USDC, "balance", [A(SPIKE)]))!) as bigint;
  const shares = scValToNative((await simulateRead(src, VAULT, "balance", [A(SPIKE)]))!) as bigint;
  const value = shares > 0n ? (scValToNative((await simulateRead(src, VAULT, "get_asset_amounts_per_shares", [i128(shares)]))!) as bigint[]) : [0n];
  log("G3", `${tag}: spike USDC=${usdcBal} stroops, vault shares=${shares}, value(shares)=${JSON.stringify(value, bi)}`);
  return { usdcBal, shares, value };
}

const s0 = await state("before");
// (0) fund the spike with plain USDC (owner -> spike)
if (s0.usdcBal < amount) {
  const r0 = await invoke(owner, USDC, "transfer", [A(src), A(SPIKE), i128(amount - s0.usdcBal)]);
  log("G3", `fund spike: hash=${r0.hash} ledger=${r0.ledger}`);
}
const s1 = await state("funded");
// (1) deposit: nested usdc.transfer(spike -> vault, amount) is authorised by the spike via authorize_as_current_contract
const r1 = await invoke(owner, SPIKE, "vault_deposit", [A(VAULT), A(USDC), i128(amount), A(VAULT)]);
log("G3", `vault_deposit: hash=${r1.hash} ledger=${r1.ledger} minted_shares=${r1.returnValue ? scValToNative(r1.returnValue) : "?"}`);
const s2 = await state("after-deposit");
if (s2.shares <= 0n) throw new Error("G3 FAIL: no shares after deposit");
// (3) withdraw everything
const min = (s2.value[0] * 999n) / 1000n;
const r3 = await invoke(owner, SPIKE, "vault_withdraw", [A(VAULT), i128(s2.shares), i128(min)]);
log("G3", `vault_withdraw: hash=${r3.hash} ledger=${r3.ledger} out=${r3.returnValue ? JSON.stringify(scValToNative(r3.returnValue), bi) : "?"}`);
const s4 = await state("after-withdraw");
log("G3", `RESULT: shares ${s2.shares} -> ${s4.shares}; USDC in spike ${s2.usdcBal} -> ${s4.usdcBal} (deposited ${amount})`);

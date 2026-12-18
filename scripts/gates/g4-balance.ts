// Print USDC SAC balances (stroops + decimal string) of the local test accounts. No secrets printed.
import { simulateRead, scValToNative, nativeToScVal, Address, log } from "./_common.js";
const USDC = "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU";
const fmt = (n: bigint) => `${n / 10_000_000n}.${(n % 10_000_000n).toString().padStart(7, "0")}`;
for (const role of ["OWNER", "KEEPER", "DEMO_PAYER", "SUPPLIER"]) {
  const pk = process.env[`${role}_PUBLIC`]!;
  let r; try { r = await simulateRead(process.env.OWNER_PUBLIC!, USDC, "balance", [new Address(pk).toScVal()]); } catch (e) { log("G4", `balance ${role} ${pk}: no USDC trustline / read error`); continue; }
  const v = scValToNative(r!) as bigint;
  log("G4", `balance ${role} ${pk} = ${fmt(v)} USDC (${v} stroops)`);
}

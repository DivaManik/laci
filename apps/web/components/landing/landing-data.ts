// Everything on the landing page that points at the chain or at GitHub. Nothing here is made up:
// IDs come from docs/deployments.testnet.json, docs/vault-integration-2026-12-21.md and README.md, tx hashes from the run logs listed at RECEIPTS.
// landing-data.test.ts re-reads those documents and fails when a value here drifts from them.
export const REPO_URL = "https://github.com/DivaManik/laci";
export const DOCS_URL = `${REPO_URL}#readme`;
export const APP_URL = "/dashboard";
export const EXPLORER = "https://stellar.expert/explorer/testnet";

export const CONTRACTS = [
  { key: "vault", label: "DeFindex vault", id: "CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN" },
  { key: "strategy", label: "Blend USDC strategy", id: "CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY" },
  { key: "registry", label: "Store name registry", id: "CA2RNJ27KW53QRBHEYOZMBLQC6TPRGSCGYMLJYO6OQJVHYEHWM26SQSB" },
] as const;

export const contractUrl = (id: string) => `${EXPLORER}/contract/${id}`;
export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
/** `CAPP…F4WN` */
export const shortId = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;

export type ReceiptKind = "in" | "save" | "back" | "ref";
export interface Receipt { kind: ReceiptKind; event: string; amount: string; why: string; hash: string }
/**
 * Real testnet transactions that touch our own vault (CAPPFOQN…), each checked on Horizon (successful) and in its Soroban events on 2026-12-22.
 * Invoice paid + Moved to savings: shop B in docs/vault-integration-2026-12-21.run.txt (invoice 1002 paid 300.00, the keeper swept 200.00 into the vault).
 * Invested in Blend + Withdrawn from vault: the vault spike in docs/defindex-vault-spike-2026-12-21.run.txt (a test account and the keeper account, not a shop).
 */
export const RECEIPTS: readonly Receipt[] = [
  { kind: "in", event: "Invoice paid", amount: "+300.00 USDC", why: "Invoice 1002 paid to its own address", hash: "9afa21b67aa4e7591e164de90a53450bd3a4e213e22edfe0f973ee1c9fca5251" },
  { kind: "save", event: "Moved to savings", amount: "200.00 USDC", why: "Operating balance 300.00 was above the sweep limit; 100.00 stayed on hand", hash: "be910f9f6db7f42971cd4e15ad1fc79ef055946a3a71866d525cc80f4d353580" },
  { kind: "save", event: "Invested in Blend", amount: "100.00 USDC", why: "The vault manager moved 100.00 idle USDC from the vault into its Blend strategy (vault test)", hash: "0507b45f5ec23b9c4bc95ac8a93144f34e957aa986a05d72e303603f328f9fd2" },
  { kind: "back", event: "Withdrawn from vault", amount: "29.99 USDC", why: "A test account redeemed its vault shares; the vault pulled the cash back out of Blend (vault test)", hash: "3928cb0cd5a8b1d9fc4bf8650e27d072df7b47ae14192140773b9809fc651625" },
];

/** Cash-rule presets (packages/shared/src/presets.ts): multiples of the weekly outflow W. */
export const PLANS = [
  { key: "conservative", name: "Conservative", note: "Keeps about 2 weeks of spending on hand. Moves cash to savings above 3 weeks.", target: 2, refill: 1, sweep: 3 },
  { key: "balanced", name: "Balanced", note: "Keeps about 1 week of spending on hand. Moves cash to savings above 1.5 weeks.", target: 1, refill: 0.5, sweep: 1.5 },
  { key: "aggressive", name: "Aggressive", note: "Keeps about half a week on hand. More of your cash earns.", target: 0.5, refill: 0.25, sweep: 0.75 },
] as const;

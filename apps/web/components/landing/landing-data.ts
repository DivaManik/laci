// Everything on the landing page that points at the chain or at GitHub. Nothing here is made up:
// IDs come from docs/deployments.testnet.json, docs/vault-integration-2026-12-21.md and README.md, tx hashes from docs/e2e-run-2026-12-19.md (run 1).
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
/** E2E "Kopi Nusantara" run 1 (2026-12-19), a fresh testnet treasury. Amounts and reasons are the ones the report records. */
export const RECEIPTS: readonly Receipt[] = [
  { kind: "in", event: "Invoice paid", amount: "+1,200.00 USDC", why: "Invoice 1002 paid to its own address", hash: "0a3c3e54e80d680b665877bfd9b85e7e140b07fdec23467966fe472464411b03" },
  { kind: "save", event: "Moved to savings", amount: "1,000.00 USDC", why: "Operating balance 1500.00 was above the 750.00 sweep limit", hash: "5dc1807dcc8e67ceebad62aea7cb7558373009ebf1c019fa2167c42720e3d3b9" },
  { kind: "back", event: "Brought back", amount: "499.99 USDC", why: "Operating balance 0.00 was below the 250.00 refill limit", hash: "b47f80a1cbfd79cbf8fa902156c0cc00b89d375548e6eda56f7167582747f6df" },
  { kind: "ref", event: "Refund", amount: "−50.00 USDC", why: "Invoice 1004 was overpaid and the owner approved the refund", hash: "ef1d60f9f0f8d78a704084391c024246dffd4b4553f41fe222c75722599c1cbe" },
];

/** Cash-rule presets (packages/shared/src/presets.ts): multiples of the weekly outflow W. */
export const PLANS = [
  { key: "conservative", name: "Conservative", note: "Keeps about 2 weeks of spending on hand. Moves cash to savings above 3 weeks.", target: 2, refill: 1, sweep: 3 },
  { key: "balanced", name: "Balanced", note: "Keeps about 1 week of spending on hand. Moves cash to savings above 1.5 weeks.", target: 1, refill: 0.5, sweep: 1.5 },
  { key: "aggressive", name: "Aggressive", note: "Keeps about half a week on hand. More of your cash earns.", target: 0.5, refill: 0.25, sweep: 0.75 },
] as const;

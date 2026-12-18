export type InvoiceStatus = "pending" | "partial" | "paid" | "overpaid" | "expired" | "needs_review";
export type MatchStatus = "matched" | "unmatched" | "late";
export const USDC_ISSUER_TESTNET = "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56";
export const stellarExpertTx = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

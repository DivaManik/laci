import { expect, type Page } from "@playwright/test";
import { Keypair } from "@stellar/stellar-sdk";

/** Throwaway testnet keys made by scripts/web-test.ts for this run (never a real owner key). */
export const OWNER_SECRET = process.env.E2E_WALLET_SECRET!;   // owner of the test shop
export const OTHER_SECRET = process.env.E2E_OTHER_SECRET!;    // a wallet with no shop
export const CREATE_SECRET = process.env.E2E_CREATE_SECRET!; // throwaway wallet that creates a real treasury (needs the testnet sponsor)
export const CREATE2_SECRET = process.env.E2E_CREATE2_SECRET!; // 2nd throwaway creator: the Cash rules + Autopilot Off store
export const addr = (s: string) => Keypair.fromSecret(s).publicKey();
export const API = process.env.API_URL ?? "http://localhost:8791";
export const TREASURY = process.env.TREASURY_ID!;

/** Gives the page the test wallet's key (localStorage, set before any script runs). */
export async function seedWallet(page: Page, secret: string, opts: { reject?: boolean } = {}) {
  await page.addInitScript(([s, rej]) => { window.localStorage.setItem("laci_e2e_wallet_secret", s as string); if (rej) window.localStorage.setItem("laci_e2e_wallet_reject", "1"); }, [secret, !!opts.reject]);
}
/** Connect wallet -> Test wallet -> Sign. Lands wherever the app sends this wallet. */
export async function signIn(page: Page, secret: string) {
  await seedWallet(page, secret);
  await page.goto("/login");
  await page.getByTestId("connect-btn").click();
  await page.locator('[data-wallet="e2e"]').click();
  await expect(page.getByText("Sign in to Laci").first()).toBeVisible();
  await page.getByRole("button", { name: "Sign", exact: true }).click();
}
export async function signInOwner(page: Page) { await signIn(page, OWNER_SECRET); await expect(page).toHaveURL(/\/dashboard/); }
export const f2 = (s: string) => { const v = BigInt(s); return `${(v / 10_000_000n).toLocaleString("en-US")}.${((v % 10_000_000n) / 100_000n).toString().padStart(2, "0")}`; };

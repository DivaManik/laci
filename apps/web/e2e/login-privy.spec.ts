// T-LOGIN-05..11: Google / email (Privy) login returns to the dashboard without a second click. Test build only: a stand-in Privy session
// (laci_e2e_fake_privy, apps/web/lib/wallet/e2e.ts) plays "Privy already has the user" and POST /auth/privy is answered here with a REAL
// wallet-signature login against the test backend (its Privy is off). The real Google redirect is MANUAL: docs/web-privy-login-test.md.
import { createHash } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { Keypair } from "@stellar/stellar-sdk";
import { API, OWNER_SECRET, seedWallet, signInOwner } from "./helpers";

const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const CORS = { "access-control-allow-origin": WEB, "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, GET, OPTIONS" };
const OAUTH_RETURN = "/login?privy_oauth_state=s&privy_oauth_provider=google&privy_oauth_code=c";

/** Logged-in fake Privy session, set once per tab (so a reload / navigation keeps what Disconnect changed). */
async function fakePrivy(page: Page, mode: "wallet" | "nowallet") {
  await seedWallet(page, OWNER_SECRET);
  await page.addInitScript((m) => { if (!window.sessionStorage.getItem("fp_seeded")) { window.sessionStorage.setItem("fp_seeded", "1"); window.localStorage.setItem("laci_e2e_fake_privy", m); } }, mode);
}
/** Answers POST /auth/privy: refuses, or does a real wallet-signature login and hands the session cookie to the browser. Returns the number of calls. */
async function answerPrivy(page: Page, opts: { refuse?: boolean } = {}) {
  const calls = { n: 0 };
  await page.route(`${API}/auth/privy`, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    calls.n++;
    if (opts.refuse) return route.fulfill({ status: 401, headers: CORS, contentType: "application/json", body: JSON.stringify({ error: "invalid_token" }) });
    const kp = Keypair.fromSecret(OWNER_SECRET); const h = { "content-type": "application/json", origin: WEB };
    const n = (await (await fetch(`${API}/auth/nonce`, { method: "POST", headers: h, body: JSON.stringify({ address: kp.publicKey() }) })).json()) as { message: string };
    const sig = Buffer.from(kp.sign(createHash("sha256").update("Stellar Signed Message:\n" + n.message).digest())).toString("base64");
    const v = await fetch(`${API}/auth/verify`, { method: "POST", headers: h, body: JSON.stringify({ address: kp.publicKey(), message: n.message, signature: sig }) });
    await route.fulfill({ status: v.status, headers: { ...CORS, "set-cookie": v.headers.getSetCookie().join(", ") }, contentType: "application/json", body: await v.text() });
  });
  return calls;
}
const hasSession = async (page: Page) => (await page.context().cookies()).some((c) => c.name === "laci_session" && c.value);

test.describe.serial("T-LOGIN Google / email returns to the dashboard", () => {
  test("T-LOGIN-05 back from Google's redirect: straight to the dashboard, no Connect click, one token check", async ({ page }) => {
    await fakePrivy(page, "wallet"); const calls = await answerPrivy(page);
    await page.goto(OAUTH_RETURN);
    await expect(page).toHaveURL(/\/dashboard/); await expect(page.getByTestId("bal-op")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Connect a wallet" })).toHaveCount(0);
    expect(calls.n).toBe(1); expect(await hasSession(page)).toBe(true);
    await page.reload(); await expect(page).toHaveURL(/\/dashboard/); await expect(page.getByTestId("bal-op")).toBeVisible(); // a reload keeps the session
  });
  test("T-LOGIN-06 Privy has the user but no Stellar wallet yet: a short status, then the dashboard (never the Connect screen)", async ({ page }) => {
    await fakePrivy(page, "nowallet"); await answerPrivy(page);
    await page.goto(OAUTH_RETURN);
    await expect(page.getByTestId("login-status")).toContainText("Creating your wallet");
    await expect(page.getByTestId("connect-btn")).toHaveCount(0);
    await expect(page).toHaveURL(/\/dashboard/);
  });
  test("T-LOGIN-07 Laci session gone but Privy still logged in: a private page signs in silently and comes back to that page", async ({ page }) => {
    await fakePrivy(page, "wallet"); await answerPrivy(page);
    await page.goto("/settings");
    await expect(page).toHaveURL(/\/settings/); await expect(page.getByTestId("toggle-pause")).toBeVisible();
  });
  test("T-LOGIN-08 a valid session: /login goes straight to the dashboard", async ({ page }) => {
    await signInOwner(page);
    await page.goto("/login"); await expect(page).toHaveURL(/\/dashboard/);
  });
  test("T-LOGIN-09 Disconnect lands on the landing page and stays there: the open Privy session does not sign the user back in", async ({ page }) => {
    await fakePrivy(page, "wallet"); const calls = await answerPrivy(page);
    await page.goto("/dashboard"); await expect(page.getByTestId("bal-op")).toBeVisible();
    await page.locator("#wallet").click(); await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByTestId("landing-title")).toBeVisible(); await expect(page).toHaveURL(/\/\/[^/]+\/$/);
    await page.waitForTimeout(2500);
    await expect(page).toHaveURL(/\/\/[^/]+\/$/); expect(calls.n).toBe(1); expect(await hasSession(page)).toBe(false);
    await page.getByTestId("landing-cta-hero").click(); await expect(page).toHaveURL(/\/login/); await expect(page.getByTestId("connect-btn")).toBeVisible(); expect(calls.n).toBe(1); // the CTA goes to /dashboard, which asks for sign-in
    await page.goto("/login"); await expect(page.getByTestId("connect-btn")).toBeVisible(); // Privy is logged out now: a reload shows Connect too
  });
  test("T-LOGIN-10 the silent sign-in is refused: one try, then the Connect screen (no loop)", async ({ page }) => {
    await fakePrivy(page, "wallet"); const calls = await answerPrivy(page, { refuse: true });
    await page.goto(OAUTH_RETURN);
    await expect(page.getByTestId("connect-btn")).toBeVisible();
    await page.waitForTimeout(2500);
    await expect(page).toHaveURL(/\/login/); expect(calls.n).toBe(1); expect(await hasSession(page)).toBe(false);
  });
  test("T-LOGIN-11 test-wallet login still goes to the dashboard with one Connect click (no Privy involved)", async ({ page }) => {
    await signInOwner(page); await expect(page.getByTestId("bal-op")).toBeVisible();
  });
});

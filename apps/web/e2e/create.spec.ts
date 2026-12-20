// T-WEB-12: "Create your treasury" with the test wallet, against the REAL backend and REAL testnet (sponsor funds the account, the test wallet signs the
// USDC trustline, the backend deploys the treasury). Skipped when the runner has no sponsor key (E2E_CREATE unset).
import { test, expect } from "@playwright/test";
import { API, CREATE_SECRET, OWNER_SECRET, addr, signIn, signInOwner } from "./helpers";

test.describe("T-WEB-12 create treasury", () => {
  test("a wallet that already has a store never sees the create screen: /treasury and /register go to the dashboard", async ({ page }) => {
    await signInOwner(page);
    await page.goto("/treasury"); await expect(page).toHaveURL(/\/dashboard/);
    await page.goto("/register"); await expect(page).toHaveURL(/\/dashboard/);
    expect((await (await page.request.get(`${API}/auth/me`)).json()).address).toBe(addr(OWNER_SECRET));
  });

  test("/treasury without a typed name goes back to /register", async ({ page }) => {
    test.skip(!process.env.E2E_CREATE, "no sponsor key");
    await signIn(page, CREATE_SECRET); await expect(page).toHaveURL(/\/register/);
    await page.goto("/treasury"); await expect(page).toHaveURL(/\/register/);
  });

  test("register -> create: account funded, trustline signed in the wallet, treasury deployed, name on-chain, dashboard opens", async ({ page }) => {
    test.skip(!process.env.E2E_CREATE, "no sponsor key");
    test.setTimeout(150_000);
    const name = `Playwright Warung ${Date.now().toString().slice(-6)}`;
    await signIn(page, CREATE_SECRET);
    await expect(page).toHaveURL(/\/register/);
    await page.locator("#bizname").fill(name); await page.locator("#reg-btn").click();
    await expect(page).toHaveURL(/\/treasury/);
    await expect(page.locator(".tr-name")).toHaveText(name);
    await page.getByTestId("tr-create").click();
    // the sponsor funds the account first, then the wallet is asked to sign the USDC trustline
    await expect(page.getByRole("heading", { name: "Add USDC to your account" })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator(".stepper li").first()).toHaveAttribute("data-state", "done");
    await page.getByTestId("tx-approve").click();
    await expect(page.getByRole("heading", { name: "Your treasury" })).toBeVisible({ timeout: 90_000 });
    await expect(page.locator(".tr-name")).toHaveText(name);
    const id = (await page.locator(".tr-id .mono").textContent())!.trim();
    expect(id).toMatch(/^C[A-Z2-7]{55}$/);
    await page.locator("#tr-go").click(); await expect(page).toHaveURL(/\/dashboard/);
    // the backend knows the shop and reads the same name from the chain
    const me = await (await page.request.get(`${API}/auth/me`)).json();
    expect(me.address).toBe(addr(CREATE_SECRET)); expect(me.merchant.treasury_id).toBe(id);
    await expect.poll(async () => (await (await page.request.get(`${API}/treasury`)).json()).name_source, { timeout: 30_000 }).toBe("chain");
    expect((await (await page.request.get(`${API}/treasury`)).json()).name).toBe(name);
    // a returning visit goes straight to the dashboard
    await page.goto("/treasury"); await expect(page).toHaveURL(/\/dashboard/);
  });
});

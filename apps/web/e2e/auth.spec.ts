// T-WEB-08 / T-WEB-09: wallet login (test wallet) against the real backend + real testnet treasury. Freighter itself is MANUAL (docs/web-freighter-login-test.md).
import { test, expect } from "@playwright/test";
import { API, OTHER_SECRET, OWNER_SECRET, addr, signIn, signInOwner, seedWallet } from "./helpers";

test.describe("T-WEB-09 access", () => {
  for (const path of ["/dashboard", "/invoices", "/invoices/1001", "/settings", "/treasury", "/register"]) {
    test(`signed out: ${path} -> /login`, async ({ page }) => { await page.goto(path); await expect(page).toHaveURL(/\/login/); await expect(page.getByRole("heading", { name: "Sign in to Laci" })).toBeVisible(); });
  }
  test("/pay/:id is public (no login screen); unknown invoice says so", async ({ page }) => {
    await page.goto("/pay/999999"); await expect(page).toHaveURL(/\/pay\/999999$/); await expect(page.getByTestId("not-found")).toBeVisible();
  });
  test("/ is the landing page: no redirect, even when signed out (T-HOME-05 has the details)", async ({ page }) => { await page.goto("/"); await expect(page).toHaveURL(/\/\/[^/]+\/$/); await expect(page.getByTestId("landing-title")).toBeVisible(); });
  test("no API-key field anywhere", async ({ page }) => {
    for (const p of ["/login", "/pay/1"]) { await page.goto(p); await expect(page.getByText(/api key/i)).toHaveCount(0); await expect(page.locator("input")).toHaveCount(0); }
  });
  test("backend: private routes answer 401 without a session", async ({ request }) => {
    for (const p of ["/auth/me", "/invoices", "/treasury", "/activity", "/yield"]) expect((await request.get(`${API}${p}`)).status(), p).toBe(401);
  });
});

test.describe.serial("T-WEB-08 login", () => {
  test("a wallet that owns a shop goes straight to the dashboard; the session survives a reload; cookie is HttpOnly + Lax", async ({ page, context }) => {
    await signInOwner(page);
    await expect(page.getByTestId("page-title")).toContainText("cash");
    await expect(page.locator("#wallet")).toContainText(addr(OWNER_SECRET).slice(0, 4));
    const c = (await context.cookies()).find((x) => x.name === "laci_session")!;
    expect(c.httpOnly).toBe(true); expect(c.sameSite).toBe("Lax");
    await page.reload(); await expect(page).toHaveURL(/\/dashboard/); await expect(page.getByTestId("bal-op")).toBeVisible();
    expect(await page.evaluate(() => document.cookie)).not.toContain("laci_session"); // not readable from JS
  });
  test("header menu: Copy address / Switch account / Disconnect; Disconnect ends the session", async ({ page, context }) => {
    await signInOwner(page);
    await page.locator("#wallet").click();
    await expect(page.getByRole("button", { name: "Copy address" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Switch account" })).toBeVisible();
    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByTestId("landing-title")).toBeVisible(); await expect(page).toHaveURL(/\/\/[^/]+\/$/); // Disconnect lands on the landing page (T-HOME-07)
    expect((await context.cookies()).some((x) => x.name === "laci_session" && x.value)).toBe(false);
    await page.goto("/dashboard"); await expect(page).toHaveURL(/\/login/);
  });
  test("a wallet without a shop is sent to /register (name rules 2-50), then /treasury (the Create button is there; nothing is sent until it is pressed)", async ({ page }) => {
    await signIn(page, OTHER_SECRET);
    await expect(page).toHaveURL(/\/register/);
    await expect(page.locator(".chip")).toContainText(addr(OTHER_SECRET).slice(0, 6));
    const err = page.locator("#reg-err");
    await page.locator("#reg-btn").click(); await expect(err).toHaveText("Enter your business name.");
    await page.locator("#bizname").fill("A"); await page.locator("#reg-btn").click(); await expect(err).toHaveText("Use at least 2 characters.");
    await page.locator("#bizname").fill("x".repeat(51)); await expect(err).toHaveText("Use 50 characters or fewer."); await expect(page.locator("#reg-count")).toHaveText("51/50");
    await page.locator("#bizname").fill("  Warung   Sari "); await expect(page.locator("#reg-count")).toHaveText("11/50");
    await page.locator("#reg-btn").click();
    await expect(page).toHaveURL(/\/treasury/);
    await expect(page.getByRole("heading", { name: "Create your treasury" })).toBeVisible();
    await expect(page.locator(".tr-name")).toHaveText("Warung Sari");
    await expect(page.getByTestId("tr-create")).toBeEnabled(); await expect(page.locator("#tr-err")).toHaveText("");
    await expect(page.getByText("not available yet")).toHaveCount(0);
    for (const p of ["/dashboard", "/invoices", "/settings"]) { await page.goto(p); await expect(page).toHaveURL(/\/register/); } // no shop -> no shop pages
  });
  test("declining the signature keeps you signed out and offers Try again", async ({ page }) => {
    await seedWallet(page, OWNER_SECRET, { reject: true });
    await page.goto("/login"); await page.getByTestId("connect-btn").click(); await page.locator('[data-wallet="e2e"]').click();
    await page.getByRole("button", { name: "Sign", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Signature declined" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await page.getByRole("button", { name: "Close" }).last().click();
    await expect(page).toHaveURL(/\/login/);
    expect((await page.request.get(`${API}/auth/me`)).status()).toBe(401);
  });
});

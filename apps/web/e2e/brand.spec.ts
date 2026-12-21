// The Laci logo in the page header is a link (T-BRAND-02..05). Pay page: payer without a session -> landing "/", merchant session -> "/dashboard".
// Login -> "/", app pages -> "/dashboard". An invoice only writes the test DB; nothing is paid and no store is created.
import { test, expect, type Page } from "@playwright/test";
import { signInOwner } from "./helpers";

let id = 0;
const shotDir = process.env.BRAND_SHOTS_DIR;
const snap = async (page: Page, name: string) => { if (shotDir) await page.locator(".pay-frame").first().screenshot({ path: `${shotDir}/${name}.png` }); };
const logo = (page: Page) => page.getByTestId("pay-brand");

test.describe.serial("logo link", () => {
  test("setup: an open invoice", async ({ page }) => {
    await signInOwner(page);
    await page.goto("/invoices");
    await page.getByTestId("amount-input").fill("25.00"); await page.getByTestId("desc-input").fill("Logo link test"); await page.getByTestId("create-submit").click();
    const row = page.getByTestId("invoice-row").filter({ hasText: "Logo link test" }); await expect(row).toBeVisible();
    id = Number((await row.locator(".c-id").innerText()).replace("#", ""));
  });

  test("T-BRAND-02 pay page without a session: logo points to the landing page, no login prompt, click leads to /", async ({ page }) => {
    const me: string[] = []; page.on("response", (r) => { if (/\/auth\/me$/.test(new URL(r.url()).pathname)) me.push(String(r.status())); });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/pay/${id}`); await expect(page.getByTestId("pay-wallet")).toBeVisible();
    await expect(logo(page)).toHaveAttribute("href", "/");
    await expect(logo(page)).toContainText("Laci"); await expect(logo(page)).toHaveAttribute("aria-label", "Laci home");
    await expect(page).toHaveURL(new RegExp(`/pay/${id}$`)); // no redirect to /login
    expect(me.length).toBeGreaterThan(0); // the session check ran and found nobody; the page stayed on the invoice
    await page.waitForTimeout(500); await expect(logo(page)).toHaveAttribute("href", "/"); // still "/" after the check finished
    await snap(page, "pay-header-1440-no-session");
    await logo(page).click(); await expect(page).toHaveURL(/\/$/); await expect(page.locator("body")).not.toHaveAttribute("data-route", "pay");
  });

  test("T-BRAND-03 pay page with a merchant session: logo points to /dashboard (never wrong before the session is known)", async ({ page }) => {
    await signInOwner(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/pay/${id}`); await expect(page.getByTestId("pay-wallet")).toBeVisible();
    await expect(logo(page)).toHaveAttribute("href", "/dashboard");
    await snap(page, "pay-header-1440-session");
    await logo(page).click(); await expect(page).toHaveURL(/\/dashboard$/);
  });

  test("T-BRAND-04 the session answer arrives late: the logo stays on / until then, then switches to /dashboard", async ({ page }) => {
    await signInOwner(page);
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    await page.route(/\/auth\/me$/, async (route) => { await gate; await route.continue(); });
    await page.goto(`/pay/${id}`); await expect(page.getByTestId("pay-wallet")).toBeVisible();
    await expect(logo(page)).toHaveAttribute("href", "/");
    release();
    await expect(logo(page)).toHaveAttribute("href", "/dashboard");
  });

  test("T-BRAND-05 pay page is a link on a phone too; other pages: app pages -> /dashboard, login -> /", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/pay/${id}`); await expect(page.getByTestId("pay-wallet")).toBeVisible();
    await expect(logo(page)).toHaveAttribute("href", "/"); await snap(page, "pay-header-390-no-session");
    await page.goto("/login"); await expect(page.getByTestId("app-brand")).toHaveAttribute("href", "/");
    await signInOwner(page);
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/pay/${id}`); await expect(page.getByTestId("pay-wallet")).toBeVisible(); await snap(page, "pay-header-390-session");
    for (const path of ["/dashboard", "/invoices", `/invoices/${id}`, "/reports", "/treasury", "/settings"]) {
      await page.goto(path); await expect(page.getByTestId("app-brand")).toHaveAttribute("href", "/dashboard");
    }
  });
});

// T-HOME-05..09: the landing page is the first screen (route /), and Disconnect returns to it. Test wallet; real backend.
import { test, expect, type Page } from "@playwright/test";
import { signInOwner } from "./helpers";

const SHOTS = process.env.HOME_SHOTS_DIR; // optional: where to write evidence screenshots
const shot = async (page: Page, name: string, fullPage = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage }); };
/** Scrolls the whole page once so the reveal-on-scroll sections and charts are drawn before a full-page screenshot. */
const scrollThrough = async (page: Page) => { const h = await page.evaluate(() => document.documentElement.scrollHeight); for (let y = 0; y < h; y += 400) { await page.evaluate((v) => scrollTo(0, v), y); await page.waitForTimeout(120); } await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(1800); };
const ROOT = /\/\/[^/]+\/$/; // exactly "/"
/** URLs the page navigated through (to prove Disconnect never touches /login or /dashboard on its way). */
const trail = (page: Page) => { const urls: string[] = []; page.on("framenavigated", (f) => { if (f === page.mainFrame()) urls.push(new URL(f.url()).pathname); }); return urls; };
/** Elements poking outside the viewport (the mockup overflowed around 762 px). Decorative shapes are clipped on purpose. */
const overflowing = (page: Page) => page.evaluate(() => {
  const w = document.documentElement.clientWidth; const out: string[] = [];
  document.querySelectorAll(".lp *").forEach((e) => {
    if (e.closest(".lp-shapes, .lp-bg-grid, svg")) return;
    const b = e.getBoundingClientRect(); if (b.width && (b.right > w + 1 || b.left < -1)) out.push(`${e.className} ${Math.round(b.left)}..${Math.round(b.right)}`);
  });
  return out;
});

test.describe("T-HOME landing page", () => {
  test("T-HOME-05 / shows the landing page without redirecting; the CTAs go to /dashboard, which asks a signed-out visitor to sign in", async ({ page }) => {
    const urls = trail(page);
    await page.goto("/");
    await expect(page.getByTestId("landing-title")).toContainText("The cash drawer that pays itself");
    await expect(page).toHaveURL(ROOT); expect(urls.filter((u) => u !== "/")).toEqual([]);
    await expect(page.locator(".lp").getByText("Testnet").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Connect a wallet" })).toHaveCount(0);
    for (const id of ["landing-cta-nav", "landing-cta-hero", "landing-cta-band"]) await expect(page.getByTestId(id)).toHaveAttribute("href", "/dashboard");
    await expect(page.locator('.lp a[href="#"]')).toHaveCount(0);
    await page.getByTestId("landing-cta-hero").click();
    await expect(page).toHaveURL(/\/login/); await expect(page.getByRole("heading", { name: "Sign in to Laci" })).toBeVisible();
  });
  test("T-HOME-06 reloading / while signed in still shows the landing page; its CTA opens the dashboard", async ({ page }) => {
    await signInOwner(page);
    await page.goto("/"); await expect(page.getByTestId("landing-title")).toBeVisible();
    await page.reload(); await expect(page).toHaveURL(ROOT); await expect(page.getByTestId("landing-title")).toBeVisible();
    await page.getByTestId("landing-cta-hero").click(); await expect(page).toHaveURL(/\/dashboard/); await expect(page.getByTestId("bal-op")).toBeVisible();
  });
  for (const from of ["/dashboard", "/settings"]) {
    test(`T-HOME-07 Disconnect from ${from} lands on / without passing /login or /dashboard; the session is gone`, async ({ page, context }) => {
      await signInOwner(page);
      if (from !== "/dashboard") { await page.goto(from); await expect(page.getByTestId("toggle-pause")).toBeVisible(); }
      const urls = trail(page);
      await page.locator("#wallet").click(); await shot(page, `disconnect-1-menu${from.replace("/", "-")}`); await page.getByRole("button", { name: "Disconnect" }).click();
      await expect(page.getByTestId("landing-title")).toBeVisible(); await expect(page).toHaveURL(ROOT); await page.waitForTimeout(1500); await shot(page, `disconnect-2-landing-after${from.replace("/", "-")}`);
      await page.waitForTimeout(1500);
      await expect(page).toHaveURL(ROOT);
      expect(urls.filter((u) => u !== "/"), `navigations after Disconnect: ${urls.join(" ")}`).toEqual([]);
      expect((await context.cookies()).some((x) => x.name === "laci_session" && x.value)).toBe(false);
      await page.goto(from); await expect(page).toHaveURL(/\/login/); // a later visit to a private page still asks to sign in
    });
  }
  test("T-HOME-08 an expired session is not Disconnect: opening a private page sends the visitor to /login", async ({ page, context }) => {
    await signInOwner(page); await context.clearCookies(); // what an expired cookie looks like to the app
    await page.goto("/invoices"); await expect(page).toHaveURL(/\/login/); await expect(page.getByTestId("connect-btn")).toBeVisible();
  });
  for (const [w, h] of [[390, 844], [762, 900], [1440, 900]] as const) {
    test(`T-HOME-09 no horizontal overflow at ${w} px`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h }); await page.goto("/");
      await expect(page.getByTestId("landing-title")).toBeVisible(); await page.waitForTimeout(800);
      expect(await overflowing(page)).toEqual([]);
      await scrollThrough(page); await shot(page, `landing-${w}`, true); await shot(page, `landing-${w}-top`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    });
  }
});

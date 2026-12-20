// Edge screenshots (only with SHOTS_DIR): 1440 and 390 wide, written outside the repo. Not part of the pass/fail suite.
import { test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { signInOwner, seedWallet, OTHER_SECRET } from "./helpers";

const DIR = process.env.SHOTS_DIR!;
const SIZES = [{ w: 1440, h: 900 }, { w: 390, h: 844 }];
for (const s of SIZES) {
  test(`screenshots ${s.w}`, async ({ browser }) => {
    mkdirSync(DIR, { recursive: true });
    const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, reducedMotion: "no-preference" });
    const page = await ctx.newPage();
    const shot = async (name: string, wait = 2400) => { await page.waitForTimeout(wait); await page.screenshot({ path: `${DIR}/${name}-${s.w}.png`, fullPage: true }); };
    await page.goto("/login"); await shot("login", 600);
    await signInOwner(page); await shot("dashboard", 3200);
    await page.goto("/invoices"); await shot("invoices", 1500);
    const id = Number((await page.locator(".c-id").first().innerText().catch(() => "#0")).replace("#", ""));
    if (id) { await page.goto(`/invoices/${id}`); await shot("invoice-detail", 1500); await page.goto(`/pay/${id}`); await shot("pay", 1800); }
    await page.goto("/settings"); await shot("settings", 2000);
    const other = await browser.newContext({ viewport: { width: s.w, height: s.h } }); const p2 = await other.newPage();
    await seedWallet(p2, OTHER_SECRET);
    await p2.goto("/login"); await p2.getByTestId("connect-btn").click(); await p2.locator('[data-wallet="e2e"]').click(); await p2.getByRole("button", { name: "Sign", exact: true }).click();
    await p2.waitForURL(/register/); await p2.waitForTimeout(800); await p2.screenshot({ path: `${DIR}/register-${s.w}.png`, fullPage: true });
    await other.close(); await ctx.close();
  });
}

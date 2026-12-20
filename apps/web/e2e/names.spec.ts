// T-NAME-15: live name check on Register and in the Settings rename dialog, against the REAL backend + the REAL registry on testnet (read-only: nothing is deployed or signed).
// "Brew & Co." and "PT Mencari Cinta Sejati" are legacy claims the registry admin registered (docs/name-registry-2026-12-20.md).
import { test, expect } from "@playwright/test";
import { OTHER_SECRET, signIn, signInOwner } from "./helpers";

test.describe("T-NAME-15 name availability in the UI", () => {
  test("Register: a taken name shows 'Name already taken' and blocks the button (any case/spacing); a free name shows 'Available'", async ({ page }) => {
    test.skip(!process.env.REGISTRY_ID, "no registry configured");
    await signIn(page, OTHER_SECRET); await expect(page).toHaveURL(/\/register/);
    const status = page.getByTestId("name-status"); const btn = page.locator("#reg-btn");
    await page.locator("#bizname").fill("  BREW   & co. ");
    await expect(status).toHaveAttribute("data-state", "taken", { timeout: 15_000 }); await expect(status).toHaveText("Name already taken"); await expect(btn).toBeDisabled();
    await page.locator("#bizname").fill(`Free Warung ${Date.now()}`.slice(0, 40));
    await expect(status).toHaveAttribute("data-state", "available", { timeout: 15_000 }); await expect(status).toHaveText("Available"); await expect(btn).toBeEnabled();
    await page.locator("#bizname").fill("a");
    await expect(status).toHaveAttribute("data-state", "idle"); await expect(btn).toBeEnabled();
  });

  test("Settings rename: own name never conflicts; another shop's name is refused; button follows", async ({ page }) => {
    test.skip(!process.env.REGISTRY_ID, "no registry configured");
    await signInOwner(page); await page.goto("/settings");
    await page.getByTestId("edit-name").click();
    const status = page.getByTestId("name-status"); const go = page.getByTestId("name-continue"); const input = page.getByTestId("name-input");
    await expect(status).toHaveAttribute("data-state", "idle"); // untouched = the shop's own name
    const own = await input.inputValue();
    await input.fill(own.toUpperCase()); await expect(status).toHaveAttribute("data-state", "idle"); await expect(go).toBeEnabled();
    await input.fill("pt  mencari CINTA sejati");
    await expect(status).toHaveAttribute("data-state", "taken", { timeout: 15_000 }); await expect(go).toBeDisabled();
    await input.fill(`Free Kedai ${Date.now()}`.slice(0, 40));
    await expect(status).toHaveAttribute("data-state", "available", { timeout: 15_000 }); await expect(go).toBeEnabled();
  });
});

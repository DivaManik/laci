// T-RESTORE-05..09: after a reload the backend session is still valid, so an owner action must NOT ask "Connect a wallet" again (test wallet).
// Real Privy / Freighter restore is MANUAL: docs/web-privy-login-test.md section "Pulih setelah reload".
import { test, expect, type Page } from "@playwright/test";
import { OTHER_SECRET, signInOwner } from "./helpers";

const connectHeading = (page: Page) => page.getByRole("heading", { name: "Connect a wallet" });
async function reloadOnSettings(page: Page) {
  await signInOwner(page);
  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(page).toHaveURL(/\/settings/);
  await page.reload();                                   // new page load: the wallet object in memory is gone, the cookie is not
  await expect(page.getByTestId("toggle-pause")).toBeVisible();
}

test.describe.serial("T-RESTORE owner wallet comes back after a reload", () => {
  test("T-RESTORE-05 Pause autopilot goes straight to the review dialog", async ({ page }) => {
    await reloadOnSettings(page);
    expect(await page.evaluate(() => window.localStorage.getItem("laci_wallet_kind"))).toBe("e2e");
    await page.getByTestId("toggle-pause").click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: /(Pause|Resume) autopilot/ })).toBeVisible();
    await expect(connectHeading(page)).toHaveCount(0);
  });
  test("T-RESTORE-06 Save cash rules and Edit name also skip the connect dialog", async ({ page }) => {
    await reloadOnSettings(page);
    await page.locator('label[data-preset="conservative"]').click();
    await page.getByTestId("save-params").click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Save Conservative rules" })).toBeVisible();
    await expect(connectHeading(page)).toHaveCount(0);
    await page.getByRole("dialog").getByRole("button", { name: "Reject" }).click();
    await page.getByRole("dialog").locator(".modal-actions").getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
  test("T-RESTORE-07 restore fails (wallet has no key / unavailable) -> the connect dialog, no raw error", async ({ page }) => {
    await reloadOnSettings(page);
    await page.evaluate(() => window.localStorage.removeItem("laci_e2e_wallet_secret"));
    await page.getByTestId("toggle-pause").click();
    await expect(connectHeading(page)).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("heading", { name: /(Pause|Resume) autopilot/ })).toHaveCount(0);
  });
  test("T-RESTORE-08 the wallet now holds another account -> the connect dialog (then the existing 'not the owner wallet' check)", async ({ page }) => {
    await reloadOnSettings(page);
    await page.evaluate((s) => window.localStorage.setItem("laci_e2e_wallet_secret", s), OTHER_SECRET);
    await page.getByTestId("toggle-pause").click();
    await expect(connectHeading(page)).toBeVisible();
    await page.locator('[data-wallet="e2e"]').click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: /(Pause|Resume) autopilot/ })).toBeVisible();
    await page.getByTestId("tx-approve").click();
    await expect(page.getByRole("dialog").locator(".sign-err")).toContainText("This wallet is not the owner wallet you signed in with");
  });
  test("T-RESTORE-09 no saved wallet kind (older session) -> the connect dialog; Disconnect removes the marker", async ({ page }) => {
    await reloadOnSettings(page);
    await page.evaluate(() => window.localStorage.removeItem("laci_wallet_kind"));
    await page.getByTestId("toggle-pause").click();
    await expect(connectHeading(page)).toBeVisible();
    await page.getByRole("button", { name: "Close" }).first().click();
    await page.evaluate(() => window.localStorage.setItem("laci_wallet_kind", "e2e"));
    await page.locator("#wallet").click(); await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByTestId("landing-title")).toBeVisible(); // Disconnect -> the landing page
    expect(await page.evaluate(() => [window.localStorage.getItem("laci_wallet_kind"), window.localStorage.getItem("laci_wallet_name")])).toEqual([null, null]);
  });
});

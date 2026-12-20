// The signed-in shop screens against the REAL testnet treasury (read-only: no deploy, no payment, no signed owner transaction).
import { test, expect } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { Account, Contract, TransactionBuilder, rpc, scValToNative } from "@stellar/stellar-sdk";
import { TREASURY, f2, signInOwner } from "./helpers";

async function onChainBalances() {
  const server = new rpc.Server("https://soroban-testnet.stellar.org");
  const tx = new TransactionBuilder(new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0"), { fee: "100", networkPassphrase: "Test SDF Network ; September 2015" })
    .addOperation(new Contract(TREASURY).call("balances")).setTimeout(30).build();
  const sim: any = await server.simulateTransaction(tx);
  return scValToNative(sim.result.retval) as { op: bigint; vault_shares: bigint; vault_value: bigint; total: bigint };
}

test.describe.serial("shop", () => {
  test("T-WEB-01 dashboard numbers equal the on-chain balances()", async ({ page }) => {
    await signInOwner(page);
    await expect(page.getByTestId("bal-op")).toBeVisible();
    await page.waitForTimeout(2200); // count-up animation
    const chain = await onChainBalances();
    await expect(page.getByTestId("bal-op")).toHaveText(f2(chain.op.toString()));
    await expect(page.getByTestId("bal-vault")).toHaveText(f2(chain.vault_value.toString()));
    await expect(page.getByTestId("bal-total")).toHaveText(f2(chain.total.toString()));
    for (const t of ["next-action", "health", "chart", "activity-table"]) await expect(page.getByTestId(t)).toBeVisible();
    await expect(page.locator("main")).not.toContainText(/demo|sample|mockup|recorded by laci/i);
    await expect(page.locator(".dock")).toHaveCount(0);
  });

  let id = 0; let w = "";
  test("T-WEB-02 create an invoice from the UI; it is listed; the detail page opens; the pay page is public and its QR decodes to the pay-to address", async ({ page, browser }) => {
    await signInOwner(page);
    await page.goto("/invoices");
    await page.getByTestId("amount-input").fill("0"); await page.getByTestId("create-submit").click();
    await expect(page.getByTestId("create-error")).toHaveText("Enter an amount greater than 0.");
    await page.getByTestId("amount-input").fill("12.50"); await page.getByTestId("create-submit").click();
    await expect(page.getByTestId("create-error")).toHaveText("Add a short description so you can recognize this invoice.");
    await page.getByTestId("desc-input").fill("E2E coffee order"); await page.getByTestId("create-submit").click();
    const row = page.getByTestId("invoice-row").filter({ hasText: "E2E coffee order" });
    await expect(row).toBeVisible(); await expect(row).toContainText("12.50 USDC"); await expect(row).toContainText("Pending");
    id = Number((await row.locator(".c-id").innerText()).replace("#", "")); expect(id).toBeGreaterThanOrEqual(1001);
    await page.getByRole("tab", { name: /Paid/ }).click(); await expect(page.getByTestId("invoice-row")).toHaveCount(0);
    await page.getByRole("tab", { name: /Pending/ }).click(); await expect(row).toBeVisible();
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/invoices/${id}$`));
    await expect(page.getByRole("heading", { name: `Invoice #${id}` })).toBeVisible();
    await expect(page.getByText("Awaiting payment")).toBeVisible();
    await page.getByTestId("open-pay").click();
    await expect(page).toHaveURL(new RegExp(`/pay/${id}$`));
    // a visitor without a session sees the same page
    const anon = await browser.newContext(); const p2 = await anon.newPage();
    await p2.goto(`${process.env.WEB_URL ?? "http://localhost:3100"}/pay/${id}`);
    await expect(p2.getByTestId("amount")).toHaveText("Pay 12.50 USDC");
    w = (await p2.getByTestId("w-address").innerText()).trim(); expect(w).toMatch(/^W[A-Z2-7]{68}$/);
    await expect(p2.getByTestId("payee-name")).toBeVisible();
    await expect(p2.getByTestId("status-badge")).toHaveAttribute("data-status", "pending");
    await expect(p2.getByTestId("pay-demo")).toHaveCount(0);   // demo payer is OFF here, so no 🧪 button
    await expect(p2.getByTestId("w-qr")).toBeVisible();
    const src = await p2.getByTestId("w-qr").getAttribute("src");
    const png = PNG.sync.read(Buffer.from(src!.split(",")[1], "base64"));
    const px = new Uint8ClampedArray(png.data);
    for (let i = 0; i < px.length; i += 4) if (px[i + 3] < 128) { px[i] = px[i + 1] = px[i + 2] = 255; px[i + 3] = 255; } // transparent -> white for the decoder
    expect(jsQR(px, png.width, png.height)?.data).toBe(w);
    await anon.close();
  });

  test("T-WEB-07 /pay on a 375px phone: no sideways scroll, big pay button, address readable", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 667 } }); const page = await ctx.newPage();
    await page.goto(`/pay/${id}`);
    await expect(page.getByTestId("pay-wallet")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    const box = await page.getByTestId("pay-wallet").boundingBox(); expect(box!.height).toBeGreaterThanOrEqual(44); expect(box!.width).toBeGreaterThan(250);
    const wb = await page.getByTestId("w-address").boundingBox(); expect(wb!.x + wb!.width).toBeLessThanOrEqual(375.5);
    await ctx.close();
  });

  test("settings: presets change the five numbers per spec 7.10; Save stays off until something differs from on-chain", async ({ page }) => {
    await signInOwner(page);
    await page.goto("/settings");
    await expect(page.getByTestId("weekly-input")).toBeVisible();
    const nums = () => Promise.all(["target_op", "refill_below", "sweep_above", "min_action", "max_in_vault"].map((k) => page.getByTestId(`pv-${k}`).innerText()));
    await page.getByTestId("weekly-input").fill("500");
    await page.locator('label[data-preset="balanced"]').click();      expect(await nums()).toEqual(["500", "250", "750", "10", "No limit"]);
    await page.locator('label[data-preset="conservative"]').click();  expect(await nums()).toEqual(["1,000", "500", "1,500", "10", "No limit"]);
    await page.locator('label[data-preset="aggressive"]').click();    expect(await nums()).toEqual(["250", "125", "375", "10", "No limit"]);
    await page.getByTestId("weekly-input").fill("2000");              expect(await nums()).toEqual(["1,000", "500", "1,500", "40", "No limit"]); // min = max(10, 2% of W)
    await expect(page.getByTestId("save-params")).toBeEnabled();
    await page.locator('label[data-preset="custom"]').click();
    await page.getByTestId("cf-target_op").fill("100"); await page.getByTestId("cf-refill_below").fill("200");
    await expect(page.locator("#cf-err")).toContainText("must be under"); await expect(page.getByTestId("save-params")).toBeDisabled();
    await page.getByTestId("cf-refill_below").fill("50"); await page.getByTestId("cf-sweep_above").fill("300"); await page.getByTestId("cf-min_action").fill("5");
    await expect(page.locator("#cf-summary")).toContainText("Cash kept near 100. Above 300 goes to the vault, below 50 comes back.");
    await expect(page.getByTestId("save-params")).toBeEnabled();
  });

  test("settings: signing dialogs open for rules / pause / withdraw; Reject says nothing was sent; a failing build shows an error, never a success", async ({ page }) => {
    await signInOwner(page);
    await page.getByRole("link", { name: "Settings" }).first().click(); // in-app navigation keeps the wallet connected
    await expect(page).toHaveURL(/\/settings/);
    await page.locator('label[data-preset="conservative"]').click();
    await page.getByTestId("save-params").click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("heading", { name: "Save Conservative rules" })).toBeVisible();
    await dlg.getByRole("button", { name: "Reject" }).click();
    await expect(dlg).toContainText("Nothing was sent and no fee was charged.");
    await dlg.getByRole("button", { name: "Try again" }).click();
    await dlg.getByTestId("tx-approve").click();
    // the throwaway key is not the treasury owner (and not funded), so the backend cannot build the transaction: the dialog must say so
    await expect(dlg.locator(".sign-err")).toBeVisible({ timeout: 30_000 });
    await expect(dlg.locator(".modal-actions").getByRole("button", { name: "Close" })).toBeVisible();
    await dlg.locator(".modal-actions").getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".toast")).toHaveCount(0);
    await page.getByTestId("toggle-pause").click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: /(Pause|Resume) autopilot/ })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Reject" }).click(); await page.getByRole("dialog").locator(".modal-actions").getByRole("button", { name: "Close" }).click();
    // withdraw validation
    await page.getByTestId("withdraw-btn").click(); await expect(page.locator("#w-err")).toHaveText("Enter a destination address that starts with G.");
  });

  test("T-VAULT-06 settings: Withdraw from vault shows the vault value, opens the sign dialog (Reject sends nothing), and is off when the vault is empty", async ({ page }) => {
    await signInOwner(page);
    await page.getByRole("link", { name: "Settings" }).first().click();
    await expect(page).toHaveURL(/\/settings/);
    const chain = await onChainBalances();
    const btn = page.getByTestId("vault-withdraw");
    await expect(btn).toContainText("Withdraw from vault");
    await expect(page.getByTestId("vault-withdraw-value")).toHaveText(`${f2(chain.vault_value.toString())} USDC in vault`);
    if (chain.vault_shares <= 0n) { await expect(btn).toBeDisabled(); return; }
    await expect(btn).toBeEnabled();
    await btn.click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("heading", { name: "Withdraw from vault" })).toBeVisible();
    await expect(dlg).toContainText("vault_withdraw_all");
    await dlg.getByRole("button", { name: "Reject" }).click();
    await expect(dlg).toContainText("Nothing was sent and no fee was charged.");
    await dlg.getByRole("button", { name: "Try again" }).click();
    await dlg.getByTestId("tx-approve").click();
    // the throwaway test key is not the owner, so the transaction cannot be built: an error, never a success toast
    await expect(dlg.locator(".sign-err")).toBeVisible({ timeout: 30_000 });
    await dlg.locator(".modal-actions").getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".toast")).toHaveCount(0);
  });

  test("settings: Edit business name validates 2-50 characters before any signing", async ({ page }) => {
    await signInOwner(page);
    await page.getByRole("link", { name: "Settings" }).first().click();
    await expect(page).toHaveURL(/\/settings/);
    await page.getByTestId("edit-name").click();
    const dlg = page.getByRole("dialog");
    await dlg.getByTestId("name-input").fill("A"); await dlg.getByTestId("name-continue").click();
    await expect(dlg.locator("#tr-newerr")).toHaveText("Use at least 2 characters.");
    await dlg.getByTestId("name-input").fill("x".repeat(51)); await expect(dlg.locator("#tr-newerr")).toHaveText("Use 50 characters or fewer.");
    await dlg.getByRole("button", { name: "Cancel" }).click(); await expect(dlg).toHaveCount(0);
  });
});

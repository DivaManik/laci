// Web tests against the REAL testnet stack started by scripts/web-test.ts (no mocks; demo payer is the labelled 🧪 fallback).
// T-WEB-03 (wallet) and T-WEB-05 (refund) and the signing half of T-WEB-04 need a browser wallet -> MANUAL, see docs/web-tests.md.
import { test, expect, type Page } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { Address, Contract, TransactionBuilder, Account, rpc, scValToNative } from "@stellar/stellar-sdk";
import "dotenv/config";

const API = process.env.API_URL ?? "http://localhost:8787";
const KEY = process.env.MERCHANT_API_KEY!;
const TREASURY = process.env.TREASURY_ID!;
const f2 = (s: string) => { const v = BigInt(s); return `${v / 10_000_000n}.${((v % 10_000_000n) / 100_000n).toString().padStart(2, "0")}`; };

async function onChainBalances() {
  const server = new rpc.Server("https://soroban-testnet.stellar.org");
  const tx = new TransactionBuilder(new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0"), { fee: "100", networkPassphrase: "Test SDF Network ; September 2015" })
    .addOperation(new Contract(TREASURY).call("balances")).setTimeout(30).build();
  const sim: any = await server.simulateTransaction(tx);
  return scValToNative(sim.result.retval) as { op: bigint; vault_value: bigint; total: bigint };
}
async function ownerPage(page: Page, path: string) {
  await page.addInitScript((k) => window.localStorage.setItem("laci_api_key", k), KEY);
  await page.goto(path);
}
let invoiceId = 0; let payUrl = "";

test.describe.serial("web", () => {
  test("T-WEB-02 create invoice from UI -> QR decodes to /pay/:id and that page opens", async ({ page }) => {
    await ownerPage(page, "/invoices");
    await page.getByTestId("new-invoice").click();
    await page.getByTestId("amount-input").fill("300");
    await page.getByTestId("create-submit").click();
    const created = page.getByTestId("created"); await expect(created).toBeVisible();
    payUrl = (await page.getByTestId("pay-url").innerText()).trim();
    const w = (await page.getByTestId("w-address").innerText()).trim();
    expect(w).toMatch(/^W[A-Z2-7]{68}$/);
    const src = await page.getByTestId("qr").getAttribute("src");
    const png = PNG.sync.read(Buffer.from(src!.split(",")[1], "base64"));
    const code = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    expect(code?.data).toBe(payUrl);                       // QR content == pay URL
    invoiceId = Number(payUrl.split("/").pop());
    expect(invoiceId).toBeGreaterThanOrEqual(1001);
    await page.goto(payUrl.replace(/^https?:\/\/[^/]+/, ""));  // QR target opens the public page
    await expect(page.getByTestId("amount")).toContainText("300.00");
    await expect(page.getByTestId("w-address")).toHaveText(w);
  });

  test("T-WEB-03d (🧪 demo-payer variant of T-WEB-03; wallet variant is MANUAL) status flips to Lunas without refresh", async ({ page }) => {
    await page.goto(`/pay/${invoiceId}`);
    await expect(page.getByTestId("status-badge")).toHaveAttribute("data-status", "pending");
    await expect(page.getByTestId("pay-demo")).toContainText("🧪");           // labelled
    await expect(page.getByTestId("mock-label")).toContainText("🧪");         // footer discloses the fallback
    await page.getByTestId("pay-demo").click();
    await expect(page.getByTestId("pay-state")).toContainText("Terkirim", { timeout: 45_000 });
    await expect(page.getByTestId("paid-banner")).toBeVisible({ timeout: 60_000 }); // no page.reload(): live polling
    await expect(page.getByTestId("status-badge")).toHaveAttribute("data-status", "paid");
  });

  test("T-WEB-01 dashboard numbers equal on-chain balances()", async ({ page }) => {
    await ownerPage(page, "/");
    await expect(page.getByTestId("bal-op")).toBeVisible();
    await page.waitForTimeout(500);
    const chain = await onChainBalances();
    await expect(page.getByTestId("bal-op")).toHaveText(f2(chain.op.toString()));
    await expect(page.getByTestId("bal-vault")).toHaveText(f2(chain.vault_value.toString()));
    await expect(page.getByTestId("bal-total")).toHaveText(f2(chain.total.toString()));
    await expect(page.getByTestId("footer")).toContainText("TESTNET ONLY");
    await expect(page.getByTestId("footer")).toContainText("Mock/fallback");
    expect(chain.op).toBe(3000000000n);                     // 300 USDC paid into W(treasury, id)
  });

  test("T-WEB-06 every activity tx link points to a real stellar.expert tx", async ({ page, request }) => {
    await ownerPage(page, "/");
    await expect(page.getByTestId("activity-row").first()).toBeVisible();
    const hrefs = await page.getByTestId("tx-link").evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).href));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const h of hrefs) {
      const m = /^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/([0-9a-f]{64})$/.exec(h);
      expect(m, h).not.toBeNull();
      const r = await request.get(`https://horizon-testnet.stellar.org/transactions/${m![1]}`);   // the tx the link names exists on testnet
      expect(r.status(), h).toBe(200);
    }
  });

  test("T-WEB-04 changing preset changes the 5 numbers per spec 7.10 (signing half = MANUAL)", async ({ page }) => {
    await ownerPage(page, "/settings");
    await page.getByTestId("weekly-input").fill("500");
    const nums = async () => Promise.all(["target_op", "refill_below", "sweep_above", "min_action", "max_in_vault"].map((k) => page.getByTestId(`pv-${k}`).innerText()));
    await page.getByTestId("preset-balanced").check();       expect(await nums()).toEqual(["500.00", "250.00", "750.00", "10.00", "0"]);
    await page.getByTestId("preset-conservative").check();   expect(await nums()).toEqual(["1000.00", "500.00", "1500.00", "10.00", "0"]);
    await page.getByTestId("preset-aggressive").check();     expect(await nums()).toEqual(["250.00", "125.00", "375.00", "10.00", "0"]);
    await page.getByTestId("weekly-input").fill("2000");
    expect(await nums()).toEqual(["1000.00", "500.00", "1500.00", "40.00", "0"]); // min_action = max(10, 2% W) = 40
    // on-chain config shown next to it is the real one (balanced W=500 deployed by the runner)
    await expect(page.getByTestId("onchain-params")).toContainText("target 500.00");
  });
});

test.describe("T-WEB-07 mobile 375px /pay", () => {
  test.use({ viewport: { width: 375, height: 667 } });
  test("usable: no horizontal scroll, big tap targets, address readable", async ({ page }) => {
    const inv = await (await fetch(`${API}/invoices`, { method: "POST", headers: { "x-api-key": KEY, "content-type": "application/json" }, body: JSON.stringify({ amount: "42.5", description: "mobile test" }) })).json();
    await page.goto(`/pay/${inv.id}`);
    await expect(page.getByTestId("pay-wallet")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    const box = await page.getByTestId("pay-wallet").boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44); expect(box!.width).toBeGreaterThan(250);
    await expect(page.getByTestId("w-address")).toBeVisible();
    const wb = await page.getByTestId("w-address").boundingBox(); expect(wb!.x + wb!.width).toBeLessThanOrEqual(375);
    await page.screenshot({ path: "data/pay-375.png", fullPage: true });
  });
});

// Per-page feature tests (no wallet). Run by scripts/web-test.ts AFTER web.spec.ts (file name sorts last: it adds invoices/payments, so it must not
// run before the balance assertions in web.spec.ts). Real testnet; payments come from the 🧪 demo payer key (not a wallet).
// Wallet-signed actions (pay with wallet, refund, withdraw, set_params, pause) are NOT covered here: see docs/feature-test-report.md "Perlu dites pemilik".
import { test, expect, type Page } from "@playwright/test";
import { Address, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import "dotenv/config";

const API = process.env.API_URL ?? "http://localhost:8787";
const KEY = process.env.MERCHANT_API_KEY!;
const USDC = process.env.USDC_SAC!;
const U = 10_000_000n;
const server = new rpc.Server("https://soroban-testnet.stellar.org");
const payer = Keypair.fromSecret(process.env.DEMO_PAYER_SECRET!);

/** Plain SAC transfer demo-payer -> W-address (or any address). Used for partial / over / double payments. */
async function payOnChain(to: string, amount: bigint): Promise<string> {
  const acct = await server.getAccount(payer.publicKey());
  const tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: "Test SDF Network ; September 2015" })
    .addOperation(new Contract(USDC).call("transfer", new Address(payer.publicKey()).toScVal(), Address.fromString(to).toScVal(), nativeToScVal(amount, { type: "i128" }))).setTimeout(120).build();
  const prepared = await server.prepareTransaction(tx); prepared.sign(payer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error("send error");
  for (let i = 0; i < 60; i++) { const r = await server.getTransaction(sent.hash); if (r.status === "SUCCESS") return sent.hash; if (r.status === "FAILED") throw new Error("tx failed " + sent.hash); await new Promise((r) => setTimeout(r, 1500)); }
  throw new Error("timeout");
}
const H = { "x-api-key": KEY };
async function mk(request: any, amount: string, description: string, due_hours?: number) {
  const r = await request.post(`${API}/invoices`, { headers: H, data: { amount, description, due_hours } });
  expect(r.ok()).toBeTruthy();
  return (await r.json()) as { id: number; w_address: string };
}
async function ownerPage(page: Page, path: string) {
  await page.addInitScript((k) => window.localStorage.setItem("laci_api_key", k), KEY);
  await page.goto(path);
}
const badge = (page: Page) => page.getByTestId("status-badge");

test.describe("feature tests (per page, no wallet)", () => {
  test("F-UI-01 Dashboard: balances, next action, keeper health, recent activity", async ({ page }) => {
    await ownerPage(page, "/");
    for (const id of ["bal-op", "bal-vault", "bal-total", "next-action", "health", "chart"]) await expect(page.getByTestId(id)).toBeVisible();
    await expect(page.getByTestId("health")).toContainText("Keeper:");
    await expect(page.getByTestId("activity-table")).toBeVisible();
    await expect(page.getByTestId("activity-row").first()).toBeVisible();
    await expect(page.getByTestId("footer")).toContainText("TESTNET ONLY");
  });

  test("F-UI-02 Invoices: create (with description) -> listed -> detail page", async ({ page }) => {
    await ownerPage(page, "/invoices");
    await page.getByTestId("new-invoice").click();
    await page.getByTestId("amount-input").fill("12.5");
    await page.getByPlaceholder("Deskripsi (opsional)").fill("F-UI-02 kopi susu");
    await page.getByTestId("create-submit").click();
    await expect(page.getByTestId("created")).toBeVisible();
    const id = Number((await page.getByTestId("pay-url").innerText()).trim().split("/").pop());
    await page.goto("/invoices");
    const row = page.getByTestId("invoice-row").filter({ hasText: "F-UI-02 kopi susu" });
    await expect(row).toBeVisible(); await expect(row).toContainText("12.5");
    await row.getByRole("link", { name: String(id) }).click();
    await expect(page.getByRole("heading", { name: `Invoice #${id}` })).toBeVisible();
    await expect(page.getByText("F-UI-02 kopi susu")).toBeVisible();
    await expect(page.getByTestId("w-address")).toHaveText(/^W[A-Z2-7]{68}$/);
    await expect(page.getByText("Belum ada pembayaran.")).toBeVisible();
    await expect(badge(page)).toHaveAttribute("data-status", "pending");
  });

  test("F-UI-02b Invoices: invalid amount is rejected with a message (no invoice created)", async ({ page }) => {
    await ownerPage(page, "/invoices");
    await expect(page.getByTestId("invoice-table")).toBeVisible();
    const before = await page.getByTestId("invoice-row").count();
    await page.getByTestId("new-invoice").click();
    await page.getByTestId("amount-input").fill("abc");
    await page.getByTestId("create-submit").click();
    await expect(page.getByTestId("create-error")).toBeVisible();
    await page.getByTestId("amount-input").fill("-5");
    await page.getByTestId("create-submit").click();
    await expect(page.getByTestId("create-error")).toBeVisible();
    await expect(page.getByTestId("created")).toHaveCount(0);
    expect(await page.getByTestId("invoice-row").count()).toBe(before);
  });

  test("F-UI-03 /pay/<id>: amount, W-address, QR, demo button 🧪, wallet button; unknown id -> not found", async ({ page, request }) => {
    const inv = await mk(request, "7", "F-UI-03");
    await page.goto(`/pay/${inv.id}`);
    await expect(page.getByTestId("amount")).toContainText("7.00");
    await expect(page.getByTestId("w-address")).toHaveText(inv.w_address);
    await expect(page.getByTestId("w-qr")).toBeVisible();
    await expect(page.getByTestId("pay-wallet")).toContainText("Bayar 7.00 USDC dengan dompet");
    await expect(page.getByTestId("pay-demo")).toContainText("🧪");
    await expect(badge(page)).toHaveAttribute("data-status", "pending");
    await page.goto("/pay/99999");
    await expect(page.getByTestId("not-found")).toBeVisible();
    await page.goto("/pay/abc");
    await expect(page.getByTestId("not-found")).toBeVisible();
  });

  test("F-UI-04 Settings: preset preview, custom fields, paused state, withdraw form", async ({ page }) => {
    await ownerPage(page, "/settings");
    await expect(page.getByTestId("preview")).toBeVisible();
    await expect(page.getByTestId("paused-state")).toHaveText("Aktif");
    await expect(page.getByTestId("onchain-params")).toContainText("target");
    await page.getByTestId("preset-custom").check();
    await expect(page.getByText("max_in_vault", { exact: true })).toBeVisible();      // the 5 custom inputs are shown
    await page.getByTestId("preset-balanced").check();
    await page.getByTestId("weekly-input").fill("abc");
    await expect(page.getByText("Pengeluaran mingguan tidak valid")).toBeVisible();
    await page.getByTestId("weekly-input").fill("500");
    await expect(page.getByTestId("withdraw-to")).toBeVisible(); await expect(page.getByTestId("withdraw-amount")).toBeVisible();
    for (const t of ["save-params", "toggle-pause", "withdraw-btn"]) await expect(page.getByTestId(t)).toBeVisible();
  });

  test("F-UI-05 API key gate: empty/wrong key rejected with a clear message and NOT stored; correct key stored and works", async ({ page }) => {
    await page.goto("/"); await page.evaluate(() => localStorage.clear()); await page.goto("/");
    await expect(page.getByTestId("apikey-gate")).toBeVisible();
    await expect(page.getByTestId("bal-op")).toHaveCount(0);
    await page.getByTestId("apikey-save").click();                                   // empty
    await expect(page.getByTestId("apikey-error")).toContainText("kosong");
    await page.getByTestId("apikey-input").fill("wrong-key-123");                    // wrong
    await page.getByTestId("apikey-save").click();
    await expect(page.getByTestId("apikey-error")).toContainText("salah");
    expect(await page.evaluate(() => localStorage.getItem("laci_api_key"))).toBeNull();   // wrong key is not saved
    await expect(page.getByTestId("apikey-gate")).toBeVisible(); await expect(page.getByTestId("bal-op")).toHaveCount(0);
    await page.getByTestId("apikey-input").fill(KEY);                                // correct
    await page.getByTestId("apikey-save").click();
    await expect(page.getByTestId("bal-op")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("laci_api_key"))).toBe(KEY);
    await page.goto("/invoices");
    await expect(page.getByTestId("invoice-table")).toBeVisible();
  });

  test("F-UI-05b stale stored key (rotated) -> removed and the gate explains why; unreachable backend -> distinct message", async ({ page }) => {
    await page.goto("/"); await page.evaluate(() => localStorage.setItem("laci_api_key", "stale-key-999")); await page.goto("/invoices");
    await expect(page.getByTestId("apikey-error")).toContainText("tidak valid");
    expect(await page.evaluate(() => localStorage.getItem("laci_api_key"))).toBeNull();
    await expect(page.getByTestId("invoice-row")).toHaveCount(0);
    await page.route("**/auth/check", (r) => r.abort());
    await page.getByTestId("apikey-input").fill(KEY); await page.getByTestId("apikey-save").click();
    await expect(page.getByTestId("apikey-error")).toContainText("tidak dapat dihubungi");
    expect(await page.evaluate(() => localStorage.getItem("laci_api_key"))).toBeNull();
  });

  test("F-UI-06 partial payment: partial -> remaining shown -> paid after the rest", async ({ page, request }) => {
    const inv = await mk(request, "100", "F-UI-06 partial");
    await payOnChain(inv.w_address, 40n * U);
    await page.goto(`/pay/${inv.id}`);
    await expect(badge(page)).toHaveAttribute("data-status", "partial", { timeout: 60_000 });
    await expect(page.getByTestId("pay-wallet")).toContainText("Bayar 60.00 USDC");
    await expect(page.getByText("Sudah dibayar 40.00 USDC")).toBeVisible();
    await page.getByTestId("pay-demo").click();                 // 🧪 demo payer pays the remaining 60
    await expect(page.getByTestId("paid-banner")).toBeVisible({ timeout: 90_000 });
    await expect(badge(page)).toHaveAttribute("data-status", "paid");
  });

  test("F-UI-07 overpayment: overpaid + refund proposed with the difference (signing = MANUAL)", async ({ page, request }) => {
    const inv = await mk(request, "50", "F-UI-07 over");
    await payOnChain(inv.w_address, 60n * U);
    await ownerPage(page, `/invoices/${inv.id}`);
    await expect(badge(page)).toHaveAttribute("data-status", "overpaid", { timeout: 60_000 });
    await expect(page.getByTestId("refund-card")).toContainText("10.00 USDC");
    await expect(page.getByTestId("refund-status")).toHaveText("proposed");
    await expect(page.getByTestId("refund-btn")).toContainText("tanda tangan dompet owner");
    const d = await (await request.get(`${API}/invoices/${inv.id}`, { headers: H })).json();
    expect(d.refund.to_addr).toBe(payer.publicKey()); expect(d.refund.amount).toBe(String(10n * U));
  });

  test("F-UI-08 double payment of a paid invoice: second payment becomes an over-payment with a refund of the full duplicate; demo-pay refuses (409)", async ({ page, request }) => {
    const inv = await mk(request, "20", "F-UI-08 double");
    await payOnChain(inv.w_address, 20n * U);
    await page.goto(`/pay/${inv.id}`);
    await expect(badge(page)).toHaveAttribute("data-status", "paid", { timeout: 60_000 });
    const r = await request.post(`${API}/demo/pay/${inv.id}`, { data: {} });
    expect(r.status()).toBe(409);
    await payOnChain(inv.w_address, 20n * U);                   // the duplicate
    await ownerPage(page, `/invoices/${inv.id}`);
    await expect(badge(page)).toHaveAttribute("data-status", "overpaid", { timeout: 60_000 });
    await expect(page.getByTestId("refund-card")).toContainText("20.00 USDC");
    await expect(page.getByTestId("payments-table").locator("tbody tr")).toHaveCount(2);
  });

  test("F-UI-09 expired invoice: unpaid after due -> Kedaluwarsa on pay page and detail", async ({ page, request }) => {
    test.setTimeout(240_000);
    const inv = await mk(request, "15", "F-UI-09 expired", 1 / 60);  // due in 1 minute
    await page.goto(`/pay/${inv.id}`);
    await expect(badge(page)).toHaveAttribute("data-status", "pending");
    await expect(badge(page)).toHaveAttribute("data-status", "expired", { timeout: 200_000 });
    await expect(page.getByTestId("closed-banner")).toContainText("kedaluwarsa");
    await expect(page.getByTestId("pay-wallet")).toHaveCount(0);
    await ownerPage(page, `/invoices/${inv.id}`);
    await expect(badge(page)).toHaveAttribute("data-status", "expired");
  });

  test("F-UI-10 activity: payments and keeper decisions appear with explorer links and reasons", async ({ page }) => {
    await ownerPage(page, "/");
    await expect(page.getByTestId("activity-row").first()).toBeVisible();
    const txt = await page.getByTestId("activity-table").innerText();
    expect(txt.toLowerCase()).toMatch(/pembayaran|payment|masuk/);
    expect(await page.getByTestId("tx-link").count()).toBeGreaterThan(0);
  });
});

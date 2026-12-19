// Read-only UI check (no wallet) of the invoice used by scripts/live-refund-test.ts, against the developer's running web (default :3000).
// Usage: tsx scripts/live-refund-ui.ts <invoiceId> <refundTxHash>
import "dotenv/config";
import { chromium } from "@playwright/test";
const [id, tx] = process.argv.slice(2); const WEB = process.env.LIVE_WEB ?? "http://localhost:3000";
const b = await chromium.launch(); const page = await b.newPage();
await page.addInitScript((k) => localStorage.setItem("laci_api_key", k), process.env.MERCHANT_API_KEY!);
await page.goto(`${WEB}/invoices/${id}`);
const out: [boolean, string][] = []; const chk = (ok: boolean, n: string) => { out.push([ok, n]); console.log(`${ok ? "PASS" : "FAIL"} ${n}`); };
await page.getByTestId("refund-card").waitFor({ timeout: 30_000 });
const card = await page.getByTestId("refund-card").innerText();
chk(/0\.50 USDC/.test(card), `refund card shows 0.50 USDC: "${card.replace(/\s+/g, " ").slice(0, 110)}"`);
chk((await page.getByTestId("refund-status").innerText()).trim() === "done", `refund status = "${(await page.getByTestId("refund-status").innerText()).trim()}"`);
const href = await page.getByTestId("refund-card").locator("a").first().getAttribute("href");
chk(href === `https://stellar.expert/explorer/testnet/tx/${tx}`, "refund card tx link = stellar.expert/…/<refund tx>");
chk(await page.getByTestId("refund-btn").count() === 0, "no 'Refund (tanda tangan dompet owner)' button anymore (nothing left to sign)");
chk(await page.getByTestId("status-badge").first().getAttribute("data-status") === "paid", "invoice badge = paid");
chk(await page.getByTestId("payments-table").locator("tbody tr").count() === 1, "payments table: 1 payment (4.50)");
const h = await fetch(`https://horizon-testnet.stellar.org/transactions/${tx}`); chk(h.status === 200 && (await h.json() as any).successful === true, "refund tx exists on Horizon and is successful");
await page.screenshot({ path: `data/live-refund-invoice-${id}.png`, fullPage: true });
await b.close();
process.exit(out.every((o) => o[0]) ? 0 : 1);

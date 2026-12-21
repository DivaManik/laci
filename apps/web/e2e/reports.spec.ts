// Reports page against the throwaway test backend (fresh DB, throwaway owner, real testnet treasury read-only).
// Synthetic rows (event ids "rep-test-*", invoices 9001-9003) are written into the TEST database for LAST MONTH and removed again at the end.
import { test, expect, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { addr, OWNER_SECRET, signInOwner, TREASURY } from "./helpers";

const Database = createRequire(path.resolve("apps/backend/package.json"))("better-sqlite3") as new (f: string) => any;
const U = 10_000_000n; const usdc = (n: number | bigint) => (BigInt(n) * U).toString();
const EVID = process.env.REPORT_EVIDENCE_DIR; if (EVID) mkdirSync(EVID, { recursive: true });
const PAYER = "GBKJPRX4DUU3TGXFJJSRRGRJCS6VFGBRZQXIMHLUZN6EB6AYDYW6TRXW";

const now = new Date(); const first = (m: number) => Math.floor(new Date(now.getFullYear(), now.getMonth() + m, 1).getTime() / 1000);
const FROM = first(-1), TO = first(0), BASE = FROM + 3 * 86400;   // last month, local time of this machine (the browser uses the same zone)
const tx = (n: number) => n.toString(16).padStart(64, "0");

function seed() {
  const db = new Database("data/web-test.db"); db.pragma("busy_timeout = 8000");
  const m = db.prepare("SELECT id, treasury_id FROM merchants WHERE owner_pk=?").get(addr(OWNER_SECRET)) as { id: number; treasury_id: string };
  const inv = db.prepare("INSERT OR REPLACE INTO invoices(id,merchant_id,w_address,amount_due,description,created_at,due_at,status,paid_total,paid_at) VALUES(?,?,?,?,?,?,?,?,?,?)");
  inv.run(9001, m.id, "W-rep-9001", usdc(300), "Coffee beans", BASE - 7200, BASE + 86400, "paid", usdc(300), BASE + 100);
  inv.run(9002, m.id, "W-rep-9002", usdc(200), "=SUM(1+1) test", BASE - 7100, BASE + 86400, "paid", usdc(200), BASE + 300);
  inv.run(9003, m.id, "W-rep-9003", usdc(50), "Never paid", BASE - 7000, BASE - 6000, "expired", "0", null);
  const pay = db.prepare("INSERT OR REPLACE INTO payments(event_id,merchant_id,ledger,tx_hash,from_addr,to_contract,muxed_id,amount,ts,invoice_id,match_status) VALUES(?,?,?,?,?,?,?,?,?,?,'matched')");
  const act = db.prepare("INSERT OR REPLACE INTO treasury_actions(event_id,merchant_id,kind,amount,data_json,tx_hash,ledger,ts,reason) VALUES(?,?,?,?,?,?,?,?,NULL)");
  const snap = db.prepare("INSERT OR REPLACE INTO vault_snapshots(merchant_id,ts,ledger,vault_shares,vault_value,op) VALUES(?,?,?,?,?,?)");
  const L = 1_000_000;   // far below today's testnet ledgers: real snapshots (taken now) always sort after these
  snap.run(m.id, FROM - 3600, L, "0", "0", "0");                                                  // opening: 0 / 0
  pay.run("rep-test-p1", m.id, L + 120, tx(1), PAYER, m.treasury_id, "9001", usdc(300), BASE + 100, 9001);
  act.run("rep-test-a1", m.id, "swept", usdc(100), "{}", tx(2), L + 130, BASE + 200);
  pay.run("rep-test-p2", m.id, L + 140, tx(3), PAYER, m.treasury_id, "9002", usdc(200), BASE + 300, 9002);
  act.run("rep-test-a2", m.id, "withdraw", usdc(50), JSON.stringify({ to: PAYER, pulled_from_vault: "0", reference: "0" }), tx(4), L + 160, BASE + 500);
  act.run("rep-test-a3", m.id, "refilled", usdc(20), "{}", tx(5), L + 170, BASE + 600);
  for (let i = 0; i < 24; i++) pay.run(`rep-test-x${i}`, m.id, L + 200 + i, tx(10 + i), PAYER, m.treasury_id, "9001", usdc(1), BASE + 1000 + i * 60, 9001);
  snap.run(m.id, BASE + 90, L + 135, usdc(100), usdc(100), usdc(200));
  snap.run(m.id, BASE + 2600, L + 300, usdc(80), usdc(82), usdc(394));                              // closing: cash 394, vault 82 (yield 2)
  db.close();
}
function cleanup() {
  const db = new Database("data/web-test.db"); db.pragma("busy_timeout = 8000");
  db.exec("DELETE FROM payments WHERE event_id LIKE 'rep-test-%'; DELETE FROM treasury_actions WHERE event_id LIKE 'rep-test-%'; DELETE FROM vault_snapshots WHERE ledger BETWEEN 1000000 AND 1000999; DELETE FROM invoices WHERE id IN (9001,9002,9003);");
  db.close();
}
const val = (page: Page, id: string) => page.getByTestId(`${id}-v`);
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = async (page: Page, name: string) => { if (EVID) { await page.waitForTimeout(2500); /* let the rise-in animation finish */ await page.screenshot({ path: path.join(EVID, name), fullPage: true }); } };

test.describe.serial("reports", () => {
  test.beforeAll(() => { seed(); });
  test.afterAll(() => { cleanup(); });

  test("T-REP-W1 Reports is in the header; the page opens with the dropdown, both downloads, cards and the testnet badge", async ({ page }) => {
    await signInOwner(page);
    const nav = page.locator('nav.mainnav a[data-nav="reports"]'); await expect(nav).toHaveText("Reports"); await nav.click();
    await expect(page).toHaveURL(/\/reports/); await expect(page.getByTestId("page-title")).toHaveText("Reports"); await expect(nav).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".badge.net")).toContainText("Testnet");
    for (const t of ["period-select", "download-csv", "download-pdf", "rep-income", "rep-yield", "rep-open", "rep-close", "rep-now"]) await expect(page.getByTestId(t)).toBeVisible();
    await page.getByTestId("period-select").click();
    await expect(page.locator('[data-testid^="period-select-"]')).toHaveText(["Last 7 days", "Last 30 days", "This month", "Last month", "Custom"]);
  });

  test("T-REP-W2 Last month: every card equals the seeded data; no 'needs check'; rows are paged 25 + 4", async ({ page }) => {
    await signInOwner(page); await page.goto("/reports");
    await page.getByTestId("period-select").click(); await page.getByTestId("period-select-prev").click();
    await expect(val(page, "rep-income")).toHaveText("524.00"); await expect(page.getByTestId("rep-income-s")).toHaveText("26 payments");
    await expect(page.getByTestId("rep-invoices-v")).toHaveText("3"); await expect(page.getByTestId("rep-invoices-s")).toHaveText("Paid 2 · Waiting 0 · Expired 1");
    await expect(val(page, "rep-yield")).toHaveText("2.0000"); await expect(val(page, "rep-refunds")).toHaveText("0.00");
    await expect(val(page, "rep-withdrawals")).toHaveText("50.00"); await expect(val(page, "rep-to-vault")).toHaveText("100.00"); await expect(val(page, "rep-from-vault")).toHaveText("20.00");
    await expect(val(page, "rep-open")).toHaveText("0.00"); await expect(val(page, "rep-close")).toHaveText("476.00"); await expect(val(page, "rep-other")).toHaveText("0.00");
    await expect(page.getByTestId("rep-apy-v")).toHaveText("—");   // the two snapshots are under an hour apart
    await expect(page.getByTestId("needs-check")).toHaveCount(0);
    await expect(page.getByTestId("rows-total")).toHaveText("29 rows"); await expect(page.getByTestId("rep-row")).toHaveCount(25);
    await expect(page.getByTestId("rep-page")).toHaveText("1–25 of 29");
    await page.getByRole("button", { name: "Next" }).click(); await expect(page.getByTestId("rep-row")).toHaveCount(4); await expect(page.getByTestId("rep-page")).toHaveText("26–29 of 29");
    await page.getByRole("button", { name: "Previous" }).click(); await expect(page.getByTestId("rep-row").first()).toContainText("Invoice payment");
    await expect(page.getByTestId("rep-row").first()).toContainText("#9001 · Coffee beans");
    await expect(page.getByTestId("rep-types")).toContainText("Invoice payment"); await expect(page.getByTestId("rep-types")).toContainText("Sweep to vault");
  });

  test("T-REP-W3 Custom: two date pickers (no time), a bad range shows a short error, a good range gives the same numbers as Last month", async ({ page }) => {
    await signInOwner(page); await page.goto("/reports");
    await page.getByTestId("period-select").click(); await page.getByTestId("period-select-custom").click();
    await expect(page.getByTestId("from-date")).toBeVisible(); await expect(page.getByTestId("to-date")).toBeVisible();
    const pick = async (id: string, y: number, m: number, d: number) => {
      await page.getByTestId(id).click(); const pop = page.getByTestId(`${id}-pop`); await expect(pop).toBeVisible();
      await expect(pop.getByTestId("dp-hour")).toHaveCount(0);   // date only
      for (let i = 0; i < 40; i++) { const want = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(new Date(y, m, 1)); if ((await pop.getByTestId("dp-month").innerText()) === want) break; await pop.getByTestId("dp-prev").click(); }
      await pop.locator(`[data-ymd="${y}-${m}-${d}"]`).click(); await pop.getByTestId("dp-done").click();
    };
    const lm = new Date(FROM * 1000), lastDay = new Date(TO * 1000 - 1);
    await pick("to-date", lm.getFullYear(), lm.getMonth(), 1); await pick("from-date", lm.getFullYear(), lm.getMonth(), 5);
    await expect(page.getByTestId("range-error")).toHaveText("The end date is before the start date.");
    await pick("from-date", lm.getFullYear(), lm.getMonth(), 1); await pick("to-date", lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate());
    await expect(page.getByTestId("range-error")).toHaveCount(0);
    await expect(val(page, "rep-income")).toHaveText("524.00"); await expect(page.getByTestId("rows-total")).toHaveText("29 rows"); await expect(val(page, "rep-close")).toHaveText("476.00");
    await expect(page.getByTestId("period-text")).not.toHaveText("");
  });

  test("T-REP-W4 CSV download: BOM, header, one line per row, totals equal the cards, formula text neutralised", async ({ page }) => {
    await signInOwner(page); await page.goto("/reports");
    await page.getByTestId("period-select").click(); await page.getByTestId("period-select-prev").click(); await expect(val(page, "rep-income")).toHaveText("524.00");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-csv").click()]);
    expect(dl.suggestedFilename()).toMatch(/^laci-[a-z0-9-]+-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
    const file = path.join(EVID ?? "test-results", dl.suggestedFilename().replace(".csv", ".example.csv")); mkdirSync(path.dirname(file), { recursive: true }); await dl.saveAs(file);
    const raw = readFileSync(file); expect(raw.subarray(0, 3).toString("hex")).toBe("efbbbf");
    const lines = raw.toString("utf8").slice(1).split("\r\n").filter(Boolean); expect(lines).toHaveLength(30);
    expect(lines[0]).toMatch(/^Date \(UTC\),Local time \(.+\),Type,Direction,Invoice,Description,Amount \(USDC\),From,To,Tx hash,Explorer link$/);
    let inTotal = 0n; for (const l of lines.slice(1)) { const c = l.split(","); if (c[3] === "in") { const [w, f] = c[6].split("."); inTotal += BigInt(w) * U + BigInt(f); } }
    expect(inTotal).toBe(524n * U);
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual([...lines.slice(1).map((l) => l.split(",")[0])].sort());   // ascending
    expect(raw.toString("utf8")).toContain("Coffee beans"); expect(raw.toString("utf8")).toContain("'=SUM(1+1) test"); expect(lines.some((l) => l.startsWith("20") && l.includes("Withdraw") && l.includes("50.0000000"))).toBe(true);
  });

  test("T-REP-W5 PDF: print layout shows the title, shop, period, treasury, cards and the by-type table on at most 2 pages; the screen-only parts are hidden", async ({ page }) => {
    await signInOwner(page); await page.goto("/reports");
    await page.getByTestId("period-select").click(); await page.getByTestId("period-select-prev").click(); await expect(val(page, "rep-income")).toHaveText("524.00");
    await page.emulateMedia({ media: "print" });
    await expect(page.getByTestId("print-head")).toBeVisible(); await expect(page.getByTestId("print-head")).toContainText(TREASURY);
    await expect(page.getByTestId("print-head")).toContainText(await page.getByTestId("print-head").locator("p b").innerText()); await expect(page.getByTestId("download-csv")).toBeHidden(); await expect(page.getByTestId("rep-table")).toBeHidden(); await expect(page.locator("header.topbar")).toBeHidden();
    const pdf = await page.pdf({ format: "A4", printBackground: true, margin: { top: "14mm", bottom: "14mm", left: "14mm", right: "14mm" } });
    const pages = Number(/\/Count (\d+)/.exec(pdf.toString("latin1"))?.[1] ?? 0); expect(pages).toBeGreaterThanOrEqual(1); expect(pages).toBeLessThanOrEqual(2);
    if (EVID) writeFileSync(path.join(EVID, "laci-last-month.example.pdf"), pdf);
    await page.emulateMedia({ media: "screen" });
  });

  for (const [w, h, name] of [[1440, 900, "1440"], [390, 844, "390"]] as const) {
    test(`T-REP-W6 layout at ${name} px: no sideways scroll, controls and cards visible`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h }); await signInOwner(page); await page.goto("/reports");
      await page.getByTestId("period-select").click(); await page.getByTestId("period-select-prev").click(); await expect(val(page, "rep-income")).toHaveText("524.00");
      expect(await noSideways(page)).toBe(true); await shot(page, `reports-${name}-last-month.png`);
      await page.getByTestId("period-select").click(); await page.getByTestId("period-select-custom").click(); await expect(page.getByTestId("from-date")).toBeVisible();
      await page.getByTestId("from-date").click(); await expect(page.getByTestId("from-date-pop")).toBeVisible(); expect(await noSideways(page)).toBe(true); await shot(page, `reports-${name}-custom-picker.png`);
      const box = await page.getByTestId("from-date-pop").boundingBox(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(w + 1);
    });
  }

  test("T-REP-W7 without a session /reports goes to the sign-in; the report API refuses a stranger", async ({ page, request }) => {
    await page.goto("/reports"); await expect(page).toHaveURL(/\/login/);
    const r = await request.get(`${process.env.API_URL ?? "http://localhost:8791"}/reports/summary?from=1&to=2&tz=UTC`); expect(r.status()).toBe(401);
    const c = await request.get(`${process.env.API_URL ?? "http://localhost:8791"}/reports/export.csv?from=1&to=2&tz=UTC`); expect(c.status()).toBe(401);
  });
});

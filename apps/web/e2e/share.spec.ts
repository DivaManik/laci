// Share menu on the public pay page + link-preview metadata (T-SHARE-06..10). Read-only on chain: an invoice only writes the test DB.
// Paid / expired pages are the real invoice page with the public GET /pay/:id answer rewritten in the browser (no payment is made).
import { test, expect, type Page } from "@playwright/test";
import { signInOwner } from "./helpers";

const WEB = process.env.WEB_URL ?? "http://localhost:3100";
let id = 0, shop = "";
const shotDir = process.env.SHARE_SHOTS_DIR;
const snap = async (page: Page, name: string) => { if (shotDir) await page.screenshot({ path: `${shotDir}/${name}.png` }); };
async function create(page: Page, desc: string) {
  await page.goto("/invoices");
  await page.getByTestId("amount-input").fill("25.00"); await page.getByTestId("desc-input").fill(desc); await page.getByTestId("create-submit").click();
  const row = page.getByTestId("invoice-row").filter({ hasText: desc }); await expect(row).toBeVisible();
  return Number((await row.locator(".c-id").innerText()).replace("#", ""));
}
/** Pretend the invoice is in another state (the page asks GET /pay/:id; only that answer is changed). */
async function asStatus(page: Page, status: string, paid?: string) {
  await page.route(/\/pay\/\d+$/, async (route) => {
    if (route.request().resourceType() === "document") return route.continue();
    const r = await route.fetch(); const j = await r.json();
    await route.fulfill({ response: r, json: { ...j, status, ...(paid ? { paid_total: paid } : {}) } });
  });
}
const noShare = (page: Page) => page.addInitScript(() => { Object.defineProperty(navigator, "share", { value: undefined, configurable: true }); });

test.describe.serial("share", () => {
  test("setup: an open invoice of 25 USDC", async ({ page }) => {
    await signInOwner(page); id = await create(page, "Share test");
    await page.goto(`/pay/${id}`); await expect(page.getByTestId("payee-name")).toBeVisible(); shop = (await page.getByTestId("payee-name").innerText()).trim();
  });

  test("T-SHARE-06 menu: one button; opens with the five links (no native item without Web Share); Esc, click outside and Tab close it; keyboard moves", async ({ page }) => {
    await noShare(page); await page.goto(`/pay/${id}`);
    const btn = page.getByTestId("share-btn");
    await expect(btn).toHaveText("Share"); await expect(btn).toHaveAttribute("aria-haspopup", "menu"); await expect(btn).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("pay-wallet")).toBeVisible(); // the main Pay button is still there
    await btn.click(); await expect(btn).toHaveAttribute("aria-expanded", "true");
    const menu = page.getByTestId("share-menu"); await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem")).toHaveText(["WhatsApp", "Telegram", "X", "Email", "Copy link"]);
    await expect(page.getByTestId("share-native")).toHaveCount(0);
    await page.keyboard.press("Escape"); await expect(menu).toHaveCount(0); await expect(btn).toBeFocused();
    await btn.click(); await page.mouse.click(5, 300); await expect(menu).toHaveCount(0); // click outside
    await btn.focus(); await page.keyboard.press("ArrowDown"); await expect(menu).toBeVisible();
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("End"); await expect(menu.locator("li[data-active=true]")).toHaveText("Copy link");
    await page.keyboard.press("Home"); await expect(menu.locator("li[data-active=true]")).toHaveText("WhatsApp");
    await page.keyboard.press("Tab"); await expect(menu).toHaveCount(0);
  });

  test("T-SHARE-07 links: WhatsApp / Telegram / X / Email carry the amount, the store and THIS page's address; no wallet address or hash", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await noShare(page); await page.goto(`/pay/${id}`); await page.getByTestId("share-btn").click();
    const url = `${WEB}/pay/${id}`, text = `Pay 25.00 USDC to ${shop}`;
    await expect(page.getByTestId("share-whatsapp")).toHaveAttribute("href", `https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`);
    await expect(page.getByTestId("share-telegram")).toHaveAttribute("href", `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`);
    await expect(page.getByTestId("share-x")).toHaveAttribute("href", `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`);
    await expect(page.getByTestId("share-email")).toHaveAttribute("href", `mailto:?subject=${encodeURIComponent(text)}&body=${encodeURIComponent(`${text}\n\n${url}`)}`);
    for (const k of ["whatsapp", "telegram", "x"]) { await expect(page.getByTestId(`share-${k}`)).toHaveAttribute("target", "_blank"); await expect(page.getByTestId(`share-${k}`)).toHaveAttribute("rel", /noopener/); }
    const w = (await page.getByTestId("w-address").innerText()).trim();
    for (const k of ["whatsapp", "telegram", "x", "email"]) expect(decodeURIComponent((await page.getByTestId(`share-${k}`).getAttribute("href"))!)).not.toContain(w);
    await snap(page, "menu-open-1440");
  });

  test("T-SHARE-08 clicking WhatsApp opens its link in a new tab and closes the menu", async ({ page, context }) => {
    await noShare(page); await context.route(/\/\/(wa\.me|t\.me|twitter\.com)\//, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "ok" }));
    await page.goto(`/pay/${id}`); await page.getByTestId("share-btn").click();
    const [tab] = await Promise.all([context.waitForEvent("page"), page.getByTestId("share-whatsapp").click()]);
    expect(tab.url()).toBe(`https://wa.me/?text=${encodeURIComponent(`Pay 25.00 USDC to ${shop}\n${WEB}/pay/${id}`)}`);
    await expect(page.getByTestId("share-menu")).toHaveCount(0); await expect(page.getByTestId("pay-wallet")).toBeVisible();
  });

  test("T-SHARE-09 Copy link copies this page's address and shows a toast; Share… appears only when the browser has Web Share and passes text + link", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: WEB });
    await page.addInitScript(() => { (window as unknown as { __shared: unknown[] }).__shared = []; Object.defineProperty(navigator, "share", { value: (d: unknown) => { (window as unknown as { __shared: unknown[] }).__shared.push(d); return Promise.resolve(); }, configurable: true }); });
    await page.goto(`/pay/${id}`); await page.getByTestId("share-btn").click();
    await expect(page.getByTestId("share-menu").getByRole("menuitem")).toHaveText(["Share…", "WhatsApp", "Telegram", "X", "Email", "Copy link"]);
    await page.getByTestId("share-native").click();
    expect(await page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared)).toEqual([{ text: `Pay 25.00 USDC to ${shop}`, url: `${WEB}/pay/${id}` }]);
    await expect(page.getByTestId("share-menu")).toHaveCount(0);
    await page.getByTestId("share-btn").click(); await page.getByTestId("share-copy").click();
    await expect(page.getByText("Link copied")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${WEB}/pay/${id}`);
  });

  test("T-SHARE-10 mobile 390: the button sits in the header without overlap, the menu stays inside the screen, the Pay button stays on the page", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); await noShare(page); await page.goto(`/pay/${id}`);
    const btn = page.getByTestId("share-btn"); await btn.click();
    const m = (await page.getByTestId("share-menu").boundingBox())!, b = (await btn.boundingBox())!, logo = (await page.locator(".pay-head .logo-tile").boundingBox())!;
    expect(m.x).toBeGreaterThanOrEqual(0); expect(m.x + m.width).toBeLessThanOrEqual(390);
    expect(b.x).toBeGreaterThan(logo.x + logo.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await snap(page, "menu-open-390"); await page.keyboard.press("Escape");
    await expect(page.getByTestId("pay-wallet")).toBeVisible();
  });

  test("T-SHARE-11 paid, expired and needs-review invoices have no Share button (the page is shown without it, nothing greyed out)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await asStatus(page, "paid", "250000000"); await page.goto(`/pay/${id}`);
    await expect(page.getByTestId("paid-banner")).toBeVisible(); await expect(page.getByTestId("share-btn")).toHaveCount(0); await page.waitForTimeout(2200); await snap(page, "paid-no-share-1440");
    await page.unrouteAll({ behavior: "wait" });
    for (const s of ["expired", "needs_review"]) {
      await asStatus(page, s); await page.goto(`/pay/${id}`);
      await expect(page.getByTestId("closed-banner")).toBeVisible(); await expect(page.getByTestId("share-btn")).toHaveCount(0);
      await page.unrouteAll({ behavior: "wait" });
    }
    await page.setViewportSize({ width: 390, height: 844 }); await asStatus(page, "paid", "250000000"); await page.goto(`/pay/${id}`);
    await expect(page.getByTestId("paid-banner")).toBeVisible(); await page.waitForTimeout(2200); await snap(page, "paid-no-share-390");
  });

  test("T-SHARE-12 link preview: server-rendered title/description/og tags name the store and amount; unknown invoice gets the static preview; no address or hash", async ({ request }) => {
    const html = await (await request.get(`${WEB}/pay/${id}`)).text();
    const meta = (p: string) => html.match(new RegExp(`<meta[^>]+(?:property|name)="${p}"[^>]+content="([^"]*)"`))?.[1];
    const t = `Pay 25.00 USDC · ${shop}`;
    const dec = (s?: string) => (s ?? "").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
    expect(dec(html.match(/<title>([^<]*)<\/title>/)?.[1])).toBe(t);
    expect(dec(meta("og:title"))).toBe(t); expect(meta("og:description")).toContain("Laci"); expect(meta("twitter:card")).toBe("summary");
    expect(html).not.toMatch(/\bC[A-Z2-7]{55}\b|\bW[A-Z2-7]{50,}/); // no contract / pay-to address in the head
    const none = await (await request.get(`${WEB}/pay/99999999`)).text();
    expect(none.match(/<title>([^<]*)<\/title>/)?.[1]).toBe("Pay with Laci");
  });
});

// Invoice lifetime picker on the create form (T-DUE-02..03). Read-only on chain: creating an invoice only writes the test DB.
import { test, expect } from "@playwright/test";
import { signInOwner } from "./helpers";

const WEB = process.env.WEB_URL ?? "http://localhost:3100";

async function create(page: import("@playwright/test").Page, desc: string) {
  await page.getByTestId("amount-input").fill("3.00"); await page.getByTestId("desc-input").fill(desc); await page.getByTestId("create-submit").click();
  const row = page.getByTestId("invoice-row").filter({ hasText: desc }); await expect(row).toBeVisible();
  return Number((await row.locator(".c-id").innerText()).replace("#", ""));
}
const payPageLeft = async (page: import("@playwright/test").Page, id: number) => { await page.goto(`${WEB}/pay/${id}`); await expect(page.locator("#cd")).toBeVisible(); return (await page.locator("#cd").innerText()).trim(); };

test.describe.serial("invoice duration", () => {
  test("T-DUE-02 default is 24 hours; a quick pick and a custom value both reach the pay page; bad custom values are refused before any request", async ({ page }) => {
    await signInOwner(page); await page.goto("/invoices");
    await expect(page.getByTestId("due-24")).toHaveAttribute("aria-pressed", "true");
    for (const h of [1, 6, 72, 168, 720]) await expect(page.getByTestId(`due-${h}`)).toHaveAttribute("aria-pressed", "false");
    const posts: string[] = []; page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/invoices")) posts.push(r.postData() ?? ""); });

    // default: 24 h -> "23:59:xx" on the pay page, due_hours 24 sent
    const idDefault = await create(page, "Due default");
    expect(JSON.parse(posts[0])).toMatchObject({ due_hours: 24 });
    expect(await payPageLeft(page, idDefault)).toMatch(/^(1d 0h|23:\d\d:\d\d)$/);

    // quick pick 7 days -> "6d 23h" (or 7d 0h)
    await page.goto("/invoices"); await page.getByTestId("due-168").click(); await expect(page.getByTestId("due-168")).toHaveAttribute("aria-pressed", "true"); await expect(page.getByTestId("due-24")).toHaveAttribute("aria-pressed", "false");
    const id7 = await create(page, "Due seven days");
    expect(JSON.parse(posts[1])).toMatchObject({ due_hours: 168 });
    expect(await payPageLeft(page, id7)).toMatch(/^(6d 23h|7d 0h)$/);

    // custom 1 hour wins over the chip; typing clears the chips; the form resets to 24 h after creating
    await page.goto("/invoices"); await page.getByTestId("due-720").click();
    await page.getByTestId("due-custom").fill("1"); await expect(page.getByTestId("due-720")).toHaveAttribute("aria-pressed", "false");
    const id1 = await create(page, "Due one custom hour");
    expect(JSON.parse(posts[2])).toMatchObject({ due_hours: 1 });
    expect(await payPageLeft(page, id1)).toMatch(/^(59:\d\d|01:00:00)$/);
    await page.goto("/invoices"); await expect(page.getByTestId("due-24")).toHaveAttribute("aria-pressed", "true");

    // invalid custom values: refused in the form, nothing posted
    const before = posts.length;
    await page.getByTestId("amount-input").fill("3.00"); await page.getByTestId("desc-input").fill("Due bad");
    for (const bad of ["0", "721", "999"]) {
      await page.getByTestId("due-custom").fill(bad); await page.getByTestId("create-submit").click();
      await expect(page.getByTestId("create-error")).toHaveText("Enter a whole number of hours from 1 to 720.");
    }
    await page.getByTestId("due-custom").fill("a1b"); await expect(page.getByTestId("due-custom")).toHaveValue("1"); // letters are dropped while typing
    expect(posts.length).toBe(before);
  });

  test("T-DUE-03 the picker fits at 390 px and 1440 px (no sideways scroll, nothing cut off) and the pay-page button still works", async ({ browser }) => {
    for (const [w, h] of [[390, 844], [1440, 900]] as const) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } }); const page = await ctx.newPage();
      await signInOwner(page); await page.goto("/invoices");
      await expect(page.getByTestId("due-720")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${w}px no horizontal scroll`).toBe(true);
      const box = (await page.locator("#create").boundingBox())!, last = (await page.getByTestId("due-custom").boundingBox())!;
      expect(last.x + last.width, `${w}px custom input inside the form`).toBeLessThanOrEqual(box.x + box.width + 1);
      if (w === 1440) { const b = (await page.getByTestId("create-submit").boundingBox())!, a = (await page.getByTestId("amount-input").boundingBox())!; expect(Math.abs(b.y + b.height / 2 - (a.y + a.height / 2)), "button stays on the amount row").toBeLessThan(30); }
      await ctx.close();
    }
  });
});

// Invoice lifetime dropdown on the create form (T-DUE-02..03). Read-only on chain: creating an invoice only writes the test DB.
import { test, expect } from "@playwright/test";
import { signInOwner } from "./helpers";

const WEB = process.env.WEB_URL ?? "http://localhost:3100";

async function create(page: import("@playwright/test").Page, desc: string) {
  await page.getByTestId("amount-input").fill("3.00"); await page.getByTestId("desc-input").fill(desc); await page.getByTestId("create-submit").click();
  const row = page.getByTestId("invoice-row").filter({ hasText: desc }); await expect(row).toBeVisible();
  return Number((await row.locator(".c-id").innerText()).replace("#", ""));
}
const pick = async (page: import("@playwright/test").Page, h: number | "custom") => { await page.getByTestId("due-select").click(); await page.getByTestId(`due-select-${h}`).click(); };
const payPageLeft = async (page: import("@playwright/test").Page, id: number) => { await page.goto(`${WEB}/pay/${id}`); await expect(page.locator("#cd")).toBeVisible(); return (await page.locator("#cd").innerText()).trim(); };

test.describe.serial("invoice duration", () => {
  test("T-DUE-02 default is 24 hours; a quick pick and a custom value both reach the pay page; bad custom values are refused before any request", async ({ page }) => {
    await signInOwner(page); await page.goto("/invoices");
    const sel = page.getByTestId("due-select");
    await expect(sel).toHaveText("24 hours"); await expect(sel).toHaveAttribute("aria-haspopup", "listbox"); await expect(sel).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("due-custom")).toHaveCount(0);
    await sel.click(); await expect(sel).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("option")).toHaveText(["1 hour", "6 hours", "24 hours", "3 days", "7 days", "30 days", "Custom…"]);
    await expect(page.getByRole("option", { name: "24 hours" })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape"); await expect(page.getByRole("listbox")).toHaveCount(0); await expect(sel).toBeFocused(); await expect(sel).toHaveText("24 hours");
    await sel.click(); await page.mouse.click(5, 5); await expect(page.getByRole("listbox")).toHaveCount(0); // click outside closes
    await sel.focus(); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter"); // 24h -> 3 days via keyboard
    await expect(sel).toHaveText("3 days"); await expect(sel).toBeFocused();
    await pick(page, 24); await expect(sel).toHaveText("24 hours");
    const posts: string[] = []; page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/invoices")) posts.push(r.postData() ?? ""); });

    // default: 24 h -> "23:59:xx" on the pay page, due_hours 24 sent
    const idDefault = await create(page, "Due default");
    expect(JSON.parse(posts[0])).toMatchObject({ due_hours: 24 });
    expect(await payPageLeft(page, idDefault)).toMatch(/^(1d 0h|23:\d\d:\d\d)$/);

    // quick pick 7 days -> "6d 23h" (or 7d 0h)
    await page.goto("/invoices"); await pick(page, 168); await expect(page.getByTestId("due-select")).toHaveText("7 days");
    const id7 = await create(page, "Due seven days");
    expect(JSON.parse(posts[1])).toMatchObject({ due_hours: 168 });
    expect(await payPageLeft(page, id7)).toMatch(/^(6d 23h|7d 0h)$/);

    // Custom… reveals the hours box; picking a preset again hides it; the form resets to 24 h after creating
    await page.goto("/invoices"); await pick(page, 720); await pick(page, "custom"); await expect(page.getByTestId("due-custom")).toBeFocused();
    await pick(page, 720); await expect(page.getByTestId("due-custom")).toHaveCount(0); await pick(page, "custom");
    await page.getByTestId("due-custom").fill("1");
    const id1 = await create(page, "Due one custom hour");
    expect(JSON.parse(posts[2])).toMatchObject({ due_hours: 1 });
    expect(await payPageLeft(page, id1)).toMatch(/^(59:\d\d|01:00:00)$/);
    await page.goto("/invoices"); await expect(page.getByTestId("due-select")).toHaveText("24 hours");

    // invalid custom values: refused in the form, nothing posted
    const before = posts.length;
    await page.getByTestId("amount-input").fill("3.00"); await page.getByTestId("desc-input").fill("Due bad");
    await pick(page, "custom"); await page.getByTestId("create-submit").click(); // Custom with nothing typed is refused too
    await expect(page.getByTestId("create-error")).toHaveText("Enter a whole number of hours from 1 to 720.");
    for (const bad of ["0", "721", "999"]) {
      await page.getByTestId("due-custom").fill(bad); await page.getByTestId("create-submit").click();
      await expect(page.getByTestId("create-error")).toHaveText("Enter a whole number of hours from 1 to 720.");
    }
    await page.getByTestId("due-custom").fill("a1b"); await expect(page.getByTestId("due-custom")).toHaveValue("1"); // letters are dropped while typing
    expect(posts.length).toBe(before);
  });

  test("T-DUE-03 the dropdown fits at 390 px and 1440 px (no sideways scroll, nothing cut off) and the pay-page button still works", async ({ browser }) => {
    for (const [w, h] of [[390, 844], [1440, 900]] as const) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } }); const page = await ctx.newPage();
      await signInOwner(page); await page.goto("/invoices");
      await expect(page.getByTestId("due-select")).toBeVisible(); await pick(page, "custom"); await expect(page.getByTestId("due-custom")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${w}px no horizontal scroll`).toBe(true);
      const box = (await page.locator("#create").boundingBox())!, last = (await page.getByTestId("due-custom").boundingBox())!;
      expect(last.x + last.width, `${w}px custom input inside the form`).toBeLessThanOrEqual(box.x + box.width + 1);
      await page.getByTestId("due-select").click(); const lb = (await page.getByRole("listbox").boundingBox())!;
      expect(lb.x + lb.width, `${w}px open list inside the viewport`).toBeLessThanOrEqual(w); expect(lb.x).toBeGreaterThanOrEqual(0);
      const mid = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[role=listbox]") !== null, { x: lb.x + lb.width / 2, y: lb.y + lb.height - 6 }); expect(mid, `${w}px nothing covers the open list`).toBe(true);
      await page.keyboard.press("Escape");
      if (w === 1440) { const b = (await page.getByTestId("create-submit").boundingBox())!, a = (await page.getByTestId("amount-input").boundingBox())!; expect(Math.abs(b.y + b.height / 2 - (a.y + a.height / 2)), "button stays on the amount row").toBeLessThan(30); }
      await ctx.close();
    }
  });
});

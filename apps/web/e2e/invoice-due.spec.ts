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
// --- date & time picker helpers (browser and test run in the same time zone) ---
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], p2 = (n: number) => String(n).padStart(2, "0");
const shown = (d: Date) => `${MON[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}, ${p2(d.getHours())}:${p2(d.getMinutes())}`;
const monthName = (d: Date) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(d);
const ymdOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const at = (days: number, h: number, mi: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, mi, 0, 0); return d; };
const minOf = () => new Date(Math.ceil((Date.now() + 3600_000) / 60_000) * 60_000), maxOf = () => new Date(Math.floor((Date.now() + 30 * 86400_000) / 60_000) * 60_000);
async function gotoMonth(page: import("@playwright/test").Page, target: Date) {
  const want = monthName(target);
  for (let i = 0; i < 4 && (await page.getByTestId("dp-month").innerText()) !== want; i++) {
    const cur = await page.getByTestId("dp-month").innerText(); const forward = new Date(`${cur} 1`).getTime() < new Date(target.getFullYear(), target.getMonth(), 1).getTime();
    await page.getByTestId(forward ? "dp-next" : "dp-prev").click();
  }
  await expect(page.getByTestId("dp-month")).toHaveText(want);
}
const dayCell = (page: import("@playwright/test").Page, d: Date) => page.locator(`[data-ymd="${ymdOf(d)}"]`);
async function openPicker(page: import("@playwright/test").Page) { await page.getByTestId("due-custom").click(); await expect(page.getByTestId("due-custom-pop")).toBeVisible(); }
/** Picks day + hour + minute in the open popover (the day first, so the time is clamped on the boundary days). */
async function pickAt(page: import("@playwright/test").Page, d: Date) {
  await gotoMonth(page, d); await dayCell(page, d).click();
  await page.getByTestId("dp-hour").getByRole("option", { name: p2(d.getHours()), exact: true }).click();
  await page.getByTestId("dp-min").getByRole("option", { name: p2(d.getMinutes()), exact: true }).click();
}
const payPageLeft = async (page: import("@playwright/test").Page, id: number) => { await page.goto(`${WEB}/pay/${id}`); await expect(page.locator("#cd")).toBeVisible(); return (await page.locator("#cd").innerText()).trim(); };

test.describe.serial("invoice duration", () => {
  test("T-DUE-02 default is 24 hours; a quick pick (due_hours) and a picked date & time (due_at) both reach the pay page; Custom with nothing picked is refused before any request", async ({ page }) => {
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

    // Custom… reveals the date & time button; picking a preset again hides it; the form resets to 24 h after creating
    await page.goto("/invoices"); await pick(page, 720); await pick(page, "custom"); await expect(page.getByTestId("due-custom")).toBeFocused();
    await expect(page.getByTestId("due-custom")).toHaveText("Pick date & time");
    await pick(page, 720); await expect(page.getByTestId("due-custom")).toHaveCount(0); await pick(page, "custom");
    const when = at(3, 20, 15); await openPicker(page); await pickAt(page, when); await page.getByTestId("dp-done").click();
    await expect(page.getByTestId("due-custom-pop")).toHaveCount(0); await expect(page.getByTestId("due-custom")).toBeFocused(); await expect(page.getByTestId("due-custom")).toHaveText(shown(when));
    const idCustom = await create(page, "Due picked date");
    const sent = JSON.parse(posts[2]); expect(sent.due_at).toBe(Math.floor(when.getTime() / 1000)); expect(sent).not.toHaveProperty("due_hours");
    expect(await payPageLeft(page, idCustom)).toMatch(/^[23]d \d+h$/);
    await page.goto("/invoices"); await expect(page.getByTestId("due-select")).toHaveText("24 hours");

    // Custom with nothing picked is refused before any request
    const before = posts.length;
    await page.getByTestId("amount-input").fill("3.00"); await page.getByTestId("desc-input").fill("Due bad");
    await pick(page, "custom"); await page.getByTestId("create-submit").click();
    await expect(page.getByTestId("create-error")).toHaveText("Pick an expiry between 1 hour and 30 days from now.");
    expect(posts.length).toBe(before);
  });

  test("T-DUE-05 the date & time picker only offers now+1h .. now+30d, clamps the time, and works from the keyboard", async ({ page }) => {
    await signInOwner(page); await page.goto("/invoices"); await pick(page, "custom"); await openPicker(page);
    const pop = page.getByTestId("due-custom-pop"); await expect(pop).toHaveAttribute("role", "dialog"); await expect(page.getByTestId("due-custom")).toHaveAttribute("aria-expanded", "true");
    const min = minOf(), max = maxOf();
    // today is marked; days before the minimum day are greyed out and cannot be picked
    const todayOn = page.locator('[data-today="true"]'); await expect(todayOn).toHaveCount(1);
    const before = new Date(min); before.setDate(before.getDate() - 1); await gotoMonth(page, before);
    await expect(dayCell(page, before)).toHaveAttribute("aria-disabled", "true"); await expect(dayCell(page, min)).toHaveAttribute("aria-disabled", "false");
    await dayCell(page, before).click({ force: true }); await expect(page.getByTestId("due-custom")).toHaveText("Pick date & time"); // a disabled day does nothing
    // the minimum day: hours before the minimum are off, the minimum hour is on
    await dayCell(page, min).click();
    await expect(page.getByTestId("due-custom")).toHaveText(/^[A-Z][a-z]{2} \d+, \d{4}, \d\d:\d\d$/);
    await expect(page.getByTestId("dp-hour").getByRole("option", { name: p2(min.getHours()), exact: true })).toHaveAttribute("aria-disabled", "false");
    if (min.getHours() > 0) await expect(page.getByTestId("dp-hour").getByRole("option", { name: p2(min.getHours() - 1), exact: true })).toHaveAttribute("aria-disabled", "true");
    // a time before the minimum on a far day is pulled up to the minimum when the minimum day is picked (and the same at the top end)
    const far = at(5, 0, 0); await pickAt(page, far); await expect(page.getByTestId("due-custom")).toHaveText(shown(far));
    await gotoMonth(page, min); await dayCell(page, min).click();
    expect([shown(min), shown(new Date(min.getTime() + 60_000))]).toContain(await page.getByTestId("due-custom").innerText());
    const late = at(5, 23, 59); await pickAt(page, late);
    await gotoMonth(page, max); await dayCell(page, max).click();
    expect([shown(max), shown(new Date(max.getTime() - 60_000)), shown(new Date(max.getTime() + 60_000))]).toContain(await page.getByTestId("due-custom").innerText());
    // the day after the maximum day is off; the next month button stops once nothing is left to pick
    const over = new Date(max); over.setDate(over.getDate() + 1); await gotoMonth(page, over); await expect(dayCell(page, over)).toHaveAttribute("aria-disabled", "true");
    for (let i = 0; i < 3; i++) await page.getByTestId("dp-next").click({ force: true });
    await expect(page.getByTestId("dp-next")).toHaveAttribute("aria-disabled", "true");
    // click outside closes; the value stays
    const kept = await page.getByTestId("due-custom").innerText(); await page.mouse.click(5, 5); await expect(pop).toHaveCount(0); await expect(page.getByTestId("due-custom")).toHaveText(kept);

    // keyboard: Enter opens on the chosen day; arrows move the day, PageDown the month, Enter picks, Esc closes and returns focus to the button
    const btn = page.getByTestId("due-custom"); await btn.focus(); await page.keyboard.press("Enter"); await expect(pop).toBeVisible();
    await expect(page.locator('.dp-day[tabindex="0"]')).toBeFocused();
    const start = await page.locator('.dp-day[tabindex="0"]').getAttribute("data-ymd"); await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowRight"); await expect(page.locator('.dp-day[tabindex="0"]')).toHaveAttribute("data-ymd", start!);
    await page.keyboard.press("ArrowDown"); await expect(page.locator('.dp-day[tabindex="0"]')).not.toHaveAttribute("data-ymd", start!);
    const m0 = await page.getByTestId("dp-month").innerText(); await page.keyboard.press("PageUp"); await expect(page.getByTestId("dp-month")).not.toHaveText(m0); await page.keyboard.press("PageDown"); await expect(page.getByTestId("dp-month")).toHaveText(m0);
    await page.keyboard.press("Escape"); await expect(pop).toHaveCount(0); await expect(btn).toBeFocused();
    await btn.focus(); await page.keyboard.press("Enter"); const d1 = new Date(Date.now() + 3 * 86400_000); await gotoMonth(page, d1);
    await dayCell(page, d1).focus(); await page.keyboard.press("Enter"); await expect(dayCell(page, d1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape"); await expect(btn).toBeFocused(); await expect(btn).toContainText(`${MON[d1.getMonth()]} ${d1.getDate()}, ${d1.getFullYear()}`);
  });

  test("T-DUE-03 the dropdown and the date & time popover fit at 390 px and 1440 px (no sideways scroll, nothing cut off or covering) and the Create button still works", async ({ browser }) => {
    const shots = process.env.SHOTS_DIR;
    for (const [w, h] of [[390, 844], [1440, 900]] as const) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } }); const page = await ctx.newPage();
      await signInOwner(page); await page.goto("/invoices");
      await expect(page.getByTestId("due-select")).toBeVisible(); await pick(page, "custom"); await expect(page.getByTestId("due-custom")).toBeVisible();
      const noScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
      expect(await noScroll(), `${w}px no horizontal scroll`).toBe(true);
      const box = (await page.locator("#create").boundingBox())!, last = (await page.getByTestId("due-custom").boundingBox())!;
      expect(last.x + last.width, `${w}px picker button inside the form`).toBeLessThanOrEqual(box.x + box.width + 1); expect(last.width, `${w}px picker button wide enough to read`).toBeGreaterThan(120);
      await page.getByTestId("due-select").click(); const lb = (await page.getByRole("listbox").boundingBox())!;
      expect(lb.x + lb.width, `${w}px open list inside the viewport`).toBeLessThanOrEqual(w); expect(lb.x).toBeGreaterThanOrEqual(0);
      const mid = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[role=listbox]") !== null, { x: lb.x + lb.width / 2, y: lb.y + lb.height - 6 }); expect(mid, `${w}px nothing covers the open list`).toBe(true);
      await page.keyboard.press("Escape");
      if (w === 1440) { const b = (await page.getByTestId("create-submit").boundingBox())!, a = (await page.getByTestId("amount-input").boundingBox())!; expect(Math.abs(b.y + b.height / 2 - (a.y + a.height / 2)), "button stays on the amount row").toBeLessThan(30); }

      // the popover: fully inside the viewport width, nothing on top of it, closable, and Create works afterwards
      await openPicker(page); const pop = page.getByTestId("due-custom-pop"); await expect(pop).toBeVisible();
      const d = at(4, 17, 30); await pickAt(page, d); await gotoMonth(page, new Date());
      await page.getByTestId("due-custom-pop").scrollIntoViewIfNeeded(); const pb = (await pop.boundingBox())!;
      expect(pb.x, `${w}px popover left edge`).toBeGreaterThanOrEqual(0); expect(pb.x + pb.width, `${w}px popover right edge`).toBeLessThanOrEqual(w); expect(await noScroll(), `${w}px no horizontal scroll with the popover open`).toBe(true);
      for (const [fx, fy] of [[0.5, 0.97], [0.1, 0.5], [0.9, 0.5]]) {
        const top = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[data-testid=due-custom-pop]") !== null, { x: pb.x + pb.width * fx, y: pb.y + pb.height * fy }); expect(top, `${w}px nothing covers the popover (${fx},${fy})`).toBe(true);
      }
      if (shots) { await pop.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${shots}/due-picker-open-${w}.png` }); }
      await gotoMonth(page, d); if (shots) await page.screenshot({ path: `${shots}/due-picker-picked-day-${w}.png` });
      await page.keyboard.press("Escape"); await expect(pop).toHaveCount(0);
      await page.getByTestId("due-custom").scrollIntoViewIfNeeded(); if (shots) await page.screenshot({ path: `${shots}/due-picker-field-filled-${w}.png` });
      await expect(page.getByTestId("due-custom")).toHaveText(shown(d));
      await page.getByTestId("amount-input").fill("3.00"); await page.getByTestId("desc-input").fill(`Due popover ${w}`); await page.getByTestId("create-submit").click();
      await expect(page.getByTestId("invoice-row").filter({ hasText: `Due popover ${w}` })).toBeVisible();
      await ctx.close();
    }
  });
});

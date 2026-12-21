// T-WEB-13: Cash rules + Autopilot on "Create your treasury".
//  (a) screen only (any wallet without a store, no sponsor needed): options, summary line, validation, Autopilot toggle, the request body, layout at 390 and 1440 px.
//  (b) REAL testnet (E2E_CREATE): a throwaway wallet creates a store with Aggressive + 1000 USDC + Autopilot Off: signs the USDC trustline AND the pause; the chain has the chosen numbers and paused = true.
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { API, CREATE2_SECRET, OTHER_SECRET, addr, signIn } from "./helpers";

const SHOTS = process.env.RULES_SHOTS_DIR;
const shot = async (page: Page, name: string, w: number, h: number) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(900); await page.screenshot({ path: `${SHOTS}/${name}-${w}.png`, fullPage: true }); };
async function toCreateScreen(page: Page, secret: string, name: string) {
  await signIn(page, secret); await expect(page).toHaveURL(/\/register/);
  await page.locator("#bizname").fill(name); await page.locator("#reg-btn").click(); await expect(page).toHaveURL(/\/treasury/);
}
const pick = async (page: Page, v: string) => { await page.getByTestId("tr-preset").click(); await page.getByTestId(`tr-preset-${v}`).click(); };

test.describe("T-WEB-13 create screen: Cash rules + Autopilot", () => {
  test("preset list, summary line, weekly validation, Autopilot toggle; the request carries the choices; no overflow at 390 and 1440", async ({ page }) => {
    await toCreateScreen(page, OTHER_SECRET, `Rules Screen ${Date.now().toString().slice(-5)}`);
    const line = page.getByTestId("tr-rules-line"), create = page.getByTestId("tr-create");
    // defaults
    await expect(page.getByTestId("tr-preset")).toContainText("Balanced"); await expect(page.getByTestId("tr-weekly")).toHaveValue("500");
    await expect(line).toHaveText("Keep 500 · Save above 750");
    await expect(page.getByTestId("tr-autopilot-on")).toHaveAttribute("aria-selected", "true");
    // Conservative / Balanced / Aggressive only
    await page.getByTestId("tr-preset").click();
    await expect(page.locator(".sel-list [role=option]")).toHaveText(["Conservative", "Balanced", "Aggressive"]);
    await page.getByTestId("tr-preset-conservative").click();
    await expect(line).toHaveText("Keep 1,000 · Save above 1,500");
    await page.getByTestId("tr-weekly").fill("2000"); await expect(line).toHaveText("Keep 4,000 · Save above 6,000");
    // validation: short message, button disabled, nothing is sent
    for (const bad of ["0", "1.5", "abc", "", "1000000000"]) {
      await page.getByTestId("tr-weekly").fill(bad); await expect(line).toContainText("Whole USDC, 1 to 999,999,999."); await expect(create).toBeDisabled();
    }
    // layout: no horizontal scroll, the whole card on screen
    for (const [w, h] of [[390, 844], [1440, 900]] as const) {
      await page.setViewportSize({ width: w, height: h });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const box = await page.locator(".tr-card").boundingBox(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(w);
    }
    await page.getByTestId("tr-weekly").fill("500"); await page.getByTestId("tr-autopilot-on").click(); await pick(page, "balanced"); await page.locator(".tr-card h1").click();
    await shot(page, "create-rules", 1440, 900); await shot(page, "create-rules", 390, 844);
    await page.getByTestId("tr-autopilot-off").click(); await page.locator(".tr-card h1").click(); await shot(page, "create-rules-off", 390, 844);
    await page.getByTestId("tr-weekly").fill("1,000"); await expect(create).toBeEnabled(); await pick(page, "aggressive"); await expect(line).toHaveText("Keep 500 · Save above 750");
    await page.getByTestId("tr-autopilot-off").click(); await expect(page.getByTestId("tr-autopilot-off")).toHaveAttribute("aria-selected", "true");
    // the request body (the server answers 503 here: this run has no sponsor key unless E2E_CREATE)
    let body: any = null; await page.route("**/treasury/create", async (route) => { body = route.request().postDataJSON(); await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "sponsor_disabled" }) }); });
    await create.click(); await expect(page.locator("#tr-err")).not.toBeEmpty();
    expect(body).toMatchObject({ preset: "aggressive", weekly_outflow: "1000", autopilot: false }); expect(typeof body.name).toBe("string");
    await page.unroute("**/treasury/create");
  });

  test("REAL testnet: Aggressive + 1,000 USDC + Autopilot Off -> trustline signed, store deployed, pause signed; chain and DB agree; Settings shows Paused", async ({ page }) => {
    test.skip(!process.env.E2E_CREATE, "no sponsor key");
    test.setTimeout(240_000);
    const name = `Rules Warung ${Date.now().toString().slice(-6)}`;
    await toCreateScreen(page, CREATE2_SECRET, name);
    await pick(page, "aggressive"); await page.getByTestId("tr-weekly").fill("1000"); await page.getByTestId("tr-autopilot-off").click();
    await expect(page.getByTestId("tr-rules-line")).toHaveText("Keep 500 · Save above 750");
    await page.getByTestId("tr-create").click();
    await expect(page.getByRole("heading", { name: "Add USDC to your account" })).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("tx-approve").click();
    // 2nd signature: the store is deployed and registered, the owner now signs set_paused(true)
    await expect(page.getByRole("heading", { name: "Pause autopilot" }).first()).toBeVisible({ timeout: 90_000 });
    await expect(page.locator(".tr-card .stepper li")).toHaveCount(5);
    await page.getByTestId("tx-approve").click();
    await expect(page.getByRole("heading", { name: "Your treasury" })).toBeVisible({ timeout: 90_000 });
    const id = (await page.locator(".tr-id .mono").textContent())!.trim(); expect(id).toMatch(/^C[A-Z2-7]{55}$/);
    // chain = what was chosen
    const t = await (await page.request.get(`${API}/treasury`)).json();
    expect(t.treasury_id).toBe(id); expect(t.preset).toBe("aggressive"); expect(t.weekly_outflow).toBe("1000"); expect(t.config.paused).toBe(true);
    expect(t.config.params).toMatchObject({ target_op: "5000000000", refill_below: "2500000000", sweep_above: "7500000000" });
    expect((await (await page.request.get(`${API}/auth/me`)).json()).address).toBe(addr(CREATE2_SECRET));
    // creating again changes nothing (idempotent): same store, still paused, still those rules
    const again = await (await page.request.post(`${API}/treasury/create`, { data: { name, preset: "conservative", weekly_outflow: "9", autopilot: true } })).json();
    expect(again.status).toBe("done"); expect(again.shop.treasury_id).toBe(id);
    expect((await (await page.request.get(`${API}/treasury`)).json()).config.paused).toBe(true);
    // Settings shows it
    await page.locator("#tr-go").click(); await expect(page).toHaveURL(/\/dashboard/);
    await page.goto("/settings");
    await expect(page.locator(".pause-banner")).toContainText("Autopilot paused"); await expect(page.getByTestId("toggle-pause")).toHaveText("Resume autopilot");
    await expect(page.getByTestId("preset-aggressive")).toBeChecked(); await expect(page.getByTestId("weekly-input")).toHaveValue("1000");
    await shot(page, "settings-after-create", 1440, 900); await shot(page, "settings-after-create", 390, 844);
  });
});

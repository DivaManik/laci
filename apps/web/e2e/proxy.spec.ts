// T-PROXY-09..11: the Vercel setup. The web is built with NEXT_PUBLIC_API_URL=/api and API_PROXY_TARGET=<backend>; the browser only ever talks to the web's own origin.
// Run with: tsx scripts/web-test.ts --proxy   (needs the build from that script; skipped otherwise). Uses the local temporary backend, never a public one.
import { test, expect } from "@playwright/test";
import { signInOwner } from "./helpers";

const WEB = process.env.WEB_URL ?? "http://localhost:3100";
const BACKEND = process.env.API_URL ?? "http://localhost:8791";
test.skip(!process.env.PW_PROXY, "only in --proxy mode (the default build calls the backend directly)");
let id = 0;

test.describe.serial("api via /api", () => {
  test("T-PROXY-09 /api/* on the web origin reaches the backend (path prefix stripped)", async ({ request }) => {
    const h = await request.get(`${WEB}/api/health`); expect(h.status()).toBe(200); expect(await h.json()).toHaveProperty("rpc_ok");
    const c = await request.get(`${WEB}/api/config`); expect(c.status()).toBe(200); expect(await c.json()).toHaveProperty("treasury_id");
    expect((await request.get(`${WEB}/api/auth/me`)).status()).toBe(401); // a private route stays private
    expect((await request.get(`${WEB}/health`)).status()).toBe(404);      // the backend's own paths are NOT exposed at the web root
  });

  test("T-PROXY-10 owner login works through /api: cookie on the web origin, session survives a reload, no call goes to the backend's own address", async ({ page, context }) => {
    const direct: string[] = []; page.on("request", (r) => { if (r.url().startsWith(BACKEND)) direct.push(r.url()); });
    await signInOwner(page);
    const cookies = (await context.cookies(WEB)).filter((c) => c.name === "laci_session");
    expect(cookies).toHaveLength(1); expect(cookies[0].httpOnly).toBe(true); expect(cookies[0].sameSite).toBe("Lax");
    expect(await page.evaluate(() => document.cookie)).not.toContain("laci_session"); // HttpOnly: scripts cannot read it
    await page.reload(); await expect(page).toHaveURL(/\/dashboard/);
    const me = await (await page.request.get(`${WEB}/api/auth/me`)).json(); expect(me.address).toBeTruthy(); expect(me.merchant).toBeTruthy();
    // a state-changing call through the proxy carries the web's Origin and passes the backend's CSRF check
    const r = await page.request.post(`${WEB}/api/invoices`, { data: { amount: "5", description: "proxy test" }, headers: { origin: WEB } });
    expect(r.status()).toBe(201); const inv = await r.json(); id = inv.id; expect(inv.pay_url).toBe(`${WEB}/pay/${id}`);
    expect((await page.request.post(`${WEB}/api/invoices`, { data: { amount: "5" }, headers: { origin: "https://evil.example" } })).status()).toBe(403);
    expect(direct, "the browser must not call the backend directly").toEqual([]);
  });

  test("T-PROXY-11 the pay page works through /api (client fetch) and its link preview is read server-side (API_INTERNAL_URL)", async ({ page, request, context }) => {
    await context.clearCookies(); // a payer has no session
    const direct: string[] = []; page.on("request", (r) => { if (r.url().startsWith(BACKEND)) direct.push(r.url()); });
    await page.goto(`/pay/${id}`);
    await expect(page.getByTestId("payee-name")).toBeVisible(); await expect(page.getByTestId("w-qr")).toBeVisible();
    expect(direct).toEqual([]);
    const html = await (await request.get(`${WEB}/pay/${id}`)).text();
    expect(html).toMatch(/<title>Pay 5\.00 USDC · /); // generateMetadata fetched GET /pay/:id on the server (a relative /api cannot be fetched there)
  });
});

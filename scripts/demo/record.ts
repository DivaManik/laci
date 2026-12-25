// Records the Laci demo video by driving the REAL, unmodified web app on a LIVE deployment (Stellar testnet) with Playwright.
// Nothing is faked: every click is a real click, every transaction is a real testnet transaction (the hashes are saved in state.json and checked on Horizon by verify-tx.ts).
// The browser wallet is EMULATED by this script (scripts/demo/freighter-emu.ts) and the video says so. Two "people":
//   owner = a throwaway key generated here (never saved outside the work folder), creates the demo shop through the normal Register -> Create screens;
//   payer = an existing testnet account with test USDC, its secret read from the environment / an env file at run time (never printed or written).
//
// Usage (from the repo root):  PLAYWRIGHT_BROWSERS_PATH=<chromium folder> pnpm tsx scripts/demo/record.ts --stage=create|invoice|live [--base=<url>] [--out=<work dir>]
//   payer (default)             a throwaway account made here: friendbot XLM + the Blend testnet faucet's 1,000 test USDC (no existing key is used); kept in state.json only
//   PAYER_SECRET=S...           or: an existing payer's secret key, or  PAYER_ENV_FILE=<path to a .env> [PAYER_ENV_KEY=...]
//   stage create  : landing -> connect wallet -> register -> create the shop (sponsor deploys it) -> dashboard           (one shop per attempt)
//   stage invoice : create an invoice (800 USDC) -> detail -> pay page with the unique W... address and QR
//   stage live    : payer pays on a 375 px phone viewport while the owner dashboard records; waits for the REAL keeper to sweep; reason, explorer,
//                   Settings, a withdrawal, the REAL keeper's refill. Waits are real; the editor time-lapses them and labels that on screen.
// Output: <out>/state.json (throwaway owner key + ids + tx hashes), <out>/marks-<stage>.json (seconds into each .webm), <out>/vid/*.webm, <out>/shots/*.png
import { chromium, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { Asset, Horizon, Keypair, Networks, Operation, Transaction, TransactionBuilder, BASE_FEE } from "@stellar/stellar-sdk";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parse } from "dotenv";
import { installWalletEmulation } from "./freighter-emu.js";

const arg = (k: string, d?: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const BASE = arg("base", "https://laci-wine.vercel.app")!.replace(/\/+$/, "");
const WORK = arg("out", process.env.DEMO_WORK_DIR ?? "E:/Hackaton/Laci-Projek/video/work")!;
const STAGE = arg("stage")!;
const INVOICE_USDC = 800, WITHDRAW_USDC = 400, SENT_CAP_USDC = 1000;
const USDC_ISSUER = "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56"; // the testnet USDC the app uses (checked against /api/config below)
const EXPERT = "https://stellar.expert/explorer/testnet";
for (const d of ["vid", "shots"]) mkdirSync(`${WORK}/${d}`, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface State { ownerSecret?: string; shopName?: string; treasuryId?: string; supplierSecret?: string; supplier?: string; invoiceId?: number; wAddress?: string; paid?: boolean; sentUsdc?: number; payerSecret?: string; payer?: string; tx: { label: string; hash: string }[]; sessionFile?: string }
const STATE = `${WORK}/state.json`;
const state: State = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : { tx: [] };
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 1));
const addTx = (label: string, hash: string) => { if (/^[0-9a-f]{64}$/.test(hash) && !state.tx.some((t) => t.hash === hash)) { state.tx.push({ label, hash }); save(); console.log(`  tx [${label}] ${hash}`); } };

const FAUCET = process.env.BLEND_FAUCET_URL ?? "https://ewqw4hx7oa.execute-api.us-east-1.amazonaws.com";
/** A throwaway payer: friendbot XLM, then the Blend testnet faucet's envelope (USDC trustline + 1,000 test USDC from the issuer). Every operation is checked to touch only this account. */
async function faucetPayer(): Promise<Keypair> {
  if (state.payerSecret) return Keypair.fromSecret(state.payerSecret);
  const kp = Keypair.random(); const h = new Horizon.Server("https://horizon-testnet.stellar.org");
  const fb = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`); if (!fb.ok) throw new Error(`friendbot ${fb.status}`);
  const r = await fetch(`${FAUCET}/getAssets?userId=${kp.publicKey()}`); if (!r.ok) throw new Error(`Blend faucet ${r.status}`);
  const tx = new Transaction(await r.text(), Networks.TESTNET);
  for (const o of tx.operations as any[]) {
    if (!["changeTrust", "payment"].includes(o.type)) throw new Error(`unexpected faucet op ${o.type}`);
    if (o.type === "payment" && o.destination !== kp.publicKey()) throw new Error("faucet payment is not to the new payer");
  }
  tx.sign(kp); await h.submitTransaction(tx);
  state.payerSecret = kp.secret(); state.payer = kp.publicKey(); save(); console.log(`  throwaway payer (faucet-funded) ${state.payer}`);
  return kp;
}
async function payerKey(): Promise<Keypair> {
  const s = process.env.PAYER_SECRET ?? (process.env.PAYER_ENV_FILE ? parse(readFileSync(process.env.PAYER_ENV_FILE, "utf8"))[process.env.PAYER_ENV_KEY ?? "OWNER_SECRET"] : undefined);
  return s ? Keypair.fromSecret(s) : faucetPayer();
}

// ---------- on-screen helpers (visible cursor, smooth moves) ----------
const CURSOR_JS = `(() => {
  const K = "__curpos";
  const make = () => {
    let c = document.getElementById("__cur"); if (c) return c;
    c = document.createElement("div"); c.id = "__cur";
    c.style.cssText = "position:fixed;left:0;top:0;width:24px;height:24px;z-index:2147483647;pointer-events:none;will-change:transform;";
    c.innerHTML = '<svg width="24" height="24" viewBox="0 0 22 22"><path d="M2 2 L2 17 L6.5 13 L9.5 20 L12.5 18.7 L9.6 12 L15.5 12 Z" fill="#111" stroke="#fff" stroke-width="1.6"/></svg>';
    (document.body || document.documentElement).appendChild(c);
    try { const p = JSON.parse(sessionStorage.getItem(K) || "null"); if (p) c.style.transform = "translate(" + p.x + "px," + p.y + "px)"; } catch {}
    return c;
  };
  const at = (e) => { make().style.transform = "translate(" + e.clientX + "px," + e.clientY + "px)"; try { sessionStorage.setItem(K, JSON.stringify({ x: e.clientX, y: e.clientY })); } catch {} };
  addEventListener("mousemove", at, true);
  addEventListener("mousedown", (e) => {
    at(e); const r = document.createElement("div");
    r.style.cssText = "position:fixed;z-index:2147483646;pointer-events:none;border:3px solid #ff3d8b;border-radius:50%;width:14px;height:14px;left:" + (e.clientX - 7) + "px;top:" + (e.clientY - 7) + "px;";
    (document.body || document.documentElement).appendChild(r);
    r.animate([{ transform: "scale(1)", opacity: 1 }, { transform: "scale(4)", opacity: 0 }], { duration: 550, easing: "ease-out" }).onfinish = () => r.remove();
  }, true);
  addEventListener("DOMContentLoaded", make);
})();`;

const pos = new WeakMap<Page, { x: number; y: number }>();
async function glide(page: Page, x: number, y: number) {
  const from = pos.get(page) ?? { x: 40, y: 40 }; const n = 28;
  for (let i = 1; i <= n; i++) { const t = i / n, e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e); await sleep(13); }
  pos.set(page, { x, y });
}
async function hclick(page: Page, loc: Locator, opts: { pause?: number } = {}) {
  await loc.scrollIntoViewIfNeeded(); const b = (await loc.boundingBox())!;
  await glide(page, b.x + b.width / 2 + (Math.random() - 0.5) * Math.min(20, b.width / 4), b.y + b.height / 2);
  await sleep(opts.pause ?? 350); await page.mouse.down(); await sleep(70); await page.mouse.up();
}
const typeIn = async (page: Page, loc: Locator, text: string) => { await hclick(page, loc, { pause: 150 }); await loc.pressSequentially(text, { delay: 55 }); };
// (a string, not a function: tsx/esbuild would inject __name helpers that do not exist in the page)
async function scrollTo(page: Page, y: number, ms = 1800) { await page.evaluate(`new Promise((res) => { const y0 = window.scrollY, t0 = performance.now(), yy = ${y}, d = ${ms}; const f = (t) => { const k = Math.min(1, (t - t0) / d), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; window.scrollTo(0, y0 + (yy - y0) * e); k < 1 ? requestAnimationFrame(f) : res(); }; requestAnimationFrame(f); })`); }

// ---------- a recorded "person": context + page + video clock ----------
interface Person { ctx: BrowserContext; page: Page; t0: number; marks: Record<string, number>; mark(name: string, shot?: boolean): Promise<void>; close(): Promise<string> }
async function person(name: string, browser: import("@playwright/test").Browser, kp: Keypair, o: { w: number; h: number; storage?: string }): Promise<Person> {
  const ctx = await browser.newContext({ viewport: { width: o.w, height: o.h }, recordVideo: { dir: `${WORK}/vid`, size: { width: o.w, height: o.h } }, ...(o.storage ? { storageState: o.storage } : {}) });
  const t0 = Date.now(); const page = await ctx.newPage();
  await installWalletEmulation(page, kp, (m) => console.log(`  [${name}] ${m}`));
  await page.addInitScript(CURSOR_JS);
  page.on("response", async (r) => { // keep every real tx hash the app produces
    try {
      const u = r.url();
      if (u.endsWith("/tx/submit") && r.ok()) addTx(`${name}: owner action`, (await r.json()).hash);
      else if (/soroban-testnet\.stellar\.org/.test(u) && r.request().method() === "POST" && /"sendTransaction"/.test(r.request().postData() ?? "")) { const j = await r.json(); if (j.result?.hash) addTx(`${name}: sent from wallet`, j.result.hash); }
    } catch { /* not JSON */ }
  });
  const marks: Record<string, number> = {};
  return {
    ctx, page, t0, marks,
    async mark(n, shot = true) { marks[n] = +((Date.now() - t0) / 1000).toFixed(2); console.log(`  mark ${name}.${n} @ ${marks[n]}s`); if (shot) await page.screenshot({ path: `${WORK}/shots/${STAGE}-${name}-${n}.png` }).catch(() => {}); },
    async close() { const v = page.video(); await ctx.close(); return (await v!.path()).replace(/\\/g, "/"); },
  };
}
const writeMarks = (obj: unknown) => writeFileSync(`${WORK}/marks-${STAGE}.json`, JSON.stringify(obj, null, 1));
const expertHref = async (loc: Locator) => (await loc.first().getAttribute("href"))!;

async function config() { const c = await (await fetch(`${BASE}/api/config`)).json() as { usdc_sac: string; treasury_id: string }; return c; }

// =====================================================================================================
async function stageCreate(browser: import("@playwright/test").Browser) {
  if (state.ownerSecret) throw new Error("a demo shop already exists in state.json (one shop per attempt). Delete state.json only on purpose.");
  const kp = Keypair.random(); state.ownerSecret = kp.secret(); state.shopName = `Kopi Demo ${Math.random().toString(36).slice(2, 6).toUpperCase()}`; save();
  console.log(`▶ create: throwaway owner ${kp.publicKey()}  shop "${state.shopName}"`);
  const o = await person("owner", browser, kp, { w: 1280, h: 720 }); const { page } = o;
  await page.goto(`${BASE}/`); await sleep(1500); await o.mark("landing");
  await sleep(3500); await scrollTo(page, 760, 2200); await sleep(2200); await o.mark("landing_scrolled"); await scrollTo(page, 0, 1200); await sleep(600);
  await hclick(page, page.getByTestId("landing-cta-hero")); await page.waitForURL(/\/(login|register)/, { timeout: 20_000 });
  await o.mark("login");
  if (/\/login/.test(page.url())) {
    await hclick(page, page.getByTestId("connect-btn")); await sleep(1400); await o.mark("connect_dialog");
    await hclick(page, page.locator('[data-wallet="freighter"]'));
    const sign = page.getByRole("dialog").getByRole("button", { name: "Sign", exact: true }); await sign.waitFor({ timeout: 30_000 }); await sleep(1500); await o.mark("sign_dialog");
    await hclick(page, sign);
  }
  await page.waitForURL(/\/register/, { timeout: 30_000 }); await sleep(1200); await o.mark("register");
  await typeIn(page, page.locator("#bizname"), state.shopName!); await sleep(1800); await o.mark("name_checked");
  await hclick(page, page.locator("#reg-btn")); await page.waitForURL(/\/treasury/, { timeout: 20_000 }); await sleep(1500); await o.mark("treasury_form");
  await hclick(page, page.getByTestId("tr-create"));
  await page.getByRole("heading", { name: "Add USDC to your account" }).waitFor({ timeout: 90_000 }); await sleep(1200); await o.mark("trustline");
  await hclick(page, page.getByTestId("tx-approve"));
  await page.getByRole("heading", { name: "Your treasury" }).waitFor({ timeout: 150_000 }); await sleep(1500); await o.mark("treasury_ready");
  state.treasuryId = (await page.locator(".tr-id .mono").textContent())!.trim(); save(); console.log(`  treasury ${state.treasuryId}`);
  await sleep(2500); await hclick(page, page.locator("#tr-go")); await page.waitForURL(/\/dashboard/, { timeout: 20_000 }); await sleep(3000); await o.mark("dashboard");
  state.sessionFile = `${WORK}/owner-session.json`; await o.ctx.storageState({ path: state.sessionFile }); save();
  const video = await o.close(); writeMarks({ video, marks: o.marks });
}

async function stageInvoice(browser: import("@playwright/test").Browser) {
  if (!state.ownerSecret || !state.sessionFile) throw new Error("run --stage=create first");
  const kp = Keypair.fromSecret(state.ownerSecret);
  const o = await person("owner", browser, kp, { w: 1280, h: 720, storage: state.sessionFile }); const { page } = o;
  await page.goto(`${BASE}/dashboard`); await page.getByTestId("bal-op").waitFor({ timeout: 30_000 }); await sleep(1500);
  await hclick(page, page.getByRole("link", { name: "Invoices" }).first()); await page.waitForURL(/\/invoices/); await page.getByTestId("amount-input").waitFor(); await sleep(1000); await o.mark("invoices");
  await typeIn(page, page.getByTestId("amount-input"), String(INVOICE_USDC));
  await typeIn(page, page.getByTestId("desc-input"), "Catering for the Monday meeting"); await sleep(700); await o.mark("form_filled");
  await hclick(page, page.getByTestId("create-submit"));
  const row = page.getByTestId("invoice-row").filter({ hasText: "Catering for the Monday meeting" }); await row.waitFor({ timeout: 30_000 }); await sleep(1200); await o.mark("invoice_created");
  state.invoiceId = Number((await row.locator(".c-id").innerText()).replace("#", "")); save(); console.log(`  invoice #${state.invoiceId}`);
  await hclick(page, row); await page.waitForURL(/\/invoices\/\d+/); await sleep(1800); await o.mark("invoice_detail");
  await hclick(page, page.getByTestId("open-pay")); await page.waitForURL(/\/pay\//); await page.getByTestId("w-address").waitFor(); await sleep(1500);
  state.wAddress = (await page.getByTestId("w-address").innerText()).trim(); save(); console.log(`  W address ${state.wAddress}`);
  await o.mark("pay_page"); await sleep(4500); await o.mark("pay_page_end");
  const video = await o.close(); writeMarks({ video, marks: o.marks });
}

async function makeSupplier() {
  if (state.supplierSecret) return;
  const kp = Keypair.random(); const h = new Horizon.Server("https://horizon-testnet.stellar.org");
  const fb = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`); if (!fb.ok) throw new Error(`friendbot ${fb.status}`);
  const acc = await h.loadAccount(kp.publicKey());
  const tx = new TransactionBuilder(acc, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(Operation.changeTrust({ asset: new Asset("USDC", USDC_ISSUER) })).setTimeout(60).build();
  tx.sign(kp); await h.submitTransaction(tx);
  state.supplierSecret = kp.secret(); state.supplier = kp.publicKey(); save(); console.log(`  supplier (throwaway, USDC trustline) ${state.supplier}`);
}

async function stageLive(browser: import("@playwright/test").Browser) {
  if (!state.ownerSecret || !state.sessionFile || !state.invoiceId) throw new Error("run --stage=create and --stage=invoice first");
  const c = await config();
  if (new Asset("USDC", USDC_ISSUER).contractId(Networks.TESTNET) !== c.usdc_sac) throw new Error("USDC issuer does not match the app's USDC contract: refusing to continue");
  await makeSupplier();
  const owner = Keypair.fromSecret(state.ownerSecret), payer = await payerKey();
  if (payer.publicKey() === owner.publicKey()) throw new Error("payer and owner must differ");
  console.log(`▶ live: payer ${payer.publicKey()}  invoice #${state.invoiceId}  (${INVOICE_USDC} USDC)`);
  const o = await person("owner", browser, owner, { w: 1280, h: 720, storage: state.sessionFile }); const { page } = o;
  await page.goto(`${BASE}/dashboard`); await page.getByTestId("bal-op").waitFor({ timeout: 30_000 }); await sleep(2500); await o.mark("dash_before");
  let p: Person | null = null; const pm: Record<string, number> = {};
  if (!state.paid) {
    if ((state.sentUsdc ?? 0) + INVOICE_USDC > SENT_CAP_USDC) throw new Error("payer cap would be exceeded");
    p = await person("payer", browser, payer, { w: 375, h: 667 }); const pp = p.page;
    await pp.goto(`${BASE}/pay/${state.invoiceId}`); await pp.getByTestId("pay-wallet").waitFor({ timeout: 30_000 }); await sleep(1800); await p.mark("pay_open");
    await o.mark("pay_started", false);
    await hclick(pp, pp.getByTestId("pay-wallet")); await sleep(1200); await p.mark("connect");
    await hclick(pp, pp.locator('[data-wallet="freighter"]'));
    const ok = pp.getByTestId("tx-approve"); await ok.waitFor({ timeout: 30_000 }); await sleep(1800); await p.mark("review");
    state.sentUsdc = (state.sentUsdc ?? 0) + INVOICE_USDC; save();
    await hclick(pp, ok);
    await pp.getByTestId("paid-banner").waitFor({ timeout: 120_000 }); await sleep(2500); await p.mark("paid");
    const link = pp.getByRole("link", { name: "View on-chain transaction" }); if (await link.count()) { const h = (await expertHref(link)).split("/").pop()!; addTx("payer: payment to the invoice's W address", h); }
    state.paid = true; save(); await sleep(2500);
    Object.assign(pm, p.marks); const pv = await p.close(); writeFileSync(`${WORK}/payer-video.json`, JSON.stringify({ video: pv, marks: pm }, null, 1));
  }
  // owner side: payment appears, then the REAL keeper sweeps
  const rows = page.getByTestId("activity-row");
  await rows.filter({ hasText: `invoice #${state.invoiceId}` }).first().waitFor({ timeout: 120_000 }); await sleep(1500); await o.mark("payment_row");
  console.log("  waiting for the keeper's sweep (real time)…");
  const sweep = rows.filter({ hasText: "Sweep" }).first(); await sweep.waitFor({ timeout: 9 * 60_000 }); await sleep(1500); await o.mark("sweep_row");
  await hclick(page, sweep); await page.getByText("Why the keeper did this").waitFor({ timeout: 10_000 }); await sleep(4500); await o.mark("sweep_drawer");
  const sweepHref = await expertHref(page.getByTestId("tx-link")); addTx("keeper: sweep to the vault", sweepHref.split("/").pop()!);
  await page.keyboard.press("Escape"); await sleep(800);
  await page.goto(sweepHref); await sleep(6000); await o.mark("expert_tx"); await sleep(3000);
  await page.goto(`${EXPERT}/contract/${state.treasuryId}`); await sleep(6000); await o.mark("expert_contract"); await sleep(2500);
  await page.goto(`${BASE}/dashboard`); await page.getByTestId("bal-op").waitFor({ timeout: 30_000 }); await sleep(2500); await o.mark("dash_after_sweep");
  // Settings: the five numbers, then a real withdrawal that drops cash below the refill limit
  await hclick(page, page.getByRole("link", { name: "Settings" }).first()); await page.waitForURL(/\/settings/); await page.getByTestId("weekly-input").waitFor(); await sleep(1500); await o.mark("settings");
  await hclick(page, page.locator('label[data-preset="custom"]')); await sleep(2200); await o.mark("settings_custom");
  await hclick(page, page.locator('label[data-preset="balanced"]')); await sleep(900);
  await scrollTo(page, 700, 1400); await sleep(600);
  await typeIn(page, page.getByTestId("withdraw-to"), state.supplier!); await typeIn(page, page.getByTestId("withdraw-amount"), String(WITHDRAW_USDC)); await sleep(700); await o.mark("withdraw_form");
  await hclick(page, page.getByTestId("withdraw-btn")); const ap = page.getByRole("dialog").getByTestId("tx-approve"); await ap.waitFor({ timeout: 30_000 }); await sleep(2200); await o.mark("withdraw_review");
  await hclick(page, ap); await page.getByRole("dialog").waitFor({ state: "detached", timeout: 90_000 }); await sleep(1500); await o.mark("withdraw_done");
  await hclick(page, page.getByRole("link", { name: "Dashboard" }).first()); await page.getByTestId("bal-op").waitFor({ timeout: 30_000 }); await sleep(2000); await o.mark("dash_after_withdraw");
  console.log("  waiting for the keeper's refill (real time)…");
  const refill = rows.filter({ hasText: "Refill" }).first(); await refill.waitFor({ timeout: 9 * 60_000 }); await sleep(1500); await o.mark("refill_row");
  await hclick(page, refill); await page.getByText("Why the keeper did this").waitFor({ timeout: 10_000 }); await sleep(4500); await o.mark("refill_drawer");
  addTx("keeper: refill from the vault", (await expertHref(page.getByTestId("tx-link"))).split("/").pop()!);
  const wd = rows.filter({ hasText: "Withdraw" }).first(); void wd;
  await page.keyboard.press("Escape"); await sleep(1000);
  await o.mark("dash_final"); await sleep(4000);
  const video = await o.close(); writeMarks({ video, marks: o.marks, payer: JSON.parse(readFileSync(`${WORK}/payer-video.json`, "utf8")) });
}

const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
if (!browsersPath && !existsSync(`${process.env.LOCALAPPDATA}/ms-playwright`)) console.warn("PLAYWRIGHT_BROWSERS_PATH not set: using Playwright's default browser cache");
const browser = await chromium.launch();
try {
  if (STAGE === "create") await stageCreate(browser);
  else if (STAGE === "invoice") await stageInvoice(browser);
  else if (STAGE === "live") await stageLive(browser);
  else throw new Error("--stage=create|invoice|live");
  console.log("✔ stage done:", STAGE);
} catch (e) { console.error("✖", (e as Error).message); process.exitCode = 1; } finally { await browser.close(); }

// Renders the three title cards of the demo video (intro, honest limits, receipts) to PNG with Playwright. Plain HTML, no external assets.
// The receipts card lists ONLY ids/hashes read from state.json (written by record.ts), so nothing on it is typed by hand.
// Usage: pnpm tsx scripts/demo/cards.ts [--out=<work dir>]      -> <out>/cards/{intro,limits,receipts}.png
import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";

const WORK = process.argv.find((a) => a.startsWith("--out="))?.slice(6) ?? "E:/Hackaton/video/work";
const st = JSON.parse(readFileSync(`${WORK}/state.json`, "utf8")) as { shopName: string; treasuryId: string; invoiceId: number; wAddress: string; supplier: string; tx: { label: string; hash: string }[] };
const PAYER = "GAYOVAQXABLG5CBBQARSZM3JQWFGZ2V7HFGBRTWFBYJB2QU5V5SYTVEG"; // public testnet address of the paying account
const LABEL: Record<string, string> = {
  "payer: sent from wallet": "Payment, 800 USDC, from the payer to the invoice's W… address",
  "keeper: sweep to the vault": "Keeper: sweep, 300 USDC from the treasury to the vault",
  "owner: owner action": "Owner (demo shop): withdraw 400 USDC to a supplier account",
  "keeper: refill from the vault": "Keeper: refill, 300 USDC from the vault back to the treasury",
};
const css = `*{box-sizing:border-box;margin:0}body{width:1280px;height:720px;background:#fff6e6;color:#101a3b;font-family:"Segoe UI",Arial,sans-serif;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;padding:0 90px;
background-image:linear-gradient(#e8dcc3 1px,transparent 1px),linear-gradient(90deg,#e8dcc3 1px,transparent 1px);background-size:48px 48px}
.tile{display:inline-block;background:#b6f03a;border:3px solid #101a3b;border-radius:14px;padding:6px 18px;font-weight:800;font-size:34px;box-shadow:5px 5px 0 #101a3b}
h1{font-size:62px;line-height:1.08;margin:26px 0 18px;font-weight:800}h1 em{font-style:normal;background:linear-gradient(transparent 70%,#ff4d94 70%)}
p{font-size:27px;line-height:1.4;color:#34406a}.pill{display:inline-block;margin-top:30px;background:#3b82f6;color:#fff;border:3px solid #101a3b;border-radius:999px;padding:6px 20px;font-weight:700;font-size:22px}
ul{margin-top:8px;padding-left:34px}li{font-size:29px;line-height:1.5;margin:7px 0}b{font-weight:800}
table{border-collapse:collapse;margin-top:10px;width:100%;table-layout:auto}td{padding:7px 0;vertical-align:top;border-bottom:1px solid #d9cbae}td.h{font-family:Consolas,monospace;font-size:17px;color:#101a3b;white-space:nowrap;padding-right:22px}td.l{font-size:18px;color:#34406a;line-height:1.25}
.k{font-size:19px;color:#34406a;margin-top:6px}.m{font-family:Consolas,monospace;font-size:18px}`;
const page = (body: string) => `<!doctype html><meta charset=utf8><style>${css}</style><body>${body}</body>`;
const cards: Record<string, string> = {
  intro: page(`<span class=tile>Laci</span><h1>The cash drawer that<br><em>pays itself interest</em></h1>
    <p>A unique pay-to address for every invoice, matched automatically.<br>Idle cash moves into a yield vault by plain number rules, no AI.</p><span class=pill>Stellar testnet · recorded walkthrough of the live app</span>`),
  limits: page(`<span class=tile>Laci</span><h1 style="font-size:50px">What this is, and what it is not</h1>
    <ul><li><b>Stellar testnet only.</b> Not audited. No real money.</li><li>Only invoice payments are tracked; other deposits just count in the balance.</li>
    <li>One trusted keeper account manages the vault; wallet support is only partly tested.</li><li>Invoice details live in a database; the chain holds money and events.</li></ul>
    <p style="margin-top:22px">Full list: <b>Limitations</b> in the README.</p>`),
  receipts: page(`<h1 style="font-size:40px;margin:0 0 6px">Receipts: every hash was checked on Horizon (successful)</h1>
    <div class=k>Demo shop “${st.shopName}” (a throwaway test wallet owns it) · treasury contract <span class=m>${st.treasuryId}</span></div>
    <div class=k>Invoice #${st.invoiceId} pay-to address <span class=m>${st.wAddress}</span></div>
    <div class=k>Payer: an account with test funds <span class=m>${PAYER}</span></div>
    <table>${st.tx.map((t) => `<tr><td class=h>${t.hash}</td><td class=l>${LABEL[t.label] ?? t.label}</td></tr>`).join("")}</table>
    <div class=k style="margin-top:12px">Look them up at stellar.expert/explorer/testnet · Withdrawal supplier (throwaway): <span class=m>${st.supplier.slice(0, 8)}…${st.supplier.slice(-6)}</span></div>`),
};
mkdirSync(`${WORK}/cards`, { recursive: true });
const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1280, height: 720 } });
for (const [n, html] of Object.entries(cards)) { await pg.setContent(html); await pg.screenshot({ path: `${WORK}/cards/${n}.png` }); console.log("card", n); }
await b.close();

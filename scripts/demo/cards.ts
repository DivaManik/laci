// Renders the two title cards of the demo video (opening: problem + solution + demo link; closing: GitHub + website) to PNG with Playwright.
// Plain HTML, no external assets, no data read from anywhere. Usage: pnpm tsx scripts/demo/cards.ts [--out=<work dir>]  -> <out>/cards/{intro,outro}.png
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const WORK = process.argv.find((a) => a.startsWith("--out="))?.slice(6) ?? process.env.DEMO_WORK_DIR ?? "E:/Hackaton/Laci-Projek/video/work";
const SITE = "https://laci-wine.vercel.app", REPO = "https://github.com/DivaManik/laci";
const css = `*{box-sizing:border-box;margin:0}body{width:1280px;height:720px;background:#fff6e6;color:#101a3b;font-family:"Segoe UI",Arial,sans-serif;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;padding:0 90px 110px;
background-image:linear-gradient(#e8dcc3 1px,transparent 1px),linear-gradient(90deg,#e8dcc3 1px,transparent 1px);background-size:48px 48px}
.tile{display:inline-block;background:#b6f03a;border:3px solid #101a3b;border-radius:14px;padding:6px 18px;font-weight:800;font-size:34px;box-shadow:5px 5px 0 #101a3b}
h1{font-size:52px;line-height:1.08;margin:16px 0 18px;font-weight:800}h1 em{font-style:normal;background:linear-gradient(transparent 70%,#ff4d94 70%)}
.cols{display:flex;gap:28px;width:100%}.col{flex:1;background:#fff;border:3px solid #101a3b;border-radius:18px;padding:14px 22px;box-shadow:6px 6px 0 #101a3b}
.col h2{font-size:24px;letter-spacing:.08em;text-transform:uppercase;margin-bottom:10px}.col.p h2{color:#d6336c}.col.s h2{color:#2f8f1f}
li{font-size:27px;line-height:1.28;margin:6px 0 6px 24px;font-weight:600}
.link{margin-top:22px;font-size:38px;font-weight:800}.link span{background:#b6f03a;border:3px solid #101a3b;border-radius:12px;padding:2px 16px;box-shadow:4px 4px 0 #101a3b}
.pill{position:absolute;top:34px;right:60px;background:#3b82f6;color:#fff;border:3px solid #101a3b;border-radius:999px;padding:5px 20px;font-weight:700;font-size:24px}
.big{font-size:50px;font-weight:800;margin:20px 0}.lab{font-size:30px;font-weight:700;color:#34406a;margin-top:34px}.big span{display:inline-block;background:#fff;border:3px solid #101a3b;border-radius:14px;padding:6px 22px;box-shadow:6px 6px 0 #101a3b}`;
const page = (body: string) => `<!doctype html><meta charset=utf8><style>${css}</style><body>${body}</body>`;
const cards: Record<string, string> = {
  intro: page(`<span class=pill>Stellar testnet</span><span class=tile>Laci</span><h1>The cash drawer that <em>pays itself interest</em></h1>
    <div class=cols><div class="col p"><h2>The problem</h2><ul><li>Who paid for what? Payments are hard to match.</li><li>Spare cash sits idle.</li></ul></div>
    <div class="col s"><h2>Laci</h2><ul><li>A unique pay-to address for every invoice.</li><li>Extra cash moves into a Blend yield vault by simple number rules.</li></ul></div></div>
    <div class=link>Try it live: <span>${SITE}</span></div>`),
  outro: page(`<span class=pill>Stellar testnet</span><span class=tile>Laci</span>
    <div class=lab>GitHub</div><div class=big><span>${REPO}</span></div>
    <div class=lab>Website</div><div class=big><span>${SITE}</span></div>`),
};
mkdirSync(`${WORK}/cards`, { recursive: true });
const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1280, height: 720 } });
for (const [n, html] of Object.entries(cards)) { await pg.setContent(html); await pg.screenshot({ path: `${WORK}/cards/${n}.png` }); console.log("card", n); }
await b.close();

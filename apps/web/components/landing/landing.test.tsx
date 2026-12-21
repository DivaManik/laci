// T-HOME-01..04: the landing page (route /). Static render + the facts it prints must match the repo's own records.
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { routeKey } from "../Shell";
import { Landing } from "./Landing";
import { CONTRACTS, PLANS, RECEIPTS, REPO_URL, txUrl } from "./landing-data";

const repo = (p: string) => readFileSync(new URL(`../../../../${p}`, import.meta.url), "utf8");
const html = renderToStaticMarkup(<Landing />);

describe("T-HOME-01 route key", () => {
  it("/ is the landing page; the other routes keep their key", () => {
    expect(routeKey("/")).toBe("home");
    expect(routeKey("/dashboard")).toBe("dashboard"); expect(routeKey("/invoices/12")).toBe("invoice"); expect(routeKey("/pay/9")).toBe("pay"); expect(routeKey("/login")).toBe("login");
  });
});

describe("T-HOME-02 the page", () => {
  it("renders the headline, a Testnet badge and three CTAs that go to /dashboard", () => {
    expect(html).toContain("The cash drawer that pays itself");
    expect(html).toContain("Testnet");
    for (const id of ["landing-cta-nav", "landing-cta-hero", "landing-cta-band"]) expect(html).toMatch(new RegExp(`data-testid="${id}" href="/dashboard"`));
  });
  it("has no placeholder links and no leftover mockup data", () => {
    expect(html).not.toMatch(/href="#"/);
    expect(html).not.toContain("../Laci-mockup"); expect(html).not.toContain("laci.test"); expect(html).not.toContain("Brew &amp; Co"); expect(html).not.toContain("Demo video");
    for (const fake of ["302.00", "3,250", "a41f", "7d08", "c93a", "5be2", "Maya", "Kofi", "Lena", "Harbor Books", "matched in 4 s", "Careful", "Growth"]) expect(html, fake).not.toContain(fake);
  });
  it("links to the real repository", () => { expect(html).toContain(`href="${REPO_URL}"`); expect(REPO_URL).toBe("https://github.com/DivaManik/laci"); });
});

describe("T-HOME-03 on-chain facts match the repo records", () => {
  const dep = JSON.parse(repo("docs/deployments.testnet.json")) as { registry: { registry_id: string }; treasuries: { vault: string }[] };
  const readme = repo("README.md");
  it("vault, strategy and registry IDs", () => {
    const c = Object.fromEntries(CONTRACTS.map((k) => [k.key, k.id]));
    expect(repo("docs/vault-integration-2026-12-21.md")).toContain(c.vault); // our own vault (keeper = manager); treasuries in deployments.testnet.json still list the old team vault
    expect(dep.registry.registry_id).toBe(c.registry);
    expect(readme).toContain(c.strategy);
    for (const k of CONTRACTS) expect(html).toContain(`https://stellar.expert/explorer/testnet/contract/${k.id}`);
  });
  it("every receipt hash is in a recorded run log with the same amount, and links to the explorer", () => {
    const invest = repo("docs/vault-integration-2026-12-21.run.txt"), spike = repo("docs/defindex-vault-spike-2026-12-21.run.txt");
    const logs: Record<string, string> = { "Invoice paid": invest, "Moved to savings": invest, "Invested in Blend": spike, "Withdrawn from vault": spike };
    for (const r of RECEIPTS) { expect(logs[r.event], r.event).toContain(r.hash); expect(html).toContain(txUrl(r.hash)); }
    expect(invest).toContain("shop B: invoice #1002 300.0000000 USDC paid, tx 9afa21b6");
    expect(invest).toContain(`shop B: sweep 200.0000000 USDC into vault CAPPFOQN… tx ${RECEIPTS[1].hash}`);
    expect(spike).toContain("rebalance Invest 100.0000000 USDC");
    expect(spike).toContain("withdraw 299999794 shares"); expect(spike).toContain('returned ["299999841"]');
    expect(RECEIPTS.map((r) => r.event)).not.toContain("Refund"); // no refund tx touches our vault, so no refund card
  });
});

describe("T-HOME-04 cash-rule plans match the presets", () => {
  it("multiples of weekly spending equal packages/shared presets", () => {
    const src = repo("packages/shared/src/presets.ts");
    expect(src).toContain("conservative: [8, 4, 12]"); expect(src).toContain("balanced: [4, 2, 6]"); expect(src).toContain("aggressive: [2, 1, 3]");
    expect(PLANS.map((p) => [p.target * 4, p.refill * 4, p.sweep * 4])).toEqual([[8, 4, 12], [4, 2, 6], [2, 1, 3]]);
  });
});

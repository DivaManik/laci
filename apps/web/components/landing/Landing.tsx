"use client";
// The first screen of the app (route /): a faithful port of the standalone landing mockup. Classes carry the lp- prefix and live in
// app/styles/landing.css, scoped under .lp, so the app screens and this page cannot style each other.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { APP_URL, CONTRACTS, DOCS_URL, PLANS, RECEIPTS, REPO_URL, contractUrl, shortId, txUrl } from "./landing-data";
import { autoChart, heroChart } from "./charts";

/** "btn btn-green" -> "lp-btn lp-btn-green" */
const c = (s: string) => s.split(" ").map((x) => "lp-" + x).join(" ");
const SYM = "/landing/laci-symbol.svg";
const noImg = (e: React.SyntheticEvent<HTMLImageElement>) => e.currentTarget.parentElement?.classList.add("lp-noimg");
const Arrow = () => <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" /></svg>;
const Art = ({ cls, src, children }: { cls: string; src: string; children?: React.ReactNode }) => (
  <div className={c(`${cls} art`)} aria-hidden="true">{children}<img src={src} alt="" className={c("art-img")} onError={noImg} /><span className={c("fb")}><img src={SYM} alt="" /></span></div>
);

export function Landing() {
  const root = useRef<HTMLDivElement>(null);
  const hero = useRef<SVGSVGElement>(null); const auto = useRef<SVGSVGElement>(null);
  const [plan, setPlan] = useState(1); const [drawn, setDrawn] = useState(false);
  const [reduce, setReduce] = useState(false);

  useEffect(() => { setReduce(matchMedia("(prefers-reduced-motion: reduce)").matches); }, []);
  useEffect(() => { document.title = "Laci · The cash drawer that pays itself interest"; }, []);

  // nav shadow, reveal on scroll, pointer parallax, one FAQ open at a time
  useEffect(() => {
    const r = root.current; if (!r) return;
    const nav = r.querySelector(".lp-nav"); const onScroll = () => nav?.classList.toggle("lp-scrolled", scrollY > 8);
    addEventListener("scroll", onScroll, { passive: true }); onScroll();
    const items = [...r.querySelectorAll(".lp-reveal")];
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return;
      e.target.classList.add("lp-in"); io.unobserve(e.target);
      if (e.target.classList.contains("lp-f3")) setDrawn(true);
    }), { threshold: 0.15 });
    if (reduce) { items.forEach((n) => n.classList.add("lp-in")); setDrawn(true); } else items.forEach((n) => io.observe(n));
    const cleanups: (() => void)[] = [];
    if (!reduce && matchMedia("(pointer:fine)").matches) {
      r.querySelectorAll<HTMLElement>(".lp-hero, .lp-cta-band").forEach((sec) => {
        const mv = (e: PointerEvent) => { const b = sec.getBoundingClientRect(); sec.style.setProperty("--mx", ((e.clientX - b.left) / b.width - 0.5).toFixed(3)); sec.style.setProperty("--my", ((e.clientY - b.top) / b.height - 0.5).toFixed(3)); };
        const lv = () => { sec.style.setProperty("--mx", "0"); sec.style.setProperty("--my", "0"); };
        sec.addEventListener("pointermove", mv); sec.addEventListener("pointerleave", lv);
        cleanups.push(() => { sec.removeEventListener("pointermove", mv); sec.removeEventListener("pointerleave", lv); });
      });
    }
    const qa = [...r.querySelectorAll<HTMLDetailsElement>(".lp-qa details")];
    qa.forEach((d) => { const f = () => { if (d.open) qa.forEach((o) => { if (o !== d) o.open = false; }); }; d.addEventListener("toggle", f); cleanups.push(() => d.removeEventListener("toggle", f)); });
    return () => { removeEventListener("scroll", onScroll); io.disconnect(); cleanups.forEach((f) => f()); };
  }, [reduce]);

  useEffect(() => { if (hero.current) heroChart(hero.current, reduce); }, [reduce]);
  useEffect(() => {
    if (!drawn || !auto.current) return;
    const svg = auto.current; const p = PLANS[plan];
    autoChart(svg, p, reduce);
    let t: ReturnType<typeof setTimeout>;
    const rs = () => { clearTimeout(t); t = setTimeout(() => autoChart(svg, p, reduce, false), 150); };
    addEventListener("resize", rs);
    return () => { clearTimeout(t); removeEventListener("resize", rs); };
  }, [drawn, plan, reduce]);

  return (
    <div className="lp" ref={root} id="top">
      <div className={c("bg-grid")} aria-hidden="true" />
      <div className={c("testbar")}><span className={c("dot")} />Testnet</div>

      <header className={c("nav")}>
        <div className={c("wrap nav-in")}>
          <a href="#top" className={c("brand")} aria-label="Laci home"><img src="/landing/laci-lockup.svg" alt="Laci" width={94} height={40} /></a>
          <nav className={c("links")} aria-label="Main">
            <a href="#how">How it works</a><a href="#features">Features</a><a href="#trust">On-chain</a><a href="#faq">FAQ</a>
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
          </nav>
          <Link className={c("btn btn-green btn-sm")} href={APP_URL} data-testid="landing-cta-nav">Launch app</Link>
        </div>
      </header>

      <main>
        {/* HERO */}
        <section className={c("hero")}>
          <div className={c("shapes")} aria-hidden="true"><span className={c("shape sh-circle")} /><span className={c("shape sh-square")} /><span className={c("shape sh-pill")} /><span className={c("shape sh-ring")} /><span className={c("shape sh-plus")} /><span className={c("shape sh-tri")} /></div>
          <div className={c("wrap hero-grid")}>
            <div className={c("hero-copy")}>
              <p className={c("eyebrow")}>Cash autopilot for merchants</p>
              <h1 data-testid="landing-title">The cash drawer that pays itself <span className={c("hl")}>interest.</span></h1>
              <p className={c("lede")}>Every invoice gets its own payment link. Payments are matched automatically. Spare cash earns while you sleep.</p>
              <div className={c("ctas")}>
                <Link className={c("btn btn-green")} href={APP_URL} data-testid="landing-cta-hero">Launch app <Arrow /></Link>
                <a className={c("btn btn-ghost")} href="#how">See how it works</a>
              </div>
            </div>
            <div className={c("hero-visual")}>
              <Art cls="hero-art" src="/landing/img/laci-hero.webp" />
              <div className={c("dash")} aria-label="Laci dashboard">
                <div className={c("dash-top")}><div className={c("dash-biz")}><img src={SYM} alt="" width={22} height={22} /><b>Your store</b><span className={c("chip chip-test")}>Testnet</span></div></div>
                <div className={c("dash-chart")}>
                  <div className={c("chart-head")}><span>Operating balance</span><span className={c("legend")}><i />Available cash</span></div>
                  <svg className={c("area")} ref={hero} viewBox="0 0 560 150" preserveAspectRatio="none" aria-hidden="true" />
                </div>
                <div className={c("activity")}>
                  <div className={c("act-head")}><span>Recent activity</span><a href="#trust">View on-chain</a></div>
                  <ul>
                    <li><span className={c("ico ico-in")} /><div><b>Invoice paid</b><small>Matched by its own address</small></div></li>
                    <li><span className={c("ico ico-save")} /><div><b>Moved to savings</b><small>Cash above the sweep limit</small></div></li>
                    <li><span className={c("ico ico-back")} /><div><b>Brought back</b><small>Cash below the refill limit</small></div></li>
                  </ul>
                </div>
              </div>
              <div className={c("float float-paid")}>
                <span className={c("check")}><svg viewBox="0 0 16 16"><path d="M3.5 8.5 6.5 11.5 12.5 5" /></svg></span>
                <div><b>Invoice paid ✓</b><small>Matched to its invoice</small></div>
              </div>
              <div className={c("float float-save")}>
                <span className={c("sprout")}><img src="/landing/laci-symbol-white.svg" alt="" /></span>
                <div><b>Moved to savings</b><small>Cash above your limit</small></div>
              </div>
            </div>
          </div>
        </section>

        {/* ON-CHAIN STRIP (was the demo-numbers ticker) */}
        <section className={c("ticker")} aria-label="Testnet contracts">
          <div className={c("wrap ticker-in")}>
            <span className={c("tick-label")}><span className={c("live")} />Testnet contracts</span>
            {CONTRACTS.map((k) => (
              <a key={k.key} className={c("tick tick-link")} href={contractUrl(k.id)} target="_blank" rel="noopener noreferrer" data-testid={`landing-contract-${k.key}`}>
                <span>{k.label}</span><b className={c("num")}>{shortId(k.id)}</b>
              </a>))}
          </div>
        </section>

        {/* PROBLEM */}
        <section className={c("section")} id="problem">
          <div className={c("wrap")}>
            <div className={c("sec-head")}>
              <p className={c("eyebrow")}>The problem</p>
              <h2>Getting paid is easy. Keeping track is not.</h2>
              <p className={c("sub")}>Small shops lose hours every week matching transfers by hand, and the cash in the drawer just sits there.</p>
            </div>
            <div className={c("cards3")}>
              <article className={c("card prob reveal")}>
                <div className={c("prob-vis")}>
                  <div className={c("mini-row")}><span>Incoming transfer</span><span className={c("q")}>?</span></div>
                  <div className={c("mini-row")}><span>Incoming transfer</span><span className={c("q")}>?</span></div>
                  <div className={c("mini-row dim")}><span>Which invoice?</span></div>
                </div>
                <h3>Payments get mixed up</h3>
                <p>Two customers send the same amount on the same day. Now you guess who paid what.</p>
              </article>
              <article className={c("card prob reveal")}>
                <div className={c("prob-vis")}>
                  <div className={c("field")}><label>Amount</label><span>USDC</span></div>
                  <div className={c("field empty")}><label>Payment note</label><span>(empty)</span></div>
                  <div className={c("warn")}>No invoice number. Match by hand.</div>
                </div>
                <h3>Forgotten payment notes</h3>
                <p>Customers skip the note field, so a payment arrives with nothing to tie it to an order.</p>
              </article>
              <article className={c("card prob reveal")}>
                <div className={c("prob-vis")}>
                  <div className={c("idle")}><span>Cash in the drawer</span></div>
                  <svg viewBox="0 0 220 44" className={c("flat")} aria-hidden="true"><path d="M0 30 H220" /></svg>
                  <div className={c("idle-earn")}><span>Earned</span><b>0</b></div>
                </div>
                <h3>Idle cash earns nothing</h3>
                <p>Money you won&apos;t need for weeks waits in your account instead of working for you.</p>
              </article>
            </div>
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section className={c("section how")} id="how">
          <div className={c("wrap")}>
            <div className={c("sec-head center")}>
              <p className={c("eyebrow")}>How it works</p>
              <h2>Three steps. The last one runs itself.</h2>
            </div>
            <div className={c("flow")}>
              <svg className={c("flow-lines")} viewBox="0 0 1200 220" preserveAspectRatio="none" aria-hidden="true"><path className={c("fl")} d="M330 110 H470" /><path className={c("fl")} d="M730 110 H870" /></svg>
              <div className={c("step reveal")}>
                <Art cls="step-art" src="/landing/img/step-1-invoice.webp"><span className={c("n")}>1</span></Art>
                <h3>Create an invoice</h3>
                <div className={c("step-card")}>
                  <div className={c("sc-row")}><span>Invoice</span><b>USDC</b></div>
                  <div className={c("sc-link")}><svg viewBox="0 0 16 16"><path d="M6.5 9.5 9.5 6.5M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 0 1 4.5 9l1-1" /></svg>Payment link and QR</div>
                </div>
                <p>Add the amount and a note. Laci makes a payment link and QR just for this invoice.</p>
              </div>
              <div className={c("step reveal")}>
                <Art cls="step-art" src="/landing/img/step-2-pay.webp"><span className={c("n")}>2</span></Art>
                <h3>Your customer pays</h3>
                <div className={c("step-card")}>
                  <div className={c("sc-row")}><span>Customer pays</span><b>USDC</b></div>
                  <div className={c("sc-bar")}><i /></div>
                </div>
                <p>They pay in dollars (USDC) from a Stellar wallet. No Laci account needed on their side.</p>
              </div>
              <div className={c("step reveal")}>
                <Art cls="step-art" src="/landing/img/step-3-autopilot.webp"><span className={c("n n-green")}>3</span></Art>
                <h3>Laci matches it and manages your cash</h3>
                <div className={c("step-card")}>
                  <div className={c("sc-row")}><span>Invoice</span><span className={c("pill pill-paid")}>Paid</span></div>
                  <div className={c("sc-row small")}><span>Spare cash</span><b className={c("green")}>→ Savings</b></div>
                </div>
                <p>The payment is marked Paid automatically. Cash above your limit moves to savings, and comes back when you need it.</p>
              </div>
            </div>
          </div>
        </section>

        {/* FEATURE 1 */}
        <section className={c("section feature")} id="features">
          <div className={c("wrap")}>
            <div className={c("sec-head")}>
              <p className={c("eyebrow")}>Feature 1</p>
              <h2>Invoices with a payment link and QR</h2>
              <p className={c("sub")}>Enter an amount and a description, pick when it expires. Share the link in chat, or show the QR at the counter.</p>
            </div>
            <div className={c("f1 reveal")}>
              <div className={c("panel inv-form")}>
                <h4>New invoice</h4>
                <div className={c("fld")}><label>Amount (USDC)</label><div className={c("ph")}>0.00</div></div>
                <div className={c("fld")}><label>Description</label><div className={c("ph")}>What is it for?</div></div>
                <div className={c("fld")}><label>Expires in</label><div className={c("ph")}>1 day</div></div>
                <Link className={c("btn btn-green btn-block")} href={APP_URL}>Create invoice</Link>
              </div>
              <div className={c("panel inv-prev")}>
                <div className={c("ip-top")}><div><b>Your store</b><small>Invoice</small></div><span className={c("pill pill-wait")}>Awaiting payment</span></div>
                <div className={c("ip-line")}><span>Description</span><b>USDC</b></div>
                <div className={c("ip-total")}><span>Total due</span><b>USDC</b></div>
                <div className={c("ip-link")}><span>Payment link</span></div>
              </div>
            </div>
          </div>
        </section>

        {/* FEATURE 2 */}
        <section className={c("section feature alt")}>
          <div className={c("wrap")}>
            <div className={c("sec-head")}>
              <p className={c("eyebrow")}>Feature 2</p>
              <h2>Automatic matching</h2>
              <p className={c("sub")}>Each invoice has its own address, so every payment lands on the right invoice. Underpaid, overpaid or late: Laci labels it and tells you what to do.</p>
            </div>
            <div className={c("panel table-panel reveal")}>
              <div className={c("tbl")} role="table">
                <div className={c("tr tr3 th")} role="row"><span>Status</span><span>What Laci shows</span><span>What you do</span></div>
                <div className={c("tr tr3")} role="row"><span><i className={c("pill pill-paid")}>Settled</i></span><span>The payment is matched to its invoice</span><span className={c("hint")}>Nothing</span></div>
                <div className={c("tr tr3")} role="row"><span><i className={c("pill pill-part")}>Partially paid</i></span><span>The amount still remaining</span><span className={c("hint")}>Wait for the rest</span></div>
                <div className={c("tr tr3 tr-flag")} role="row"><span><i className={c("pill pill-over")}>Overpaid</i></span><span>How much was paid over</span><span className={c("hint")}>Approve a refund of the difference from your wallet</span></div>
                <div className={c("tr tr3")} role="row"><span><i className={c("pill pill-exp")}>Expired unpaid</i></span><span>The invoice passed its expiry</span><span className={c("hint")}>Create a new one</span></div>
              </div>
            </div>
          </div>
        </section>

        {/* FEATURE 3 */}
        <section className={c("section feature")}>
          <div className={c("wrap")}>
            <div className={c("sec-head")}>
              <p className={c("eyebrow")}>Feature 3</p>
              <h2>Autopilot cash</h2>
              <p className={c("sub")}>Pick how much cash to keep on hand. Everything above it earns in savings, and comes back on its own when the drawer runs low.</p>
            </div>
            <div className={c("f3 reveal")}>
              <div className={c("panel chart-panel")}>
                <div className={c("cp-head")}>
                  <div><small>Operating balance</small></div>
                  <div className={c("cp-legend")}><span><i className={c("lg-line")} />Balance</span><span><i className={c("lg-dash")} />Target on hand</span></div>
                </div>
                <svg ref={auto} className={c("auto")} viewBox="0 0 640 230" aria-hidden="true" />
              </div>
              <div className={c("plans")} role="radiogroup" aria-label="Cash rules preset">
                {PLANS.map((p, i) => (
                  <button key={p.key} className={c(`plan${plan === i ? " on" : ""}`)} role="radio" aria-checked={plan === i} type="button" onClick={() => setPlan(i)}>
                    <span className={c("radio")} /><div><b>{p.name}</b><small>{p.note}</small></div>{plan === i && <span className={c("sel")}>Selected</span>}
                  </button>))}
              </div>
            </div>
          </div>
        </section>

        {/* ON-CHAIN RECEIPTS */}
        <section className={c("section trust")} id="trust">
          <div className={c("wrap")}>
            <div className={c("sec-head")}>
              <p className={c("eyebrow")}>Proof, not promises</p>
              <h2>Verified on the test network</h2>
              <p className={c("sub")}>Every move Laci makes leaves a public receipt on Stellar. Check them yourself.</p>
            </div>
            <div className={c("panel receipts reveal")}>
              <div className={c("rc th")}><span>Event</span><span>Amount</span><span>Reason</span><span>Transaction</span><span /></div>
              {RECEIPTS.map((r) => (
                <div className={c("rc")} key={r.hash}>
                  <span className={c("ev")}><i className={c(`ico ico-${r.kind}`)} />{r.event}</span><span className={c("num")}>{r.amount}</span><span className={c("why")}>{r.why}</span>
                  <code>{r.hash.slice(0, 4)}…{r.hash.slice(-4)}</code>
                  <a href={txUrl(r.hash)} target="_blank" rel="noopener noreferrer" data-testid="landing-receipt">View receipt</a>
                </div>))}
            </div>
            <div className={c("badges")}>
              <span className={c("badge")}><svg viewBox="0 0 16 16"><path d="M5.5 5 2.5 8l3 3M10.5 5l3 3-3 3" /></svg>Open source</span>
              <span className={c("badge")}><svg viewBox="0 0 16 16"><path d="M3 4h10M3 8h10M3 12h6" /></svg>Rules, not AI: every move comes with a reason</span>
              <span className={c("badge")}><svg viewBox="0 0 16 16"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>Only you can withdraw</span>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className={c("section faq")} id="faq">
          <div className={c("wrap faq-grid")}>
            <div className={c("sec-head")}>
              <p className={c("eyebrow")}>FAQ</p>
              <h2>Questions, answered plainly.</h2>
              <p className={c("faq-more")}>Want the technical details? Read the <a href={DOCS_URL} target="_blank" rel="noopener noreferrer">docs on GitHub</a>.</p>
            </div>
            <div className={c("qa")}>
              <details><summary>Is this real money?<i /></summary><p>No. Laci runs on Stellar&apos;s test network with test USDC.</p></details>
              <details><summary>Where does the yield come from?<i /></summary><p>Savings go into a DeFindex vault that lends USDC through Blend, where borrowers pay interest. The rate changes over time and is never guaranteed.</p></details>
              <details><summary>What if a customer underpays or overpays?<i /></summary><p>An underpaid invoice shows how much is still remaining. An overpaid one shows how much was paid over, and you approve a refund of the difference from your wallet.</p></details>
              <details><summary>Who holds my funds?<i /></summary><p>You do. Your cash sits in a contract that only your wallet can withdraw from. Autopilot can only move money between your cash and your savings, never anywhere else.</p></details>
              <details><summary>Is Laci audited?<i /></summary><p>No. It is a testnet project and has not been audited. The source is on GitHub.</p></details>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className={c("cta-band")}>
          <div className={c("shapes")} aria-hidden="true"><span className={c("shape sh-circle")} /><span className={c("shape sh-square")} /><span className={c("shape sh-pill")} /></div>
          <div className={c("wrap cta-grid")}>
            <div className={c("cta-in")}>
              <h2>Let the drawer do the bookkeeping.</h2>
              <p>Create an invoice, pay it, and watch it turn Paid.</p>
              <Link className={c("btn btn-green btn-lg")} href={APP_URL} data-testid="landing-cta-band">Launch app</Link>
            </div>
            <Art cls="cta-art" src="/landing/img/cta-shop.webp" />
          </div>
        </section>
      </main>

      <footer className={c("foot")}>
        <div className={c("wrap foot-in")}>
          <img src="/landing/laci-lockup.svg" alt="Laci" width={80} height={34} />
          <nav aria-label="Footer"><a href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a><a href={DOCS_URL} target="_blank" rel="noopener noreferrer">Docs</a></nav>
          <div className={c("foot-meta")}><span>Built for Stellar Hacks: Full Orbit</span><span>Testnet</span></div>
        </div>
      </footer>
    </div>
  );
}

// Landing page charts (route /). Ported from the standalone mockup's app.js: the same left-to-right wipe, drawn without any axis numbers,
// because the curves are illustrations of what the product does, not data.
const NS = "http://www.w3.org/2000/svg";
const P = "lp-";

const el = (tag: string, attrs: Record<string, string | number>, parent?: Element) => {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, String(attrs[k]));
  if (parent) parent.appendChild(n);
  return n;
};
const grad = (svg: SVGElement, id: string, op: number) => {
  const g = el("linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 }, el("defs", {}, svg));
  el("stop", { offset: 0, "stop-color": "#19B97A", "stop-opacity": op }, g);
  el("stop", { offset: 1, "stop-color": "#19B97A", "stop-opacity": 0 }, g);
};
const wipeClip = (svg: SVGElement, id: string, x: number, y: number, w: number, h: number, reduce: boolean) => {
  const cp = el("clipPath", { id }, el("defs", {}, svg));
  el("rect", reduce ? { x, y, width: w, height: h } : { class: P + "wipe", x, y, width: w, height: h }, cp);
};
/** One wipe uncovers line and fill together; it starts when the chart scrolls into view. */
const playWipe = (svg: SVGElement, reduce: boolean) => {
  if (reduce || !("IntersectionObserver" in window)) { svg.classList.add(P + "go"); return; }
  const o = new IntersectionObserver((es) => { if (!es.some((e) => e.isIntersecting)) return; o.disconnect(); svg.classList.add(P + "go"); }, { threshold: 0.4 });
  o.observe(svg);
};

const HERO = [140, 140, 152, 152, 160, 148, 148, 165, 170, 170, 182, 176, 176, 190, 198, 205, 205, 212, 220, 214, 230, 238, 238, 250, 262, 262, 275, 284, 297, 302];

export function heroChart(svg: SVGSVGElement, reduce: boolean) {
  svg.innerHTML = "";
  const W = 560, H = 150, min = 100, max = 320;
  grad(svg, "lp-gGreen", 0.22);
  [37, 75, 112].forEach((y) => el("line", { class: P + "grid", x1: 0, x2: W, y1: y, y2: y }, svg));
  const pts = HERO.map((v, i) => [i * (W / (HERO.length - 1)), H - ((v - min) / (max - min)) * H]);
  const d = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  wipeClip(svg, "lp-heroWipe", -4, -4, W + 8, H + 8, reduce);
  const g = el("g", { "clip-path": "url(#lp-heroWipe)" }, svg);
  el("path", { class: P + "fill", d: d + ` L${W} ${H} L0 ${H} Z` }, g);
  el("path", { class: P + "line", d }, g);
  const last = pts[pts.length - 1];
  el("circle", { class: P + "end", cx: last[0], cy: last[1], r: 4.5 }, svg);
  playWipe(svg, reduce);
}

/** Cash-rule illustration. `t`, `r`, `s` = target, refill-below, sweep-above in weeks of spending (the presets). */
export function autoChart(svg: SVGSVGElement, plan: { target: number; refill: number; sweep: number }, reduce: boolean, animate = true) {
  svg.innerHTML = "";
  grad(svg, "lp-gGreen2", 0.18);
  const W = Math.round(Math.max(300, Math.min(640, svg.getBoundingClientRect().width || 640))), H = W < 480 ? 210 : 230, L = 12, R = 12, T = 18, B = 18;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const { target: t, refill: r, sweep: s } = plan;
  const max = s * 1.35;
  const series: [number, number][] = [
    [0, t * 0.85], [1, t * 1.05], [2, t * 1.2], [3, t * 1.4], [4, t + (s - t) * 0.35], [5, t + (s - t) * 0.6], [6, t + (s - t) * 0.8], [7, s * 1.02],
    [8, s * 1.12], [8, t], [9, t * 0.92], [10, t * 0.78], [11, r + (t - r) * 0.35], [12, r * 0.82], [12, t], [13, t], [14, t * 1.04], [15, t * 1.1], [16, t * 1.18],
  ];
  const x = (d: number) => L + d * ((W - L - R) / 16);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  for (let i = 0; i <= 4; i++) el("line", { class: P + "grid", x1: L, x2: W - R, y1: y((max / 4) * i), y2: y((max / 4) * i) }, svg);
  const d = series.map((p, i) => (i ? "L" : "M") + x(p[0]).toFixed(1) + " " + y(p[1]).toFixed(1)).join(" ");
  el("line", { class: P + "thr", x1: L, x2: W - R, y1: y(t), y2: y(t) }, svg);
  wipeClip(svg, "lp-autoWipe", 0, 0, W, H, reduce);
  const wg = el("g", { "clip-path": "url(#lp-autoWipe)" }, svg);
  el("path", { class: P + "fill", d: d + ` L${x(16)} ${y(0)} L${x(0)} ${y(0)} Z` }, wg);
  el("path", { class: P + "line", d }, wg);
  el("circle", { class: P + "mark", cx: x(8), cy: y(s * 1.12), r: 5 }, wg);
  el("circle", { class: P + "mark", cx: x(12), cy: y(r * 0.82), r: 5 }, wg);
  const ann = (cx: number, cy: number, a: string, b: string, dx: number, w: number) => {
    if (cx + dx + w > W - 2) dx = -w - 12;
    const g = el("g", { class: P + "ann", transform: `translate(${cx + dx} ${cy})` }, wg);
    el("rect", { x: 0, y: -15, width: w, height: 30, rx: 9 }, g);
    const t1 = el("text", { x: 10, y: 4 }, g); t1.textContent = a;
    const t2 = el("tspan", { class: P + "g" }, t1); t2.textContent = " " + b;
  };
  ann(x(8), y(s * 1.12), "Moved", "→ savings", 12, 112);
  ann(x(12), y(r * 0.82) + 2, "Brought", "back", 12, 96);
  if (animate) playWipe(svg, reduce); else svg.classList.add(P + "go");
}

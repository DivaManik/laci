"use client";
import { useRef, useState } from "react";
import { clamp, fmt, dayLabel } from "@/lib/format";
import { gridMax, niceTicks, yFmt, type DayPoint, type YieldDay, earnedOf } from "@/lib/chart";

/* ---------- Operating vs vault (dashboard) ---------- */
const CH = { W: 640, H: 250, l: 44, r: 14, t: 14, b: 30 };
export function BalanceChart({ days, year }: { days: DayPoint[]; year: number }) {
  const n = days.length;
  const hi = Math.max(0, ...days.flatMap((d) => [d.op ?? 0, d.vault ?? 0]));
  const max = gridMax(hi);
  const cx = (i: number) => CH.l + (i * (CH.W - CH.l - CH.r)) / (n - 1);
  const cy = (v: number) => CH.t + (1 - v / max) * (CH.H - CH.t - CH.b);
  const first = days.findIndex((d) => d.op !== null);
  const run = (key: "op" | "vault") => days.map((d, i) => ({ i, v: d[key] })).filter((p): p is { i: number; v: number } => p.v !== null && p.i >= first);
  const path = (pts: { i: number; v: number }[]) => pts.map((p, k) => {
    if (!k) return `M${cx(p.i)} ${cy(p.v)}`;
    const q = pts[k - 1], mx = (cx(q.i) + cx(p.i)) / 2;
    return `C${mx} ${cy(q.v)} ${mx} ${cy(p.v)} ${cx(p.i)} ${cy(p.v)}`;
  }).join(" ");
  const op = run("op"), vault = run("vault");
  const fill = (pts: typeof op) => (pts.length > 1 ? `${path(pts)} L${cx(pts[pts.length - 1].i)} ${cy(0)} L${cx(pts[0].i)} ${cy(0)} Z` : "");
  const every = n > 7 ? 5 : 1;
  const [hov, setHov] = useState<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null); const svg = useRef<SVGSVGElement>(null);
  const move = (e: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect(); const sx = ((e.clientX - r.left) / r.width) * CH.W;
    setHov(clamp(Math.round(((sx - CH.l) / (CH.W - CH.l - CH.r)) * (n - 1)), 0, n - 1));
  };
  const h = hov === null ? null : days[hov]; const hasData = h && h.op !== null;
  let tip: React.CSSProperties = { opacity: 0 };
  if (hasData && wrap.current && svg.current) {
    const r = svg.current.getBoundingClientRect(), wr = wrap.current.getBoundingClientRect();
    tip = { opacity: 1, left: clamp(r.left - wr.left + (cx(hov!) / CH.W) * r.width, 70, wr.width - 70), top: r.top - wr.top + (cy(Math.max(h!.op!, h!.vault!)) / CH.H) * r.height };
  }
  const last = days[n - 1];
  return (
    <div className="chart-wrap chart" id="chart" data-testid="chart" ref={wrap}>
      <svg ref={svg} viewBox={`0 0 ${CH.W} ${CH.H}`} role="img" aria-label={`Operating balance ends at ${fmt(last.opS ?? "0")} USDC; vault balance ends at ${fmt(last.vaultS ?? "0")} USDC.`} onPointerMove={move} onPointerLeave={() => setHov(null)}>
        <g className="grid">{[0, 1, 2, 3, 4].map((k) => k * max / 4).map((v) => <g key={v}><line x1={CH.l} x2={CH.W - CH.r} y1={cy(v)} y2={cy(v)} /><text x={CH.l - 10} y={cy(v) + 4} textAnchor="end">{v}</text></g>)}</g>
        {days.map((d, i) => ((n - 1 - i) % every === 0 ? <text key={i} x={cx(i)} y={CH.H - 8} textAnchor="middle">{d.label}</text> : null))}
        <defs><clipPath id="chartWipe"><rect className="wipe" x={CH.l - 4} y="0" width={CH.W - CH.l - CH.r + 8} height={CH.H} /></clipPath></defs>
        <g clipPath="url(#chartWipe)">
          {fill(op) && <path d={fill(op)} fill="#B4F03C" fillOpacity=".6" />}
          {fill(vault) && <path d={fill(vault)} fill="#3A86FF" fillOpacity=".62" />}
          {vault.length > 1 && <path className="line" d={path(vault)} stroke="#0B4FC2" />}
          {op.length > 1 && <path className="line" d={path(op)} stroke="#0F1B3D" />}
        </g>
        {hasData && <line className="cross" y1={CH.t} y2={CH.H - CH.b} x1={cx(hov!)} x2={cx(hov!)} style={{ opacity: 1 }} />}
        {hasData && <circle className="pt vt" r="5" fill="#3A86FF" stroke="#0F1B3D" strokeWidth="2.5" cx={cx(hov!)} cy={cy(h!.vault!)} style={{ opacity: 1 }} />}
        {hasData && <circle className="pt op" r="5" fill="#B4F03C" stroke="#0F1B3D" strokeWidth="2.5" cx={cx(hov!)} cy={cy(h!.op!)} style={{ opacity: 1 }} />}
        {!hasData && <line className="cross" y1={CH.t} y2={CH.H - CH.b} x1="0" x2="0" />}
        {op.length === 1 && <circle r="5" fill="#B4F03C" stroke="#0F1B3D" strokeWidth="2.5" cx={cx(op[0].i)} cy={cy(op[0].v)} />}
        {vault.length === 1 && <circle r="5" fill="#3A86FF" stroke="#0F1B3D" strokeWidth="2.5" cx={cx(vault[0].i)} cy={cy(vault[0].v)} />}
      </svg>
      <div className="chart-tip" aria-hidden="true" style={tip}>
        {hasData && <><strong>{h!.label}, {year}</strong><div><span>Operating</span><b>{fmt(h!.opS!)}</b></div><div><span>Vault</span><b>{fmt(h!.vaultS!)}</b></div></>}
      </div>
    </div>
  );
}

/* ---------- Yield growth (drawer) ---------- */
export function YieldChart({ days, mode, year }: { days: YieldDay[]; mode: "earned" | "value"; year: number }) {
  const W = 392, H = 200, l = 46, r = 10, t = 12, b = 26;
  const n = days.length;
  const val = days.map((p) => (mode === "earned" ? Number(earnedOf(p)) / 1e7 : Number(BigInt(p.value)) / 1e7));
  const exact = days.map((p) => (mode === "earned" ? earnedOf(p) : BigInt(p.value)));
  const base = mode === "value" ? days.map((p) => Number(BigInt(p.net)) / 1e7) : null;
  const all = base ? [...val, ...base] : [0, ...val];
  const ticks = niceTicks(Math.min(...all), Math.max(...all));
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const x = (i: number) => l + (n === 1 ? (W - l - r) / 2 : (i * (W - l - r)) / (n - 1));
  const y = (v: number) => t + (1 - (v - lo) / (hi - lo || 1)) * (H - t - b);
  const line = (a: number[]) => a.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const xs = [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i);
  const color = mode === "earned" ? "#B4F03C" : "#3A86FF", stroke = mode === "earned" ? "#0F1B3D" : "#0B4FC2";
  const [hov, setHov] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null); const box = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => { const rect = svg.current!.getBoundingClientRect(); const px = ((e.clientX - rect.left) / rect.width) * W; setHov(clamp(Math.round(((px - l) / (W - l - r)) * (n - 1)), 0, n - 1)); };
  const i = hov ?? n - 1;
  let tip: React.CSSProperties = { opacity: 0 };
  if (hov !== null && svg.current) { const rect = svg.current.getBoundingClientRect(); tip = { opacity: 1, left: clamp((x(hov) / W) * rect.width, 62, rect.width - 62), top: (y(val[hov]) / H) * rect.height }; }
  return (
    <div className="chart chart-wrap yield-chart" id="yield-chart" ref={box}>
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={mode === "earned" ? `Earned grows to ${fmt(exact[n - 1])} USDC` : `Vault value ends at ${fmt(exact[n - 1])} USDC`} onPointerMove={move} onPointerLeave={() => setHov(null)}>
        <g className="grid">{ticks.map((v) => <g key={v}><line x1={l} x2={W - r} y1={y(v)} y2={y(v)} /><text x={l - 8} y={y(v) + 4} textAnchor="end">{yFmt(v)}</text></g>)}</g>
        {xs.map((k) => <text key={k} x={x(k)} y={H - 7} textAnchor={k === 0 && n > 1 ? "start" : k === n - 1 && n > 1 ? "end" : "middle"}>{dayLabel(days[k].t)}</text>)}
        <defs><clipPath id="yWipe"><rect className="wipe" x={l - 4} y="0" width={W - l - r + 8} height={H} /></clipPath></defs>
        <g clipPath="url(#yWipe)">
          <path d={`${line(val)} L${x(n - 1)} ${y(lo)} L${x(0)} ${y(lo)} Z`} fill={color} fillOpacity={mode === "earned" ? 0.75 : 0.35} />
          {base && <path d={line(base)} fill="none" stroke="#0F1B3D" strokeWidth="1.8" strokeDasharray="5 4" opacity=".7" />}
          <path className="line" d={line(val)} stroke={stroke} />
        </g>
        {hov !== null && <line className="cross" y1={t} y2={H - b} x1={x(hov)} x2={x(hov)} style={{ opacity: 1 }} />}
        <circle className="pt yp" r="5" fill={color} stroke="#0F1B3D" strokeWidth="2.5" cx={x(i)} cy={y(val[i])} style={{ opacity: 1 }} />
      </svg>
      <div className="chart-tip" aria-hidden="true" style={tip}>{hov !== null && <><strong>{dayLabel(days[hov].t)}, {year}</strong><div><span>{mode === "earned" ? "Earned" : "Value"}</span><b>{mode === "earned" ? "+" : ""}{fmt(exact[hov])}</b></div></>}</div>
    </div>
  );
}

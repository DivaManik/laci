import { formatUsdc } from "@laci/shared";
import type { Point } from "@/lib/series";

/** Operating balance line vs refill/target/sweep thresholds (plain SVG, no chart lib). */
export function Chart({ points, params }: { points: Point[]; params: { refill_below: string; target_op: string; sweep_above: string } }) {
  const W = 640, H = 220, pad = 36;
  const lines = [["refill", BigInt(params.refill_below), "#e11d48"], ["target", BigInt(params.target_op), "#64748b"], ["sweep", BigInt(params.sweep_above), "#0284c7"]] as const;
  const maxV = points.reduce((m, p) => (p.op > m ? p.op : m), lines[2][1]) * 12n / 10n || 1n;
  const t0 = points[0]?.ts ?? 0, t1 = points[points.length - 1]?.ts ?? 1;
  const x = (ts: number) => pad + ((ts - t0) / Math.max(1, t1 - t0)) * (W - 2 * pad);
  const y = (v: bigint) => H - pad - (Number((v * 10000n) / maxV) / 10000) * (H - 2 * pad);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Saldo operasional vs batas" data-testid="chart">
      {lines.map(([n, v, c]) => <g key={n}><line x1={pad} x2={W - pad} y1={y(v)} y2={y(v)} stroke={c} strokeDasharray="4 3" /><text x={W - pad} y={y(v) - 3} fontSize="10" textAnchor="end" fill={c}>{n} {formatUsdc(v, 0)}</text></g>)}
      {points.length > 1 && <polyline fill="none" stroke="#0f172a" strokeWidth="2" points={points.map((p) => `${x(p.ts)},${y(p.op)}`).join(" ")} />}
      {points.map((p, i) => <circle key={i} cx={x(p.ts)} cy={y(p.op)} r="3" fill="#0f172a"><title>{p.label}: {formatUsdc(p.op, 2)} USDC</title></circle>)}
      {points.length === 0 && <text x={W / 2} y={H / 2} textAnchor="middle" fontSize="12" fill="#64748b">Belum ada aktivitas</text>}
    </svg>
  );
}

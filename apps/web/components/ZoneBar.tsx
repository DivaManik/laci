"use client";
import { useLayoutEffect, useRef } from "react";
import type { Params } from "@laci/shared";
import { clamp, fmtInt, fmtNum } from "@/lib/format";
import { whatIf } from "@/lib/rules";
import { Ico } from "./ui";

const PHI = 1.618;
const usdc = (v: bigint) => Number(v) / 1e7;

/** The mockup's "Numbers preview" balance bar with the drag-to-try handle and the what-if sentence. */
export function ZoneBar({ p, now, tryVal, setTry }: { p: Params; now: bigint; tryVal: number | null; setTry: (v: number | null) => void }) {
  const zb = useRef<HTMLDivElement>(null);
  const max = Math.max(1, Math.round(usdc(p.sweep_above) * PHI));
  const v = tryVal === null ? usdc(now) : clamp(tryVal, 0, max);
  const pct = (x: number) => `${clamp((x / max) * 100, 0, 100)}%`;
  const vals: Record<string, number> = { now: v, target: usdc(p.target_op), sweep: usdc(p.sweep_above), min: usdc(p.min_action), refill: usdc(p.refill_below) };
  const info = whatIf(BigInt(Math.round(v * 1e7)), p);
  useLayoutEffect(() => {
    const el = zb.current; if (!el) return; const W = el.clientWidth;
    el.querySelectorAll<HTMLElement>(".pill").forEach((pl) => {
      const k = pl.dataset.k!; const c = clamp(vals[k] / max, 0, 1) * W, w = pl.offsetWidth;
      pl.style.setProperty("--dx", `${c - w / 2 < 0 ? w / 2 - c : c + w / 2 > W ? W - (c + w / 2) : 0}px`);
    });
  });
  const pos = (k: string) => ({ left: pct(vals[k]) });
  return (
    <>
      <div className="zb" id="zb" ref={zb} data-zone={info.z} style={{ "--r": pct(vals.refill), "--s": pct(vals.sweep), "--v": pct(v) } as React.CSSProperties}>
        <span className="stem now" style={pos("now")} /><span className="stem mid" data-k="target" style={pos("target")} /><span className="stem mid" data-k="sweep" style={pos("sweep")} /><span className="stem low" data-k="min" style={pos("min")} /><span className="stem low" data-k="refill" style={pos("refill")} />
        <span className="pill now" data-k="now" style={pos("now")}><span id="zb-label">{tryVal === null ? "Now" : "Try"}</span><b id="zb-val">{fmtInt(v)}</b>USDC</span>
        <span className="pill mid" data-k="target" style={pos("target")}><span>Keep</span><b>{fmtInt(vals.target)}</b></span>
        <span className="pill mid" data-k="sweep" style={pos("sweep")}><span>Save</span><b>{fmtInt(vals.sweep)}</b></span>
        <div className="zb-track"><i className="z z1" /><i className="z z2" /><i className="z z3" /></div>
        <span className="notch" data-k="min" style={pos("min")} /><span className="notch" data-k="target" style={pos("target")} />
        <input className="zb-range" id="zb-range" type="range" min={0} max={max} step={1} value={clamp(v, 0, max)} aria-label="Try an operating balance (USDC)" onChange={(e) => setTry(Number(e.target.value))} />
        <span className="zb-thumb" />
        <span className="pill low" data-k="min" style={pos("min")}><span>Min</span><b>{fmtInt(vals.min)}</b></span>
        <span className="pill low" data-k="refill" style={pos("refill")}><span>Pull</span><b>{fmtInt(vals.refill)}</b></span>
      </div>
      <div className="zb-scale"><span>0</span><span id="zb-max">{fmtInt(max)}</span></div>
      <div className="zb-legend" id="zb-legend">
        <span data-z="refill" className={info.z === "refill" ? "on" : ""}><i style={{ background: "#FF4D9D" }} />Refill zone</span>
        <span data-z="hold" className={info.z === "hold" ? "on" : ""}><i style={{ background: "#B4F03C" }} />Working range</span>
        <span data-z="sweep" className={info.z === "sweep" ? "on" : ""}><i style={{ background: "#3A86FF" }} />Sweep zone</span>
      </div>
      <div className="whatif-head"><span>Drag the dark handle to try a balance</span><button className="btn-ghost btn" type="button" id="zb-reset" hidden={tryVal === null} onClick={() => setTry(null)}>Reset to now</button></div>
      <div className="whatif" id="whatif" data-zone={info.z}><span className="w-ico"><Ico name={info.z === "sweep" ? "up" : info.z === "refill" ? "down" : "hold"} /></span><div key={info.title} className="swap"><strong>{info.title}</strong><p>{info.body}</p></div></div>
    </>
  );
}
export { fmtNum };

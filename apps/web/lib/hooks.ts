"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/** Poll `fn` every `ms`; keeps the last good value on error. */
export function usePoll<T>(fn: () => Promise<T>, ms: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn); fnRef.current = fn;
  const alive = useRef(true);
  const load = useCallback(async () => {
    try { const v = await fnRef.current(); if (alive.current) { setData(v); setError(null); } } catch (e: any) { if (alive.current) setError(e); } finally { if (alive.current) setLoading(false); }
  }, []);
  useEffect(() => { alive.current = true; load(); const t = setInterval(load, ms); return () => { alive.current = false; clearInterval(t); }; }, [load, ms, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, loading, reload: load };
}

export const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

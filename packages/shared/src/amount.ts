// Money = bigint stroops (7 decimals) or decimal TEXT. NEVER floats (spec 7.1).
export const STROOPS = 10_000_000n;

/** "300", "300.5", "0.0000001" -> stroops. Throws on <=0, non-numeric, >7 decimals, exponent forms, negatives. */
export function parseUsdc(input: string | number): bigint {
  if (typeof input === "number") throw new TypeError("amount must be a string (no floats)");
  const m = /^(\d{1,15})(?:\.(\d{1,7}))?$/.exec(input.trim());
  if (!m) throw new RangeError(`invalid USDC amount: ${JSON.stringify(input)}`);
  const v = BigInt(m[1]) * STROOPS + BigInt((m[2] ?? "").padEnd(7, "0") || "0");
  if (v <= 0n) throw new RangeError("amount must be > 0");
  return v;
}

/** stroops -> "300.0000000" (7 decimals) */
export function formatUsdc(v: bigint, decimals = 7): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / STROOPS;
  const frac = (a % STROOPS).toString().padStart(7, "0").slice(0, decimals);
  return `${neg ? "-" : ""}${whole}${decimals > 0 ? "." + frac : ""}`;
}

/** 2-decimal display used in reason templates (truncates, never rounds up money). */
export const fmt2 = (v: bigint) => formatUsdc(v, 2);

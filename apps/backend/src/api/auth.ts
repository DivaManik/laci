import { timingSafeEqual } from "node:crypto";

/** Legacy x-api-key check (scripts/tests). Always false when MERCHANT_API_KEY is not set. */
export function apiKeyMatches(expected: string | undefined, header: unknown): boolean {
  if (!expected) return false;
  const exp = Buffer.from(expected), got = Buffer.from(String(header ?? ""));
  return got.length === exp.length && timingSafeEqual(got, exp);
}

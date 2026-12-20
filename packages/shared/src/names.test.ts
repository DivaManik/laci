import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeName } from "./index.js";

const unescape = (s: string) => s.replace(/\\(t|n|r|\\|u\{([0-9a-fA-F]+)\})/g, (_m, c: string, hex?: string) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : c === "t" ? "\t" : c === "n" ? "\n" : c === "r" ? "\r" : "\\"));
const vectors = readFileSync(new URL("../test-vectors/name-normalization.txt", import.meta.url), "utf8")
  .split(/\r?\n/).filter((l) => l && !l.startsWith("#"))
  .map((l) => { const i = l.lastIndexOf("|"); const e = l.slice(i + 1); return { input: unescape(l.slice(0, i)), expected: e === "!" ? null : unescape(e) }; });

describe("T-REG-01 name normalization parity with contracts/registry (shared vectors)", () => {
  it("vector file is loaded", () => expect(vectors.length).toBeGreaterThanOrEqual(25));
  it.each(vectors.map((v) => [JSON.stringify(v.input).slice(0, 60), v] as const))("%s", (_n, v) => {
    expect(normalizeName(v.input)).toBe(v.expected);
  });
  it("duplicates collapse to one key", () => {
    const keys = new Set(["Brew & Co.", "BREW & CO.", "  brew   &  co. "].map(normalizeName));
    expect(keys.size).toBe(1);
  });
});

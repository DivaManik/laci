// T-RULES-01..04: Cash rules + Autopilot on the create screen (pure helpers and the request the page sends). The screen itself: apps/web/e2e/create-rules.spec.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { presetParams } from "@laci/shared";
import { api } from "./api";
import { CREATE_PRESETS, CREATE_STEPS, DEFAULT_CREATE_PRESET, DEFAULT_CREATE_WEEKLY, createStates, parseWeeklyWhole, rulesLine } from "./create";

describe("T-RULES-01 weekly spending is whole USDC 1..999,999,999 (same rule as the backend)", () => {
  it("accepts whole numbers, tolerates commas/spaces, drops leading zeros", () => {
    expect(parseWeeklyWhole("500")).toBe("500"); expect(parseWeeklyWhole(" 1,000 ")).toBe("1000"); expect(parseWeeklyWhole("0500")).toBe("500");
    expect(parseWeeklyWhole("1")).toBe("1"); expect(parseWeeklyWhole("999999999")).toBe("999999999"); expect(parseWeeklyWhole("999,999,999")).toBe("999999999");
  });
  it("refuses empty, zero, decimals, negatives, text, exponent, too large", () => {
    for (const bad of ["", " ", "0", "00", "1.5", "500.00", "-3", "abc", "1e3", "5 0 x", "1000000000", "+5"]) expect(parseWeeklyWhole(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe("T-RULES-02 the one-line summary comes from the shared preset maths", () => {
  it("Balanced 500 -> Keep 500 · Save above 750; other presets follow", () => {
    expect(rulesLine("balanced", "500")).toBe("Keep 500 · Save above 750");
    expect(rulesLine("conservative", "500")).toBe("Keep 1,000 · Save above 1,500");
    expect(rulesLine("aggressive", "1000")).toBe("Keep 500 · Save above 750");
    expect(rulesLine("balanced", null)).toBe("");
  });
  it("equals presetParams for every preset and a spread of weekly amounts (no second calculation in the UI)", () => {
    for (const p of CREATE_PRESETS) for (const w of ["1", "7", "500", "12345", "999999999"]) {
      const x = presetParams(p.value, BigInt(w) * 10_000_000n); const line = rulesLine(p.value, w);
      const num = (v: bigint) => (v % 10_000_000n === 0n ? (v / 10_000_000n).toLocaleString("en-US") : (Number(v / 100_000n) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
      expect(line).toBe(`Keep ${num(x.target_op)} · Save above ${num(x.sweep_above)}`);
    }
  });
  it("offers Conservative / Balanced / Aggressive only (Custom stays in Settings); defaults Balanced + 500", () => {
    expect(CREATE_PRESETS.map((p) => p.value)).toEqual(["conservative", "balanced", "aggressive"]); expect(DEFAULT_CREATE_PRESET).toBe("balanced"); expect(DEFAULT_CREATE_WEEKLY).toBe("500");
  });
});

describe("T-RULES-03 progress with Autopilot Off has a 5th step", () => {
  it("default stays 4 steps; with pause: running -> account active; trustline waiting; pause waiting; all done", () => {
    expect(createStates(null)).toEqual(["active", "todo", "todo", "todo"]); expect(CREATE_STEPS).toHaveLength(4);
    expect(createStates(null, true)).toEqual(["active", "todo", "todo", "todo", "todo"]);
    const ids = ["account", "trustline", "deploy", "register"] as const;
    expect(createStates([...ids.map((id) => ({ id, state: "done" as const })), { id: "pause", state: "needs_signature" }], true)).toEqual(["done", "done", "done", "done", "active"]);
    expect(createStates([...ids.map((id) => ({ id, state: "done" as const })), { id: "pause", state: "done" }], true)).toEqual(["done", "done", "done", "done", "done"]);
  });
});

describe("T-RULES-04 the page sends the chosen rules to POST /treasury/create", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = () => { const calls: { url: string; body: any }[] = []; vi.stubGlobal("fetch", async (url: string, o: any) => { calls.push({ url, body: JSON.parse(o.body) }); return { ok: true, json: async () => ({ status: "done" }) }; }); return calls; };
  it("name + preset + weekly_outflow + autopilot (+ signed_xdr on the 2nd round)", async () => {
    const calls = stub();
    await api.createTreasury("Kopi X", { preset: "aggressive", weekly_outflow: "1000", autopilot: false });
    await api.createTreasury("Kopi X", { preset: "aggressive", weekly_outflow: "1000", autopilot: false }, "AAAAsigned");
    expect(calls.map((c) => c.url)).toEqual([expect.stringMatching(/\/treasury\/create$/), expect.stringMatching(/\/treasury\/create$/)]);
    expect(calls[0].body).toEqual({ name: "Kopi X", preset: "aggressive", weekly_outflow: "1000", autopilot: false });
    expect(calls[1].body).toEqual({ name: "Kopi X", preset: "aggressive", weekly_outflow: "1000", autopilot: false, signed_xdr: "AAAAsigned" });
  });
  it("without rules the old body is unchanged (name only)", async () => { const calls = stub(); await api.createTreasury("Kopi X"); expect(calls[0].body).toEqual({ name: "Kopi X" }); });
});

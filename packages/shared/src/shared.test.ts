import { describe, expect, it } from "vitest";
import { Address } from "@stellar/stellar-sdk";
import { decodeW, encodeW, formatUsdc, parseUsdc, presetParams, decide, validateParams, noneReason, refillReason, sweepReason, isW } from "./index.js";

const C = "CA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJLGS2";
const U = 10_000_000n;

describe("T-INV-02 W-address round trip", () => {
  it.each([0n, 1n, 1001n, 2n ** 64n - 1n])("id %s", (id) => {
    const w = encodeW(C, id);
    expect(w.startsWith("W")).toBe(true);
    expect(isW(w)).toBe(true);
    expect(decodeW(w)).toEqual({ contractId: C, id });
    expect(Address.fromString(w).toString()).toBe(w);
  });
  it("matches the W-address used on-chain in gate G2", () => {
    expect(encodeW(C, 1001n)).toBe("WA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJKAAAAAAAAAAD5EXZS");
  });
  it("rejects ids outside u64", () => {
    expect(() => encodeW(C, -1n)).toThrow();
    expect(() => encodeW(C, 2n ** 64n)).toThrow();
  });
});

describe("T-INV-03 amount parsing (no floats)", () => {
  it("parses valid", () => {
    expect(parseUsdc("300")).toBe(300n * U);
    expect(parseUsdc("0.0000001")).toBe(1n);
    expect(parseUsdc("1200.5")).toBe(12005000000n);
  });
  it.each(["0", "-5", "abc", "1.00000001", "1e3", "", " ", "1,5", "0.0000000", ".5"])("rejects %j", (s) => {
    expect(() => parseUsdc(s)).toThrow();
  });
  it("rejects JS numbers", () => expect(() => parseUsdc(0.1 as any)).toThrow());
  it("formats", () => { expect(formatUsdc(5n * U)).toBe("5.0000000"); expect(formatUsdc(-1n)).toBe("-0.0000001"); });
});

describe("presets (spec 7.10)", () => {
  const W = 500n * U;
  it("balanced W=500 -> 500/250/750, min 10", () => {
    expect(presetParams("balanced", W)).toEqual({ target_op: 500n * U, refill_below: 250n * U, sweep_above: 750n * U, min_action: 10n * U, max_in_vault: 0n });
  });
  it("conservative 2W/1W/3W and aggressive 0.5W/0.25W/0.75W", () => {
    const c = presetParams("conservative", W), a = presetParams("aggressive", W);
    expect([c.target_op, c.refill_below, c.sweep_above]).toEqual([1000n * U, 500n * U, 1500n * U]);
    expect([a.target_op, a.refill_below, a.sweep_above]).toEqual([250n * U, 125n * U, 375n * U]);
  });
  it("min_action = max(10 USDC, 2% W)", () => {
    expect(presetParams("balanced", 2000n * U).min_action).toBe(40n * U);
  });
  it("all presets validate", () => {
    for (const n of ["conservative", "balanced", "aggressive"] as const) expect(validateParams(presetParams(n, W))).toBe(true);
  });
  it("decide mirrors spec examples (T-C-04/06)", () => {
    const p = presetParams("balanced", W);
    expect(decide(p, 1500n * U, 0n)).toEqual({ kind: "sweep", amount: 1000n * U });
    expect(decide(p, 100n * U, 1000n * U)).toEqual({ kind: "refill", amount: 400n * U });
    expect(decide(p, 500n * U, 0n)).toEqual({ kind: "none" });
  });
});

describe("T-KEEP-05 reason templates (snapshot)", () => {
  const p = presetParams("balanced", 500n * U);
  it("strings are stable", () => {
    expect(sweepReason(1500n * U, p, 1000n * U)).toBe("Saldo operasional 1500.00 USDC > batas sweep 750.00. Menyimpan 1000.00 USDC ke vault agar saldo kembali ke target 500.00.");
    expect(refillReason(50n * U, p, 450n * U, 1000n * U)).toBe("Saldo operasional 50.00 USDC < batas refill 250.00. Menarik 450.00 USDC dari vault (nilai vault 1000.00).");
    expect(refillReason(50n * U, p, 280n * U, 280n * U)).toBe("Saldo operasional 50.00 USDC < batas refill 250.00. Menarik 280.00 USDC dari vault (nilai vault 280.00); vault hanya 280.00 USDC, ditarik semua.");
    expect(noneReason(500n * U, p)).toBe("Saldo 500.00 USDC dalam rentang aman (250.00–750.00). Tidak ada aksi.");
  });
});

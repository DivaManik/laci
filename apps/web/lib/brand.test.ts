import { describe, expect, it } from "vitest";
import { brandHref } from "./brand";

describe("T-BRAND-01 logo destination", () => {
  it("pay page: payer without a session (and while the session is still loading) goes to the landing page", () => {
    expect(brandHref("pay", "out")).toBe("/");
    expect(brandHref("pay", "loading")).toBe("/");
  });
  it("pay page: a merchant session goes to the dashboard", () => expect(brandHref("pay", "in")).toBe("/dashboard"));
  it("login goes to the landing page, whatever the session", () => {
    for (const s of ["loading", "out", "in"] as const) expect(brandHref("login", s)).toBe("/");
  });
  it("in-app pages go to the dashboard", () => {
    for (const r of ["dashboard", "invoices", "invoice", "reports", "settings", "treasury", "register"]) for (const s of ["loading", "out", "in"] as const) expect(brandHref(r, s)).toBe("/dashboard");
  });
});

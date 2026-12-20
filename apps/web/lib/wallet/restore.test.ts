// T-RESTORE-01..07: the owner wallet comes back after a reload without the connect dialog (logic only; the real Privy and Freighter are MANUAL, docs/web-privy-login-test.md).
import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { forgetWallet, rememberWallet, restoreOwnerWallet, restoreTarget, WALLET_KIND_KEY, WALLET_NAME_KEY } from "./restore";
import { WalletError, type WalletEntry, type WalletProvider } from "./types";
import type { PrivyApi } from "./privy-bridge";

const me = Keypair.random().publicKey(), other = Keypair.random().publicKey();
const calls: string[] = [];
const entry = (id: string, name: string, connect: () => Promise<string>): WalletEntry => ({
  id, name, create: () => ({ id, name, connect: async () => { calls.push(`connect:${id}`); return connect(); } } as unknown as WalletProvider),
});
const privyApi = (o: Partial<PrivyApi> = {}): PrivyApi => ({ ready: true, authenticated: true, login: async () => { calls.push("login"); }, logout: async () => {}, getAccessToken: async () => "t", stellarAddress: () => me, createStellarWallet: async () => me, signRawHash: async () => "0x00", ...o });
const run = (kind: string | null, entries: WalletEntry[], api: PrivyApi | null = null) => { calls.length = 0; return restoreOwnerWallet({ address: me, kind, entries, privyReady: async () => api }); };

describe("T-RESTORE-01 Privy", () => {
  const privy = entry("privy", "Continue with Google / email", async () => me);
  it("authenticated + same Stellar address -> wallet comes back, no login", async () => {
    const w = await run("privy", [privy], privyApi());
    expect(w?.address).toBe(me); expect(w?.name).toBe("Continue with Google / email"); expect(calls).toEqual(["connect:privy"]);
  });
  it("no saved kind (session from before this change) still tries Privy", async () => { expect((await run(null, [privy], privyApi()))?.address).toBe(me); });
  it("not authenticated / other Stellar address / no wallet yet / Privy absent -> null (dialog), and never opens a login", async () => {
    expect(await run("privy", [privy], privyApi({ authenticated: false }))).toBeNull();
    expect(await run("privy", [privy], privyApi({ stellarAddress: () => other }))).toBeNull();
    expect(await run("privy", [privy], privyApi({ stellarAddress: () => null }))).toBeNull();
    expect(await run("privy", [privy], null)).toBeNull();
    expect(await run("privy", [], privyApi())).toBeNull(); // Privy not configured in this build
    expect(calls).not.toContain("login"); expect(calls).toEqual([]);
  });
  it("waits for Privy to be ready before deciding", async () => {
    let ready = false; const order: string[] = [];
    const p = restoreOwnerWallet({ address: me, kind: "privy", entries: [privy], privyReady: async () => { await new Promise((r) => setTimeout(r, 30)); ready = true; order.push("ready"); return privyApi(); } });
    expect(ready).toBe(false); expect((await p)?.address).toBe(me); expect(order).toEqual(["ready"]);
  });
});

describe("T-RESTORE-02 browser wallet", () => {
  it("saved kind freighter -> create + connect, address equal -> restored (the wallet pop-up then appears at signing)", async () => {
    const f = entry("freighter", "Freighter", async () => me), x = entry("xbull", "xBull", async () => other);
    const w = await run("freighter", [f, x]);
    expect(w).toMatchObject({ address: me, name: "Freighter" }); expect(calls).toEqual(["connect:freighter"]);
  });
  it("another account in the wallet -> null (connect dialog with the existing 'not the owner wallet' message)", async () => {
    expect(await run("freighter", [entry("freighter", "Freighter", async () => other)])).toBeNull();
  });
  it("locked / not installed / declined / unknown kind -> null, no raw error", async () => {
    for (const kind of ["unavailable", "rejected"] as const) expect(await run("freighter", [entry("freighter", "Freighter", async () => { throw new WalletError("x", kind); })])).toBeNull();
    expect(await run("freighter", [entry("freighter", "Freighter", async () => { throw new Error("boom"); })])).toBeNull();
    expect(await run("lobstr", [entry("freighter", "Freighter", async () => me)])).toBeNull();
    expect(calls).toEqual([]);
  });
  it("a kit kind never falls through to Privy even when Privy is logged in", async () => {
    const privy = entry("privy", "P", async () => me);
    expect(await run("freighter", [entry("freighter", "Freighter", async () => { throw new WalletError("locked", "unavailable"); }), privy], privyApi())).toBeNull();
    expect(calls).toEqual(["connect:freighter"]);
  });
  it("the test wallet restores the same way (kind e2e)", async () => { expect((await run("e2e", [entry("e2e", "Test wallet", async () => me)]))?.name).toBe("Test wallet"); });
});

describe("T-RESTORE-03 stored marker", () => {
  const mem = () => { const m = new Map<string, string>(); return { m, s: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }; };
  it("remembers only the entry id and the display name; sign-out / switch clears both", () => {
    const { m, s } = mem();
    rememberWallet(s, { provider: { id: "freighter" }, name: "Freighter" });
    expect([...m.entries()]).toEqual([[WALLET_NAME_KEY, "Freighter"], [WALLET_KIND_KEY, "freighter"]]);
    expect(WALLET_KIND_KEY).toBe("laci_wallet_kind");
    forgetWallet(s); expect(m.size).toBe(0);
  });
});

describe("T-RESTORE-04 which asks restore", () => {
  it("owner + signed-in session -> restore that address; payer, signed-out, still-loading -> never", () => {
    expect(restoreTarget("owner", { status: "in", address: me })).toBe(me);
    expect(restoreTarget("payer", { status: "in", address: me })).toBeNull();
    expect(restoreTarget("owner", { status: "out", address: null })).toBeNull();
    expect(restoreTarget("owner", { status: "loading", address: null })).toBeNull();
  });
});

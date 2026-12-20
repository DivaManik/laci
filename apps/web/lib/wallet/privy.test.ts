// T-PRIVY-07..09 (browser side, no real login): the Privy wallet provider against a fake bridge. The real Google/email login is MANUAL (docs/web-privy-login-test.md).
import { describe, expect, it } from "vitest";
import { Account, Asset, BASE_FEE, Keypair, Operation, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { PrivyWalletProvider } from "./privy";
import { PRIVY_ENTRY } from "./privy";
import { setPrivyApi, type PrivyApi } from "./privy-bridge";
import { selectWallets, WalletError } from "./index";
import { createStates } from "../create";

const PASS = "Test SDF Network ; September 2015";
const kp = Keypair.random();
const fake = (o: Partial<PrivyApi> = {}): PrivyApi => ({
  ready: true, authenticated: true, login: async () => {}, logout: async () => {}, getAccessToken: async () => "tok-123", stellarAddress: () => kp.publicKey(),
  createStellarWallet: async () => kp.publicKey(),
  signRawHash: async (_a, h) => `0x${Buffer.from(kp.sign(Buffer.from(h.slice(2), "hex"))).toString("hex")}` as `0x${string}`, ...o,
});
const tx = () => new TransactionBuilder(new Account(kp.publicKey(), "1"), { fee: BASE_FEE, networkPassphrase: PASS }).addOperation(Operation.changeTrust({ asset: new Asset("USDC", Keypair.random().publicKey()) })).setTimeout(600).build();

describe("T-PRIVY-07 wallet list", () => {
  it("Google / email is first when Privy is configured; Freighter, xBull, LOBSTR stay below; absent when not configured", () => {
    expect(selectWallets(undefined, PRIVY_ENTRY).map((w) => w.name)).toEqual(["Continue with Google / email", "Freighter", "xBull", "LOBSTR"]);
    expect(selectWallets(undefined, null).map((w) => w.name)).toEqual(["Freighter", "xBull", "LOBSTR"]);
    expect(selectWallets({ id: "e2e", name: "Test wallet", create: () => { throw new Error("x"); } }, PRIVY_ENTRY).map((w) => w.id)).toEqual(["privy", "e2e", "freighter", "xbull", "lobstr"]);
    expect(PRIVY_ENTRY.ownUi).toBe(true);
  });
});

describe("T-PRIVY-08 PrivyWalletProvider", () => {
  it("connect: logged-in user with a Stellar wallet -> that address, no modal; accessToken comes from Privy", async () => {
    let logins = 0; setPrivyApi(fake({ login: async () => { logins++; } }));
    const p = new PrivyWalletProvider();
    expect(await p.connect()).toBe(kp.publicKey()); expect(logins).toBe(0); expect(await p.accessToken()).toBe("tok-123");
  });
  it("connect: not logged in -> opens the Privy login, then creates the Stellar wallet when the user has none", async () => {
    let authed = false, created = 0, addr: string | null = null; let api: PrivyApi;
    const publish = () => setPrivyApi(api);
    api = fake({ authenticated: false, stellarAddress: () => addr,
      login: async () => { authed = true; api = { ...api, authenticated: true }; publish(); },
      createStellarWallet: async () => { created++; addr = kp.publicKey(); api = { ...api, stellarAddress: () => addr }; publish(); return addr; } });
    publish();
    expect(await new PrivyWalletProvider().connect()).toBe(kp.publicKey()); expect(authed).toBe(true); expect(created).toBe(1);
  });
  it("connect: closing the Privy modal = a 'rejected' WalletError (nothing shown as a failure)", async () => {
    setPrivyApi(fake({ authenticated: false, login: async () => { throw Object.assign(new Error("User exited the auth flow"), { privyErrorCode: "exited_auth_flow" }); } }));
    await expect(new PrivyWalletProvider().connect()).rejects.toMatchObject({ kind: "rejected" });
  });
  it("signTransaction: raw-signs tx.hash() and attaches a valid DecoratedSignature with the wallet's hint", async () => {
    setPrivyApi(fake()); const t = tx();
    const signed = new Transaction(await new PrivyWalletProvider().signTransaction(t.toXDR(), kp.publicKey()), PASS);
    expect(signed.signatures.length).toBe(1); expect(Buffer.from(signed.hash()).equals(Buffer.from(t.hash()))).toBe(true);
    const s = signed.signatures[0]; const sig = Buffer.from(((s.signature as any).value ?? s.signature) as Uint8Array);
    expect(kp.verify(Buffer.from(signed.hash()), sig)).toBe(true); expect(Buffer.from(((s.hint as any).value ?? s.hint) as Uint8Array).equals(kp.signatureHint())).toBe(true);
  });
  it("signTransaction refuses: an address that is not the signed-in wallet; a wrong/short signature", async () => {
    setPrivyApi(fake()); const p = new PrivyWalletProvider();
    await expect(p.signTransaction(tx().toXDR(), Keypair.random().publicKey())).rejects.toBeInstanceOf(WalletError);
    setPrivyApi(fake({ signRawHash: async () => `0x${"11".repeat(64)}` as `0x${string}` })); await expect(p.signTransaction(tx().toXDR(), kp.publicKey())).rejects.toThrow(/did not match/);
    setPrivyApi(fake({ signRawHash: async () => "0x1234" })); await expect(p.signTransaction(tx().toXDR(), kp.publicKey())).rejects.toThrow(/did not match/);
  });
  it("signMessage is unsupported (login uses the access token); disconnect logs Privy out", async () => {
    let out = 0; setPrivyApi(fake({ logout: async () => { out++; } })); const p = new PrivyWalletProvider();
    await expect(p.signMessage()).rejects.toMatchObject({ kind: "unsupported" }); await p.disconnect(); expect(out).toBe(1);
  });
});

describe("T-CREATE-08 progress states", () => {
  it("first call running: account active; after the call: done steps done, first open step active", () => {
    expect(createStates(null)).toEqual(["active", "todo", "todo", "todo"]);
    expect(createStates([{ id: "account", state: "done" }, { id: "trustline", state: "needs_signature" }, { id: "deploy", state: "todo" }, { id: "register", state: "todo" }])).toEqual(["done", "active", "todo", "todo"]);
    expect(createStates(["account", "trustline", "deploy", "register"].map((id) => ({ id: id as any, state: "done" as const })))).toEqual(["done", "done", "done", "done"]);
  });
});

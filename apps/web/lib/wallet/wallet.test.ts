// T-WEB-08 (unit part) + T-WEB-10: the provider interface, the wallet list, and the E2E test provider (signatures the backend accepts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, TransactionBuilder, Account, Operation, Asset } from "@stellar/stellar-sdk";
import { verifyMessageSignature } from "../../../backend/src/api/session";
import { selectWallets, loadWallets, WalletError, type WalletEntry } from "./index";
import { E2E_WALLET, E2E_MARKER } from "./e2e";

const store = new Map<string, string>();
beforeEach(() => { store.clear(); vi.stubGlobal("window", { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } }); });

describe("wallet list", () => {
  it("offers Freighter first (the only one marked tested), then xBull and LOBSTR; no Albedo (cannot sign messages)", () => {
    const l = selectWallets();
    expect(l.map((w) => w.name)).toEqual(["Freighter", "xBull", "LOBSTR"]);
    expect(l[0].note).toBe("Tested on testnet");
    expect(l.slice(1).every((w) => !w.note)).toBe(true);
  });
  it("the test wallet appears only if it is handed in, and then comes first", () => {
    const t: WalletEntry = { id: "t", name: "T", create: () => { throw new Error("x"); } };
    expect(selectWallets(t)[0].id).toBe("t");
    expect(selectWallets().some((w) => w.id === "e2e")).toBe(false);
  });
  it("T-WEB-10: without NEXT_PUBLIC_E2E_WALLET=1 loadWallets() never contains the test wallet", async () => {
    vi.stubEnv("NEXT_PUBLIC_E2E_WALLET", "");
    expect((await loadWallets()).some((w) => w.id === "e2e")).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe("E2E test provider (only for Playwright)", () => {
  const kp = Keypair.random();
  const provider = () => E2E_WALLET.create();
  it("fails clearly when no key was provided; the key is never baked in", async () => {
    await expect(provider().connect()).rejects.toMatchObject({ kind: "unavailable" });
    expect(E2E_MARKER).toBe("E2E_TEST_WALLET_PROVIDER");
  });
  it("connect/getAddress return the key's address; signMessage is SEP-53 and verifies on the backend; a wrong address does not", async () => {
    store.set("laci_e2e_wallet_secret", kp.secret());
    const p = provider(); const addr = await p.connect();
    expect(addr).toBe(kp.publicKey()); expect(await p.getAddress()).toBe(addr);
    const sig = await p.signMessage("Sign in to Laci\nNonce: abc", addr);
    expect(verifyMessageSignature(addr, "Sign in to Laci\nNonce: abc", sig)).toBe(true);
    expect(verifyMessageSignature(addr, "Sign in to Laci\nNonce: abd", sig)).toBe(false);
    expect(verifyMessageSignature(Keypair.random().publicKey(), "Sign in to Laci\nNonce: abc", sig)).toBe(false);
  });
  it("signTransaction signs the XDR with the key", async () => {
    store.set("laci_e2e_wallet_secret", kp.secret());
    const tx = new TransactionBuilder(new Account(kp.publicKey(), "1"), { fee: "100", networkPassphrase: Networks.TESTNET }).addOperation(Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: "1" })).setTimeout(30).build();
    const signed = TransactionBuilder.fromXDR(await provider().signTransaction(tx.toXDR(), kp.publicKey()), Networks.TESTNET);
    expect(signed.signatures).toHaveLength(1);
    // ed25519 is deterministic, so the wallet's signature must equal the key's own decorated signature over the tx hash
    expect(signed.signatures[0].toXDR("hex")).toBe(kp.signDecorated(signed.hash()).toXDR("hex"));
  });
  it("a declined request is reported as 'rejected', not as a failure", async () => {
    store.set("laci_e2e_wallet_secret", kp.secret()); store.set("laci_e2e_wallet_reject", "1");
    const e = await provider().signMessage("m", kp.publicKey()).catch((x) => x);
    expect(e).toBeInstanceOf(WalletError); expect(e.kind).toBe("rejected");
  });
});

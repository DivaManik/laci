import { describe, expect, it } from "vitest";
import { Address, Keypair, scValToNative, xdr } from "@stellar/stellar-sdk";
import { presetParams } from "@laci/shared";
import { VaultInvestor, investArgs } from "./invest.js";
import { KeeperSet } from "./set.js";
import { makeVaultResolver } from "../vaults.js";
import { upsertMerchant } from "../db/repo.js";
import { freshDb, OTHER, PAYER, TREASURY, T0, U } from "../testkit.js";
import type { Chain } from "../chain.js";

const VAULT_NEW = "CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN";
const VAULT_OLD = OTHER;
const STRATEGY = "CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY";
const T2 = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

const funds = (idle: bigint, invested = 0n, strategies = [{ strategy_address: STRATEGY, amount: invested, paused: false }]) =>
  [{ idle_amount: idle, invested_amount: invested, total_amount: idle + invested, strategy_allocations: strategies }];

class VChain implements Chain {
  rebalancer = new Map<string, string>(); fundsOf = new Map<string, unknown>(); config = new Map<string, string>(); preview = new Map<string, unknown[]>();
  reads: string[] = []; sent: { vault: string; fn: string; args: xdr.ScVal[] }[] = []; failInvoke: string | null = null;
  async read(c: string, fn: string): Promise<any> {
    this.reads.push(`${c}.${fn}`);
    if (fn === "get_rebalance_manager") return this.rebalancer.get(c);
    if (fn === "fetch_total_managed_funds") return this.fundsOf.get(c) ?? funds(0n);
    if (fn === "config") return { vault: this.config.get(c), params: presetParams("balanced", 500n * U) };
    if (fn === "preview") return this.preview.get(c) ?? ["None"];
    if (fn === "balances") return { op: 1500n * U, vault_shares: 0n, vault_value: 0n, total: 1500n * U };
    throw new Error("unexpected read " + fn);
  }
  async buildUnsigned(): Promise<string> { throw new Error("n/a"); }
  async submitSigned(): Promise<any> { throw new Error("n/a"); }
  async invokeSigned(_k: Keypair, c: string, fn: string, args: xdr.ScVal[]): Promise<any> {
    if (this.failInvoke) throw new Error(this.failInvoke);
    this.sent.push({ vault: c, fn, args }); return { hash: String(this.sent.length).padStart(64, "d"), ledger: 1 };
  }
}
const setup = (idleOpts: Partial<ConstructorParameters<typeof VaultInvestor>[4]> = {}) => {
  const { db, merchant } = freshDb();
  const kp = Keypair.random(); const chain = new VChain(); let now = T0; const logs: string[] = [];
  chain.config.set(TREASURY, VAULT_NEW); chain.rebalancer.set(VAULT_NEW, kp.publicKey());
  const inv = new VaultInvestor(db, chain, kp, makeVaultResolver(db, chain), { minIdle: U / 10n, everySec: 60, log: (m) => logs.push(m), ...idleOpts }, () => now);
  return { db, merchant, kp, chain, inv, logs, adv: (s: number) => (now += s) };
};
const runs = (db: any) => db.prepare("SELECT * FROM keeper_runs ORDER BY id").all() as any[];

describe("keeper: invest idle vault money (rebalance Invest)", () => {
  it("T-INVEST-01 idle above the threshold and keeper = rebalance manager -> one rebalance([Invest(strategy, idle)]) with the exact argument shape", async () => {
    const { db, merchant, chain, inv, kp } = setup();
    chain.fundsOf.set(VAULT_NEW, funds(250n * U));
    expect(await inv.check(merchant)).toBe("invested");
    expect(chain.sent).toHaveLength(1);
    const s = chain.sent[0]; expect(s.vault).toBe(VAULT_NEW); expect(s.fn).toBe("rebalance");
    expect(scValToNative(s.args[0])).toBe(kp.publicKey());
    expect(scValToNative(s.args[1])).toEqual([["Invest", STRATEGY, 250n * U]]);        // Vec<Instruction::Invest(Address, i128)>
    expect((s.args[1] as any).type).toBe("scvVec");
    expect(runs(db)).toMatchObject([{ merchant_id: merchant.id, decision: "invest", amount: (250n * U).toString(), ok: 1, tx_hash: "1".padStart(64, "d") }]);
  });
  it("T-INVEST-02 investArgs: caller address, then a vec with one tagged vec [Symbol Invest, strategy address, i128]", () => {
    const a = investArgs(PAYER, STRATEGY, 5n);
    expect(a).toHaveLength(2);
    expect(Address.fromScVal(a[0]).toString()).toBe(PAYER);
    const ins = (a[1] as any).vec[0].vec as any[];
    expect(ins.map((x) => x.type)).toEqual(["scvSymbol", "scvAddress", "scvI128"]);
    expect(scValToNative(ins[0] as xdr.ScVal)).toBe("Invest"); expect(scValToNative(ins[1] as xdr.ScVal)).toBe(STRATEGY); expect(scValToNative(ins[2] as xdr.ScVal)).toBe(5n);
  });
  it("T-INVEST-03 idle below the threshold (or zero) -> no tx, no log row", async () => {
    const { db, merchant, chain, inv, adv } = setup();
    chain.fundsOf.set(VAULT_NEW, funds(U / 20n, 100n * U));
    expect(await inv.check(merchant)).toBe("none"); adv(61);
    chain.fundsOf.set(VAULT_NEW, funds(0n, 100n * U));
    expect(await inv.check(merchant)).toBe("none");
    expect(chain.sent).toHaveLength(0); expect(runs(db)).toHaveLength(0);
  });
  it("T-INVEST-04 keeper is NOT the rebalance manager (the team's old vault): skipped without error, no tx, no run rows, ONE log line however often it ticks", async () => {
    const { db, merchant, chain, inv, logs, adv } = setup();
    chain.config.set(TREASURY, VAULT_OLD); chain.rebalancer.set(VAULT_OLD, Keypair.random().publicKey()); chain.fundsOf.set(VAULT_OLD, funds(5000n * U));
    for (let i = 0; i < 6; i++) { expect(await inv.check(merchant, true)).toBe("not-manager"); adv(30); }
    expect(chain.sent).toHaveLength(0); expect(runs(db)).toHaveLength(0);
    expect(logs).toHaveLength(1);
    expect(chain.reads.filter((r) => r.endsWith("fetch_total_managed_funds"))).toHaveLength(0);   // never even looks at the funds
    expect(chain.reads.filter((r) => r.endsWith("get_rebalance_manager"))).toHaveLength(1);       // role answer is cached
  });
  it("T-INVEST-05 check interval: at most one look per everySec, unless forced (right after a sweep)", async () => {
    const { merchant, chain, inv, adv } = setup();
    chain.fundsOf.set(VAULT_NEW, funds(0n));
    expect(await inv.check(merchant)).toBe("none");
    expect(await inv.check(merchant)).toBe("skipped-interval");
    chain.fundsOf.set(VAULT_NEW, funds(100n * U));
    expect(await inv.check(merchant, true)).toBe("invested");
    adv(61); chain.fundsOf.set(VAULT_NEW, funds(0n, 100n * U)); expect(await inv.check(merchant)).toBe("none");
  });
  it("T-INVEST-06 a failing rebalance backs off (30 s, 60 s ...), is logged once, stored as an error row, and recovers", async () => {
    const { db, merchant, chain, inv, logs, adv } = setup({ everySec: 1 });
    chain.fundsOf.set(VAULT_NEW, funds(100n * U));
    chain.failInvoke = "HostError: Error(Contract, #99)";
    expect(await inv.check(merchant, true)).toBe("error");
    adv(10); expect(await inv.check(merchant, true)).toBe("skipped-backoff");
    adv(25); expect(await inv.check(merchant, true)).toBe("error");        // 35 s > 30 s: tries again, fails again -> wait doubles
    adv(59); expect(await inv.check(merchant, true)).toBe("skipped-backoff");
    expect(logs.filter((l) => /invest failed/.test(l))).toHaveLength(1);   // same error text: not repeated
    chain.failInvoke = null; adv(5);
    expect(await inv.check(merchant, true)).toBe("invested");
    expect(runs(db).map((r) => [r.decision, r.ok])).toEqual([["error", 0], ["error", 0], ["invest", 1]]);
  });
  it("T-INVEST-07 no usable strategy (all paused / none) -> no tx; unknown vault (chain down) -> no-vault", async () => {
    const { db, merchant, chain, inv, adv } = setup();
    chain.fundsOf.set(VAULT_NEW, funds(100n * U, 0n, [{ strategy_address: STRATEGY, amount: 0n, paused: true }]));
    expect(await inv.check(merchant)).toBe("no-strategy"); adv(61);
    chain.fundsOf.set(VAULT_NEW, funds(100n * U, 0n, []));
    expect(await inv.check(merchant)).toBe("no-strategy");
    expect(chain.sent).toHaveLength(0);
    const second = setup(); second.chain.config.clear(); second.db.prepare("UPDATE merchants SET vault_id=NULL").run();
    expect(await second.inv.check(second.merchant)).toBe("no-vault");
    expect(runs(db)).toHaveLength(0);
  });
});

describe("KeeperSet + invest: shops on different vaults side by side", () => {
  const mk = () => {
    const { db } = freshDb(); // shop #1 = TREASURY (old vault, keeper is not its manager); shop #2 = T2 (new vault, keeper manages it)
    upsertMerchant(db, { name: "Toko dua", owner_pk: PAYER, treasury_id: T2, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
    const kp = Keypair.random(); const chain = new VChain(); let now = T0; const logs: string[] = [];
    chain.config.set(TREASURY, VAULT_OLD); chain.config.set(T2, VAULT_NEW);
    chain.rebalancer.set(VAULT_OLD, Keypair.random().publicKey()); chain.rebalancer.set(VAULT_NEW, kp.publicKey());
    chain.fundsOf.set(VAULT_OLD, funds(5000n * U)); chain.fundsOf.set(VAULT_NEW, funds(0n));
    const set = new KeeperSet(db, chain, kp, { intervalMs: 1000, log: (m) => logs.push(m), invest: { resolveVault: makeVaultResolver(db, chain), minIdle: U / 10n, everySec: 60 } }, () => now);
    return { db, chain, set, logs, adv: (s: number) => (now += s) };
  };
  it("T-INVEST-08 only the shop whose vault the keeper manages is invested; the old-vault shop is left alone without errors", async () => {
    const { db, chain, set, logs } = mk();
    chain.fundsOf.set(VAULT_NEW, funds(300n * U));
    await set.tick();
    expect(chain.sent.map((s) => [s.vault, s.fn])).toEqual([[VAULT_NEW, "rebalance"]]);
    expect(runs(db).filter((r) => r.decision !== "none").map((r) => [r.merchant_id, r.decision, r.ok])).toEqual([[2, "invest", 1]]);
    expect(logs.filter((l) => /not its rebalance manager/.test(l))).toHaveLength(1);
    expect(set.status.failing).toBe(0);
  });
  it("T-INVEST-09 right after a sweep the vault is looked at at once (interval bypassed); the sweep itself is never blocked by the invest step", async () => {
    const { chain, set, adv } = mk();
    await set.tick();                                                  // first look: nothing idle, interval starts
    chain.preview.set(T2, ["Sweep", 400n * U]); chain.fundsOf.set(VAULT_NEW, funds(400n * U));
    adv(5);                                                            // well inside the 60 s interval
    await set.tick();
    expect(chain.sent.map((s) => s.fn)).toEqual(["sweep", "rebalance"]);
    expect(chain.sent.map((s) => s.vault)).toEqual([T2, VAULT_NEW]);
  });
  it("T-INVEST-10 an invest failure does not fail the shop's keeper status and does not stop the next shop", async () => {
    const { db, chain, set } = mk();
    chain.rebalancer.set(VAULT_OLD, chain.rebalancer.get(VAULT_NEW)!);    // now both vaults are managed by the keeper
    chain.fundsOf.set(VAULT_OLD, funds(100n * U)); chain.fundsOf.set(VAULT_NEW, funds(100n * U));
    chain.failInvoke = "boom";
    const r = await set.tick();
    expect([...r.values()]).toEqual(["none", "none"]);                    // sweep/refill decisions unaffected
    expect(runs(db).filter((x) => x.decision === "error")).toHaveLength(2); // each shop tried (and backs off on its own)
    expect(set.status.failing).toBe(0);
  });
  it("T-INVEST-11 without the invest option the keeper behaves exactly as before (no vault reads)", async () => {
    const { db } = freshDb(); const chain = new VChain();
    const set = new KeeperSet(db, chain, Keypair.random(), { intervalMs: 1000, log: () => undefined }, () => T0);
    await set.tick();
    expect(chain.reads.some((r) => /fetch_total_managed_funds|get_rebalance_manager/.test(r))).toBe(false);
  });
});

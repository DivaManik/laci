import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { migrate, openDb, SCHEMA_VERSION } from "./db/migrate.js";
import { upsertMerchant, getMerchantByTreasury, type Merchant } from "./db/repo.js";
import { makeVaultResolver } from "./vaults.js";
import { Indexer, IndexerSet } from "./indexer/poller.js";
import { StateRefresher } from "./indexer/state.js";
import { FakeChain, FakeRpc, OTHER, OWNER, PAYER, TREASURY, USDC, U, T0, transferEvent, mkInvoice } from "./testkit.js";

const VAULT_OLD = OTHER;                                                      // the DeFindex team's vault
const VAULT_NEW = "CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN"; // our own vault
const T2 = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

const twoShops = (v1: string | null, v2: string | null) => {
  const db = openDb(":memory:");
  const a = upsertMerchant(db, { name: "Toko lama", owner_pk: OWNER, treasury_id: TREASURY, weekly_outflow: "500", preset: "balanced", start_ledger: 1, vault_id: v1 });
  const b = upsertMerchant(db, { name: "Toko baru", owner_pk: PAYER, treasury_id: T2, weekly_outflow: "500", preset: "balanced", start_ledger: 1, vault_id: v2 });
  return { db, a, b };
};

describe("migration v2 -> v3: merchants.vault_id", () => {
  it("T-MV-01 adds the column; rows with a cached treasury_state get its (chain) vault, others stay NULL (no env default is guessed)", () => {
    const db = new Database(":memory:");
    migrate(db);
    db.exec("ALTER TABLE merchants DROP COLUMN vault_id"); db.pragma("user_version = 2");
    db.prepare("INSERT INTO merchants(id,owner_pk,treasury_id,name,preset,weekly_outflow,created_at) VALUES(1,?,?,?,?,?,?)").run(OWNER, TREASURY, "A", "balanced", "500", 1);
    db.prepare("INSERT INTO merchants(id,owner_pk,treasury_id,name,preset,weekly_outflow,created_at) VALUES(2,?,?,?,?,?,?)").run(PAYER, T2, "B", "balanced", "500", 1);
    db.prepare(`INSERT INTO treasury_state(merchant_id,owner,usdc,vault,params_json,paused,preview_json,op,vault_shares,vault_value,total,ledger,updated_at) VALUES(1,?,?,?,'{}',0,'[]','0','0','0','0',1,1)`).run(OWNER, USDC, VAULT_OLD);
    migrate(db);
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    const rows = db.prepare("SELECT id, vault_id FROM merchants ORDER BY id").all();
    expect(rows).toEqual([{ id: 1, vault_id: VAULT_OLD }, { id: 2, vault_id: null }]);
    migrate(db); expect(db.prepare("SELECT COUNT(*) c FROM merchants").get()).toEqual({ c: 2 }); // idempotent
  });
  it("T-MV-02 upsertMerchant keeps an existing vault_id (COALESCE) and stores the given one for a new shop", () => {
    const { db } = twoShops(VAULT_OLD, VAULT_NEW);
    expect(getMerchantByTreasury(db, TREASURY)!.vault_id).toBe(VAULT_OLD);
    upsertMerchant(db, { name: "Toko lama", owner_pk: OWNER, treasury_id: TREASURY, weekly_outflow: "600", preset: "balanced", vault_id: VAULT_NEW });
    expect(getMerchantByTreasury(db, TREASURY)!.vault_id).toBe(VAULT_OLD);
  });
});

describe("vault resolver (chain = truth)", () => {
  it("T-MV-03 DB value wins; else cached state; else the treasury's config().vault from the chain, which is then stored", async () => {
    const { db, a, b } = twoShops(VAULT_NEW, null);
    const chain = new FakeChain(); chain.reads.config = { vault: VAULT_OLD };
    const resolve = makeVaultResolver(db, chain);
    expect(await resolve(a)).toBe(VAULT_NEW); expect(chain.readCalls).toBe(0);
    expect(await resolve(b)).toBe(VAULT_OLD);
    expect(getMerchantByTreasury(db, T2)!.vault_id).toBe(VAULT_OLD);
    const calls = chain.readCalls; expect(await resolve(b)).toBe(VAULT_OLD); expect(chain.readCalls).toBe(calls);
  });
  it("T-MV-04 chain unreachable -> null (unknown), nothing stored", async () => {
    const { db, b } = twoShops(VAULT_NEW, null);
    const chain = new FakeChain(); chain.failReads = true;
    expect(await makeVaultResolver(db, chain)(b)).toBeNull();
    expect(getMerchantByTreasury(db, T2)!.vault_id).toBeNull();
  });
  it("T-MV-05 the state refresher writes the chain's vault into merchants.vault_id (also corrects a wrong value)", async () => {
    const { db, a } = twoShops(VAULT_NEW, null);
    const chain = new FakeChain();
    chain.reads = { balances: { op: 0n, vault_shares: 0n, vault_value: 0n, total: 0n }, config: { owner: OWNER, usdc: USDC, vault: VAULT_OLD, params: {}, paused: false }, preview: ["None"] };
    await new StateRefresher(db, chain, () => T0).refresh(a);
    expect(getMerchantByTreasury(db, TREASURY)!.vault_id).toBe(VAULT_OLD);
  });
});

describe("indexer filter uses each shop's OWN vault", () => {
  const vaultFlow = (ledger: number, from: string, to: string) => transferEvent({ ledger, from, to, amount: 50n * U, muxed: to === TREASURY ? 1001n : 1002n }); // 1001 = invoice of shop a, 1002 = of shop b
  const rows = (db: any, m: Merchant) => db.prepare("SELECT from_addr, match_status FROM payments WHERE merchant_id=? ORDER BY ledger").all(m.id) as { from_addr: string; match_status: string }[];

  it("T-MV-06 shop on the old vault ignores old-vault pulls but NOT new-vault transfers (and vice versa)", async () => {
    const { db, a, b } = twoShops(VAULT_OLD, VAULT_NEW); mkInvoice(db, a, 50n * U); mkInvoice(db, b, 50n * U);
    const events = [vaultFlow(10, VAULT_OLD, TREASURY), vaultFlow(11, VAULT_NEW, TREASURY), vaultFlow(12, VAULT_NEW, T2), vaultFlow(13, VAULT_OLD, T2)];
    const set = new IndexerSet(db, new FakeRpc(events), { usdc: USDC, defaultStartLedger: 1, resolveVault: async (m) => (m.id === a.id ? VAULT_OLD : VAULT_NEW) }, () => T0 + 99);
    await set.tick();
    expect(rows(db, a)).toEqual([{ from_addr: VAULT_NEW, match_status: "matched" }]);   // the old vault's pull was ignored, a transfer from the new vault is a payment
    expect(rows(db, b)).toEqual([{ from_addr: VAULT_OLD, match_status: "matched" }]);
  });
  it("T-MV-07 without a resolver the DB value of the shop is used, not one global vault", async () => {
    const { db, a, b } = twoShops(VAULT_OLD, VAULT_NEW); mkInvoice(db, a, 50n * U); mkInvoice(db, b, 50n * U);
    const set = new IndexerSet(db, new FakeRpc([vaultFlow(10, VAULT_OLD, TREASURY), vaultFlow(11, VAULT_OLD, T2)]), { usdc: USDC, vault: VAULT_NEW, defaultStartLedger: 1 }, () => T0 + 99);
    await set.tick();
    expect(rows(db, a)).toEqual([]); expect(rows(db, b)).toHaveLength(1);
  });
  it("T-MV-08 vault unknown (resolver gives null) -> nothing is ingested and the error shows in the status; it recovers when the vault is known", async () => {
    const { db, a } = twoShops(null, VAULT_NEW); mkInvoice(db, a, 50n * U);
    let known: string | null = null;
    const ix = new Indexer(db, new FakeRpc([vaultFlow(10, VAULT_OLD, TREASURY)]), { usdc: USDC, treasury: TREASURY, merchantId: a.id, startLedger: 1, resolveVault: async () => known }, () => T0 + 99);
    await ix.tick();
    expect(ix.status.rpc_ok).toBe(false); expect(ix.status.last_error).toMatch(/not known yet/); expect(rows(db, a)).toEqual([]);
    known = VAULT_OLD; await ix.tick();
    expect(ix.status.rpc_ok).toBe(true); expect(rows(db, a)).toEqual([]);                 // the vault's own transfer is internal, still no payment row
  });
});

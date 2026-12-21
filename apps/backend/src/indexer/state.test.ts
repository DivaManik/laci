import { describe, expect, it } from "vitest";
import { ingestEvents } from "./ingest.js";
import { IndexerSet } from "./poller.js";
import { StateRefresher } from "./state.js";
import { getCursor, getMerchantByTreasury, getTreasuryState, listSnapshots, upsertMerchant, getMerchant } from "../db/repo.js";
import { openDb } from "../db/migrate.js";
import { FakeChain, FakeRpc, freshDb, nameEvent, sweptEvent, refilledEvent, transferEvent, mkInvoice, OWNER, OTHER, PAYER, TREASURY, USDC, U, T0 } from "../testkit.js";

const cfg = { usdc: USDC, treasury: TREASURY };
const NOW = T0 + 100;
const U7 = 10_000_000n;
const chainState = (c: FakeChain, over: Partial<{ op: bigint; shares: bigint; value: bigint; name: string }> = {}) => {
  const op = over.op ?? 500n * U7, shares = over.shares ?? 1000n * U7, value = over.value ?? 1000n * U7;
  c.reads.balances = { op, vault_shares: shares, vault_value: value, total: op + value };
  c.reads.config = { owner: OWNER, usdc: USDC, vault: OTHER, params: { target_op: 500n * U7, refill_below: 250n * U7, sweep_above: 750n * U7, min_action: 10n * U7, max_in_vault: 0n }, paused: false };
  c.reads.preview = ["None"];
  if (over.name) c.reads.name = over.name; else delete c.reads.name;
};

describe("T-IDX-10 name event", () => {
  it("NameChanged updates merchants.name (source chain) and treasury_state.name; idempotent; last event wins", () => {
    const { db, merchant } = freshDb();
    const chain = new FakeChain(); chainState(chain);
    db.prepare("INSERT INTO treasury_state(merchant_id,name,owner,usdc,vault,params_json,paused,preview_json,op,vault_shares,vault_value,total,ledger,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(merchant.id, null, OWNER, USDC, OTHER, "{}", 0, '["None"]', "0", "0", "0", "0", 1, 1);
    ingestEvents(db, [nameEvent(30, 1n, "Brew & Co.")], cfg, NOW);
    ingestEvents(db, [nameEvent(30, 1n, "Brew & Co.")], cfg, NOW); // replay
    expect(getMerchantByTreasury(db, TREASURY)).toMatchObject({ name: "Brew & Co.", name_source: "chain" });
    expect(getTreasuryState(db, merchant.id)!.name).toBe("Brew & Co.");
    ingestEvents(db, [nameEvent(40, 2n, "Brew Test"), nameEvent(41, 3n, "Brew & Co.")], cfg, NOW);
    expect(getMerchantByTreasury(db, TREASURY)!.name).toBe("Brew & Co.");
    const rows = db.prepare("SELECT kind, amount, json_extract(data_json,'$.name') n, json_extract(data_json,'$.nonce') nonce FROM treasury_actions WHERE kind='name' ORDER BY ledger").all();
    expect(rows).toEqual([{ kind: "name", amount: null, n: "Brew & Co.", nonce: "1" }, { kind: "name", amount: null, n: "Brew Test", nonce: "2" }, { kind: "name", amount: null, n: "Brew & Co.", nonce: "3" }]);
    expect((db.prepare("SELECT reason FROM treasury_actions WHERE kind='name' LIMIT 1").get() as any).reason).toContain("Brew & Co.");
  });
});

describe("T-IDX-12 state refresh + snapshots", () => {
  it("stores treasury_state and one snapshot per ledger; reads the on-chain name; old treasuries without name() keep the off-chain name", async () => {
    const { db, merchant } = freshDb(); const chain = new FakeChain(); let now = NOW; const r = new StateRefresher(db, chain, () => now);
    chainState(chain, { name: "Brew & Co." }); chain.ledger = 100;
    const row = await r.refresh(merchant);
    expect(row).toMatchObject({ merchant_id: merchant.id, name: "Brew & Co.", owner: OWNER, op: (500n * U7).toString(), vault_shares: (1000n * U7).toString(), vault_value: (1000n * U7).toString(), total: (1500n * U7).toString(), ledger: 100, paused: 0, updated_at: NOW });
    expect(JSON.parse(row.params_json)).toMatchObject({ target_op: (500n * U7).toString(), max_in_vault: "0" }); expect(JSON.parse(row.preview_json)).toEqual(["None"]);
    expect(getMerchant(db)).toMatchObject({ name: "Brew & Co.", name_source: "chain" });
    expect(listSnapshots(db, merchant.id)).toHaveLength(1);
    await r.refresh(merchant); expect(listSnapshots(db, merchant.id)).toHaveLength(1); // same ledger: idempotent
    now += 60; chain.ledger = 112; chainState(chain, { name: "Brew & Co.", value: 1001n * U7 }); await r.refresh(merchant);
    expect(listSnapshots(db, merchant.id).map((s) => [s.ledger, s.vault_value])).toEqual([[100, (1000n * U7).toString()], [112, (1001n * U7).toString()]]);
    // a treasury deployed before the name feature: name() fails -> keep what we have, do not crash
    const old = freshDb(); const c2 = new FakeChain(); chainState(c2); c2.ledger = 7;
    const row2 = await new StateRefresher(old.db, c2, () => NOW).refresh(old.merchant);
    expect(row2.name).toBeNull(); expect(getMerchant(old.db)).toMatchObject({ name: "Kopi Nusantara", name_source: "off-chain" });
  });
  it("matches what the chain returned (cache == chain) and surfaces read failures", async () => {
    const { db, merchant } = freshDb(); const chain = new FakeChain(); chainState(chain, { op: 123_456_789n, shares: 7n, value: 9n }); chain.ledger = 55;
    const r = new StateRefresher(db, chain, () => NOW);
    const row = await r.refresh(merchant);
    expect([row.op, row.vault_shares, row.vault_value, row.total]).toEqual(["123456789", "7", "9", (123_456_789n + 9n).toString()]);
    chain.failReads = true; await expect(r.refresh(merchant)).rejects.toThrow(/rpc down/); expect(r.lastError).toMatch(/rpc down/);
    expect(getTreasuryState(db, merchant.id)!.op).toBe("123456789"); // failed refresh leaves the cache as it was
  });
});

describe("T-IDX-11 several treasuries in one DB", () => {
  it("each shop has its own cursor, payments and actions; refresh hook fires only for the shop with new events", async () => {
    const db = openDb(":memory:");
    const a = upsertMerchant(db, { name: "A", owner_pk: OWNER, treasury_id: TREASURY, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
    const b = upsertMerchant(db, { name: "B", owner_pk: PAYER, treasury_id: OTHER, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
    mkInvoice(db, a, 300n * U); // 1001 -> shop A
    mkInvoice(db, b, 7n * U); // 1002 -> shop B
    const events = [
      transferEvent({ ledger: 10, amount: 300n * U, muxed: 1001n, to: TREASURY }),
      sweptEvent(11, 1n, 100n * U, TREASURY),
      sweptEvent(12, 1n, 40n * U, OTHER), refilledEvent(13, 2n, 15n * U, OTHER),
      transferEvent({ ledger: 14, amount: 7n * U, muxed: 1002n, to: OTHER }),
      transferEvent({ ledger: 15, amount: 9n * U, to: OTHER }),                      // no invoice: not recorded
      transferEvent({ ledger: 16, amount: 300n * U, muxed: 1001n, to: OTHER }),      // shop A's invoice id paid into shop B's treasury: not recorded
    ];
    const seen: number[] = [];
    const set = new IndexerSet(db, new FakeRpc(events), { usdc: USDC, defaultStartLedger: 1 }, () => NOW, (m) => { seen.push(m.id); });
    await set.tick();
    const per = (t: string, id: number) => (db.prepare(`SELECT COUNT(*) c FROM ${t} WHERE merchant_id=?`).get(id) as any).c;
    expect([per("payments", a.id), per("treasury_actions", a.id), per("payments", b.id), per("treasury_actions", b.id)]).toEqual([1, 1, 1, 2]);
    expect(getCursor(db, a.id)).toBeTruthy(); expect(getCursor(db, b.id)).toBeTruthy(); expect(getCursor(db, a.id)!.merchant_id).not.toBe(getCursor(db, b.id)!.merchant_id);
    expect((db.prepare("SELECT status FROM invoices WHERE id=1001").get() as any).status).toBe("paid");
    expect(seen.sort()).toEqual([a.id, b.id]);
    // second pass: nothing new -> no hook, no duplicates
    seen.length = 0; await set.tick(); expect(seen).toEqual([]); expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(2);
    expect(set.status.rpc_ok).toBe(true);
  });
  it("backfill starts at the shop's own start_ledger; a shop added later is picked up by sync(); a retired shop is dropped", async () => {
    const db = openDb(":memory:");
    const a = upsertMerchant(db, { name: "A", owner_pk: OWNER, treasury_id: TREASURY, weekly_outflow: "500", preset: "balanced", start_ledger: 50 });
    const events = [sweptEvent(10, 1n, 1n * U, TREASURY), sweptEvent(60, 2n, 2n * U, TREASURY), sweptEvent(70, 1n, 5n * U, OTHER)];
    const set = new IndexerSet(db, new FakeRpc(events), { usdc: USDC, defaultStartLedger: 1 }, () => NOW);
    await set.tick();
    expect(db.prepare("SELECT ledger FROM treasury_actions WHERE merchant_id=?").all(a.id)).toEqual([{ ledger: 60 }]); // ledger 10 is before start_ledger
    const b = upsertMerchant(db, { name: "B", owner_pk: PAYER, treasury_id: OTHER, weekly_outflow: "500", preset: "balanced" }); // start_ledger unknown -> default 1
    await set.tick();
    expect(db.prepare("SELECT ledger FROM treasury_actions WHERE merchant_id=?").all(b.id)).toEqual([{ ledger: 70 }]);
    upsertMerchant(db, { name: "A2", owner_pk: PAYER, treasury_id: "CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN".replace("CBM", "CBN").replace(/.$/, "N"), weekly_outflow: "1", preset: "balanced" }); // retires B (same owner)
    expect(set.sync().has(b.id)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { migrate, openDb, SCHEMA_VERSION } from "./migrate.js";
import { upsertMerchant, getMerchant, setChainName, getCursor } from "./repo.js";
import { OWNER, TREASURY, OTHER, PAYER, USDC } from "../testkit.js";

/** The schema exactly as shipped before this change (D5-D10): cursors keyed by name, no merchant_id outside invoices. */
const LEGACY = `
CREATE TABLE merchants(id INTEGER PRIMARY KEY, name TEXT NOT NULL, owner_pk TEXT NOT NULL, treasury_id TEXT NOT NULL UNIQUE, weekly_outflow TEXT NOT NULL, preset TEXT NOT NULL);
CREATE TABLE invoices(id INTEGER PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id), w_address TEXT NOT NULL UNIQUE, amount_due TEXT NOT NULL, description TEXT,
  created_at INTEGER NOT NULL, due_at INTEGER NOT NULL, status TEXT NOT NULL, paid_total TEXT NOT NULL DEFAULT '0', paid_at INTEGER);
CREATE TABLE payments(event_id TEXT PRIMARY KEY, ledger INTEGER NOT NULL, tx_hash TEXT NOT NULL, from_addr TEXT NOT NULL, to_contract TEXT NOT NULL, muxed_id TEXT, amount TEXT NOT NULL, ts INTEGER NOT NULL,
  invoice_id INTEGER REFERENCES invoices(id), match_status TEXT NOT NULL);
CREATE INDEX payments_muxed ON payments(muxed_id);
CREATE TABLE treasury_actions(event_id TEXT PRIMARY KEY, kind TEXT NOT NULL, amount TEXT, data_json TEXT NOT NULL, tx_hash TEXT NOT NULL, ledger INTEGER NOT NULL, ts INTEGER NOT NULL, reason TEXT);
CREATE TABLE refunds(id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL, to_addr TEXT NOT NULL, amount TEXT NOT NULL, status TEXT NOT NULL, tx_hash TEXT);
CREATE UNIQUE INDEX refunds_invoice ON refunds(invoice_id);
CREATE TABLE cursors(name TEXT PRIMARY KEY, ledger INTEGER NOT NULL, paging_token TEXT);
CREATE TABLE keeper_runs(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, decision TEXT NOT NULL, amount TEXT, reason TEXT NOT NULL, tx_hash TEXT, ok INTEGER NOT NULL, error TEXT);
`;

function legacyDb(withData = true) {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(LEGACY);
  if (withData) {
    db.exec(`INSERT INTO merchants VALUES(7,'Kopi Nusantara','${OWNER}','${TREASURY}','500','balanced');
      INSERT INTO invoices VALUES(1001,7,'WADDR1','300','kopi',100,200,'paid','300',150);
      INSERT INTO invoices VALUES(1002,7,'WADDR2','800',NULL,100,200,'pending','0',NULL);
      INSERT INTO payments VALUES('e1',10,'tx1','${PAYER}','${TREASURY}','1001','300',150,1001,'matched');
      INSERT INTO payments VALUES('e2',11,'tx2','${PAYER}','${TREASURY}',NULL,'5',151,NULL,'unmatched');
      INSERT INTO treasury_actions VALUES('a1','swept','1000','{"amount":"1000"}','tx3',12,152,'Disimpan');
      INSERT INTO refunds(invoice_id,to_addr,amount,status) VALUES(1002,'${PAYER}','5','proposed');
      INSERT INTO cursors VALUES('events',12,'tok');
      INSERT INTO keeper_runs(id,ts,decision,reason,ok) VALUES(3,153,'none','r',1);`);
  }
  return db;
}

describe("T-DB-01 migration of an existing DB", () => {
  it("keeps every row, assigns the single shop, fixes cursors, passes foreign_key_check, and is idempotent", () => {
    const db = legacyDb();
    migrate(db, 1_800_000_000);
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    const m = db.prepare("SELECT * FROM merchants").get() as any;
    expect(m).toMatchObject({ id: 7, name: "Kopi Nusantara", owner_pk: OWNER, treasury_id: TREASURY, weekly_outflow: "500", preset: "balanced", name_source: "off-chain", created_at: 1_800_000_000, start_ledger: null, retired_at: null });
    expect(db.prepare("SELECT event_id, merchant_id, invoice_id, match_status FROM payments ORDER BY event_id").all()).toEqual([
      { event_id: "e1", merchant_id: 7, invoice_id: 1001, match_status: "matched" }, { event_id: "e2", merchant_id: 7, invoice_id: null, match_status: "unmatched" }]);
    expect(db.prepare("SELECT event_id, merchant_id, amount FROM treasury_actions").all()).toEqual([{ event_id: "a1", merchant_id: 7, amount: "1000" }]);
    expect(getCursor(db, 7, "events")).toMatchObject({ ledger: 12, paging_token: "tok" });
    expect(db.prepare("SELECT id, merchant_id FROM keeper_runs").all()).toEqual([{ id: 3, merchant_id: 7 }]);
    expect((db.prepare("SELECT COUNT(*) c FROM invoices").get() as any).c).toBe(2);
    expect((db.prepare("SELECT COUNT(*) c FROM refunds").get() as any).c).toBe(1);
    // new objects exist; the legacy index was re-created on the new payments table
    const names = (db.prepare("SELECT name FROM sqlite_master").all() as { name: string }[]).map((r) => r.name);
    for (const n of ["treasury_state", "vault_snapshots", "payments_muxed", "payments_merchant", "merchants_owner_active", "snapshots_merchant_ts"]) expect(names).toContain(n);
    expect(names.filter((n) => n.endsWith("_legacy"))).toEqual([]);
    // invoices still reference the (new) merchants table
    expect(db.prepare("SELECT sql FROM sqlite_master WHERE name='invoices'").get()).toMatchObject({ sql: expect.stringContaining("REFERENCES merchants(id)") });
    // idempotent
    const before = JSON.stringify(db.prepare("SELECT * FROM payments").all());
    migrate(db); migrate(db);
    expect(JSON.stringify(db.prepare("SELECT * FROM payments").all())).toBe(before);
    // the upgraded DB is fully usable: foreign keys enforced, unique rules active
    db.pragma("foreign_keys = ON");
    expect(() => db.prepare("INSERT INTO payments(event_id,merchant_id,ledger,tx_hash,from_addr,to_contract,amount,ts,match_status) VALUES('x',99,1,'t','f','c','1',1,'unmatched')").run()).toThrow(/FOREIGN KEY/);
  });

  it("legacy DB without data and fresh DB end with the same set of tables/indexes", () => {
    const a = legacyDb(false); migrate(a);
    const b = new Database(":memory:"); migrate(b);
    const objs = (d: Database.Database) => (d.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all() as any[]).map((r) => `${r.type}:${r.name}`);
    expect(objs(a)).toEqual(objs(b));
    expect(a.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION); expect(b.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
  });

  it("refuses (and leaves the DB untouched) when derived rows exist but the owning shop is ambiguous", () => {
    const db = legacyDb();
    db.exec(`INSERT INTO merchants VALUES(8,'Other','${PAYER}','${OTHER}','100','balanced')`);
    expect(() => migrate(db)).toThrow(/refused/);
    expect(db.pragma("user_version", { simple: true })).toBe(0);
    expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(2); // rolled back: still the old table
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='payments_legacy'").get()).toBeUndefined();
  });

  it("an on-disk legacy file is upgraded by openDb", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs"); const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "laci-mig-")); const file = join(dir, "app.db");
    const old = new Database(file); old.exec(LEGACY); old.exec(`INSERT INTO merchants VALUES(1,'K','${OWNER}','${TREASURY}','500','balanced')`); old.close();
    const db = openDb(file);
    expect(getMerchant(db)).toMatchObject({ id: 1, treasury_id: TREASURY });
    db.close(); rmSync(dir, { recursive: true, force: true });
  });
});

describe("T-DB-02 one wallet = one shop", () => {
  const base = { name: "Kopi", owner_pk: OWNER, weekly_outflow: "500", preset: "balanced" };
  it("the database itself rejects a 2nd active shop for the same owner and a 2nd shop for the same treasury", () => {
    const db = openDb(":memory:"); upsertMerchant(db, { ...base, treasury_id: TREASURY });
    expect(() => db.prepare("INSERT INTO merchants(owner_pk,treasury_id,name,preset,weekly_outflow,created_at) VALUES(?,?,?,?,?,?)").run(OWNER, OTHER, "x", "balanced", "1", 1)).toThrow(/UNIQUE/);
    expect(() => db.prepare("INSERT INTO merchants(owner_pk,treasury_id,name,preset,weekly_outflow,created_at) VALUES(?,?,?,?,?,?)").run(PAYER, TREASURY, "x", "balanced", "1", 1)).toThrow(/UNIQUE/);
  });
  it("upsert is idempotent; same treasury never duplicates; owner of a treasury cannot change", () => {
    const db = openDb(":memory:");
    const a = upsertMerchant(db, { ...base, treasury_id: TREASURY, start_ledger: 5 }); const b = upsertMerchant(db, { ...base, treasury_id: TREASURY, start_ledger: 99 });
    expect(b.id).toBe(a.id); expect(b.start_ledger).toBe(5); expect((db.prepare("SELECT COUNT(*) c FROM merchants").get() as any).c).toBe(1);
    expect(() => upsertMerchant(db, { ...base, owner_pk: PAYER, treasury_id: TREASURY })).toThrow(/owner/);
  });
  it("a new treasury for the same wallet retires the old shop (history kept) and becomes the active one", () => {
    const db = openDb(":memory:"); const a = upsertMerchant(db, { ...base, treasury_id: TREASURY, now: 100 });
    const b = upsertMerchant(db, { ...base, treasury_id: OTHER, now: 200 });
    expect(b.id).not.toBe(a.id); expect(getMerchant(db)!.id).toBe(b.id);
    expect(db.prepare("SELECT id, retired_at FROM merchants ORDER BY id").all()).toEqual([{ id: a.id, retired_at: 200 }, { id: b.id, retired_at: null }]);
  });
  it("a chain name is never overwritten by the off-chain name from config", () => {
    const db = openDb(":memory:"); const a = upsertMerchant(db, { ...base, name: "Config Name", treasury_id: TREASURY });
    expect(a).toMatchObject({ name: "Config Name", name_source: "off-chain" });
    setChainName(db, a.id, "Brew & Co.");
    expect(upsertMerchant(db, { ...base, name: "Config Name", treasury_id: TREASURY })).toMatchObject({ name: "Brew & Co.", name_source: "chain" });
  });
});

it("schema.sql ships money columns as TEXT only", () => {
  const sql = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
  expect(sql).not.toMatch(/\b(REAL|FLOAT|DOUBLE|NUMERIC)\b/i); void USDC;
});

import Database from "better-sqlite3";
import { readFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Db = Database.Database;

/** Bump when schema.sql changes; add a step to `steps`. Stored in PRAGMA user_version. */
export const SCHEMA_VERSION = 4;
const schemaSql = () => readFileSync(new URL("./schema.sql", import.meta.url), "utf8");

/** v0 (schema of D5-D10: no merchant_id outside invoices, cursors keyed by name) -> v1. See spec 8.1. */
function v0toV1(db: Db, now: number) {
  const merchants = db.prepare("SELECT id, owner_pk, treasury_id FROM merchants").all() as { id: number; owner_pk: string; treasury_id: string }[];
  const count = (t: string) => (db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c;
  const derived = ["payments", "treasury_actions", "keeper_runs", "cursors"].reduce((a, t) => a + count(t), 0);
  if (merchants.length !== 1 && derived > 0) {
    throw new Error(`migration v0->v1 refused: ${derived} derived rows but ${merchants.length} merchants (cannot tell which shop owns them). Resolve manually or re-index into a fresh DB.`);
  }
  const owners = new Set(merchants.map((m) => m.owner_pk));
  if (owners.size !== merchants.length) throw new Error("migration v0->v1 refused: several merchants share one owner_pk (1 wallet = 1 shop)");
  const mid = merchants[0]?.id ?? null;
  // legacy_alter_table=ON: renaming a table must not rewrite REFERENCES in other tables (invoices -> merchants).
  for (const t of ["merchants", "payments", "treasury_actions", "cursors", "keeper_runs"]) db.exec(`ALTER TABLE ${t} RENAME TO ${t}_legacy`);
  db.exec("DROP INDEX IF EXISTS payments_muxed"); // legacy index would otherwise block re-creating it on the new table
  db.exec(schemaSql()); // creates the new tables/indexes; existing invoices/refunds are untouched (IF NOT EXISTS)
  db.prepare(`INSERT INTO merchants(id,owner_pk,treasury_id,name,name_source,preset,weekly_outflow,created_at,start_ledger,retired_at)
    SELECT id,owner_pk,treasury_id,name,'off-chain',preset,weekly_outflow,?,NULL,NULL FROM merchants_legacy`).run(now);
  if (mid !== null) {
    db.prepare(`INSERT INTO payments(event_id,merchant_id,ledger,tx_hash,from_addr,to_contract,muxed_id,amount,ts,invoice_id,match_status)
      SELECT event_id,?,ledger,tx_hash,from_addr,to_contract,muxed_id,amount,ts,invoice_id,match_status FROM payments_legacy`).run(mid);
    db.prepare(`INSERT INTO treasury_actions(event_id,merchant_id,kind,amount,data_json,tx_hash,ledger,ts,reason)
      SELECT event_id,?,kind,amount,data_json,tx_hash,ledger,ts,reason FROM treasury_actions_legacy`).run(mid);
    db.prepare("INSERT INTO cursors(merchant_id,name,ledger,paging_token) SELECT ?,name,ledger,paging_token FROM cursors_legacy").run(mid);
    db.prepare(`INSERT INTO keeper_runs(id,merchant_id,ts,decision,amount,reason,tx_hash,ok,error)
      SELECT id,?,ts,decision,amount,reason,tx_hash,ok,error FROM keeper_runs_legacy`).run(mid);
  }
  for (const t of ["merchants", "payments", "treasury_actions", "cursors", "keeper_runs"]) db.exec(`DROP TABLE ${t}_legacy`);
}

/**
 * v2 -> v3: merchants.vault_id (one DeFindex vault per shop). Existing rows are filled from the cached chain state (treasury_state.vault = treasury config().vault,
 * i.e. chain truth) and otherwise stay NULL: the backend resolves them from the chain at startup. NOT from the env default: after DEFINDEX_VAULT is switched
 * to a new vault that default would be wrong for every shop deployed earlier (a treasury cannot change its vault).
 */
function v2toV3(db: Db) {
  const has = (db.prepare("PRAGMA table_info(merchants)").all() as { name: string }[]).some((c) => c.name === "vault_id");
  if (!has) db.exec("ALTER TABLE merchants ADD COLUMN vault_id TEXT");
  db.exec("UPDATE merchants SET vault_id = (SELECT vault FROM treasury_state WHERE treasury_state.merchant_id = merchants.id) WHERE vault_id IS NULL");
}

/** Upgrade `db` to SCHEMA_VERSION inside one transaction. Safe to call repeatedly (no-op when current). */
export function migrate(db: Db, now = Math.floor(Date.now() / 1000)) {
  const version = db.pragma("user_version", { simple: true }) as number;
  if (version >= SCHEMA_VERSION) return;
  const fresh = !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='merchants'").get();
  db.pragma("foreign_keys = OFF"); // table rebuild; re-enabled + verified below
  db.pragma("legacy_alter_table = ON");
  try {
    db.transaction(() => {
      if (fresh) db.exec(schemaSql());
      else if (version === 0) v0toV1(db, now);
      else {
        db.exec(schemaSql()); // v1 -> v2: only adds tables/indexes (IF NOT EXISTS), existing rows untouched
        v2toV3(db); // v2 -> v3: merchants.vault_id (no-op when the column is already there)
      }
      const bad = db.pragma("foreign_key_check") as unknown[];
      if (bad.length) throw new Error("migration left foreign key violations: " + JSON.stringify(bad.slice(0, 3)));
      db.pragma(`user_version = ${SCHEMA_VERSION}`);
    })();
  } finally {
    db.pragma("legacy_alter_table = OFF");
    db.pragma("foreign_keys = ON");
  }
}

/** Open (or create) the SQLite file and bring it to the current schema. Use ":memory:" in tests. */
export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  migrate(db);
  db.pragma("foreign_keys = ON");
  return db;
}

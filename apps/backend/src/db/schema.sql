-- Laci backend schema (spec 8.1). All money = TEXT (decimal stroops). The DB is a CACHE of chain events/state plus
-- off-chain invoice master data (amount_due, due_at, description) which cannot be rebuilt from chain (see README: limits).
-- Rule: 1 wallet = 1 shop. At most one ACTIVE merchant per owner_pk (partial unique index); one merchant per treasury_id.
-- Idempotent (IF NOT EXISTS): fresh DBs run this file; old DBs are upgraded by migrate.ts.
CREATE TABLE IF NOT EXISTS merchants(id INTEGER PRIMARY KEY, owner_pk TEXT NOT NULL, treasury_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL, name_source TEXT NOT NULL DEFAULT 'off-chain' CHECK(name_source IN ('chain','off-chain')),
  preset TEXT NOT NULL, weekly_outflow TEXT NOT NULL,
  created_at INTEGER NOT NULL, start_ledger INTEGER, retired_at INTEGER,
  vault_id TEXT);  -- DeFindex vault of this shop's treasury (v3). Chain = truth (treasury config().vault); filled by the state refresher / vault resolver.
CREATE UNIQUE INDEX IF NOT EXISTS merchants_owner_active ON merchants(owner_pk) WHERE retired_at IS NULL;
CREATE TABLE IF NOT EXISTS invoices(id INTEGER PRIMARY KEY,           -- = muxed id (u64), starts at 1001; one id sequence per DB
  merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  w_address TEXT NOT NULL UNIQUE, amount_due TEXT NOT NULL, description TEXT,
  created_at INTEGER NOT NULL, due_at INTEGER NOT NULL, status TEXT NOT NULL,
  paid_total TEXT NOT NULL DEFAULT '0', paid_at INTEGER);
CREATE INDEX IF NOT EXISTS invoices_merchant ON invoices(merchant_id, status);
CREATE TABLE IF NOT EXISTS payments(event_id TEXT PRIMARY KEY,        -- RPC event id (idempotent)
  merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  ledger INTEGER NOT NULL, tx_hash TEXT NOT NULL, from_addr TEXT NOT NULL,
  to_contract TEXT NOT NULL, muxed_id TEXT, amount TEXT NOT NULL, ts INTEGER NOT NULL,
  invoice_id INTEGER REFERENCES invoices(id), match_status TEXT NOT NULL); -- matched|unmatched|late
CREATE INDEX IF NOT EXISTS payments_muxed ON payments(muxed_id);
CREATE INDEX IF NOT EXISTS payments_merchant ON payments(merchant_id, ledger);
CREATE TABLE IF NOT EXISTS treasury_actions(event_id TEXT PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  kind TEXT NOT NULL, -- swept|refilled|exit|withdraw|refund|params|paused|name
  amount TEXT, data_json TEXT NOT NULL, tx_hash TEXT NOT NULL, ledger INTEGER NOT NULL, ts INTEGER NOT NULL,
  reason TEXT);
CREATE INDEX IF NOT EXISTS actions_merchant ON treasury_actions(merchant_id, ledger);
CREATE TABLE IF NOT EXISTS refunds(id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL, to_addr TEXT NOT NULL,
  amount TEXT NOT NULL, status TEXT NOT NULL, tx_hash TEXT);   -- proposed|submitted|done
CREATE UNIQUE INDEX IF NOT EXISTS refunds_invoice ON refunds(invoice_id);
CREATE TABLE IF NOT EXISTS cursors(merchant_id INTEGER NOT NULL REFERENCES merchants(id), name TEXT NOT NULL,
  ledger INTEGER NOT NULL, paging_token TEXT, PRIMARY KEY(merchant_id, name));   -- one indexer cursor per shop
CREATE TABLE IF NOT EXISTS keeper_runs(id INTEGER PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  ts INTEGER NOT NULL, decision TEXT NOT NULL, amount TEXT, reason TEXT NOT NULL, tx_hash TEXT, ok INTEGER NOT NULL, error TEXT);
CREATE INDEX IF NOT EXISTS keeper_merchant ON keeper_runs(merchant_id, ts);
-- Fast-read cache of on-chain state (1 row per shop): balances()/config()/preview()/name() at `ledger`. Chain stays the truth.
CREATE TABLE IF NOT EXISTS treasury_state(merchant_id INTEGER PRIMARY KEY REFERENCES merchants(id), name TEXT, owner TEXT NOT NULL,
  usdc TEXT NOT NULL, vault TEXT NOT NULL, params_json TEXT NOT NULL, paused INTEGER NOT NULL, preview_json TEXT NOT NULL,
  op TEXT NOT NULL, vault_shares TEXT NOT NULL, vault_value TEXT NOT NULL, total TEXT NOT NULL,
  ledger INTEGER NOT NULL, updated_at INTEGER NOT NULL);
-- Time series for the yield chart / APY; one row per (shop, ledger).
CREATE TABLE IF NOT EXISTS vault_snapshots(id INTEGER PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  ts INTEGER NOT NULL, ledger INTEGER NOT NULL, vault_shares TEXT NOT NULL, vault_value TEXT NOT NULL, op TEXT NOT NULL,
  UNIQUE(merchant_id, ledger));
CREATE INDEX IF NOT EXISTS snapshots_merchant_ts ON vault_snapshots(merchant_id, ts);
-- Testnet sponsor ledger (v2): every XLM the sponsor account gave to a new wallet. Used for the daily funding cap (SPONSOR_DAILY_LIMIT_XLM).
CREATE TABLE IF NOT EXISTS sponsor_grants(id INTEGER PRIMARY KEY, owner_pk TEXT NOT NULL, stroops TEXT NOT NULL, ts INTEGER NOT NULL, tx_hash TEXT);
CREATE INDEX IF NOT EXISTS sponsor_grants_ts ON sponsor_grants(ts);
-- Vault migration of a shop whose treasury cannot change its vault (first wasm): exit the old vault, empty the old treasury into the owner's wallet,
-- release the shop name, deploy a new treasury on the new vault, move the money in. One OPEN row per shop; `step` is where it will resume (v4).
CREATE TABLE IF NOT EXISTS vault_migrations(id INTEGER PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id), owner_pk TEXT NOT NULL,
  old_treasury TEXT NOT NULL, new_treasury TEXT, name TEXT NOT NULL, preset TEXT NOT NULL, weekly_outflow TEXT NOT NULL, target_vault TEXT NOT NULL,
  step TEXT NOT NULL CHECK(step IN ('exit','empty','release','create','fund','done')), amount TEXT, generation INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, error TEXT, txs_json TEXT NOT NULL DEFAULT '{}',
  kind TEXT NOT NULL DEFAULT 'migrate' CHECK(kind IN ('migrate','set_vault')), pending TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS vault_migrations_open ON vault_migrations(merchant_id) WHERE step <> 'done';

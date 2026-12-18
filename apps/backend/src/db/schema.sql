-- Laci backend schema (spec 8.1). All money = TEXT (decimal stroops). DB is a CACHE of chain events plus
-- off-chain invoice master data (amount_due, due_at, description) which cannot be rebuilt from chain (see README: limits).
CREATE TABLE IF NOT EXISTS merchants(id INTEGER PRIMARY KEY, name TEXT NOT NULL, owner_pk TEXT NOT NULL,
  treasury_id TEXT NOT NULL UNIQUE, weekly_outflow TEXT NOT NULL, preset TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS invoices(id INTEGER PRIMARY KEY,           -- = muxed id (u64), starts at 1001
  merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  w_address TEXT NOT NULL UNIQUE, amount_due TEXT NOT NULL, description TEXT,
  created_at INTEGER NOT NULL, due_at INTEGER NOT NULL, status TEXT NOT NULL,
  paid_total TEXT NOT NULL DEFAULT '0', paid_at INTEGER);
CREATE TABLE IF NOT EXISTS payments(event_id TEXT PRIMARY KEY,        -- RPC event id (idempotent)
  ledger INTEGER NOT NULL, tx_hash TEXT NOT NULL, from_addr TEXT NOT NULL,
  to_contract TEXT NOT NULL, muxed_id TEXT, amount TEXT NOT NULL, ts INTEGER NOT NULL,
  invoice_id INTEGER REFERENCES invoices(id), match_status TEXT NOT NULL); -- matched|unmatched|late
CREATE INDEX IF NOT EXISTS payments_muxed ON payments(muxed_id);
CREATE TABLE IF NOT EXISTS treasury_actions(event_id TEXT PRIMARY KEY, kind TEXT NOT NULL, -- swept|refilled|exit|withdraw|refund|params|paused
  amount TEXT, data_json TEXT NOT NULL, tx_hash TEXT NOT NULL, ledger INTEGER NOT NULL, ts INTEGER NOT NULL,
  reason TEXT);
CREATE TABLE IF NOT EXISTS refunds(id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL, to_addr TEXT NOT NULL,
  amount TEXT NOT NULL, status TEXT NOT NULL, tx_hash TEXT);   -- proposed|submitted|done
CREATE UNIQUE INDEX IF NOT EXISTS refunds_invoice ON refunds(invoice_id);
CREATE TABLE IF NOT EXISTS cursors(name TEXT PRIMARY KEY, ledger INTEGER NOT NULL, paging_token TEXT);
CREATE TABLE IF NOT EXISTS keeper_runs(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, decision TEXT NOT NULL,
  amount TEXT, reason TEXT NOT NULL, tx_hash TEXT, ok INTEGER NOT NULL, error TEXT);

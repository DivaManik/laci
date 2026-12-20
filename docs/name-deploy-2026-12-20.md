# Treasury with on-chain store name: deploy, DB/indexer upgrade, tests (2026-12-20)

Branch `feat/treasury-name` (local commits only, not pushed). Network: **Stellar testnet only**. All hashes below are real transactions
(verifiable at `https://stellar.expert/explorer/testnet/tx/<hash>`); `fee_charged` was read from Horizon, not estimated.

## 1. Gate before deploy (all green, then deploy)
| Check | Result |
|---|---|
| `cargo fmt --all --check` | clean |
| `cargo clippy --workspace --all-targets -- -D warnings` | clean |
| `cargo test -p treasury` | **27 passed** (22 old + T-C-21..25) |
| `pnpm typecheck` / `pnpm lint` | clean |
| `pnpm test` (before the backend work) | 80 passed |

Wasm: **14 914 B → 15 562 B** (+648). sha256 = `78806f14a13e4bcea5f7f4613faaa908da8a13556234b57d7cdd182c36bc0495`; `stellar contract fetch` of the deployed contract returns the same hash and size.

## 2. The deployed treasury
| | |
|---|---|
| Contract | `CATQCMZBILECNLEA52GB7SVR5GHETMCVTRQUETHARVSKE7OWFL7CMCVB` |
| Name (constructor) | `Brew & Co.` |
| Owner = deployer | `GAYOVAQXABLG5CBBQARSZM3JQWFGZ2V7HFGBRTWFBYJB2QU5V5SYTVEG` (Freighter Account 1; signed from `OWNER_SECRET` in the local `.env`, never printed or written) |
| USDC / vault | same as the previous treasury (`CAQCFVLO…`, `CBMVK2JK…`) |
| Params (aggressive, W=500) | target 250 / refill < 125 / sweep > 375 / min_action 10 / max_in_vault 0 (stroops: 2500000000 / 1250000000 / 3750000000 / 100000000 / 0) |
| Deploy tx | `5dd7aea931bdeeb25b674d3c73e7264108f863f7e950c1f44a1d9a37dec29fe3`, ledger 6343559, **fee_charged 2 018 421 stroops (0.2018 XLM)**; start ledger 6343557 |
| Wasm upload tx (reused) | `8f60d40960a0de6f787420d50b1cc497e814f506c593367e88415220b8a5f4c8`, **fee_charged 86 761 764 stroops (8.676 XLM)** |

### A mistake that cost one extra treasury (disclosed)
My first deploy invocation went through `pnpm` → `cmd.exe`, which split the argument `Brew & Co.` at `&`. It succeeded as a *different* command and
deployed treasury `CCP74ES2RW6QKUBHVEKGBN5AI5S6WKNCXHUZB36IVVIFCERMADHIUPEX` with name **"Brew"** (create tx `41ee135ba9e43b4a0bd5004cfc5591a64a9a63534a1315f9afc20e76e46581e7`,
fee_charged 286 910 978 stroops = 28.69 XLM; it also performed the wasm upload above). It was never funded or used. It is kept in `docs/deployments.testnet.json` with `status: "abandoned"` and an
explanatory note (entries are never deleted); the proper deploy then reused the already uploaded wasm, which is why its own fee is small. I do not know why the same create operation was charged 28.7 XLM
the first time and 0.2 XLM the second time; both numbers are the real `fee_charged`. Fix for next time: call `node --import tsx scripts/deploy.ts …` directly (noted in `docs/dev-notes.md`).

## 3. On-chain verification (`scripts/verify-treasury-name.ts`, evidence in `docs/name-deploy-verification.json`)
- `name()` = `Brew & Co.`; `owner()` = `GAYOVAQX…`; `config()` = owner/usdc/vault above, params as above, `paused=false` (old 5-field `Config` shape, decodes in the existing backend/web).
- Instance TTL: live until ledger 6861959, latest 6343576 → **518 383 ledgers left (~30 days)**.
- `set_name("Brew Test")` then `set_name("Brew & Co.")`, both signed by the owner: `7cb4608798b53865845ca5cbde15643431f83454c8d5f69587a23be79d814ba5` (ledger 6343577) and
  `7758320f4b497b07be5752da66a6ca7fec0ca5bf07514b18e92c2a53547e1dcb` (ledger 6343578), **fee_charged 3 720 stroops each**; `name()` read back after each.
- Four more `set_name` transactions exist (2 crashed runs × 2) because my verification script crashed twice *after* sending its two transactions (a bug in the script's non-owner check; the script was fixed and re-run):
  `4afc75f66a0dcc41bd8e77fd7c58761fc18505f15fbe1f52b84f62fb2419b6c5`, `ff9900c7eaa8a5c589fa52985b6db5401295d2e0015afe6ed433646dce14fc0f`,
  `47151f6901e7e6651dd3a2435fb6c21a05b7848061a9410ff80845a1c3429520`, `4829b8467bdbad43517cf8f7a41c90c72583f1c4b55391cfce9858cd7a827534` (3 720 stroops each). Result: 6 `name` events, nonces 1..6, final name `Brew & Co.`.
- Non-owner: a `set_name` built with the keeper account as source (a) requires authorisation of `GAYOVAQX…` (the owner) in recording simulation and (b) fails in enforce-mode simulation with `HostError: Error(Auth, InvalidAction)`. (Rejected in simulation; no transaction was sent.)
- `docs/deployments.testnet.json`: new entry `status: "active"`; `CDGYEFUF…` → `status: "superseded"`, `superseded_by` the new treasury. Old treasury untouched (its `balances()` still shows op 302 USDC; nothing moved, contract unchanged).
- Local `.env` (main checkout) now has `TREASURY_ID`, `INDEXER_START_LEDGER=6343557`, `PRESET=aggressive` (contents not printed).

## 4. Backend: structured DB, indexer, API (spec 8.1, 8.3, 8.6.1 updated first)
- **Schema v1** (`db/schema.sql`, `db/migrate.ts`, `PRAGMA user_version`): `merchants(id, owner_pk, treasury_id UNIQUE, name, name_source chain|off-chain, preset, weekly_outflow, created_at, start_ledger, retired_at)` with a **partial unique index on active `owner_pk`** (1 wallet = 1 shop; a new treasury for the same wallet retires the old row, history kept);
  `merchant_id` (FK) on payments / treasury_actions / keeper_runs / cursors (`PRIMARY KEY(merchant_id, name)`) and existing on invoices; indexes per merchant; new `treasury_state` and `vault_snapshots(UNIQUE(merchant_id, ledger))`.
- **Migration** of existing DBs: rebuild-copy-swap in one transaction with `foreign_keys` off + `foreign_key_check`; refuses (rolls back) if derived rows exist but there is not exactly one shop. Tested (`db/migrate.test.ts`, T-DB-01/02): a DB in the exact old schema keeps every row, cursor ownership is fixed, idempotent, on-disk file upgraded by `openDb`, fresh and migrated DBs have identical objects.
- **Indexer**: `IndexerSet` = one indexer/cursor/filter per active shop, backfill from the shop's `start_ledger`, idempotent; new `name` event parsed → `merchants.name` (source chain) + `treasury_state.name`. After events and every `STATE_REFRESH_SEC` (300 s) `StateRefresher` reads `balances/config/preview/name` and stores `treasury_state` + a `vault_snapshots` row (one per ledger).
- **API** (additive): `/config`, `/pay/:id` show the DB name (chain-sourced); `/treasury` reads `treasury_state` while younger than `TREASURY_CACHE_MAX_AGE_SEC` (120), else the chain (stale cache is served flagged `stale:true` if the chain is down); new `GET /yield`.
  `/yield`: `put_in = Σswept − Σrefilled − Σ(withdraw/refund pulled_from_vault + exit)`, `earned = vault_value − put_in`, `series` from snapshots, `apy_estimate` (linear annualised share-price change; `null` unless ≥ 2 snapshots with shares span ≥ 1 h). Bigint only.
  Note: I included `refund.pulled_from_vault` and `exit` amounts in "pulled" (the request named only withdraw); without them the money that left through those paths would show up as negative yield.

### Tests
`pnpm test` → **105 passed** (80 old + 25 new: migration 9, yield maths 4, name/state/multi-treasury 5, API cache/name/yield 7); `pnpm typecheck`, `pnpm lint` clean.

### Live end-to-end against the new treasury (real testnet; backend run locally on :8791 with a fresh DB, then stopped)
1. Backfill from start ledger 6343557 picked up the 6 `name` events; `/config` showed `Brew & Co.` (`name_source: chain`).
2. Owner → demo payer 420 USDC: `b1b9d08c554e394f95224e6ec95397a27c0aa904d603804f696354dfef5a8006` (fee 7 244).
3. Invoice 1001 (400 USDC) created via the API; paid by the 🧪 demo payer script: `19fa7107078be94c3e17ea3caa81e362aba7e4cb70a4d1ac19165439b4e0c14d` (fee 679 861); invoice → `paid`, `/pay/1001` returned `merchant_name: "Brew & Co."`.
4. Keeper (autonomous) swept 150 USDC: `8e8e90f2aa4cbca5008f533d18c4f0265341e7a4f3ffc1a8c5c1881e31137ce4` (ledger 6343716, fee 1 951 358); reason text: "Saldo operasional 400.00 USDC > batas sweep 375.00. Menyimpan 150.00 USDC ke vault…".
5. `/yield`: `swept_total 1500000000`, `put_in 1500000000`, `vault_value 1499999999`, **`earned −1` stroop** (the known 1-stroop deposit rounding), 5 snapshots, `apy_estimate: null` (window far below 1 h: correct, no number invented).
6. Cache vs chain: `treasury_state` (op 2500000000, shares 1499228375, value 1499999999, total 3999999999, name `Brew & Co.`) is identical to `stellar contract invoke … balances / name / preview` run directly.
7. Recycle (test USDC back to owner): drain `5b236f1ee27f7c5e1ffb24b98e7d433b503e1f66af0d032a5f42e6961b490e54` (fee 18 583), payer `b59f580fce376151f09a88e572a241bc35dd20bf6a66dfab70c8110052fe0898`. The new treasury is therefore **empty again** (active, params as above).
8. Regression: `scripts/e2e-kopi-nusantara.ts --runs=1` (deploys its own treasury `CD3GAARTMK2WW3LSOYDNRTLJUWM6LLZGHDWCK73BOOZAPOENEO76UGN2`, name "Laci demo", marked `e2e`) on the new backend/DB code: **28 PASS, 0 FAIL**, including wipe-derived-tables → re-index identical (T-IDX-08) — report `docs/e2e-run-2026-12-20.md`.

## 5. Not done / risks
- `apy_estimate` has not been exercised on real data: it needs ≥ 1 h of snapshots with shares in the vault (the new treasury is empty again). The maths is covered by unit tests only.
- Playwright web tests (`pnpm test:web`) and T-WEB-05 (wallet-signed refund) were **not** run; the web app was not changed (the `/treasury` response only gained fields, `tsc` for `apps/web` passes). The web UI does not yet show the on-chain name or yield.
- Switching `TREASURY_ID` for the same owner in an existing local DB retires the old shop row and the invoice list then shows only the new shop's invoices (old ones stay in the DB). Intended by the 1-wallet-1-shop rule, but it will look like "invoices disappeared" for the dev DB.
- Event retention of the public RPC (~7 days) limits backfill and therefore `/yield` totals for old treasuries (see README Limitations).
- The `name` event shares the `Nonce` counter with swept/refilled/exit, so those nonces can have gaps after a rename; nothing in the backend checks for gaps.
- Treasuries are still API-selected by a single `TREASURY_ID` and one shared API key; no wallet login or per-shop auth (not requested).

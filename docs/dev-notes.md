# Dev notes (state after D5) — how to run what exists today

## Toolchain (Windows, this machine)
- `stellar` CLI 30.0.1 prebuilt: `E:\Hackaton\Laci-Projek\tools\stellar-cli` (add to PATH). Identities `laci-owner|keeper|demo_payer|supplier` were created from `.env` (local keystore, not in repo).
- Rust: default toolchain here is `gnu` without gcc -> use `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-msvc` (VS Build Tools at `E:\VS2022`), target `wasm32v1-none`. `soroban-sdk = "=30.0.0"` (exact pin).
- Node 22.18, pnpm 10.27 (spec says 9.x; works). `better-sqlite3` needs its prebuilt binary: if "Could not locate the bindings file", run `npx prebuild-install` inside `node_modules/.pnpm/better-sqlite3*/node_modules/better-sqlite3`.

## Commands
```
cargo test -p treasury -p registry --release   # treasury 41 tests (T-C-01..31, T-NAME-01..08, extras) and registry 14 (T-REG-01..14); mock-vault 🧪 unit tests only; --release because debug link fails here
# on this machine build outside the workspace (disk): CARGO_TARGET_DIR=E:/Hackaton/Laci-Projek/cargo-target-<name>
pnpm tsx scripts/deploy.ts --force               # now deploys with SPONSOR_SECRET (= registry admin) and REGISTRY_ID; the default name is unique per call
pnpm tsx scripts/e2e-name-registry.ts          # real testnet: unique names (needs SPONSOR_SECRET + REGISTRY_ID, spends ~6 XLM + the first-deploy rent)
stellar contract build --package treasury
pnpm test                                      # vitest: shared + backend + web lib (30 files / 410 tests on 2026-12-22)
pnpm tsx scripts/deploy.ts --force             # new treasury (Seimbang W=500) -> docs/deployments.testnet.json
pnpm tsx scripts/d3-smoke.ts <treasuryId>      # real payment/sweep/withdraw/refill/refund against real vault
cd apps/backend && pnpm tsx src/index.ts       # API :8787 + indexer + keeper (reads ../../.env)
pnpm tsx scripts/demo-payer.ts <invoiceId> [amount]   # 🧪 pays an invoice from DEMO_PAYER_SECRET
pnpm tsx scripts/recycle.ts <treasuryId...>    # move test USDC back to owner; top-up.ts / g4b-faucet-farm.ts for more USDC
```
`.env` (gitignored) holds all secrets and is NOT copied by git. Required keys: see `.env.example` (+ OWNER/KEEPER/DEMO_PAYER/SUPPLIER `_SECRET`/`_PUBLIC`, `TREASURY_ID`, `INDEXER_START_LEDGER`).

## Backend DB, indexer, yield (2026-12-20)
- DB schema v1 (`PRAGMA user_version`): `merchants` (owner_pk unique among active shops, treasury_id unique, name + name_source chain|off-chain), `merchant_id` on payments/treasury_actions/keeper_runs/cursors, new `treasury_state` (fast cache) and `vault_snapshots` (yield series). Old DBs are upgraded automatically by `openDb` (tested: `db/migrate.test.ts`); it refuses to guess when several shops own derived rows.
- Indexer = `IndexerSet`: one indexer + cursor per active shop; after events (and every `STATE_REFRESH_SEC`, default 300) `StateRefresher` reads `balances/config/preview/name` and stores state + a snapshot. `NameChanged` (`name` event) updates `merchants.name`.
- API additions only: `GET /yield`, extra fields on `GET /treasury` (`name`, `cached`, `stale`, `as_of_ledger`, `updated_at`). `GET /treasury` + `/yield` read the cache while younger than `TREASURY_CACHE_MAX_AGE_SEC` (120).
- Deploy a treasury with a name/preset: `pnpm tsx scripts/deploy.ts --force --weekly 500 --preset aggressive --name "Brew & Co." --status active` (call `node --import tsx scripts/deploy.ts ...` directly on Windows: `pnpm`/`cmd.exe` splits an argument containing `&`, which once deployed a stray treasury named "Brew"). Verify on-chain: `node --import tsx scripts/verify-treasury-name.ts <id> "<name>"`.
- Windows sandbox: cargo build scripts fail with os error 5 in the worktree; build with `CARGO_TARGET_DIR` on another drive and copy `treasury.wasm` to `target/wasm32v1-none/release/` before `deploy.ts` (it reads the wasm from there).

## Known limitations / decisions (feed into README "Keterbatasan")
- Invoice master data (amount_due, due_at, description) lives only in SQLite; the "wipe DB and re-index" test (T-IDX-08) wipes the *derived* tables (payments, treasury_actions, cursors, refunds, invoice status) and rebuilds them from chain; invoice master rows are kept. On-chain invoice registry = P1 (F-17).
- The vault is a DeFindex vault (our own `CAPPFOQN…F4WN`, keeper = manager, since 2026-12-21; the team vault `CBMVK2JK…` only for older shops) and its code is upgradable by its manager; Blend strategy yield/loss rounding: 1 stroop per deposit->withdraw round trip observed.
- Wallet signing of W-address transfers (gate G5) passed with Freighter on 2026-12-19 (`docs/gates.md`); other wallets untested. `scripts/demo-payer.ts` stays as the labelled 🧪 fallback.
- Blend faucet: 1000 USDC once per account; more USDC = more throwaway accounts (`g4b-faucet-farm.ts`).
- Web login = wallet signature (SEP-53) **or** Privy Google/email (`POST /auth/privy`: token + wallet ownership checked server-side) → the same HMAC session cookie (`SESSION_SECRET`, spec 8.6.2). Create treasury from the web = `POST /treasury/create` through the testnet sponsor (`SPONSOR_SECRET`, spec 8.6.3); real testnet run: `pnpm tsx scripts/e2e-privy-create.ts` (deploys a treasury, costs ~3 XLM of sponsor funds). Manual browser test: docs/web-privy-login-test.md. `MERCHANT_API_KEY` is optional and only for scripts/tests (`x-api-key`). Backend never holds the owner key: owner actions return unsigned XDR, the connected wallet signs, `POST /tx/submit` only sends.

## Web (D6–D7)
```
cd apps/web && pnpm dev                          # :3000, NEXT_PUBLIC_API_URL=http://localhost:8787 (lihat .env.local.example)
pnpm test:web                                    # Playwright vs treasury testnet aktif, baca-saja (tanpa deploy/transfer): 2 build Next + 20 tes. Perlu DOTENV_CONFIG_PATH=<.env> bila worktree tanpa .env. SHOTS_DIR=<dir> = juga screenshot Edge 1440/390. Panduan tes login Freighter: docs/web-freighter-login-test.md
pnpm typecheck                                   # shared + backend + web + scripts
pnpm lint                                        # ESLint (warnings = errors)
```
- Backend memakai `DEMO_PAY_ENABLED=1` hanya untuk varian tes 🧪 (tombol "🧪 Pay with demo script"); default `0` → endpoint `/demo/pay/:id` 404.
- Next 15 + `@laci/shared` (sumber TS): `transpilePackages` dan webpack `extensionAlias` di `next.config.mjs`.
- Playwright perlu `PLAYWRIGHT_BROWSERS_PATH` bila Chromium dipasang di luar default.

## E2E Kopi Nusantara (D8)
```
pnpm tsx scripts/e2e-kopi-nusantara.ts --runs=2   # fresh treasury + EMPTY DB each run; real testnet; ~4.5 min/run; appends to docs/e2e-run-<date>.md
```
Needs ≈ 2.8k test USDC at the owner (payer is topped up from the owner; `recycle.ts` returns everything at the end) and a supplier USDC trustline. Backend runs on :8788. Finding from the first attempt (indexer stored vault→treasury pulls as "unmatched") → fixed, T-IDX-09; see `docs/e2e-prefix-attempt-2026-12-18.md`.

## One-command local run (D10)
```
pnpm setup:local     # idempotent: .env, keys + friendbot, test USDC (Blend faucet), build wasm, deploy treasury -> .env
pnpm dev:all         # backend :8787 + web :3000 (next dev); --prod = build+start; --no-demo-pay = disable 🧪 endpoint
```
- On this Windows machine export `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-msvc` and put `~/.cargo/bin` on PATH before `setup:local` (the `stellar` CLI is found at `E:/Hackaton/Laci-Projek/tools/stellar-cli` automatically; elsewhere use `STELLAR_BIN`).
- Deploy takes the source account from `OWNER_SECRET` (env `STELLAR_ACCOUNT`), so no `stellar keys add` identity is needed. **Guard:** `scripts/lib/deploy.ts` refuses to deploy unless the key derived from `OWNER_SECRET` equals `OWNER_PUBLIC` (owner = deployer).
- Owner = Freighter Account 1 (`OWNER_PUBLIC`); the same key is in the local `.env` as `OWNER_SECRET` only so scripts (e2e, recycle, top-up) can sign owner actions on testnet. It must never reach the backend host. A git worktree can reuse the main checkout's `.env` without copying it: `DOTENV_CONFIG_PATH=<path to main>/.env pnpm tsx scripts/...`.
- Backend-down test: `pnpm tsx scripts/demo-payer.ts <id> <amount>` works with the API stopped (computes the W-address from `TREASURY_ID`).
- Evidence of a clean-clone run: `docs/local-deploy-test-2026-12-19.md`. Deploy configs (not executed): `docs/deploy.md`.

## Keeper for all shops
One `KeeperSet` loop (one `KEEPER_SECRET`) visits every active shop one after another; new shops from `POST /treasury/create` are picked up on the next pass, retired ones dropped. Restart the backend once after upgrading so the old single-shop keeper is replaced. Warns (log + `/health` `keeper_low_xlm`) when the keeper account holds < `KEEPER_MIN_XLM` (20) XLM; top it up with friendbot on testnet. To try it against a DB copy: `DB_PATH=<copy> PORT=8799 pnpm --filter @laci/backend start` (never point two backends at the same SQLite file). Evidence: `docs/keeper-multi-2026-12-20.md`.

# Deploy notes (not executed on a public host; production mode verified locally)

> **Status:** these configs are prepared but **nothing has been deployed**. The owner decided to test locally first (see [`local-deploy-test-2026-12-19.md`](local-deploy-test-2026-12-19.md)). `apps/web/vercel.json` and `apps/backend/Dockerfile` have **not been run on a real Vercel/Docker host**: there is no Docker on the dev machine and no deploy was made. Treat them as a starting point and expect to adjust.

Two pieces: a **web** app (Next.js, stateless) and a **backend** (one long-running Node process: API + indexer + keeper, with a SQLite file). The backend must run continuously (the keeper and indexer are loops) and needs a **persistent disk** for the DB. Serverless functions are not suitable for the backend.

## 1. Web → Vercel (static-ish Next.js 15)
- Project settings: **Root Directory** `apps/web` (config in `apps/web/vercel.json`: install runs at the monorepo root with `pnpm install --frozen-lockfile`, build = `pnpm build`).
- Env vars (Production + Preview): `NEXT_PUBLIC_API_URL` = public URL of the backend (https), optionally `NEXT_PUBLIC_RPC_URL`.
- The backend's `PUBLIC_BASE_URL` must be the web's public URL (it is used in `pay_url` and in the QR code).
- Because `NEXT_PUBLIC_*` is inlined at build time, redeploy the web after changing the backend URL.

## 2. Backend → any container/VM host (Fly, Railway, Render, VPS)
Build from the **repo root**: `docker build -f apps/backend/Dockerfile -t laci-backend .` (untested). Mount a volume at `/data` (`DB_PATH=/data/app.db`). Expose `8787`; health check = `GET /health` (green when `rpc_ok` and `lag_ledgers` small).

Without Docker: Node ≥ 22.12, `pnpm install --frozen-lockfile`, then `pnpm exec tsx apps/backend/src/index.ts` with the env below (that is exactly what `pnpm dev:all` runs locally).

### Backend environment
| Variable | Required | Notes |
|---|---|---|
| `TREASURY_ID` | yes | the deployed treasury (`docs/deployments.testnet.json`) |
| `INDEXER_START_LEDGER` | yes | the treasury's `start_ledger` from the same file (RPC keeps events ≈ 7 days) |
| `USDC_SAC` | yes | `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` |
| `DEFINDEX_VAULT` | yes | the vault for **new** shops (baked into each treasury at deploy). Default in `.env.example` = our own spike vault `CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN` (allocation already on: swept money is invested by the vault, the keeper does not need to be its manager; docs/vault-integration-2026-12-21.md, docs/clean-run-2026-12-22.md). Old team vault: `CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN` (idle money, no yield); our own vault that invests into Blend: `scripts/deploy-vault.ts` (section 6). Shops created earlier keep their own vault: it is read from the chain per shop (`merchants.vault_id`), not from this variable |
| `BLEND_POOL` | no | Blend pool behind the vault's strategy (default TestnetV2), only used for the read-only pool rate in the Yield panel |
| `VAULT_INVEST_MIN_IDLE` (1000000) / `VAULT_INVEST_EVERY_SEC` (60) / `POOL_CACHE_SEC` (30) | no | keeper invests a vault's idle money when it is at least this many stroops (0.1 USDC) and looks at each shop's vault at most every N seconds (right after a sweep it looks at once); `/yield/pool` cache |
| `APY_MIN_WINDOW_SEC` (3600) | no | shortest span between first and last snapshot before the shop's own APY (from its share price) is shown. Keep **3600** for real use; **300** is fine for a quick test (noisier) |
| `OWNER_PUBLIC` | yes | public `G…` of the owner (the backend never holds the owner secret) |
| `SESSION_SECRET` | yes | ≥ 32 random chars (e.g. `openssl rand -hex 32`); signs the login cookie. **Host secret, never in the repo.** Changing it signs everyone out |
| `WEB_ORIGINS` | yes in prod | comma-separated web origin(s) allowed to call the API with the login cookie (CORS + CSRF check); defaults to `PUBLIC_BASE_URL` |
| `SESSION_TTL_SEC` (604800) | no | login lifetime |
| `PRIVY_APP_ID` + `PRIVY_APP_SECRET` | no | Google/email login (spec 8.6.2). The secret is a **host secret** (backend only). Unset = `/auth/privy` answers 503. The web needs `NEXT_PUBLIC_PRIVY_APP_ID` at **build** time; add the web origin to Allowed origins in the Privy dashboard |
| `SPONSOR_SECRET` | no | testnet sponsor that funds new accounts and deploys their treasury (spec 8.6.3). **Host secret.** Unset = `/treasury/create` answers 503. Tune with `SPONSOR_FUND_XLM` (2.5), `SPONSOR_DAILY_LIMIT_XLM` (50), `SPONSOR_MIN_BALANCE_XLM` (20), `CREATE_RATE_PER_MIN` (10), `TREASURY_WASM_HASH`. Testnet only: do not enable on a mainnet deployment without a funding design |
| `MERCHANT_API_KEY` | no | OPTIONAL legacy key (≥ 8 chars) for scripts/tests via `x-api-key`. Leave unset in production: unset = that path is closed. The web never uses it |
| `KEEPER_SECRET` | for the keeper | secret key of a funded testnet account (XLM only; it pays fees, cannot move funds elsewhere). **Set as a host secret, never in the repo/image.** Without it the keeper is disabled |
| `PUBLIC_BASE_URL` | yes in prod | the web's public URL |
| `RPC_URL`, `NETWORK_PASSPHRASE` | no | defaults = testnet |
| `PORT` (8787), `DB_PATH` (`data/app.db`) | no | set `DB_PATH` onto the persistent volume |
| `KEEPER_INTERVAL_MS` (30000), `INDEXER_POLL_MS` (5000) | no | one keeper loop covers every active shop (spec 8.5); `KEEPER_MIN_XLM` (20) = low-balance warning threshold for the keeper account |
| `MERCHANT_NAME`, `WEEKLY_OUTFLOW_USDC`, `PRESET`, `INVOICE_ID_START` | no | defaults: Kopi Nusantara, 500, balanced, 1001 |
| `DEMO_PAY_ENABLED` | no | **keep `0` in any shared deployment.** `1` + `DEMO_PAYER_SECRET` exposes the 🧪 "Pay with demo script" endpoint that pays from a server-side key |

`OWNER_SECRET` is **not** needed by the backend and must not be set on it.

### Hardening to do before exposing it publicly (not done)
- CORS is restricted to `WEB_ORIGINS` with credentials; a cookie-authenticated write from any other `Origin` gets 403.
- The login cookie is `HttpOnly; SameSite=Lax` (+ `Secure` when `NODE_ENV=production`). `SameSite=Lax` means the web and the API must be **same-site** (e.g. `app.example.com` + `api.example.com`) or the API must be proxied under the web's domain; two unrelated domains will not keep the session. Not yet tried on a real host.
- Sessions are stateless: no server-side revoke before expiry; nonces live in memory (lost on restart).
- Public routes: `/health`, `/config`, `/pay/:id`, `/auth/nonce|verify|logout`. Everything else needs a wallet session (or the legacy key if set).
- SQLite is single-writer: run exactly **one** backend instance.

## 3. Order of operations (when the owner decides to deploy)
1. Deploy the backend with the env above; check `/health` (`rpc_ok: true`, `lag_ledgers` < 10) and `/config`.
2. Deploy the web with `NEXT_PUBLIC_API_URL` = backend URL; set the backend's `PUBLIC_BASE_URL` to the web URL and restart it.
3. Open the web, Connect wallet (the owner's Freighter on Testnet), sign in, create an invoice, pay it (wallet only if gate G5 passed; otherwise the labelled fallback).

## 4. Production mode verified locally (`scripts/prod-smoke.ts`)
Without any hosting account, the production build and a production-mode backend were run on this machine (2026-12-19): the backend with plain Node (`node --import tsx apps/backend/src/index.ts`, `NODE_ENV=production`, `LACI_ENV_FILE=none` so no `.env` is read — everything comes from the process env, like on a host), the web with `next build` + `next start`. Result: **12/12 checks passed** — `/health` ok, `/config` has demo-pay off and no secret patterns, private endpoints give 401 without the key and 200 on `/auth/check` with it, an invoice's `pay_url` uses `PUBLIC_BASE_URL`, `/`, `/invoices`, `/settings`, `/pay/<id>` return 200 from `next start`, the public pay page shows amount + W-address, and no demo-pay button exists. The smoke is read-only on chain (it creates one invoice in its own DB and signs nothing). Rerun: `pnpm tsx scripts/prod-smoke.ts` (ports 8798/3198; `SMOKE_API_PORT`/`SMOKE_WEB_PORT`). **Not verified:** the Dockerfile, Vercel, and any real host/TLS/CORS setup.

## 5. Step-by-step (1-to-1) once you have the accounts
**A. Backend (any VM/container host with a persistent disk)**
1. Create a service from this repo (root = repo root). Either Dockerfile `apps/backend/Dockerfile`, or Node ≥ 22.12 with build `pnpm install --frozen-lockfile` and start `pnpm exec tsx apps/backend/src/index.ts`.
2. Add a persistent volume, mount at `/data`; set `DB_PATH=/data/app.db`.
3. Set env from the table above. Set `LACI_ENV_FILE=none`. Take `TREASURY_ID`, `INDEXER_START_LEDGER` from `docs/deployments.testnet.json` (current treasury); `OWNER_PUBLIC` = the owner's public `G…`; generate `SESSION_SECRET` (random, ≥ 32 chars) and set `WEB_ORIGINS` to the web URL; leave `MERCHANT_API_KEY` unset; set `KEEPER_SECRET` as a host secret; `DEMO_PAY_ENABLED=0`; leave `OWNER_SECRET` unset. Set `PUBLIC_BASE_URL` after step B.
4. Run exactly one instance, expose port `8787` over HTTPS, health check `/health`.
5. Check `https://<backend>/health` → `rpc_ok: true`, `lag_ledgers` small.

**B. Web (Vercel)**
1. Import the repo; **Root Directory** = `apps/web` (config in `apps/web/vercel.json`).
2. Env var `NEXT_PUBLIC_API_URL` = `https://<backend>` (Production and Preview).
3. Deploy; note the URL.
4. Set the backend's `PUBLIC_BASE_URL` to that URL and restart the backend.
5. Open the site → Connect wallet → sign the sign-in message → create an invoice → open its `/pay/<id>` link on a phone.

**C. Owner wallet:** the connected Freighter must be the owner account (`OWNER_PUBLIC`) on Testnet; signing flows are still only verified for G5/T-WEB-03/T-WEB-04 (see `owner-wallet-test.md`).

## 6. Own DeFindex vault that really invests into Blend (`scripts/deploy-vault.ts`)
The older default vault (`CBMVK2JK…`) belongs to the DeFindex team: money sent there sits idle (invested 0, APY 0) and nobody but their manager can invest it. Our own vault `CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN` (keeper = manager) is now the default in `.env.example`; a vault of our own, with the keeper as every role, invests into Blend through the DeFindex "USDC Blend Strategy" (proved in `docs/defindex-vault-spike-2026-12-21.md`).
```
pnpm tsx scripts/deploy-vault.ts --dry-run           # simulate only, sends nothing
pnpm tsx scripts/deploy-vault.ts [--name="Laci USDC"] [--symbol=LUSDC] [--strategy=<C...>]
```
- Needs `KEEPER_SECRET` and `USDC_SAC` in `.env` (the keeper signs and pays about 0.3 XLM; any funded account may create a vault, no admin needed). Optional: `DEFINDEX_FACTORY`, `DEFINDEX_STRATEGY`, `SOROSWAP_ROUTER` (testnet defaults are built in).
- `--name` is at most **17 bytes**: the factory adds `DeFindex-Vault-` and the total may not pass 32 bytes, otherwise the vault constructor traps without a message (the script checks this first).
- It prints the vault address, reads back the roles and the strategy, and suggests the env line. It never edits `.env` and never prints a secret.
- Repeatable: after a testnet reset the old vault is gone; run the script again and put the new address in `.env`.

**Switching new shops to the new vault (owner steps)**
1. In the repo `.env` set `DEFINDEX_VAULT=<vault from the script>` (the spike vault is `DEFINDEX_VAULT_NEW`, already in `.env`: copy its value). Keep the old address in a comment if you want to go back.
2. Stop `pnpm dev:all` (Ctrl+C) and start it again: `pnpm dev:all`. The web needs no change.
3. Create a new shop (Register page). Its treasury now deposits into the new vault. Shops created before keep the old vault: their `merchants.vault_id` is read from the chain (the database is migrated automatically on start, `PRAGMA user_version` 2 -> 3), indexer and keeper use each shop's own vault.
4. The keeper (rebalance manager of the new vault) invests idle money by itself: after a sweep it sends one `rebalance([Invest(strategy, idle)])`; on a vault it does not manage (the old one) it does nothing and logs one line.

## 7. Moving a shop to the new vault ("Move to new vault" in Settings)
The button is shown to the signed-in owner only when the shop's vault is not `DEFINDEX_VAULT`. `GET /treasury/vault-change` says which way it goes; `POST /treasury/vault-change` does one step and returns the next XDR for the owner wallet (the backend never holds the owner key).
- **Treasury from the new wasm** (`TREASURY_WASM_HASH=95f96209…`, the default now; has `set_vault` + `upgrade`): the owner signs `vault_withdraw_all` (only if there are shares) and then `set_vault(DEFINDEX_VAULT)`. Same treasury address, same name; the keeper then sweeps into the new vault and invests.
- **Treasury from the first registry wasm** (`180c51ac…`, no `set_vault`): migration, 5 steps (exit, withdraw to the wallet, release the name, deploy the new treasury, fund it). Needs `SPONSOR_SECRET` + `REGISTRY_ID` (the sponsor is the registry admin and deploys the new treasury). The wallet keeps the money only between "withdraw" and "fund". Close the page at any step: the button turns into **Continue** and resumes from the chain.
- While a move is open the keeper leaves that shop alone (30 min after the last step, then it resumes).
- Open invoices of the old shop expire (they stay in the history). A customer who still pays an old W-address after the migration sends the money to the OLD treasury: it is not tracked by the app, the owner can still withdraw it with the old contract.
- Env: `TREASURY_WASM_HASH` default is now the new wasm; set it to `180c51ac…` only to create shops without `set_vault` (e.g. to test the migration). Upload another wasm with `pnpm tsx scripts/upload-wasm.ts <file.wasm>` (the sponsor pays about 30 XLM; it refuses if fewer than 20 XLM would be left) and put the printed hash in `.env`.
- Real-testnet proof: `pnpm tsx scripts/e2e-vault-move.ts` (throwaway wallets, never `OWNER_SECRET`), log in `docs/vault-integration-2026-12-21.move-run.txt`.

# Deploy notes (not executed on a public host; production mode verified locally)

> **Status:** the **Vercel (web) + VPS (backend)** setup in section 8 is the one the owner chose and is the current plan; the repo can show it working locally (`pnpm test:web --proxy`) but the public deploy itself is **not proven by anything in this repo** (see "Not proven" in section 8). The older notes below were written before that decision: these configs are prepared but **nothing had been deployed** when they were written. The owner decided to test locally first (see [`local-deploy-test-2026-12-19.md`](local-deploy-test-2026-12-19.md)). `apps/web/vercel.json` and `apps/backend/Dockerfile` have **not been run on a real Vercel/Docker host**: there is no Docker on the dev machine and no deploy was made. Treat them as a starting point and expect to adjust.

Two pieces: a **web** app (Next.js, stateless) and a **backend** (one long-running Node process: API + indexer + keeper, with a SQLite file). The backend must run continuously (the keeper and indexer are loops) and needs a **persistent disk** for the DB. Serverless functions are not suitable for the backend.

## 1. Web → Vercel (static-ish Next.js 15)
- Project settings: **Root Directory** `apps/web` (config in `apps/web/vercel.json`: install runs at the monorepo root with `pnpm install --frozen-lockfile --filter @laci/web...`, build = `pnpm build`).
- **Node 22.x.** `apps/web/package.json` has `engines.node` = `22.x`, which Vercel reads from the Root Directory, so the build does not run on Vercel's newer default. The root `package.json` keeps `>=22.12` for local development.
- **Filtered install.** `--filter @laci/web...` installs only `@laci/web` and its workspace dependencies (`@laci/shared`); the backend and its native `better-sqlite3` are not installed. Honest note: Vercel's default Node (26 at the time of writing) has no prebuilt `better-sqlite3@11.10.0` binary and its source build fails (`GetPrototype`/`GetIsolate`), so an unfiltered install breaks the web build; the web itself never imports the backend.
- Env vars (Production + Preview): see section 8 (the API is reached through the web's own `/api`, so `NEXT_PUBLIC_API_URL=/api`), optionally `NEXT_PUBLIC_RPC_URL`.
- The backend's `PUBLIC_BASE_URL` must be the web's public URL (it is used in `pay_url` and in the QR code).
- Because `NEXT_PUBLIC_*` and the rewrite target are fixed at build time, redeploy the web after changing them.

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
| `PUBLIC_BASE_URL` | yes in prod | the web's public URL (the Vercel address, no trailing slash) |
| `TRUST_PROXY` | no | proxy addresses whose `X-Forwarded-For` is believed, e.g. `loopback` behind Caddy on the same host. Unset (default) = `req.ip` is the socket's address. Only the per-IP rate limits (`/names/check`, `/auth/privy`) read it; origin checks, the cookie's `Secure` flag and `pay_url` do not (T-PROXY-05..08). See section 8 for why it is not set there |
| `RPC_URL`, `NETWORK_PASSPHRASE` | no | defaults = testnet |
| `PORT` (8787), `DB_PATH` (`data/app.db`) | no | set `DB_PATH` onto the persistent volume |
| `KEEPER_INTERVAL_MS` (30000), `INDEXER_POLL_MS` (5000) | no | one keeper loop covers every active shop (spec 8.5); `KEEPER_MIN_XLM` (20) = low-balance warning threshold for the keeper account |
| `MERCHANT_NAME`, `WEEKLY_OUTFLOW_USDC`, `PRESET`, `INVOICE_ID_START` | no | defaults: Kopi Nusantara, 500, balanced, 1001 |
| `DEMO_PAY_ENABLED` | no | **keep `0` in any shared deployment.** `1` + `DEMO_PAYER_SECRET` exposes the 🧪 "Pay with demo script" endpoint that pays from a server-side key |

`OWNER_SECRET` is **not** needed by the backend and must not be set on it.

### Hardening to do before exposing it publicly (not done)
- CORS is restricted to `WEB_ORIGINS` with credentials; a cookie-authenticated write from any other `Origin` gets 403.
- The login cookie is `HttpOnly; SameSite=Lax` (+ `Secure` when `NODE_ENV=production`). `SameSite=Lax` means the web and the API must be **same-site** (e.g. `app.example.com` + `api.example.com`) or the API must be proxied under the web's domain; two unrelated domains will not keep the session. We use the second way (section 8: Vercel rewrites `/api/*` to the backend). Not yet tried on a real host.
- Sessions are stateless: no server-side revoke before expiry; nonces live in memory (lost on restart).
- Public routes: `/health`, `/config`, `/pay/:id`, `/auth/nonce|verify|logout`. Everything else needs a wallet session (or the legacy key if set).
- SQLite is single-writer: run exactly **one** backend instance.

## 3. Order of operations (when the owner decides to deploy)
1. Deploy the backend with the env above; check `/health` (`rpc_ok: true`, `lag_ledgers` < 10) and `/config`.
2. Deploy the web (env in section 8); set the backend's `PUBLIC_BASE_URL` and `WEB_ORIGINS` to the web URL and restart it.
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
2. Env vars: the four in section 8 (Production and Preview).
3. Deploy; note the URL.
4. Set the backend's `PUBLIC_BASE_URL` and `WEB_ORIGINS` to that URL and restart the backend.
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

## 8. Web on Vercel + backend on a VPS, one origin through `/api/*` (the owner's setup)
**Why.** The login cookie is `HttpOnly; SameSite=Lax` and the backend checks the `Origin` header against `WEB_ORIGINS`. A `*.vercel.app` page and a `*.duckdns.org` API are different sites, so a browser calling the backend directly would not send the cookie. Instead the browser only talks to the web's domain: `apps/web/next.config.mjs` has a rewrite `/api/:path*` -> `${API_PROXY_TARGET}/:path*` (only when `API_PROXY_TARGET` is set), so Vercel's server forwards the call. The backend keeps its routes at the root (`/health`, `/pay/:id`, `/auth/*`, `/invoices`, ...); there is no `/api` prefix on the backend, the web adds it and the rewrite strips it.

**Vercel project** (Root Directory `apps/web`), env vars for Production and Preview:
| Variable | Value | Read |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `/api` | in the browser, at build time (every `fetch` goes to the web's own origin) |
| `API_PROXY_TARGET` | `https://laci-backend.duckdns.org` | by `next build`: where `/api/*` is forwarded. No trailing slash needed, no port (HTTPS 443) |
| `API_INTERNAL_URL` | `https://laci-backend.duckdns.org` | by server code only (`generateMetadata` of `/pay/[id]`, the link preview), because a relative `/api` cannot be fetched on the server. Without it that code falls back to `NEXT_PUBLIC_API_URL` when absolute, else `http://localhost:8787` (then the preview is the plain static one; the page itself still works) |
| `NEXT_PUBLIC_PRIVY_APP_ID` | the Privy app id | in the browser, at build time |

The helper is `apps/web/lib/api-url.ts` (unit tests T-PROXY-01..03). With none of these set (local dev, `pnpm test:web`) nothing changes: the browser calls `http://localhost:8787` or whatever `NEXT_PUBLIC_API_URL` says, and there is no rewrite.

**Backend env** (see the table above; no secrets in this document): `PUBLIC_BASE_URL` and `WEB_ORIGINS` = the Vercel address, exactly as the browser shows it, **without a trailing slash** (e.g. `https://<name>.vercel.app`). If you also use a custom domain for the web, list both in `WEB_ORIGINS` (comma separated) and keep `PUBLIC_BASE_URL` = the one you want in shared pay links. `NODE_ENV=production` makes the cookie `Secure`.

**Privy dashboard:** add the Vercel address to **Allowed origins** (and keep the localhost one for local work).

**The VPS (short).** The backend runs as a systemd service `laci.service` (one instance, SQLite on the VPS disk) with its environment in `/etc/laci/laci.env`. Caddy terminates HTTPS and reverse-proxies to `127.0.0.1:8787`. The name `laci-backend.duckdns.org` is a DuckDNS domain, attached through the VPS panel's Domain feature; Caddy gets its certificate for that name.

**What the backend sees behind the proxy (checked by T-PROXY-05..08, against the real route code):**
- The browser's `Origin` (the Vercel address) reaches the backend unchanged through Vercel's rewrite; sign-in, the Origin/CSRF check on writes and the sign-in message all use it. `Host` and `X-Forwarded-Host/Proto` are never trusted for any decision: a foreign or missing `Origin` on a write still gets 403.
- The cookie is host-only (no `Domain`), so the browser stores it for the Vercel domain; `Secure` comes from `NODE_ENV`, not from the request, so it is set even though the backend only sees plain HTTP from Caddy.
- `pay_url` and the QR come from `PUBLIC_BASE_URL`, not from the request's host.
- **Limitation found:** the two per-IP rate limits (`/names/check` 60/min, `/auth/privy`) use `req.ip`. With no `TRUST_PROXY` every caller is `127.0.0.1` (Caddy), so they share one bucket. We did **not** turn `TRUST_PROXY=loopback` on for this setup: Caddy would then pass on the address of Vercel's server that made the request (Caddy replaces an `X-Forwarded-For` it does not trust), which is still not the visitor, and a Vercel-provided client-IP header can be forged by anyone calling the VPS directly. So the limits stay a coarse global cap, which is fine for a testnet demo. `TRUST_PROXY` exists for a deployment where the proxy in front of the backend really knows the client address.

**Test in this repo:** `pnpm test:web --proxy` (add `--no-create` to skip the spec that deploys a treasury) builds the web with `NEXT_PUBLIC_API_URL=/api` and `API_PROXY_TARGET=<temporary local backend>`, then runs `apps/web/e2e/proxy.spec.ts` (T-PROXY-09..11): `/api/health` and `/api/config` reach the backend, `/health` on the web root does not; owner login works with the cookie stored on the web origin and survives a reload; a write through `/api` passes the Origin check and a foreign `Origin` gets 403; the browser makes no call to the backend's own address; a payer opens `/pay/<id>` and sees the QR; the HTML `<title>` carries the amount and shop name (server-side fetch via `API_INTERNAL_URL`). It runs against a local backend on another port; it never calls a public host. It does not cover the other specs (they run in the default mode), the Privy login, or Vercel itself.

**Not proven by this repo (confirm after the first real deploy):**
1. That Vercel's external rewrite to `https://laci-backend.duckdns.org` works for this domain, with cookies and the `Origin` header passing as the local test assumes. Vercel's documentation shows external rewrites of this form (`https://host/:path*`) and states no restriction, but the DuckDNS domain has not been tried. First checks: `https://<web>/api/health` returns the backend's JSON; sign in; reload and stay signed in.
2. The VPS side as described above (systemd, Caddy, certificate): it was set up by the owner and is not reproducible from this repo.
3. Privy login from the Vercel origin (needs the Allowed origins entry above); the local test uses the wallet login only.
4. Request size/time limits of Vercel's proxy for slow calls (e.g. the create-shop flow); the local test does not model them.

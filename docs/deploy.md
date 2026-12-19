# Deploy notes (NOT executed)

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
| `DEFINDEX_VAULT` | yes | `CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN` |
| `OWNER_PUBLIC` | yes | public `G…` of the owner (the backend never holds the owner secret) |
| `MERCHANT_API_KEY` | yes | demo auth, ≥ 8 chars; typed into the web UI (stored in the browser's localStorage) |
| `KEEPER_SECRET` | for the keeper | secret key of a funded testnet account (XLM only; it pays fees, cannot move funds elsewhere). **Set as a host secret, never in the repo/image.** Without it the keeper is disabled |
| `PUBLIC_BASE_URL` | yes in prod | the web's public URL |
| `RPC_URL`, `NETWORK_PASSPHRASE` | no | defaults = testnet |
| `PORT` (8787), `DB_PATH` (`data/app.db`) | no | set `DB_PATH` onto the persistent volume |
| `KEEPER_INTERVAL_MS` (30000), `INDEXER_POLL_MS` (5000) | no | |
| `MERCHANT_NAME`, `WEEKLY_OUTFLOW_USDC`, `PRESET`, `INVOICE_ID_START` | no | defaults: Kopi Nusantara, 500, balanced, 1001 |
| `DEMO_PAY_ENABLED` | no | **keep `0` in any shared deployment.** `1` + `DEMO_PAYER_SECRET` exposes the 🧪 "Bayar via skrip demo" endpoint that pays from a server-side key |

`OWNER_SECRET` is **not** needed by the backend and must not be set on it.

### Hardening to do before exposing it publicly (not done)
- CORS currently reflects any origin (`origin: true`); restrict it to the web origin.
- Auth is a single shared API key sent from the browser (demo auth); put the API behind something stronger for anything real.
- Public routes: `/health`, `/config`, `/pay/:id`. Everything else requires the key.
- SQLite is single-writer: run exactly **one** backend instance.

## 3. Order of operations (when the owner decides to deploy)
1. Deploy the backend with the env above; check `/health` (`rpc_ok: true`, `lag_ledgers` < 10) and `/config`.
2. Deploy the web with `NEXT_PUBLIC_API_URL` = backend URL; set the backend's `PUBLIC_BASE_URL` to the web URL and restart it.
3. Open the web, paste the API key, create an invoice, pay it (wallet only if gate G5 passed; otherwise the labelled fallback).

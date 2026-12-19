# Local deploy test — clean clone, real testnet (2026-12-19 UTC)

Goal (owner decision: backend not deployed externally yet): prove the whole system runs from nothing on one machine using only the README steps, then check health, the invoice→pay→paid flow, the autonomous keeper sweep, and "backend down for 5+ minutes, payments still recorded" (spec 12.2). **Nothing was deployed to any external service and nothing was pushed.**

## 1. Clean clone → README steps
```
git clone E:\Hackaton\Laci %TEMP%\laci-clean        # main @ 692c972 (later pulled 7cc6744)
pnpm install                                        # "Done in 11.5s"; pnpm test in the clone: 78 passed (better-sqlite3 binding OK, no manual fix needed)
pnpm setup:local                                    # NEW (this task); new keys, so this exercised the full first-time path
pnpm dev:all                                        # NEW (this task)
```
`pnpm setup:local` output (secrets are never printed; hashes below are real and on testnet):
- `.env` created from `.env.example`; 4 new keys generated; friendbot funded (e.g. owner `GCIR72QS…DNYRB`, tx `a4c6cb9f55499ce33a52108cd6cab7fedce0e0b9dd119a97eedf416233433d44`).
- Blend faucet: owner `22e05c67f0d4e77a4561d059f2f9d2738808b0987f1c7853d0922524809053f9`, demo payer `f06bbbb404239bd9c77449e30a320fe8d88302479893eb47291621ece2a04afb` (1000 USDC each).
- `stellar contract build --package treasury` from a fresh `target/`: 48.8 s; **Wasm hash `5875ae73c9fba3af3c6f2f4ae2ad3f3f79c697772645582c72790532e0178315`** — identical to the earlier builds (reproducible).
- Deploy: treasury `CD6FV4LK2DZFVAJMWZISRENGH4P7YA442NJ7OPMIXJOSPREL42DLJPVV`, deploy tx `b99c1b8b10d773763def9a31d9f183b8beb895aca7e1ea460236d14bc2677c1b`, start ledger 6322982, written to `.env` as `TREASURY_ID` / `INDEXER_START_LEDGER`.

`pnpm dev:all` printed (API key redacted here):
```
✔ backend up: {"rpc_ok":false,"last_indexed_ledger":0,...}     <- printed before the indexer's first poll; green 5 s later (see below)
[web] ✓ Ready in 1991ms   ✓ Compiled / in 6.7s
 Web: http://localhost:3000   API: http://localhost:8787/health   Treasury: CD6FV4LK…   Demo pay: ON (🧪)
```
`GET /health` right after: `{"rpc_ok":true,"last_indexed_ledger":6323008,"lag_ledgers":0,"keeper_state":"ok","last_keeper_run":{"decision":"none","ok":true}}` → **green, lag 0**. Web `/`, `/invoices`, `/settings` → HTTP 200. `/config` → `demo_pay_enabled: true`, `mocks: []`.

## 2. Invoice → pay → paid → keeper sweep (keeper interval 30 s = the `.env.example` default)
| Time (UTC) | Action | Result |
|---|---|---|
| 00:05:09 | `POST /invoices` 25 USDC → id 1001; `pnpm tsx scripts/demo-payer.ts 1001` (🧪) | tx `5fa927842e877d1cc11d9c3a037cfe8b91f26663df36150fee72445d93d92da6`, ledger 6323012; polling `/pay/1001`: `pending` at 0 s, **`paid` at 2 s** |
| – | invoice 1002 = 800 USDC, paid with demo payer | tx `6509aab430e7bec919bcfd247d349ef8394660483cc231589d68227e1322bb80` (op 825 > sweep limit 750) |
| +32 s | **keeper sweep, no click** | tx `efd1e8cbd8c191c1daa4fe8df34e911b87272cb486ef0a130115f693e42809df`, amount 325.00; reason: *"Saldo operasional 825.00 USDC > batas sweep 750.00. Menyimpan 325.00 USDC ke vault agar saldo kembali ke target 500.00."* |

## 3. Backend down > 5 minutes (spec 12.2)
1. Created invoices 1003 (40) and 1004 (60) while up; then killed `dev:all` and both children (`taskkill /T`). `GET /health` → connection refused; web also down. **Down from 00:06:18 UTC.**
2. While down, paid both on-chain with the demo payer in **offline mode** (this task added it: with the API unreachable it computes the W-address from `TREASURY_ID` + invoice id):
   - 1003, 40 USDC, tx `8012b7a7d7054d81d3982bbdaa9cbb4ea1f417374d90c03ddc6047de54495ebc` (ledger 6323032)
   - 1004, 60 USDC, tx `4eef6869ca6228057f9714c38ca557069dbf6a228618692f40d6e4923bca6e49` (ledger 6323033)
3. Waited until 00:11:42 (**down for 5 min 24 s**), ran `pnpm dev:all` again (DB `data/app.db` persisted). Backend answered after 3 s; **4 s after start**: `1001:paid 1002:paid 1003:paid 1004:paid`, `rpc_ok=true lag=0 last_indexed_ledger=6323091`. The indexer resumed from its stored cursor and ingested both payments made during the outage.
4. `/activity` afterwards: payments 1001 25.00, 1002 800.00, 1003 40.00, 1004 60.00 all `matched`; one `swept` 325.00; `unmatched: 0`. On-chain `balances`: op 600.0000000, vault 324.9999999, total 924.9999999 = 25+800+40+60 (the 1-stroop difference is the known vault rounding).
5. Browser check (Playwright/Chromium against the running local stack): dashboard shows op `600.00`, vault `324.99`, total `924.99`, 7 activity rows, footer "TESTNET ONLY…". (The 2-decimal display **truncates** by design — "never rounds up money" — so 324.9999999 shows as 324.99.)

## 4. Other checks
- `pnpm dev:all --prod` (production `next build` + `next start`): backend healthy (lag 0), `/` and `/pay/1001` → 200.
- `.env` incomplete (`TREASURY_ID=` empty) → `✖ .env is missing: TREASURY_ID  Run: pnpm setup:local`, exit 1. Ports already in use → `✖ something already answers on http://localhost:8787/health (port in use?)`, exit 1.
- Not tested: graceful Ctrl+C (the tool environment cannot send it; processes were stopped with `taskkill /T`). If the backend dies while running, `dev:all` stops everything by design (it prints which process exited and the log path).

## 5. Things that were broken / awkward, and what changed
| Finding | Fix |
|---|---|
| README step "`stellar keys add laci-owner`" was needed for deploy, and would clash on a machine that already has that identity | Deploy now takes the source account from `OWNER_SECRET` via `STELLAR_ACCOUNT` (`scripts/lib/deploy.ts`); step removed |
| First-time setup was ~10 manual commands | `pnpm setup:local` (idempotent) and `pnpm dev:all`; README "How to run" is now 6 lines |
| `demo-payer.ts` needed the backend API, so it could not pay while the backend was down | Offline mode (computes the W-address); test added that an invoice's `w_address` equals `encodeW(treasury, id)` |
| Next warned about multiple lockfiles (a stray `package-lock.json` outside the repo) | `outputFileTracingRoot` set to the monorepo root in `apps/web/next.config.mjs`; `next build` clean, no warning |
| `/health` printed `rpc_ok:false, last_indexed_ledger:0` for the first second after boot | Not changed: it is the honest state before the first poll; green within ~5 s |

## 6. Cleanup
Temp clone deleted. Its throwaway testnet keys held 1924.99 USDC; recovered to the main owner before deletion: treasury drain `279bae7dd0d52e22fe85afda74288b900f678d2ee9ad571e649becbb7b6e072a`, then clone-owner → main owner `7c994f7bfcc7a4fabfb0fe26297a7abfbe90713fbb8be270820d45a9e31d76c7`.

## 7. Deploy configs prepared, NOT executed
`apps/web/vercel.json`, `apps/backend/Dockerfile` (+ `.dockerignore`), and [`deploy.md`](deploy.md) (env table, order of operations, hardening TODO). The Dockerfile and Vercel config are **untested**: no Docker on this machine and nothing was deployed.

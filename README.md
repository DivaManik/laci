# Laci — the cash drawer that pays itself interest

[![ci](https://github.com/DivaManik/laci/actions/workflows/ci.yml/badge.svg)](https://github.com/DivaManik/laci/actions/workflows/ci.yml)

> **Stellar testnet only.** Not audited. No real money. Built for *Stellar Hacks: Full Orbit*.
> Rules of this repo: nothing is faked (every hash below is a real testnet transaction), every mock/fallback is labelled 🧪, keeper decisions are **numbers, not AI**.

Laci gives a small merchant two things on Stellar:

1. **Every invoice gets its own pay-to address** (a CAP-84 *muxed contract address*, `W…`) that is matched to the invoice automatically — no memo, no "which customer was this?".
2. **Idle cash earns yield automatically.** Cash above a limit is swept into a **DeFindex** (Blend USDC) vault and pulled back when the operating balance runs low — governed by five numbers the owner picks (or one of 3 presets), with a plain-language reason for every move.

Spec (source of truth, Indonesian): [`docs/spec.md`](docs/spec.md) · Gate results: [`docs/gates.md`](docs/gates.md) · Agent rules: [`AGENTS.md`](AGENTS.md)

---

## The problem

A shop that accepts USDC on Stellar has two annoyances:

- **Reconciliation:** ten customers pay the same address; which payment belongs to which invoice? Memos get forgotten.
- **Idle money:** USDC piles up in a wallet earning nothing, although most of it won't be spent this week.

## How it works

```mermaid
flowchart LR
  P[Payer wallet] -- "USDC transfer to W(treasury, invoice id)" --> T
  subgraph chain [Stellar testnet]
    T[Treasury contract<br/>Soroban, no upgrade fn]
    V[DeFindex vault<br/>Blend USDC strategy]
    T -- "sweep (op > sweep_above)" --> V
    V -- "refill (op < refill_below)" --> T
  end
  chain -- "getEvents (transfer + treasury events)" --> I[Indexer]
  I --> DB[(SQLite = cache of chain events<br/>+ invoice master data)]
  DB --> R[Reconcile: pending / partial / paid / overpaid / expired]
  K[Keeper: reads on-chain preview&#40;&#41;<br/>reason = string template, no LLM] -- "permissionless sweep / refill" --> T
  R --> API[Fastify API]
  API --> W[Next.js app: dashboard, invoices, /pay/:id, settings, activity]
  W -- "owner wallet signs unsigned XDR<br/>(refund, withdraw, params, pause)" --> T
```

- **Invoice ↔ payment matching.** A transfer to a `W…` address makes the USDC contract emit `transfer(from, to = C…, {amount, to_muxed_id})`. The invoice id *is* the muxed id. Because the SAC runs no code in the receiver, matching is done off-chain from events (we verified the exact event shape on testnet, gate G2).
- **Chain = truth, DB = cache.** Invoice status is recomputed from events; wipe the derived tables, re-index from the start ledger, get identical statuses (test T-IDX-08, E2E step 9).
- **Treasury contract** ([`contracts/treasury`](contracts/treasury)): `sweep`/`refill` are callable by *anyone* but can only move funds treasury ↔ the configured vault. Only the **owner** can `withdraw`, `refund`, `set_params`, `set_paused`, `vault_withdraw_all`. There is no upgrade function. Withdraw/refund pull the shortfall from the vault automatically.
- **Strategy = five numbers** (`target_op`, `refill_below`, `sweep_above`, `min_action`, `max_in_vault`) + presets Konservatif / Seimbang / Agresif derived from weekly outflow `W` (Seimbang: target `W`, refill `< W/2`, sweep `> 1.5 W`).
- **Keeper** ([`apps/backend/src/keeper`](apps/backend/src/keeper)): reads the contract's own `preview()`, submits `sweep`/`refill`, writes a reason like
  *"Saldo operasional 1500.00 USDC > batas sweep 750.00. Menyimpan 1000.00 USDC ke vault agar saldo kembali ke target 500.00."* Deterministic, with in-flight lock, exponential backoff and a `degraded` state. **No LLM anywhere in the decision path.**
- **The backend never holds the owner key.** Owner actions are returned as *unsigned XDR*; the owner's wallet signs; `POST /tx/submit` only forwards.

Stellar pieces used: **CAP-84 muxed contract addresses**, Stellar Asset Contract (USDC), Soroban, **DeFindex** vault on **Blend**, Soroban RPC `getEvents`, Stellar Wallets Kit.

## Contract IDs (Stellar testnet)

| What | ID |
|---|---|
| **Treasury — active** ("Brew & Co.", Agresif W=500, name stored on-chain; owner = deployer = Freighter Account 1; deployed 2026-12-20, see [`docs/name-deploy-2026-12-20.md`](docs/name-deploy-2026-12-20.md)) | `CATQCMZBILECNLEA52GB7SVR5GHETMCVTRQUETHARVSKE7OWFL7CMCVB` (deploy tx `5dd7aea931bdeeb25b674d3c73e7264108f863f7e950c1f44a1d9a37dec29fe3`, start ledger 6343557, wasm hash `78806f14a13e4bcea5f7f4613faaa908da8a13556234b57d7cdd182c36bc0495`) |
| Treasury — previous active (superseded 2026-12-20; no name on-chain, funds untouched) | `CDGYEFUFTKFXHDVSI4MGF72WBYCV7UUJMY4BA4S7GVC3A62NM6JAYFYD` (deploy tx `2f804400d5adb92d549698e3915ca808c81d292d37779078395ea74656b5bcdb`, start ledger 6323914) |
| Owner (G account) | `GAYOVAQXABLG5CBBQARSZM3JQWFGZ2V7HFGBRTWFBYJB2QU5V5SYTVEG` — the only account that can `withdraw` / `refund` / `set_params` / `set_paused` |
| Treasury — E2E run 1 / run 2 (fresh each, 2026-12-19) | `CBZW4ZTKKTOA4SNO32JY5DXUP52LK6LXEPUZJQ4FZBBOHQP5PYAFFE6T` / `CDOQLNUVT632YIZZRPTA67F7J3DWUXVVLWKWSZO43T7DG3UNVVWGR37Y` |
| Earlier treasuries (old owner key, superseded; still on chain) | e.g. reference deployment `CDKVWV4KRO5B3LYAGVAPJULMSO6J6XCWJY3A3XP73AAWHS3QE7X6Q2ER` (tx `959c1f39d9ea08de1add11f8813dfdf381d88798a496893d352e1ccbaea863f2`, drained), E2E 2026-12-18 `CBTFI2ZK…` / `CAIQLV2C…` |
| USDC (Blend testnet) SAC | `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` (issuer `GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56`) |
| DeFindex vault | `CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN` (strategy `USDC Blend Strategy`: `CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY`) |
| Spike contract (gates G2/G3 only, not part of the product) | `CA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJLGS2` |

Every treasury ever deployed (with deploy tx, start ledger, params, and a `status`: `active` / `e2e` / `superseded`) is in [`docs/deployments.testnet.json`](docs/deployments.testnet.json). Addresses were read from the chain / official repos, not guessed (gate G1).

## Proof: real transactions

Explorer: `https://stellar.expert/explorer/testnet/tx/<hash>`

**E2E "Kopi Nusantara" — passed twice in a row (2026-12-19), each from a fresh treasury and an empty DB, 28/28 checks per run** ([full report](docs/e2e-run-2026-12-19.md); the earlier 2026-12-18 report with the previous owner key is [here](docs/e2e-run-2026-12-18.md)). The owner key signs refund / withdraw / set_params **in the script** (the backend only returns unsigned XDR, which the script decodes and asserts first) — no browser wallet is involved. Run 1:

| Step | What | Tx |
|---|---|---|
| 1 | invoice 1001 = 300 USDC paid to its `W…` (🧪 demo payer script) | `a84e77b069c70f07d6b248112fad0ebb3aa76a937f95ced95fb54578a95c267b` |
| 2 | invoice 1002 = 1200 USDC paid → op 1500 → **keeper sweeps 1000 on its own** | pay `0a3c3e54e80d680b665877bfd9b85e7e140b07fdec23467966fe472464411b03` · sweep `5dc1807dcc8e67ceebad62aea7cb7558373009ebf1c019fa2167c42720e3d3b9` |
| 3 | invoice 1003 = 800: 600 (`partial`) then 200 (`paid`) | `9c0e749832535b7ec15b575e06039955fd16ff8365aee7330ffb95e709efb3d8` · `2fd2ee5e007b90c45bda9627f694813f08b4e4c6cd95c524d49cb3b137570376` |
| 4 | invoice 1004 = 400, paid 450 → `overpaid` → owner **refund** of 50 | pay `98a6efd0d4598d6e23932abeca2ae5319d95afc887a978612340cd8855b366a1` · refund `ef1d60f9f0f8d78a704084391c024246dffd4b4553f41fe222c75722599c1cbe` |
| 5 | invoice 1005 = 250, never paid → `expired` | — |
| 6 | owner **withdraw** 1700 to a supplier (1200 pulled from the vault) | `a0855297b099fae9663a9025a3c5c011bafd625fbb79307df638d54a84581906` |
| 7 | op fell below 250 → **keeper refill** back to ≈ 500 | `b47f80a1cbfd79cbf8fa902156c0cc00b89d375548e6eda56f7167582747f6df` |
| 8 | 10 USDC to the treasury **without** a muxed id → was listed as *unmatched* (old behaviour: since 2026-12-21 not recorded, see `docs/invoice-only-payments-2026-12-21.md`) | `ea301b5cc171b1924162cfa9cc39a6d0a46e42a1bfa567f419545dcdbe76735f` |
| 9–10 | wipe DB → re-index → identical; `op + vault ≈ in − out` (1009.9999997 vs 1010) | (no tx) |
| 11 | owner **set_params** (Konservatif, W=500 → 1000/500/1500), on-chain config checked | `e90aa2c5b676203c56cac4b3395821d9e2fa7f65b4fc46965adb026d78f726ec` |

Earlier proofs: gate G2 payment to a `W…` with `to_muxed_id` in the event `e0d058fc24ba1a7cdb5509ec69ae775b566d870f7004c19d5a491c36f89bd820`; gate G3 vault deposit `11191d15c379ef4cbbc4e2f1149bbd29c85a662420673b1617628ec303efb909` and withdraw `8b91e2a33596f6b2bd9bd8c8ce007d3667e6785eef0f0fccede50b14097159f3` against the real DeFindex vault; D3 smoke of sweep / refill / withdraw / refund ([`docs/d3-smoke-2026-12-18.md`](docs/d3-smoke-2026-12-18.md)); live backend run ([`docs/d4-d5-live-2026-12-18.md`](docs/d4-d5-live-2026-12-18.md)). The first, pre-fix E2E attempt is kept as evidence of a bug the E2E found and we fixed (indexer listed vault→treasury pulls as "unknown payments"): [`docs/e2e-prefix-attempt-2026-12-18.md`](docs/e2e-prefix-attempt-2026-12-18.md).

## 🧪 Mocks and fallbacks — read this

- **No mock in the product path.** The vault, USDC and treasury used in every test above are the real testnet contracts.
- 🧪 `contracts/mock-vault` exists **only for Rust unit tests** of the treasury (T-C-01..20). It is never deployed.
- 🧪 **"Bayar via skrip demo" / `scripts/demo-payer.ts`** pays from a plain Stellar key stored in the local `.env`. It is a **demo payer script, not a wallet**. All payments in the E2E runs came from it. It is the labelled fallback for **gate G5** (below). It is disabled by default (`DEMO_PAY_ENABLED=0`) and labelled in the UI and footer.
- **Gate G5 (browser wallet signing a transfer to a `W…` address): PASSED with Freighter on 2026-12-19** (manual test by the owner, Freighter "Account 1", Testnet, via Stellar Lab): tx [`7a08c2424971d2abb18ba035e6c9b40b0afb4db740941c2121e880335ecd0058`](https://stellar.expert/explorer/testnet/tx/7a08c2424971d2abb18ba035e6c9b40b0afb4db740941c2121e880335ecd0058) — `USDC.transfer` to a `W…` address signed by the wallet. Only Freighter was tested (xBull and other wallets are untested). Owner-run manual web tests ([`docs/owner-wallet-test.md`](docs/owner-wallet-test.md), results in section 10): **T-WEB-03 passed** (invoice 1001 = 300 USDC paid with the wallet, tx [`005fd80a483fe868e308adf1f32477c81cf39e72d2218a5897a99d3023789909`](https://stellar.expert/explorer/testnet/tx/005fd80a483fe868e308adf1f32477c81cf39e72d2218a5897a99d3023789909); backend shows it `paid`/`matched`), **T-WEB-04 passed** (wallet-signed `set_params`, preset Agresif, tx [`1ef9598fadaebbd4282ba485b811af025f4531b47d88149d884bc7154c2a61cc`](https://stellar.expert/explorer/testnet/tx/1ef9598fadaebbd4282ba485b811af025f4531b47d88149d884bc7154c2a61cc); on-chain config changed), **T-WEB-05 (wallet-signed refund) NOT tested yet**. The "Bayar via skrip demo" 🧪 button remains as a labelled fallback.

## How to run (local, against Stellar testnet)

Prerequisites (versions used in the clean-clone run of 2026-12-22, [`docs/clean-run-2026-12-22.md`](docs/clean-run-2026-12-22.md)): Git, **Node 22.18** (≥ 22.12), **pnpm 10.27**, **Rust 1.94 stable** + `rustup target add wasm32v1-none`, and the **`stellar` CLI 30.0.1** on `PATH` (or set `STELLAR_BIN`). Internet access to Stellar testnet, friendbot and the Blend faucet. No hosted demo exists yet; everything runs on your machine.

- **Windows:** use the MSVC Rust toolchain (Visual Studio Build Tools); the GNU toolchain needs `gcc` and the contract build fails without it (set `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-msvc`). More in [`docs/dev-notes.md`](docs/dev-notes.md). This is the OS the run below was done on. **Linux/macOS were not tried** (the scripts are plain Node/`stellar` calls and CI runs on Linux).
- Not tested: installing the `stellar` CLI from scratch (we used the prebuilt 30.0.1 binary); take it from the stellar-cli releases page.

```bash
git clone https://github.com/DivaManik/laci.git laci && cd laci          # 1
pnpm install                                   # 2  ~3 min
pnpm setup:local                               # 3  ~4 min the first time (the wasm builds take ~1.5 min)
pnpm dev:all                                   # 4  backend :8787 (API + indexer + keeper) + web :3000 together
# 5: open http://localhost:3000, Connect wallet (Freighter, Testnet), sign the free sign-in message, create your store, create an invoice
pnpm tsx scripts/demo-payer.ts 1001            # 6  🧪 pay invoice 1001 from the demo payer script (or use the on-page 🧪 button)
```

What `setup:local` does (idempotent, testnet only, writes secrets only to the gitignored `.env`, never prints them): creates and funds five **new** throwaway accounts with friendbot (owner, keeper, demo payer, supplier, sponsor: 10 000 testnet XLM each), takes 1 000 test USDC for the owner and the demo payer from the Blend faucet, builds the treasury and registry wasm, deploys **your own name registry** (admin = your sponsor key; the registry in the project's records belongs to our key, so nobody else could deploy against it) and deploys one treasury on the default vault (`CAPPFOQN…`, an own vault that is already invested in Blend, so a sweep earns yield even though your keeper is not its manager). Total spend in our run: under 0.5 XLM from the sponsor per deploy (about 1.3 XLM for the registry plus three treasuries), nothing you need to top up. It also appends your deploy to the tracked `docs/deployments.testnet.json` (`git status` shows it modified; do not commit it).

Notes:
- **No Privy app, sponsor or owner key of ours is needed**, and none is used: the `.env` from `setup:local` is everything. Google/email login stays off until you set `PRIVY_APP_ID`, `PRIVY_APP_SECRET` and `NEXT_PUBLIC_PRIVY_APP_ID` (the Google/email button stays hidden). Wallet login needs a browser wallet (Freighter, Testnet).
- **The treasury in `.env` belongs to the generated `OWNER_SECRET`, not to your browser wallet.** With a different wallet, the app sends you to *Register*: name your store and *Create* deploys a new treasury for you (the sponsor funds the account and deploy; you sign only the USDC trustline). To drive the `.env` treasury from the browser instead, import that `OWNER_SECRET` into Freighter. Invoices and the 🧪 demo payer work against whichever store you are signed in to. We did **not** drive Freighter in this run.
- The demo payer holds 1 000 test USDC: enough for one 800 USDC invoice (the keeper sweeps above 750 with the default preset). For more: `pnpm tsx scripts/top-up.ts DEMO_PAYER 700` (moves USDC from the owner).
- Ports taken? `PORT=8851 WEB_PORT=3150 pnpm dev:all` (PowerShell: `$env:PORT=8851; $env:WEB_PORT=3150; pnpm dev:all`); then use `PORT=8851 pnpm tsx scripts/demo-payer.ts 1001`.
- Starting over with a new treasury (edit `TREASURY_ID`/`INDEXER_START_LEDGER` in `.env` empty, run `pnpm setup:local` again) needs `data/app.db` deleted too: the database remembers the old treasury.
- The invoice flips to paid (*Lunas*) within ~10–20 s of the payment, and once cash exceeds the sweep limit the keeper's sentence appears in *Aktivitas* within about one or two minutes (`[keeper] shop #1: sweep` in `data/dev-backend.log`). `pnpm dev:all --prod` runs the production build of the web app; `--no-demo-pay` turns the 🧪 demo-pay endpoint off. The log line "the keeper is not its rebalance manager" is expected: only the vault's manager can switch on investing, which the default vault already has.
- Deployment configs (not run): [`docs/deploy.md`](docs/deploy.md). Earlier local run with evidence: [`docs/local-deploy-test-2026-12-19.md`](docs/local-deploy-test-2026-12-19.md).

Tests:

```bash
pnpm typecheck && pnpm lint && pnpm test   # tsc (incl. scripts) + ESLint + TS tests (shared, backend incl. wallet-login T-AUTH-*, Privy login T-PRIVY-*, sponsor create T-CREATE-*, web lib/provider) — no network
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings
cargo test -p treasury -p registry --release   # 41 treasury tests (T-C-01..31 + T-NAME-01..08 + extras) + 14 registry tests (T-REG-01..14); ~3 min cold; use --release on Windows (debug link fails)
npx playwright install chromium     # once (or set PLAYWRIGHT_BROWSERS_PATH to an existing install)
TEST_WEB_PORT=3150 TEST_API_PORT=8851 pnpm test:web --no-create   # 2 Next builds (the production build is scanned: no test wallet) + ~70 Playwright tests vs your testnet treasury (~6 min); --no-create skips the specs that deploy a treasury through your sponsor; the two legacy-name specs skip themselves on your own registry. See docs/web-tests.md
pnpm tsx scripts/e2e-kopi-nusantara.ts --runs=2   # the E2E above, ~4.5 min per run
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the network-free parts (`cargo fmt --check`, `cargo clippy -D warnings`, contract tests + wasm build, typecheck, ESLint, TS tests, web build). The testnet suites need secrets and are run locally; their results are the reports in `docs/`. The workflow builds the wasm with `stellar contract build` (stellar-cli 30.0.1 pinned; soroban-sdk 30 rejects plain `cargo build`). The CI runner's wasm hash differs from the one built locally on Windows (docs/local-deploy-test-2026-12-19.md), so wasm bytes are not claimed to be platform-reproducible; the deployed contracts are the ones listed above.

## What's new — "Apa yang baru"

There are similar-looking projects (e.g. TroqPay, and some SCF proposals). We haven't audited them, so this lists what Laci concretely does rather than what they don't:

- **Invoices keyed by a contract's muxed address (CAP-84, Protocol 30-era feature).** The payer sends plain USDC to a `W…` address; the invoice id travels inside the address and shows up in the transfer event. No memo, no per-invoice account, and one treasury contract receives everything.
- **Status is *computed from events*, reproducibly.** Delete the derived data, replay from a start ledger, get the same invoices and balances — and we test it on testnet.
- **Liquidity-aware sweep/refill with a transparent reason.** Withdrawals automatically pull only the shortfall from the vault; the keeper refills when cash gets low; each action carries a number-based sentence explaining why. Rules are five numbers, not an AI.
- **Permissionless keeper with a safe blast radius.** Anyone may call `sweep`/`refill`; funds can only move treasury ↔ the configured vault. Only the owner can move money out. No upgrade function in the treasury.

## Limitations (honest list)

- **Testnet only, unaudited.** Do not use with real funds.
- **Wallet support:** G5 passed with Freighter only; other wallets (xBull, …) and exchanges are untested and may not support CAP-84 `W…` addresses yet. The demo payer script (🧪) is the fallback.
- **Invoice master data (amount, due date, description) lives only in SQLite.** Re-index rebuilds *derived* state (payments, actions, statuses, refund proposals) from the chain, not the invoice records themselves. An on-chain invoice registry is a P1 item that is **not** built.
- **Third-party vault risk.** The DeFindex vault is upgradable by its manager, and yield comes from a Blend strategy; yield and share price are not guaranteed (share price ≈ 1.0005 USDC/share at test time; about 1 stroop lost per deposit→withdraw round trip, within our 0.1 % tolerance).
- **Store names are unique (testnet).** A small `registry` contract ([`contracts/registry`](contracts/registry), spec 7.12) maps the normalized name (ASCII lower-case, spaces collapsed; no Unicode/homoglyph handling) to its treasury. New treasuries claim their name in the constructor (the sponsor = registry admin deploys, so nobody else can squat) and `set_name` moves the claim atomically; `GET /names/check` and the Register / rename screens check availability live. **Treasuries deployed before the registry are not protected** (two active shops were registered by the admin as legacy claims). Registry + wasm hashes + real tx hashes: [`docs/name-registry-2026-12-20.md`](docs/name-registry-2026-12-20.md).
- **Login = wallet signature (SEP-53 message, not a transaction), 1 wallet = 1 shop.** Private routes only see the signed-in wallet's own shop (`owner_pk`). The session is a stateless HMAC cookie (`SESSION_SECRET`): it cannot be revoked server-side before it expires (default 7 days), nonces are in memory (lost on restart, the user just signs in again), and the cookie needs the web and API to be same-site (or a proxy). Only **Freighter** (through Stellar Wallets Kit) was tried; xBull/LOBSTR are listed but untested. **Google / email login (Privy)** is also available when `PRIVY_APP_ID`/`PRIVY_APP_SECRET`/`NEXT_PUBLIC_PRIVY_APP_ID` are set: the browser sends the Privy access token + the user's own Stellar wallet address and the backend verifies both (spec 8.6.2); the key is a user-owned Privy wallet, signed in the browser, never on our server. **Create your treasury** works from the web on testnet through a funded sponsor account (`SPONSOR_SECRET`, spec 8.6.3): the sponsor creates the account and deploys, the user signs only the USDC trustline; limits `SPONSOR_DAILY_LIMIT_XLM`. A real Google/email login in a browser is **not yet proven by an agent** ([`docs/web-privy-login-test.md`](docs/web-privy-login-test.md)); the backend path is proven on testnet ([`docs/privy-e2e-2026-12-20.md`](docs/privy-e2e-2026-12-20.md)). The keeper (`KeeperSet`) watches every active shop with the one `KEEPER_SECRET`, including shops created this way (picked up on the next pass, no restart); it sends txs one at a time and isolates failures per shop (spec 8.5). The old `x-api-key` still works for scripts/tests, only when `MERCHANT_API_KEY` is set; the web never uses it. No SEP-10, no passkey/smart-account login (the login layer is a small provider interface so one can be added).
- **Keeper liveness:** if the keeper is down, funds simply stay where they are (safe), nothing breaks; anyone can run another keeper.
- **RPC event retention (~7 days on the public RPC):** `getEvents` only serves recent ledgers, so a backfill (new DB, `start_ledger` older than the window, or a long outage) is incomplete or fails. `GET /yield` sums swept/refilled/withdraw events and `vault_snapshots` only exist from the time the backend first saw them: for a treasury older than the retention window, yield numbers and the chart are only valid if the DB indexed it before the events expired. Use an archive RPC / own indexer for production; each deployment records its start ledger.
- **Yield/APY is an estimate from our own data:** `earned = vault_value − (swept − refilled − pulled)`; ±1 stroop rounding is visible (a fresh deposit shows −0.0000001). `apy_estimate` is `null` until ≥2 snapshots with shares span ≥ 1 hour and is a linear annualisation of the share-price change, not a promise.
- **Single asset (testnet USDC) and a single vault.** CSV export, schedule-based buffers, a multi-merchant factory and the on-chain registry (P1: F-14..F-17) are not implemented.
- **Refunds** go back to the address that made the last (over)payment; multi-payer refund policies are not implemented.
- **Not deployed publicly yet:** there is no hosted demo URL or hosted backend; run it locally (above).
- **Manual test still pending:** T-WEB-05 (refund signed by the browser wallet) — not tested by the owner yet (the refund logic itself is covered by the contract tests and by the E2E, where the owner key signs in a script). T-WEB-03/04 and G5 passed on 2026-12-19 (see above; guide and results: [`docs/owner-wallet-test.md`](docs/owner-wallet-test.md)).

## Repository map

```
contracts/treasury      Soroban treasury (Rust)         contracts/mock-vault  🧪 unit-test only
contracts/registry      Soroban unique-name registry
packages/shared         W-address, money, presets, reason templates
apps/backend            DB, indexer, reconcile, keeper, API
apps/web                Next.js app (+ Playwright e2e)
scripts/                deploy, recycle, e2e-kopi-nusantara, web-test, demo-payer, gates/*
docs/                   spec, gates, deployments, e2e reports, web-tests, demo-script, dev-notes
```

Money is never a float: `i128` on-chain, `bigint` in TypeScript, `TEXT` in SQLite.

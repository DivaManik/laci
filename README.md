# Laci — the cash drawer that pays itself interest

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
  DB --> R[Reconcile: pending / partial / paid / overpaid / expired / unmatched]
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
| Treasury — reference deployment (live-run D4/D5, Seimbang W=500) | `CDKVWV4KRO5B3LYAGVAPJULMSO6J6XCWJY3A3XP73AAWHS3QE7X6Q2ER` (deploy tx `959c1f39d9ea08de1add11f8813dfdf381d88798a496893d352e1ccbaea863f2`) |
| Treasury — E2E run 1 / run 2 (fresh each) | `CBTFI2ZK7X7FS4FHGKEM7JRSTKOPLPD5FQSRQXIUMNMTFIPSFBNS23F5` / `CAIQLV2CIBRNCQ7HFJRVF3WCZOGFRHKW5HBB2OS3T75M2IKRJM24FLUE` |
| USDC (Blend testnet) SAC | `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` (issuer `GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56`) |
| DeFindex vault | `CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN` (strategy `USDC Blend Strategy`: `CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY`) |
| Spike contract (gates G2/G3 only, not part of the product) | `CA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJLGS2` |

Every treasury ever deployed (with deploy tx, start ledger, params) is in [`docs/deployments.testnet.json`](docs/deployments.testnet.json). Addresses were read from the chain / official repos, not guessed (gate G1).

## Proof: real transactions

Explorer: `https://stellar.expert/explorer/testnet/tx/<hash>`

**E2E "Kopi Nusantara" — passed twice in a row, each from a fresh treasury and an empty DB, 24/24 checks per run** ([full report](docs/e2e-run-2026-12-18.md)). Run 1:

| Step | What | Tx |
|---|---|---|
| 1 | invoice 1001 = 300 USDC paid to its `W…` (🧪 demo payer script) | `1a4fcdce4a5e1f915e2fee015e52dc79820f49c2ba509d1be497798ef7468713` |
| 2 | invoice 1002 = 1200 USDC paid → op 1500 → **keeper sweeps 1000 on its own** | pay `613103b07b6a7d845f3e643af87e0fa885b15ad19a681fd6b003e14a1bffbd87` · sweep `44fa443d4d55eb34222abad4bbfdb443c8f8badc33de6666cc135056389a85d0` |
| 3 | invoice 1003 = 800: 600 (`partial`) then 200 (`paid`) | `f54bba5bc445ad4814cdb3f90d1b124a748832ae5e814f524570b78ce2c72b6e` · `1b7bc63ec73d3a8e63283b6c8d7c8348256a2bd0feb6734245838d87d180883b` |
| 4 | invoice 1004 = 400, paid 450 → `overpaid` → owner **refund** of 50 | pay `6076adf82f6f2bb2fab6dac876222a3582984393518e714bfed9411c396b7451` · refund `c72eb3eb109a2b47ffa94233bedd19f310675ca9232bcc1879769cdc89851d0b` |
| 5 | invoice 1005 = 250, never paid → `expired` | — |
| 6 | owner **withdraw** 1700 to a supplier (1200 pulled from the vault) | `f6d53e07cd66b36d1139131c5f5099d9c9783dd290f98775d71eac217ff24377` |
| 7 | op fell below 250 → **keeper refill** back to ≈ 500 | `c28bfaa9b4f01a98a00fb08190e485c7abe869d73f8ff146eeeb2c1c19f1d77a` |
| 8 | 10 USDC to the treasury **without** a muxed id → listed as *unmatched* | `0994e3fc45a3ab1fb55999a6b60e04c297022f350ff551c917166b1c1c31054e` |
| 9–10 | wipe DB → re-index → identical; `op + vault ≈ in − out` (1009.9999997 vs 1010) | (no tx) |

Earlier proofs: gate G2 payment to a `W…` with `to_muxed_id` in the event `e0d058fc24ba1a7cdb5509ec69ae775b566d870f7004c19d5a491c36f89bd820`; gate G3 vault deposit `11191d15c379ef4cbbc4e2f1149bbd29c85a662420673b1617628ec303efb909` and withdraw `8b91e2a33596f6b2bd9bd8c8ce007d3667e6785eef0f0fccede50b14097159f3` against the real DeFindex vault; D3 smoke of sweep / refill / withdraw / refund ([`docs/d3-smoke-2026-12-18.md`](docs/d3-smoke-2026-12-18.md)); live backend run ([`docs/d4-d5-live-2026-12-18.md`](docs/d4-d5-live-2026-12-18.md)). The first, pre-fix E2E attempt is kept as evidence of a bug the E2E found and we fixed (indexer listed vault→treasury pulls as "unknown payments"): [`docs/e2e-prefix-attempt-2026-12-18.md`](docs/e2e-prefix-attempt-2026-12-18.md).

## 🧪 Mocks and fallbacks — read this

- **No mock in the product path.** The vault, USDC and treasury used in every test above are the real testnet contracts.
- 🧪 `contracts/mock-vault` exists **only for Rust unit tests** of the treasury (T-C-01..20). It is never deployed.
- 🧪 **"Bayar via skrip demo" / `scripts/demo-payer.ts`** pays from a plain Stellar key stored in the local `.env`. It is a **demo payer script, not a wallet**. All payments in the E2E runs came from it. It is the labelled fallback for **gate G5** (below). It is disabled by default (`DEMO_PAY_ENABLED=0`) and labelled in the UI and footer.
- **Gate G5 (browser wallet signing a transfer to a `W…` address) is NOT verified.** The SDK half passed (the XDR encodes/decodes). Whether Freighter/xBull/etc. can show and sign it needs a human with the extension: [`scripts/gates/g5-wallet.md`](scripts/gates/g5-wallet.md). Until that is recorded in `docs/gates.md`, treat "pay with a wallet" as **unproven**; the manual web tests T-WEB-03, T-WEB-05 and the signing half of T-WEB-04 ([`docs/web-tests.md`](docs/web-tests.md)) are pending for the same reason.

## How to run (10 commands, testnet)

Prerequisites: Node ≥ 22.12, pnpm 10, Rust stable + target `wasm32v1-none`, `stellar` CLI 30.x. (Windows notes: [`docs/dev-notes.md`](docs/dev-notes.md).)

```bash
git clone <repo-url> laci && cd laci && pnpm install                       # 1
cp .env.example .env && pnpm tsx scripts/gates/g0-keys.ts                   # 2  generates + friendbot-funds owner/keeper/payer/supplier keys into .env (gitignored)
pnpm tsx scripts/gates/g4-fund.ts OWNER DEMO_PAYER                          # 3  test USDC from Blend's official testnet faucet
stellar keys add laci-owner --secret-key                                    # 4  paste OWNER_SECRET from .env when prompted (used by the deploy script)
stellar contract build --package treasury                                   # 5
pnpm tsx scripts/deploy.ts --force                                          # 6  prints treasury_id + start_ledger -> put them in .env (TREASURY_ID, INDEXER_START_LEDGER)
(cd apps/backend && pnpm tsx src/index.ts)                                  # 7  API :8787 + indexer + keeper   (terminal 1)
(cd apps/web && cp .env.local.example .env.local && pnpm dev)               # 8  web :3000                      (terminal 2)
# 9: open http://localhost:3000, paste MERCHANT_API_KEY from .env, create an invoice
pnpm tsx scripts/demo-payer.ts 1001                                         # 10 🧪 pay it from the demo payer script (or use the on-page button/wallet)
```

Then watch the invoice flip to *Lunas* and, once cash exceeds the sweep limit, the keeper's reason appear in *Aktivitas*.

Tests:

```bash
pnpm typecheck && pnpm test          # 78 TS tests (shared, backend, web lib) — no network
cargo test -p treasury               # 22 contract tests (T-C-01..20 + extras)
pnpm test:web                        # Playwright vs real testnet (6 tests; deploys + recycles a treasury)
pnpm tsx scripts/e2e-kopi-nusantara.ts --runs=2   # the E2E above, ~4.5 min per run
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the network-free parts (contract tests + wasm build, typecheck, TS tests, web build). The testnet suites need secrets and are run locally; their results are the reports in `docs/`. *(No CI badge yet: the repository has not been published.)*

## What's new — "Apa yang baru"

There are similar-looking projects (e.g. TroqPay, and some SCF proposals). We haven't audited them, so this lists what Laci concretely does rather than what they don't:

- **Invoices keyed by a contract's muxed address (CAP-84, Protocol 30-era feature).** The payer sends plain USDC to a `W…` address; the invoice id travels inside the address and shows up in the transfer event. No memo, no per-invoice account, and one treasury contract receives everything.
- **Status is *computed from events*, reproducibly.** Delete the derived data, replay from a start ledger, get the same invoices and balances — and we test it on testnet.
- **Liquidity-aware sweep/refill with a transparent reason.** Withdrawals automatically pull only the shortfall from the vault; the keeper refills when cash gets low; each action carries a number-based sentence explaining why. Rules are five numbers, not an AI.
- **Permissionless keeper with a safe blast radius.** Anyone may call `sweep`/`refill`; funds can only move treasury ↔ the configured vault. Only the owner can move money out. No upgrade function in the treasury.

## Limitations (honest list)

- **Testnet only, unaudited.** Do not use with real funds.
- **G5 unverified** (wallet signing for `W…` addresses) — see above; the demo payer script is the fallback. Not every wallet/exchange supports CAP-84 addresses yet.
- **Invoice master data (amount, due date, description) lives only in SQLite.** Re-index rebuilds *derived* state (payments, actions, statuses, refund proposals) from the chain, not the invoice records themselves. An on-chain invoice registry is a P1 item that is **not** built.
- **Third-party vault risk.** The DeFindex vault is upgradable by its manager, and yield comes from a Blend strategy; yield and share price are not guaranteed (share price ≈ 1.0005 USDC/share at test time; about 1 stroop lost per deposit→withdraw round trip, within our 0.1 % tolerance).
- **Demo auth:** one shared `x-api-key`, one merchant, one treasury per backend. No SEP-10.
- **Keeper liveness:** if the keeper is down, funds simply stay where they are (safe), nothing breaks; anyone can run another keeper.
- **RPC event retention (~7 days):** re-indexing only works inside the retention window; each deployment records its start ledger.
- **Single asset (testnet USDC) and a single vault.** CSV export, schedule-based buffers, a multi-merchant factory and the on-chain registry (P1: F-14..F-17) are not implemented.
- **Refunds** go back to the address that made the last (over)payment; multi-payer refund policies are not implemented.
- **Not deployed publicly yet:** there is no hosted demo URL or hosted backend; run it locally (above).
- **Manual tests still pending:** T-WEB-03, T-WEB-05, T-WEB-04 (signing half) — they need a browser wallet.

## Repository map

```
contracts/treasury      Soroban treasury (Rust)         contracts/mock-vault  🧪 unit-test only
packages/shared         W-address, money, presets, reason templates
apps/backend            DB, indexer, reconcile, keeper, API
apps/web                Next.js app (+ Playwright e2e)
scripts/                deploy, recycle, e2e-kopi-nusantara, web-test, demo-payer, gates/*
docs/                   spec, gates, deployments, e2e reports, web-tests, demo-script, dev-notes
```

Money is never a float: `i128` on-chain, `bigint` in TypeScript, `TEXT` in SQLite.

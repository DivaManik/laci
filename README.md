# Laci — the cash drawer that pays itself interest

[![ci](https://github.com/DivaManik/laci/actions/workflows/ci.yml/badge.svg)](https://github.com/DivaManik/laci/actions/workflows/ci.yml)

> **Stellar testnet only.** Not audited. No real money. Built for *Stellar Hacks: Full Orbit*.
> Rules of this repo: nothing is faked (every hash below is a real testnet transaction), every mock/fallback is labelled 🧪, keeper decisions are **numbers, not AI**.

**Live demo (Stellar testnet): <https://laci-wine.vercel.app>** — web on Vercel; backend + keeper on a VPS behind `https://laci-backend.duckdns.org`. Judges: see [For judges](#for-judges).

Laci gives a small merchant two things on Stellar:

1. **Every invoice gets its own pay-to address** (a CAP-84 *muxed contract address*, `W…`) that is matched to the invoice automatically — no memo, no "which customer was this?".
2. **Idle cash earns yield automatically.** Cash above a limit is swept into a **DeFindex** (Blend USDC) vault and pulled back when the operating balance runs low — governed by five numbers the owner picks (or one of 3 presets: Conservative / Balanced / Aggressive), with a plain-language reason for every move.

Spec (source of truth, Indonesian): [`docs/spec.md`](docs/spec.md) · Gate results: [`docs/gates.md`](docs/gates.md) · Agent rules: [`AGENTS.md`](AGENTS.md) · README fact-check (claim → evidence): [`docs/readme-audit-2026-12-22.md`](docs/readme-audit-2026-12-22.md)

---

## For judges

- **Try it live, nothing to install:** <https://laci-wine.vercel.app> (Stellar testnet; wallet or Google/email sign-in, then create a store and an invoice). **Code:** <https://github.com/DivaManik/laci>
- **Key contract IDs** (verified on-chain via Soroban RPC on 2026-12-25; full table in [Contract IDs](#contract-ids-stellar-testnet)):
  - Treasury wasm hash `95f96209e204fc88be76797b3dacde02accc743673af438cbc6844c843aaf3af` (the wasm a new shop is deployed from; confirmed as the executable of a live demo treasury, `CDCNIWUOMEJORLDQMP3FRAHFI72QRQEDTM7RPCDBCX4P525PSYSXZED6`)
  - Name registry `CA2RNJ27KW53QRBHEYOZMBLQC6TPRGSCGYMLJYO6OQJVHYEHWM26SQSB`
  - Laci's own DeFindex vault `CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN`
  - USDC (Blend testnet) SAC `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU`
- **Demo-video transactions** (one shop on the live site, all `successful` on Horizon): payment [`3c485843…`](https://stellar.expert/explorer/testnet/tx/3c4858439b833c832adf23308cc85c1e3b67af040ae3eebd520e7d77c60bc924) · sweep to vault [`f1731e58…`](https://stellar.expert/explorer/testnet/tx/f1731e586791cf9ef10eb9e346af8407942cd8d53fe0fb6337429a11464c3519) · owner withdraw [`9a535364…`](https://stellar.expert/explorer/testnet/tx/9a5353649b3c57450ece0796f4f210182cc671dcf7a52222786fcb905141d335) · refill from vault [`98dee4ab…`](https://stellar.expert/explorer/testnet/tx/98dee4aba8492f67c99deb173c696f936c2777381eb38475c6a41a092a1e17dd)
- That video was recorded automatically on the live site with throwaway test wallets (emulated in the recording script) and a payer funded by the Blend testnet faucet. Details: [`docs/demo-script.md`](docs/demo-script.md).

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
    T["Treasury contract, one per shop (Soroban)<br/>owner-only: withdraw, refund, set_params, pause, set_name<br/>+ set_vault and upgrade on the current wasm"]
    V["Laci DeFindex vault<br/>manager = keeper account"]
    B["Blend USDC strategy<br/>Blend TestnetV2 pool"]
    N["Name registry contract<br/>one store name = one treasury"]
    T -- "sweep (op > sweep_above)" --> V
    V -- "refill (op < refill_below)" --> T
    V -- "rebalance Invest (idle to strategy)" --> B
    T -. "claim / rename a name" .-> N
  end
  chain -- "getEvents (transfer + treasury events)" --> I[Indexer]
  I --> DB[(SQLite = cache of chain events<br/>+ invoice master data)]
  DB --> R["Reconcile: pending / partial / paid / overpaid / expired<br/>(only payments that match an invoice are recorded)"]
  K["Keeper: reads on-chain preview()<br/>reason = string template, no LLM"] -- "permissionless sweep / refill" --> T
  K -- "rebalance Invest, only if the keeper is the vault's rebalance manager" --> V
  R --> API[Fastify API]
  API --> W["Next.js app: landing, dashboard, invoices, /pay/:id, reports, settings"]
  L["Login: wallet signature, or Google / email via Privy"] --> W
  W -- "owner wallet signs unsigned XDR<br/>(refund, withdraw, params, pause, move vault)" --> T
```

- **Invoice ↔ payment matching.** A transfer to a `W…` address makes the USDC contract emit `transfer(from, to = C…, {amount, to_muxed_id})`. The invoice id *is* the muxed id. Because the SAC runs no code in the receiver, matching is done off-chain from events (we verified the exact event shape on testnet, gate G2). **Only payments that match one of the shop's own invoices are recorded** (spec 8.3, [`docs/invoice-only-payments-2026-12-21.md`](docs/invoice-only-payments-2026-12-21.md)); a transfer without a muxed id, or with an unknown one, is not listed anywhere in the app, but the money still sits in the treasury (it counts in the cash balance and the owner can withdraw it).
- **Chain = truth, DB = cache.** Invoice status is recomputed from events; wipe the derived tables, re-index from the start ledger, get identical statuses (test T-IDX-08, E2E step 9).
- **Treasury contract** ([`contracts/treasury`](contracts/treasury)): `sweep`/`refill` are callable by *anyone* but can only move funds treasury ↔ the vault configured in that treasury. Only the **owner** can `withdraw`, `refund`, `set_params`, `set_paused`, `vault_withdraw_all` and `set_name`. Withdraw/refund pull the shortfall from the vault automatically. **Upgradability depends on which wasm the treasury was deployed from** (spec 7.13; wasm hashes verified on-chain, see [Contract IDs](#contract-ids-stellar-testnet)):
  - **Current wasm** (`95f96209…`, the backend's default `TREASURY_WASM_HASH`) adds two functions that **only the owner** can call: `set_vault(new_vault)` (refused while the old vault still holds the treasury's shares, and unless the new vault holds exactly one asset, this treasury's USDC) and `upgrade(wasm_hash)`. The keeper and everybody else cannot call them. **Risk, on purpose:** the owner has full control over the code of their own treasury, as they already do over its money. An upgrade to a malicious wasm can take the funds, a wrong hash can brick the treasury, and there is no timelock or multisig.
  - **Older wasm** (`180c51ac…`, `78806f14…` and earlier; Brew & Co. and the E2E 2026-12-19 treasuries) has **no** `upgrade` and **no** `set_vault`: the code and the vault address are fixed for ever. The owner can only move such a shop by deploying a new treasury (see "Moving a shop" below).
- **Strategy = five numbers** (`target_op`, `refill_below`, `sweep_above`, `min_action`, `max_in_vault`) + presets Conservative / Balanced / Aggressive derived from weekly spending `W` (Balanced: target `W`, refill `< W/2`, sweep `> 1.5 W`; Conservative 2 W / 1 W / 3 W; Aggressive 0.5 W / 0.25 W / 0.75 W; [`packages/shared/src/presets.ts`](packages/shared/src/presets.ts)).
- **Keeper** ([`apps/backend/src/keeper`](apps/backend/src/keeper)): reads the contract's own `preview()`, submits `sweep`/`refill`, writes a reason like
  *"Saldo operasional 1500.00 USDC > batas sweep 750.00. Menyimpan 1000.00 USDC ke vault agar saldo kembali ke target 500.00."* (the reason templates are Indonesian strings in [`packages/shared/src/reasons.ts`](packages/shared/src/reasons.ts); the rest of the UI is English). Deterministic, with in-flight lock, exponential backoff and a `degraded` state. **No LLM anywhere in the decision path.** One keeper loop watches every active shop, one at a time, failures isolated per shop.
- **Keeper also invests the vault's idle money** ([`keeper/invest.ts`](apps/backend/src/keeper/invest.ts)). A DeFindex vault keeps deposits *idle* until its **rebalance manager** sends `rebalance(Invest(strategy, amount))`; only then does the money go into Blend and earn. After each shop's sweep/refill the keeper reads `fetch_total_managed_funds`, and if it is the vault's rebalance manager and idle ≥ 0.1 USDC it invests the idle amount. On a vault where it is not the manager it does nothing (one log line). No LLM here either.
- **Own vault per shop** (`merchants.vault_id`, truth = `treasury.config().vault`). The indexer, keeper and sponsor use each shop's own vault, so shops on different vaults work side by side. New shops go to the vault in `DEFINDEX_VAULT`. Why Laci has its own vault instead of the DeFindex team's: see the table below and [`docs/defindex-vault-spike-2026-12-21.md`](docs/defindex-vault-spike-2026-12-21.md).
- **Moving a shop to another vault** (Settings → Vault → *Move to new vault* / *Continue*; [`docs/vault-integration-2026-12-21.md`](docs/vault-integration-2026-12-21.md), real testnet run included). For a **current-wasm** treasury it is `vault_withdraw_all` (if it holds shares) then `set_vault`: two owner signatures, same treasury address. For a **first-wasm** treasury (no `set_vault`) it is a 5-step, resumable migration: *exit* the old vault → *empty* (the owner withdraws all USDC to their own wallet) → *release* the store name (the sponsor, who is the registry admin, only when the old treasury is empty) → *create* a new treasury on the new vault (the old shop is retired and its open invoices expire) → *fund* (the owner sends the USDC from their wallet to the new treasury). If a step fails, press *Continue*; each step checks the chain first.
- **The backend never holds the owner key.** Owner actions are returned as *unsigned XDR*; the owner's wallet signs; `POST /tx/submit` only forwards.

Stellar pieces used: **CAP-84 muxed contract addresses**, Stellar Asset Contract (USDC), Soroban, **DeFindex** vault on **Blend**, Soroban RPC `getEvents`, Stellar Wallets Kit, Privy (Google / email login).

## What the app does

All screens are English; every number comes from the API (chain-backed), none is sample data.

- **Landing page at `/`.** Launch app → `/dashboard` (or `/login` first). The page lists real testnet contracts and four real transactions from the E2E run below. The Laci logo in every header is a link (login → landing; app pages → dashboard; pay page → landing for a visitor, dashboard for a signed-in merchant). *Disconnect* returns to `/`.
- **Sign in** with a Stellar wallet (Freighter through Stellar Wallets Kit; sign a free SEP-53 message) **or Google / email via Privy** (a user-owned Stellar wallet, signed in the browser). One wallet = one shop.
- **Create a store** (`/register` → `/treasury`): a **unique store name** (checked live against the on-chain registry; case and spacing are ignored), **Preset** (Conservative / Balanced / Aggressive), **Weekly spending** (whole USDC) and **Autopilot On / Off**. A testnet sponsor account pays for account creation and deploy; the user signs only the USDC trustline. **Autopilot Off** deploys the treasury and then asks the owner to sign `set_paused(true)`.
- **Invoices** (`/invoices`): quick create (amount + description + expiry), status tabs (Pending, Paid, Partial, Overpaid, Expired; a payment that arrives after the due date, or a part-payment past due, marks the invoice *Needs review*), invoice detail with timeline and **Refund** (owner wallet signs).
- **Pay page** (`/pay/:id`, public, no login): store name, amount left, live status, *Pay with wallet*, the `W…` address and a **QR code that contains only that address**, and a **Share** menu (system share sheet when the browser has one, WhatsApp, Telegram, X, Email, Copy link). The link has a text preview (title and description, no image). Share is hidden once the invoice is paid, expired or needs review.
- **Dashboard**: operating balance, vault balance, total, chart, next action, keeper health, recent activity, and a **Yield** panel that separates **Idle** (in the vault, not yet invested) from **In Blend** (invested by the strategy), plus the share-price APY once there are enough snapshots (and, until then, the Blend pool's current lender rate, labelled as the pool's rate, not the shop's).
- **Reports** (`/reports`): a summary for Last 7 / 30 days, This month, Last month or a custom range: income, invoices created / paid / waiting / expired, refunds, withdrawals, sent to / back from the vault, yield earned, average APY, opening and closing balance, a "needs check" flag when numbers do not reconcile, and a transaction table. **Download CSV** (UTF-8, Excel-safe) and **Download PDF** (through the browser's print dialog, *Save as PDF*; there is no server-side PDF). Definitions: [`docs/reports-2026-12-21.md`](docs/reports-2026-12-21.md).
- **Settings**: Cash rules (preset or Custom, with a preview of the numbers), Pause / Resume autopilot, Withdraw funds, Withdraw from vault, rename the business, and the **Vault** card (move).

## Contract IDs (Stellar testnet)

Every ID below was cross-checked against [`docs/deployments.testnet.json`](docs/deployments.testnet.json), the dated docs in `docs/`, and (for roles, assets, wasm hashes) read from the chain on 2026-12-22; see [`docs/readme-audit-2026-12-22.md`](docs/readme-audit-2026-12-22.md).

**Vaults and yield**

| What | ID |
|---|---|
| **Laci's own DeFindex vault** (created through the DeFindex factory on 2026-12-21: [`3b908376…`](https://stellar.expert/explorer/testnet/tx/3b908376e2f4a77abff5d003ac370c2b62fc00150b297bd06dd079b06828b5ef), ledger 6357630). Manager, rebalance manager, emergency manager and fee receiver = the keeper account `GB2IVLLWQVADONCJJS6RH6CM4XP3F4L4IQH2MWUVGVHJOYJYQUCK554P` (read on-chain), so the keeper can call `rebalance Invest`. Created with vault fee 0 and not upgradable (creation parameters recorded in the spike doc). | `CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN` |
| Strategy `USDC Blend Strategy` (the vault's only strategy, read on-chain) → Blend **TestnetV2** pool | `CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY` → `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF` |
| DeFindex vault factory used to create it | `CDSCWE4GLNBYYTES2OCYDFQA2LLY4RBIAX6ZI32VSUXD7GO6HRPO4A32` |
| **DeFindex team's vault** (not ours; used by the first shops and gates G3). Its manager is the DeFindex team's account `GDOFDSMF…`, not our keeper, so **nobody on our side can invest its idle money**: when read on 2026-12-22 it held 5,083.1632818 USDC **idle, 0 invested**, so money in it earns nothing while that stays 0, and the app shows APY 0 for shops on it. | `CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN` |

*Why our own vault:* a DeFindex vault only puts deposits to work after its rebalance manager calls `rebalance(Invest)`. The team vault's manager is the DeFindex team, so deposits made through Laci stayed idle. A vault created through the open factory lets Laci's keeper be the manager. Evidence (real keeper `Invest` transactions, share price rising with the Blend pool rate, ≈ 11–12 % APY at test time on testnet): [`docs/defindex-vault-spike-2026-12-21.md`](docs/defindex-vault-spike-2026-12-21.md) and [`docs/vault-integration-2026-12-21.md`](docs/vault-integration-2026-12-21.md). When read on 2026-12-22 Laci's vault held 2,320.3843263 USDC, all invested in the strategy, idle 0 (all depositors together, testnet USDC).

`.env.example` still ships the DeFindex team's vault as the `DEFINDEX_VAULT` default. For yield, set `DEFINDEX_VAULT` to a vault whose rebalance manager is your `KEEPER_SECRET` account (Laci's vault above, or one made with `pnpm tsx scripts/deploy-vault.ts`).

**Treasuries, registry, token**

| What | ID |
|---|---|
| Name registry (one store name = one treasury; admin = the sponsor account `GDRUAWJP…Y7B6T`; wasm `21554821…`; deploy tx [`c99ea4ea…`](https://stellar.expert/explorer/testnet/tx/c99ea4eacd3be43211a40ac23197e800e70d3d4dd913ad259ce32b79d0b95dec); see [`docs/name-registry-2026-12-20.md`](docs/name-registry-2026-12-20.md)) | `CA2RNJ27KW53QRBHEYOZMBLQC6TPRGSCGYMLJYO6OQJVHYEHWM26SQSB` |
| USDC (Blend testnet) SAC | `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` (issuer `GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56`) |
| Owner (G account) of the 2026-12-19/20 treasuries below | `GAYOVAQXABLG5CBBQARSZM3JQWFGZ2V7HFGBRTWFBYJB2QU5V5SYTVEG` — the only account that can `withdraw` / `refund` / `set_params` / `set_paused` there |
| Spike contract (gates G2/G3 only, not part of the product) | `CA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJLGS2` |

Treasury wasm versions (hash read from the deployed contract on-chain; "no" for `set_vault`/`upgrade` means those functions do not exist in that code):

| Wasm hash | Has name + registry | `set_vault` / `upgrade` | Deployed treasuries (examples) |
|---|---|---|---|
| `95f96209e204fc88…` (upload tx [`39df6868…`](https://stellar.expert/explorer/testnet/tx/39df6868e6715bf31e776473507da528bacb47deabd27815870a375ad1e5dbc0); **current default**) | yes | **yes** (owner only) | `CCZ3XWII2LLHYIWGJXHK3GB4IAA4XTC4GK5TAMSGIRWATG3JMMCAKWD6` (move E2E, `set_vault` + `upgrade` proven), `CCEPMY2L2W4QLXXVGKXX7QRDKUH5XX7B4AVLTG3XRA7JZ5STG326DJCW` (migration target) |
| `180c51ac21d3ade6…` (registry wasm) | yes | no | `CCXQUUTHZJYBTBZ5HQYHQU4QQLBLXAOQRX4R7QIBOCAFVWPQSOBN3SSB` (Playwright create), `CBSJJKPSDEI2JWMGZVB6NKZXHT5YZF2ABOPR2CKXBGCVWK24INAXLEAC` (migrated away in the move E2E) |
| `78806f14a13e4bce…` (first wasm with a name, no registry call) | name only | no | **Brew & Co.** `CATQCMZBILECNLEA52GB7SVR5GHETMCVTRQUETHARVSKE7OWFL7CMCVB` (deploy tx [`5dd7aea9…`](https://stellar.expert/explorer/testnet/tx/5dd7aea931bdeeb25b674d3c73e7264108f863f7e950c1f44a1d9a37dec29fe3), start ledger 6343557, 2026-12-20; its name is claimed in the registry by the admin as a legacy claim; it is still on the DeFindex team vault) |
| `5875ae73c9fba3af…` (first wasm, no name; 2026-12-18/19) | no | no | E2E runs 1 / 2 (2026-12-19): `CBZW4ZTKKTOA4SNO32JY5DXUP52LK6LXEPUZJQ4FZBBOHQP5PYAFFE6T` / `CDOQLNUVT632YIZZRPTA67F7J3DWUXVVLWKWSZO43T7DG3UNVVWGR37Y`; previous reference `CDGYEFUFTKFXHDVSI4MGF72WBYCV7UUJMY4BA4S7GVC3A62NM6JAYFYD` (deploy tx `2f804400…`); 2026-12-18 deployments with the old owner key (e.g. `CDKVWV4KRO5B3LYAGVAPJULMSO6J6XCWJY3A3XP73AAWHS3QE7X6Q2ER`, tx `959c1f39…`) |

[`docs/deployments.testnet.json`](docs/deployments.testnet.json) is an early, append-only history of the treasuries the scripts deployed (it is not kept current for shops created later through the live web app); the source of truth is this README plus the chain. It lists every treasury the scripts deployed (deploy tx, start ledger, params, `status`: `active` / `e2e` / `superseded` / …), and its entries are never deleted. It records `Brew & Co.` as `active` (the shop `.env` pointed at on 2026-12-20). Shops created later through the web sponsor path (for example during the 2026-12-21 evidence runs) are on chain and in the app's database but are not all copied into that file. Addresses were read from the chain / official repos, not guessed (gate G1).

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
| 8 | 10 USDC to the treasury **without** a muxed id → was listed as *unmatched* (old behaviour: since 2026-12-21 such transfers are not recorded, see `docs/invoice-only-payments-2026-12-21.md`) | `ea301b5cc171b1924162cfa9cc39a6d0a46e42a1bfa567f419545dcdbe76735f` |
| 9–10 | wipe DB → re-index → identical; `op + vault ≈ in − out` (1009.9999997 vs 1010) | (no tx) |
| 11 | owner **set_params** (Conservative, W=500 → 1000/500/1500), on-chain config checked | `e90aa2c5b676203c56cac4b3395821d9e2fa7f65b4fc46965adb026d78f726ec` |

**Own vault, keeper invest, and moving a shop (2026-12-21, throwaway wallets; [`docs/vault-integration-2026-12-21.md`](docs/vault-integration-2026-12-21.md))**

| What | Tx |
|---|---|
| Laci's vault created through the DeFindex factory | `3b908376e2f4a77abff5d003ac370c2b62fc00150b297bd06dd079b06828b5ef` |
| **Keeper `rebalance Invest`** of 400 USDC after a shop's sweep (vault: idle ≈ 0, invested 400.0000147) | `8d79ce64cbf02d053657b630efe728d1b8b82b980c621d51446b5c910f90165a` |
| New-wasm shop S: owner `vault_withdraw_all`, then **`set_vault`** to the new vault (same treasury address) | `1fe5468e8a6c56d5fe887e9941a7b63b4d39df5d5ce41e6aa170234bf023f7fd` · `68ec2e2570431c57304778bdac5e9f425b47c0b337bf8d015467b90191dac29d` |
| …the next keeper sweep after `set_vault` enters the new vault; owner **`upgrade`** (same hash) leaves owner and money unchanged | sweep `585c8241676c62def81f965cdd0c66d83f2eea402bcc599316a984f85b581fe7` · upgrade `011f4ec0d68b3a4c6a8345921729c3eaa113411e4768f0bd0286cb42eb9fe0cb` |
| First-wasm shop M migrated: `registry.release` → new treasury deploy → keeper sweep and invest in the new vault | release `7fc0dee847658d10d731f59e9e062f9b1577caff9a5a5903eba54685532f3af4` · deploy `13c2bf0633cbb6b91e11f481860b0fd1494c9e7507c91ac589b53ce66a078631` · sweep `d2e1931fbc56897b7d38c0aaa603840221049283b222d13f14824d90db4bdb7c` · invest `3e39e3b447c2c798d51d92a5d29f5c125896866a5edc62492c2922b3c7c53c60` |
| Create-store with **Autopilot Off**: sponsor deploy, then the owner's `set_paused(true)` ([`docs/create-rules-2026-12-21.md`](docs/create-rules-2026-12-21.md)) | deploy `1eb332ed9df5624ba743312ae1ddf93fb0ba505f5b343b2400ead9aa0609d271` · pause `0c2aa8ea76406f98c9a0bd58dcbbd4943936ab1b7fbb2e461577ea296be7b1dd` |
| Unique names (2026-12-20): registry deploy, legacy claims, a rename that frees the old name | registry `c99ea4eacd3be43211a40ac23197e800e70d3d4dd913ad259ce32b79d0b95dec` · claims `df70b7ab13915ba01b9e8f4c428af5c9811b5cc9ef923d62a8d87107abb8d19d`, `2d21365f447ca9e478120b727cb09572ad65fd9280fc49ff6e1af8c5eed6467c` · rename `3a25c693c0da86a9184fef44031808cbb1c2dfafeff581e57aad18aade7fb04e` |

Earlier proofs: gate G2 payment to a `W…` with `to_muxed_id` in the event `e0d058fc24ba1a7cdb5509ec69ae775b566d870f7004c19d5a491c36f89bd820`; gate G3 vault deposit `11191d15c379ef4cbbc4e2f1149bbd29c85a662420673b1617628ec303efb909` and withdraw `8b91e2a33596f6b2bd9bd8c8ce007d3667e6785eef0f0fccede50b14097159f3` against the real DeFindex team vault; D3 smoke of sweep / refill / withdraw / refund ([`docs/d3-smoke-2026-12-18.md`](docs/d3-smoke-2026-12-18.md)); live backend run ([`docs/d4-d5-live-2026-12-18.md`](docs/d4-d5-live-2026-12-18.md)). The first, pre-fix E2E attempt is kept as evidence of a bug the E2E found and we fixed (indexer listed vault→treasury pulls as "unknown payments"): [`docs/e2e-prefix-attempt-2026-12-18.md`](docs/e2e-prefix-attempt-2026-12-18.md).

## 🧪 Mocks and fallbacks — read this

- **No mock in the product path.** The vault, USDC and treasury used in every test above are the real testnet contracts.
- 🧪 `contracts/mock-vault` exists **only for Rust unit tests** of the treasury (T-C-*). It is never deployed. (`contracts/spike-vault` is the gate G2/G3 spike contract listed above; it is not the product either.)
- 🧪 **"Pay with demo script" / `scripts/demo-payer.ts`** pays from a plain Stellar key stored in the local `.env`. It is a **demo payer script, not a wallet**. All payments in the E2E runs came from it. It is the labelled fallback for **gate G5** (below). It is disabled by default (`DEMO_PAY_ENABLED=0`) and labelled in the UI and footer.
- 🧪 **Test wallet provider for Playwright** (`NEXT_PUBLIC_E2E_WALLET=1`): a throwaway key, compiled only into the test build. `pnpm test:web` builds the production bundle too and scans it to prove the test wallet is absent (`scripts/check-no-e2e-wallet.ts`).
- **Gate G5 (browser wallet signing a transfer to a `W…` address): PASSED with Freighter on 2026-12-19** (manual test by the owner, Freighter "Account 1", Testnet, via Stellar Lab): tx [`7a08c2424971d2abb18ba035e6c9b40b0afb4db740941c2121e880335ecd0058`](https://stellar.expert/explorer/testnet/tx/7a08c2424971d2abb18ba035e6c9b40b0afb4db740941c2121e880335ecd0058) — `USDC.transfer` to a `W…` address signed by the wallet. Only Freighter was tested (xBull and other wallets are untested). Owner-run manual web tests ([`docs/owner-wallet-test.md`](docs/owner-wallet-test.md), results in section 10): **T-WEB-03 passed** (invoice 1001 = 300 USDC paid with the wallet, tx [`005fd80a483fe868e308adf1f32477c81cf39e72d2218a5897a99d3023789909`](https://stellar.expert/explorer/testnet/tx/005fd80a483fe868e308adf1f32477c81cf39e72d2218a5897a99d3023789909); backend shows it `paid`/`matched`), **T-WEB-04 passed** (wallet-signed `set_params`, preset Aggressive, tx [`1ef9598fadaebbd4282ba485b811af025f4531b47d88149d884bc7154c2a61cc`](https://stellar.expert/explorer/testnet/tx/1ef9598fadaebbd4282ba485b811af025f4531b47d88149d884bc7154c2a61cc); on-chain config changed), **T-WEB-05 (wallet-signed refund) NOT tested yet**. The "Pay with demo script" 🧪 button remains as a labelled fallback.
- **Privy login (Google / email) on the live site <https://laci-wine.vercel.app>: tested manually by the author on 2026-12-25 and it worked. There is no automated test for this login.**

## How to run (local, against Stellar testnet)

Prerequisites (versions used in the clean-clone run of 2026-12-22, [`docs/clean-run-2026-12-22.md`](docs/clean-run-2026-12-22.md)): Git, **Node 22.18** (≥ 22.12), **pnpm 10.27**, **Rust 1.94 stable** + `rustup target add wasm32v1-none`, and the **`stellar` CLI 30.0.1** on `PATH` (or set `STELLAR_BIN`). Internet access to Stellar testnet, friendbot and the Blend faucet. **You do not need to run anything to try Laci:** the live site <https://laci-wine.vercel.app> is the same code against testnet. Run it locally only to build and test it yourself; that setup is self-contained on your machine.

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
- The invoice flips to paid (*Paid*) within ~10–20 s of the payment, and once cash exceeds the sweep limit the keeper's sentence appears in *Recent activity* within about one or two minutes (`[keeper] shop #1: sweep` in `data/dev-backend.log`). `pnpm dev:all --prod` runs the production build of the web app; `--no-demo-pay` turns the 🧪 demo-pay endpoint off. The log line "the keeper is not its rebalance manager" is expected: only the vault's manager can switch on investing, which the default vault already has.
- Deployment configs (not run): [`docs/deploy.md`](docs/deploy.md). Earlier local run with evidence: [`docs/local-deploy-test-2026-12-19.md`](docs/local-deploy-test-2026-12-19.md).

Tests:

```bash
pnpm typecheck && pnpm lint && pnpm test   # tsc (incl. scripts) + ESLint + TS tests (shared, backend, web lib, landing) — no network
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings
cargo test -p treasury -p registry --release   # 41 treasury tests (T-C-01..31 + T-NAME-01..08 + extras) + 14 registry tests (T-REG-01..14); ~3 min cold; use --release on Windows (debug link fails)
npx playwright install chromium     # once (or set PLAYWRIGHT_BROWSERS_PATH to an existing install)
TEST_WEB_PORT=3150 TEST_API_PORT=8851 pnpm test:web --no-create   # 2 Next builds (the production build is scanned: no test wallet) + ~70 Playwright tests vs your testnet treasury (~6 min); --no-create skips the specs that deploy a treasury through your sponsor; the two legacy-name specs skip themselves on your own registry. See docs/web-tests.md
pnpm tsx scripts/e2e-kopi-nusantara.ts --runs=2   # the E2E above, ~4.5 min per run
```

Results on 2026-12-22 (commit `6ea0dfc`, Windows, Stellar testnet):

| Command | Result |
|---|---|
| `pnpm exec vitest run` | **410 passed, 30 files** |
| `cargo test -p treasury -p registry --release` | **41 passed** (treasury) + **14 passed** (registry) |
| `pnpm test:web --no-create` (`TEST_WEB_PORT=3150 TEST_API_PORT=8851`) | **69 passed, 3 skipped, 0 failed** (4.6 min) |
| `pnpm typecheck` / `pnpm exec eslint apps packages scripts --max-warnings 0` | both clean (exit 0) |

**What "skipped" means.** `pnpm test:web` also runs specs that create a real store: the sponsor account deploys a treasury on testnet, which costs XLM and needs `SPONSOR_SECRET`. `--no-create` (and a missing `SPONSOR_SECRET`) skips those three tests (T-WEB-12 ×2 in `create.spec.ts`, and the real-testnet Autopilot-Off test of T-WEB-13 in `create-rules.spec.ts`). They are not failures and they are not counted as passed; their last real runs are recorded in [`docs/name-registry-2026-12-20.md`](docs/name-registry-2026-12-20.md) and [`docs/create-rules-2026-12-21.md`](docs/create-rules-2026-12-21.md).

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the network-free parts (`cargo fmt --check`, `cargo clippy -D warnings`, contract tests + wasm build, typecheck, ESLint, TS tests, web build). The testnet suites need secrets and are run locally; their results are the reports in `docs/`. The workflow builds the wasm with `stellar contract build` (stellar-cli 30.0.1 pinned; soroban-sdk 30 rejects plain `cargo build`). The CI runner's wasm hash differs from the one built locally on Windows (docs/local-deploy-test-2026-12-19.md), so wasm bytes are not claimed to be platform-reproducible; the deployed contracts are the ones listed above.

## What's new — "Apa yang baru"

There are similar-looking projects (e.g. TroqPay, and some SCF proposals). We haven't audited them, so this lists what Laci concretely does rather than what they don't:

- **Invoices keyed by a contract's muxed address (CAP-84, Protocol 30-era feature).** The payer sends plain USDC to a `W…` address; the invoice id travels inside the address and shows up in the transfer event. No memo, no per-invoice account, and one treasury contract receives everything.
- **Status is *computed from events*, reproducibly.** Delete the derived data, replay from a start ledger, get the same invoices and balances — and we test it on testnet.
- **Liquidity-aware sweep/refill with a transparent reason.** Withdrawals automatically pull only the shortfall from the vault; the keeper refills when cash gets low; each action carries a number-based sentence explaining why. Rules are five numbers, not an AI.
- **Permissionless keeper with a safe blast radius.** Anyone may call `sweep`/`refill`; funds can only move treasury ↔ the configured vault. Only the owner can move money out. The owner can also repoint or upgrade a treasury **only if it was deployed from the current wasm** (owner-only `set_vault` / `upgrade`); older treasuries are immutable.
- **A vault whose manager is the keeper, so idle money really earns.** Laci created its own DeFindex vault through the open factory; the keeper (no LLM) invests the vault's idle USDC into the Blend strategy and the share price rises with the pool's lender rate (≈ 11–12 % annualised on testnet at the time of the test).
- **Store names are unique on-chain** (a small registry contract) and shops can **move to another vault** without losing the name.

## Limitations (honest list)

- **Testnet only, unaudited.** Do not use with real funds.
- **Wallet support:** G5 passed with Freighter only; other wallets (xBull, …) and exchanges are untested and may not support CAP-84 `W…` addresses yet. The demo payer script (🧪) is the fallback.
- **The QR on the pay page only encodes the `W…` address.** It does not carry the amount (no SEP-7 payment request). The payer still has to enter the amount shown on the page; we have not tested which wallets can scan the address.
- **Wallet-signed flows with a real wallet are only partly tested.** Freighter signed `transfer`, `set_params` and sign-in (above). **T-WEB-05 (refund signed by the browser wallet) is not tested by the owner yet**: the refund logic is covered by the contract tests and by the E2E, where the owner key signs in a script. There is no recorded real-wallet run of Pause / Resume, Move to new vault (both flows) or Autopilot Off; they were run with throwaway test keys or the Playwright test wallet.
- **Old treasuries cannot be upgraded.** Treasuries from wasm `180c51ac…` and earlier have no `upgrade` and no `set_vault`; a bug there stays. Their only way to another vault is the 5-step migration to a new treasury (new address). The `set_vault` / `upgrade` of current-wasm treasuries are owner-only with no timelock: the owner can replace their treasury's code, and a wrong hash can brick it (spec 7.13).
- **Moving a shop has costs:** a migrated shop gets a **new treasury address** and a new `W…` space. **A payment sent late to an invoice address of the old shop goes to the old treasury and is not tracked** (retired shops are not indexed); the owner can still withdraw it with the old contract. Open invoices of the old shop are expired (not cancelled with a notice). **The old shop's history (invoices, reports) does not move to the new one**; Reports show only the active shop. The owner's funding transfer into the new treasury is not an invoice payment, so it appears only as "Other balance change" in Reports.
- **Store-name registry:** each name lives in contract storage with a TTL of about **30 days**, renewed only when the name is claimed or renamed. Nothing in the app calls the registry's public `extend` yet, so a name nobody touches for ~30 days can expire and become claimable again. The registry normalizes names to ASCII lower-case with collapsed spaces (no Unicode / look-alike handling). **Treasuries deployed before the registry are not protected** (the admin registered two existing shops as legacy claims; one further shop with a duplicate name predates the registry and stays unprotected). Details: [`docs/name-registry-2026-12-20.md`](docs/name-registry-2026-12-20.md).
- **Only invoice payments are recorded.** Money sent to the treasury without a valid invoice `W…` address is not listed in activity or reports (it still counts in the balance, and the owner can withdraw it). Reports show it only as "Other balance change". Rows recorded as *unmatched* before 2026-12-21 stay in old databases but are hidden.
- **Invoice master data (amount, due date, description) lives only in SQLite.** Re-index rebuilds *derived* state (payments, actions, statuses, refund proposals) from the chain, not the invoice records themselves. An on-chain invoice registry (spec F-17) is **not** built.
- **Vault risk.** The yield comes from a Blend strategy deployed by DeFindex, and DeFindex vault code is third-party. Laci's vault is not upgradable, but one key (the keeper) is its manager, rebalance manager, emergency manager and fee receiver; that matters on testnet only. Withdrawals are limited by the Blend pool's free liquidity (the pool was about 79 % utilised when measured). Yield and share price are not guaranteed; about 1 stroop is lost per deposit→withdraw round trip (gate G3 on the DeFindex team vault, within the treasury's 0.1 % tolerance).
- **Login = wallet signature (SEP-53 message, not a transaction), 1 wallet = 1 shop.** Private routes only see the signed-in wallet's own shop (`owner_pk`). The session is a stateless HMAC cookie (`SESSION_SECRET`): it cannot be revoked server-side before it expires (default 7 days), nonces are in memory (lost on restart, the user just signs in again), and the cookie needs the web and API to be same-site (or a proxy). Only **Freighter** (through Stellar Wallets Kit) was tried; xBull/LOBSTR are listed but untested. **Google / email login (Privy)** is also available when `PRIVY_APP_ID`/`PRIVY_APP_SECRET`/`NEXT_PUBLIC_PRIVY_APP_ID` are set: the browser sends the Privy access token + the user's own Stellar wallet address and the backend verifies both (spec 8.6.2); the key is a user-owned Privy wallet, signed in the browser, never on our server. A real Google/email login in a browser is **not proven by an automated test** ([`docs/web-privy-login-test.md`](docs/web-privy-login-test.md)); the author tried it by hand on the live site on 2026-12-25 (see Gate/test status above); the backend path is proven on testnet ([`docs/privy-e2e-2026-12-20.md`](docs/privy-e2e-2026-12-20.md)). The old `x-api-key` still works for scripts/tests, only when `MERCHANT_API_KEY` is set; the web never uses it. No SEP-10, no passkey/smart-account login (the login layer is a small provider interface so one can be added).
- **Creating a store needs a funded sponsor account.** The web create flow works on testnet through `SPONSOR_SECRET` (spec 8.6.3; the sponsor creates the account and deploys, the user signs only the USDC trustline; daily cap `SPONSOR_DAILY_LIMIT_XLM`, default 50). The backend turns store creation off unless both `SPONSOR_SECRET` and `REGISTRY_ID` are set, and the Playwright create specs are skipped without them (they cost XLM).
- **Keeper liveness:** if the keeper is down, funds simply stay where they are (safe), nothing breaks; anyone can run another keeper. Idle money in the vault is only invested by a keeper that is the vault's rebalance manager.
- **RPC event retention (~7 days on the public RPC):** `getEvents` only serves recent ledgers, so a backfill (new DB, `start_ledger` older than the window, or a long outage) is incomplete or fails. `GET /yield` sums swept/refilled/withdraw events and `vault_snapshots` only exist from the time the backend first saw them: for a treasury older than the retention window, yield numbers and the chart are only valid if the DB indexed it before the events expired. Use an archive RPC / own indexer for production; each deployment records its start ledger.
- **Yield/APY is an estimate from our own data:** `earned = vault_value − (swept − refilled − pulled)`; ±1 stroop rounding is visible (a fresh deposit shows −0.0000001). `apy_estimate` is `null` until ≥2 snapshots with shares span ≥ 1 hour (`APY_MIN_WINDOW_SEC`) and is a linear annualisation of the share-price change, not a promise. The "Blend pool rate" tile is the pool's current lender rate, not the shop's own return.
- **Reports and Share are tested without real services.** The PDF is the browser's print dialog (tested through print media and Chromium `page.pdf()`, not a real Edge/Chrome dialog). Share links were checked as exact URLs and server-rendered tags, not in a real WhatsApp / Telegram / X preview or the system share sheet on a phone.
- **Single asset (testnet USDC).** Schedule-based buffers (F-15), a multi-merchant factory (F-16) and the on-chain invoice registry (F-17) are not implemented. A shop's vault is chosen at creation (`DEFINDEX_VAULT`) and can be changed with the Move flow; the app does not choose between vaults for you.
- **Refunds** go back to the address that made the last (over)payment; multi-payer refund policies are not implemented.
- **Hosting is a testnet demo:** web on Vercel (<https://laci-wine.vercel.app>), backend + keeper on a single VPS (`https://laci-backend.duckdns.org`). It is one instance with no redundancy or SLA, and it can be reset or taken down without notice.

## Repository map

```
contracts/treasury      Soroban treasury (Rust)         contracts/mock-vault  🧪 unit-test only
contracts/registry      Soroban unique-name registry    contracts/spike-vault gate G2/G3 spike (not the product)
packages/shared         W-address, money, presets, reason templates, names/slugs
apps/backend            DB, indexer, reconcile, keeper (+ invest), API, sponsor create, vault move, vault read, reports, yield
apps/web                Next.js app: landing, dashboard, invoices, pay, reports, settings (+ Playwright e2e)
scripts/                deploy, deploy-vault, recycle, e2e-kopi-nusantara, e2e-vault-invest, e2e-vault-move, e2e-name-registry, web-test, demo-payer, gates/*, spike/*
docs/                   spec, gates, deployments, e2e reports, web-tests, demo-script, dev-notes, dated feature notes (vault, reports, share, landing, create rules, names)
```

Money is never a float: `i128` on-chain, `bigint` in TypeScript, `TEXT` in SQLite.

## License

[MIT](LICENSE) © 2026 DivaManik.

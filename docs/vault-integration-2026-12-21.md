# Own DeFindex vault in Laci + moving shops to it (2026-12-21)

> Note 2026-12-22: the "unmatched" incoming payment mentioned under known limitations is no longer recorded or shown: only payments that match an invoice of the shop are kept (`docs/invoice-only-payments-2026-12-21.md`).

Branch `DivaManik/vault-spike`, testnet only. Evidence logs: `vault-integration-2026-12-21.run.txt` (invest, 22 min) and `vault-integration-2026-12-21.move-run.txt` (move + migration). Every tx hash below is from those logs.

## 1. What changed

**Vault per shop** (spec 8.8.1)
- `merchants.vault_id` (schema v3; v2 → v3 backfills from `treasury_state.vault`, never from the env). Truth = `treasury.config().vault`; `StateRefresher` and `makeVaultResolver` keep the column in step with the chain.
- Indexer, keeper and sponsor all use the shop's own vault. `DEFINDEX_VAULT` is only the vault for **new** shops. No address is hard-coded.

**Keeper invests idle vault money** (`keeper/invest.ts`, no LLM)
- After each shop's sweep/refill: if the keeper is the vault's rebalance manager and idle ≥ `VAULT_INVEST_MIN_IDLE` (0.1 USDC) it sends `rebalance(keeper, [Invest(strategy, idle)])`. Not the manager (the DeFindex team vault): skipped, one log line per vault. Per-shop backoff 30 s·2ⁿ (max 10 min), at most one check per `VAULT_INVEST_EVERY_SEC`, `keeper_runs` rows `invest`/`error`, never blocks other shops.

**Yield panel** (Neo style, no explanatory text): tiles *Idle* / *In Blend*; when the shop has no APY yet a *Blend pool rate* tile (the pool's lender rate, not a claim about the shop); Stellar Expert links to vault and strategy. Backend read endpoint `GET /yield/pool` (cache `POOL_CACHE_SEC`, default 30 s). `APY_MIN_WINDOW_SEC` stays 3600; use 300 only for testing.

**`scripts/deploy-vault.ts`** — repeatable factory deploy (`--dry-run`, `--name` ≤ 17 bytes), prints the `DEFINDEX_VAULT=` line, never edits `.env`.

**Treasury contract** (new wasm `95f96209e204fc88be76797b3dacde02accc743673af438cbc6844c843aaf3af`, uploaded in tx `39df6868e6715bf31e776473507da528bacb47deabd27815870a375ad1e5dbc0`, ledger 6358786, entry `treasury_wasm_v2_set_vault_upgrade` in `deployments.testnet.json`; now the default `TREASURY_WASM_HASH`)
- `set_vault(new_vault)`: owner only; same vault → `NothingToDo`; shares left in the old vault → `VaultNotEmpty` (#11); new vault must be a single-asset USDC vault (`get_assets`) → else `VaultMismatch` (#12); emits `VaultChanged{old,new}`; params, name, registry, owner unchanged; works while paused.
- `upgrade(wasm_hash)`: owner only, emits `Upgraded`, then `update_current_contract`. **Risk:** the owner has full control of the code (consistent with owning the money), and a wrong hash can brick the treasury. No timelock.
- Treasuries from the first registry wasm (`180c51ac…`) have neither function and cannot get them.

**Moving a shop** (spec 8.8.3, `vault-move.ts`)
- `GET/POST /treasury/vault-change` (wallet session only; backend returns UNSIGNED XDR, never holds the owner key). `set_vault` support is detected by simulating `set_vault(current vault)`: new code answers with its own contract error, the first wasm has no such function (cached, 5 min for "no").
- *New wasm*: `vault_withdraw_all` (if shares) → `set_vault(DEFINDEX_VAULT)`; same address.
- *First wasm* (migration, table `vault_migrations`, resumable): `exit` → `empty` (owner withdraws all USDC to their own wallet) → `release` (sponsor = registry admin frees the name, only when the old treasury is empty) → `create` (old shop retired, open invoices expired, new treasury with `treasurySalt(owner, generation)` on `DEFINDEX_VAULT`) → `fund` (owner sends the USDC from wallet to the new treasury) → `done`. Each call looks at the chain first, so a failure at any step is fixed by calling again; the Settings button then reads **Continue**.
- Keeper leaves a shop alone while its move is open (≤ 30 min after the last step), otherwise it would sweep the exited money straight back.
- Indexer: events `vault`/`upgraded` are stored; transfers from a vault the treasury has left are internal, not customer payments.
- UI: Settings → card *Vault* with steps and one button **Move to new vault** / **Continue**; shown only to the signed-in owner when the shop's vault ≠ `DEFINDEX_VAULT`. On `/register` the same card shows up if a migration is half done.

## 2. Test results

| Check | Result |
|---|---|
| `pnpm test` (vitest, 25 files) | **344 passed** (new: T-MV-01..08, T-INVEST-01..11, T-POOL-01..09, T-POOLAPI-01..02, T-MOVE-01..14) |
| `pnpm run typecheck`, `pnpm exec eslint apps packages scripts --max-warnings 0` | clean |
| `cargo test -p treasury -p registry --release` | treasury **41 passed** (35 old + T-C-26..31), registry **14 passed**; fmt + clippy `-D warnings` clean |
| Playwright `pnpm test:web` | **not run** (needs the full app + testnet; the new Settings card is covered by the backend tests and the real E2E below, not by a browser test) |

T-MOVE covers: which mode (none/set_vault/migrate/unknown), cache of the support check, set_vault flow, keeper hold and its expiry, migration happy path, empty old shop, **resume after a failure at release / deploy / fund**, never releasing the name while the old treasury holds money (late payment or a keeper sweep sends the move back), name held by another treasury, wallet short of USDC, the withdraw amount counted once, creating another shop during a move refused, second migration = next generation, indexer ignoring old-vault flows, HTTP auth/rate-limit/error mapping.

## 3. Real testnet evidence

Throwaway wallets only (sponsor-created, USDC from the Blend faucet). `OWNER_SECRET` and the owner's shops were not used or touched.

### 3.1 Invest + yield (`scripts/e2e-vault-invest.ts`, 22 min)
- Fresh vault `CDDXL5ZSGELCWXIU2TZ66N76ZIHQNFO3XIDV2OAJMD2BUV264RZPQVTP` (create tx `ee51de30f25be191f15d5c373879472b150fa1fc61e16090919dc11f93183536`), strategy `CALLOM5I…` (Blend TestnetV2).
- Three shops via the sponsor path on three different vaults (fresh / spike `CAPPFOQN…` / DeFindex team `CBMVK2JK…`); each `config().vault` = `merchants.vault_id`.
- Shop A: invoice 900 USDC paid (tx `a4930fae…2894`), sweep 400 (tx `8b2bcba0c80c34b75c55afa15203ea4442833ec6d5d459e2b347895fb1f7530d`), **keeper `rebalance Invest 400` tx `8d79ce64cbf02d053657b630efe728d1b8b82b980c621d51446b5c910f90165a`** → vault idle 0.0000001 / invested 400.0000147, `invested_amount > 0`.
- Shop B (spike vault, allocation already on): swept money is invested by the vault, keeper had nothing to do. Shop C (team vault): sweep ok (tx `dea5b8aa…7e76`), keeper not manager → no rebalance, no error rows, one log line.
- `GET /yield/pool` for A: in Blend 400.0000181, pool lender rate 11.65 %, utilisation 78.55 %.
- Share price of the fresh vault over 22.2 min: **1.0000003140 → 1.0000052265** (linear 11.64 % APY); spike vault 1.0010117139 → 1.0010166315. Shop A's own APY from its DB snapshots (29 snapshots, `APY_MIN_WINDOW_SEC=300`): **11.614 %** over 1419 s; `GET /yield`: put in 400, earned 0.0019905 USDC.

### 3.2 Move (`scripts/e2e-vault-move.ts`, final run 02:10–02:13 UTC; ALL CHECKS PASSED; two earlier identical runs also passed)
Fresh vault `CAAVC4QNQXULN2DFLW2URPII3VGUBYD6RZ4CPOEVAQKISX6ZKAMZWEZM` (tx `b446fe1d0fb3875c20eb5c5bac69404f581d7675e42df66f28c6ea9259cb8ff2`).

**Shop S — new wasm deliberately on the OLD vault** (treasury `CCZ3XWII2LLHYIWGJXHK3GB4IAA4XTC4GK5TAMSGIRWATG3JMMCAKWD6`, deploy tx `b1b67486…eee9`): invoice 400 paid (tx `15f5d8d2…1def`), swept 300 into the old vault. `POST /treasury/vault-change`: `vault_withdraw_all` tx `1fe5468e8a6c56d5fe887e9941a7b63b4d39df5d5ce41e6aa170234bf023f7fd`, `set_vault` tx `68ec2e2570431c57304778bdac5e9f425b47c0b337bf8d015467b90191dac29d` → `config().vault` = spike vault, same treasury address. **Next sweep entered the new vault: 300 USDC, tx `585c8241676c62def81f965cdd0c66d83f2eea402bcc599316a984f85b581fe7`** (correction 2026-12-22: the log line and an earlier version of this text gave `5f18c56d…`, but that tx is the FIRST sweep into the old vault, ledger 6359088; the swept event of `585c8241…`, ledger 6359095, is the one after `set_vault`, and its events touch the new vault), old vault holds 0 shares of it, no customer-payment row for the money that came back, indexer stored the `vault` event. `upgrade(95f96209…)` (same hash) tx `011f4ec0d68b3a4c6a8345921729c3eaa113411e4768f0bd0286cb42eb9fe0cb`: owner and 300.0000051 USDC in the vault unchanged, `upgraded` event stored.

**Shop M — first wasm on the OLD vault** (treasury `CBSJJKPSDEI2JWMGZVB6NKZXHT5YZF2ABOPR2CKXBGCVWK24INAXLEAC`, deploy tx `13031e6b…601f`; money 100 cash + 199.9999999 in vault; one open 50 USDC invoice). Migration #2 to the fresh vault, 3 owner signatures: `vault_withdraw_all` tx `3065cdfc4cefdf1e9eac19ae96557176036b009e12ef311a359f8b81d05860f5`, `withdraw` all 299.9999999 to the wallet tx `245e7341bbf1c95226c84310840a8adcedf060445a8195334b61df5d552cb0e6`, **`registry.release` tx `7fc0dee847658d10d731f59e9e062f9b1577caff9a5a5903eba54685532f3af4`**, **new treasury `CCEPMY2L2W4QLXXVGKXX7QRDKUH5XX7B4AVLTG3XRA7JZ5STG326DJCW` deploy tx `13c2bf0633cbb6b91e11f481860b0fd1494c9e7507c91ac589b53ce66a078631`**, `fund` transfer wallet → new treasury tx `ded143777f3ce9cbdd16a00ec059f6c91b55d8cbee87104bb0175f91eb53d9b6`. Checks: old treasury empty; registry maps the name to the new treasury; old shop retired, new shop active with `vault_id` = fresh vault and `config().vault` = fresh vault; open invoice now `expired` (row kept); new treasury holds 299.9999999 (old total 299.9999999), wallet back to 0. **Keeper then swept 199.9999999 into the fresh vault (tx `d2e1931fbc56897b7d38c0aaa603840221049283b222d13f14824d90db4bdb7c`) and invested it: `rebalance Invest` tx `3e39e3b447c2c798d51d92a5d29f5c125896866a5edc62492c2922b3c7c53c60`**; vault idle 0 / invested 199.9999998; DB snapshot vault_value 199.9998998.

Sponsor after all runs: 9822.9 XLM; keeper 9986.5 XLM.

## 4. Not proven / limits
- Browser flow of the new Settings card with a real wallet (Freighter etc.) is **not tested**; the E2E signs the same unsigned XDR with a test key. T-WEB-05 stays untested as before.
- Resume-after-failure is proven in unit tests with a fake chain; on testnet the migration was run straight through (no deliberate crash).
- Late payments to an old shop's W-address after migration go to the old treasury and are **not tracked** (retired shops are not indexed); the owner can still withdraw them with the old contract. Open invoices are expired, not cancelled with a notification.
- The owner's funding transfer into the new treasury shows up as one "unmatched" incoming payment (true, but unlabeled).
- A deposit that lands between "withdraw asked" and "withdraw signed" is not counted into `amount`: it stays in the old treasury or the wallet (never lost, just not moved by the migration); the move then asks for another withdraw.
- Yield numbers are testnet Blend rates; the 11–12 % APY will move with pool utilisation.
- The first-wasm treasuries of the owner (`CBZDCXBX…`, `CCY3W4BT…`, Brew & Co.) were **not** migrated or modified. They can use the button themselves.

## 5. Manual steps for the owner

**Switch new shops to the new vault**
1. In `.env`: `DEFINDEX_VAULT=CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN` (the spike vault, keeper = manager; same value as `DEFINDEX_VAULT_NEW`) or a vault from `pnpm tsx scripts/deploy-vault.ts`.
2. Stop `pnpm dev:all` (Ctrl+C), start it again. The DB migrates itself (v2/v3 → v4), the web needs no change.
3. Register a new shop: it now deploys from the new wasm on the new vault; after a sweep the Yield panel shows *In Blend*. For a quick APY set `APY_MIN_WINDOW_SEC=300` (default 3600).

**Move an existing shop** (Settings → Vault → *Move to new vault*): needs `SPONSOR_SECRET` + `REGISTRY_ID` for first-wasm shops (the backend must have them; `set_vault` shops only need the wallet). Sign each wallet prompt (2 for `set_vault` shops, up to 3 + the backend steps for migrations). If you close the page, come back and press *Continue*. Try it on a test shop first, not on the real one.

**Old shops**: stay on the old vault until moved; nothing changes for them if you do nothing.

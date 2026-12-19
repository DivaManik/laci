# Feature test run — 2026-12-19 (ALL PASS)

Script: `scripts/feature-test.ts` · own treasury `CCJDID75EPZVGKNAWX4UMVU5UVWMSZ6XVMNKJYXANASJF3RDKMGZWSOY` · own DB `data/feature-test.db` · backend port 8790 · real testnet. 🧪 payer = demo payer script (not a wallet).

| ID | Check | Result | Detail |
|---|---|---|---|
| S-01 | all 10 private endpoints reject a missing API key with 401 | PASS | all 401 |
| S-02 | wrong and empty API key -> 401 on all private endpoints | PASS | all 401 |
| S-03 | public endpoints stay public (/health 200, /config 200, /pay/<unknown> 404, not 401) | PASS | 200/200/404 |
| S-04 | demo-pay endpoint is disabled by default (DEMO_PAY_ENABLED=0 -> 404) | PASS |  |
| S-13 | login-gate endpoint /auth/check: 200 with the right key, 401 with none / wrong key | PASS | 200/401/401 |
| S-05 | no secret in API responses/headers (exact env secret values: 0 hits; S… secret-key pattern: 0 hits) across 10 responses | PASS | values=0, pattern=0, responses=10 |
| S-06 | /tx/submit with garbage -> error, nothing sent (non-2xx) | PASS | status 502 |
| C-01 | SWEEP: keeper moved the excess (1200 -> op 500, vault ≈ 700) | PASS | op=500.0000000 vault=699.9999999 |
| S-11 | withdraw of more than the treasury holds -> clean 4xx error (not a 500 stack/HostError) | PASS | status 422 {"error":"simulation_failed","detail":"HostError: Error(Contract, #5)"} |
| S-12 | refund of an unknown / not-overpaid invoice -> 409 no_refund_proposed (no XDR built) | PASS | status 409 |
| S-07 | /tx/submit with an UNSIGNED owner XDR is rejected by the network (backend only forwards; it signs nothing) | PASS | status 502 {"error":"submit_failed","detail":"send error: \"AAAAAAAAPb3////6AAAAAA==\""} |
| S-08 | /tx/submit with an owner XDR signed by the WRONG key (payer) is rejected | PASS | status 502 |
| S-09 | balances unchanged after the rejected submissions | PASS | total 1199.9999999 -> 1199.9999999 |
| S-10 | unsigned XDR from the backend has 0 signatures and the owner as source (backend never signs) | PASS |  |
| C-02 | WITHDRAW (owner) then REFILL (keeper pulls from the vault, op back to ≈ 500) | PASS | op=500.0000000 vault=299.9999998 |
| C-03 | REFUND (owner): payer got exactly +30, invoice -> paid | PASS | Δ=30.0000000 |
| C-04 | SET_PARAMS (owner): config() now Konservatif 1000/500/1500 | PASS | target=1000.0000000 refill<500.0000000 sweep>1500.0000000 |
| C-05 | SET_PARAMS validation: refill_below > target is rejected by the contract even for the owner | PASS | HostError: Error(Contract, #2) |
| C-06 | SET_PAUSED(true): config().paused | PASS |  |
| C-06 | KEEPER IDLE WHILE PAUSED: ≥ 4 ticks, no sweep although op is above the sweep limit | PASS | op=1600.0000000 (was 600.0000000 before the 1000 payment; sweep limit 750), sweeps 1->1 |
| C-06 | keeper log during pause shows no action decision | PASS | skipped (Aksi dilewati oleh kontrak: autopilot dijeda.) / skipped (Aksi dilewati oleh kontrak: autopilot dijeda.) / skipped (Aksi dilewati oleh kontrak: autopilot dijeda.) |
| C-07 | contract refuses a (permissionless) sweep while paused (Error Paused) | PASS | HostError: Error(Contract, #3) |
| C-08 | WITHDRAW is not blocked by pause (owner can always take money out) | PASS | tx above succeeded |
| C-10 | NON-OWNER REJECTED on withdraw / refund / set_params / set_paused / vault_withdraw_all (rejected: simulation error or on-chain tx FAILED for missing owner auth), state unchanged | PASS | withdraw (payer): REJECTED tx FAILED 89d98309ca1477100f8b2fcd0e823b56d49bf07067b3e63228f25bfe18d5 // withdraw (supplier): REJECTED tx FAILED 919e41bf33ca3925ba05c56e87b2c74e6b11caa7736ac9ae764232da9700 // refund (payer): REJECTED tx FAILED 1f9b4c0f243ae216d4756901b007b9d7a4cbed3f2fc0d2f5aa19b4f53bc9 // set_params (payer): REJECTED tx FAILED 9a8d2b238e63832d33b814cef4b5a9a13458e27be9a606046198a65c7e24 // set_paused(false) (payer): REJECTED tx FAILED 7b82e8d2f095bac087320efaae80ac2358221e5e3b1701ccb9a76180c81b // vault_withdraw_all (payer): REJECTED tx FAILED af34b97aeed1bc01b91f179401d50776d88c1b520cd929841bfc90d95f40 |
| C-09 | VAULT_WITHDRAW_ALL (owner): vault emptied into op; total conserved (±0.1%) | PASS | vault 299.9999998 -> 0.0000000, op 1590.0000000 -> 1889.9999998, total 1889.9999998 -> 1889.9999998 |
| C-09 | second vault_withdraw_all with nothing in the vault is rejected (NothingToDo) | PASS | HostError: Error(Contract, #4) |
| C-06 | UNPAUSE: keeper resumes and sweeps the excess | PASS | 12 s after unpause |
| R-01 | backend killed (health no longer answers) | PASS |  |
| R-01 | INDEXER RECOVERY: payment made while the backend was down is picked up after restart (B -> paid), A not double-counted | PASS | B payment ledger 6327402 > last indexed ledger at kill 6327400 (so it can only have been indexed after the restart); B paid 0.0 s after restart; A payments=1, B payments=1 |
| R-02 | health after recovery: lag small, rpc ok | PASS | {"rpc_ok":true,"last_indexed_ledger":6327406,"lag_ledgers":0,"keeper_state":"ok","last_keeper_run":{"ts":1797660645,"decision":"sweep","ok":true}} |
| C-11 | CONSERVATION: op + vault ≈ total in − total out (±0.1%) | PASS | op 630.0000000 + vault 1389.9999997 = 2019.9999997; in 2460.0000000 − out 440.0000000 |

| ID | Transaction |
|---|---|
| 0 | deploy test treasury CCJDID75EPZVGKNAWX4UMVU5UVWMSZ6XVMNKJYXANASJF3RDKMGZWSOY (Seimbang W=500) — [59b89fc7ce4e4557c3b7435306cfbc2379e08814e942911f3b72848e93f7782e](https://stellar.expert/explorer/testnet/tx/59b89fc7ce4e4557c3b7435306cfbc2379e08814e942911f3b72848e93f7782e) |
| C-01 | pay invoice 1200 (🧪 demo payer) — [f2029573ea9ae605b4b0ed4f31d10d79356b0dc6a57be807394b78d219a08bb7](https://stellar.expert/explorer/testnet/tx/f2029573ea9ae605b4b0ed4f31d10d79356b0dc6a57be807394b78d219a08bb7) |
| C-01 | keeper sweep (autonomous) — [16caffb70604536ab60d20c69f4357065b7bbd4d02595b8bb7c9b66664b56d23](https://stellar.expert/explorer/testnet/tx/16caffb70604536ab60d20c69f4357065b7bbd4d02595b8bb7c9b66664b56d23) |
| C-02 | owner withdraw 400 to supplier (owner-signed unsigned XDR) — [a6adc81d715fabb62d89c3cd6c23645ead815fd266934ccbc3fb0e459eb23ef7](https://stellar.expert/explorer/testnet/tx/a6adc81d715fabb62d89c3cd6c23645ead815fd266934ccbc3fb0e459eb23ef7) |
| C-02 | keeper refill (autonomous) — [c22ec9eae85e990541cff5406cc5cce42bfb4942618479e16b36ce42837ec41e](https://stellar.expert/explorer/testnet/tx/c22ec9eae85e990541cff5406cc5cce42bfb4942618479e16b36ce42837ec41e) |
| C-03 | pay 130 on invoice 100 (over-payment) — [e4f05abb78b8cbbc88c496494fd266a38daf11835cf902c72852abb4cc12447e](https://stellar.expert/explorer/testnet/tx/e4f05abb78b8cbbc88c496494fd266a38daf11835cf902c72852abb4cc12447e) |
| C-03 | owner refund 30 (owner-signed unsigned XDR) — [dabe548eda1d9f94814f99ef6c6d3b0057e02ebd8c50c88aa32f4a6b9a24b718](https://stellar.expert/explorer/testnet/tx/dabe548eda1d9f94814f99ef6c6d3b0057e02ebd8c50c88aa32f4a6b9a24b718) |
| C-04 | owner set_params conservative — [702e44034cdb122687105ea6f0d2d7524ce1dd94bac156f5979c4e55719b48bb](https://stellar.expert/explorer/testnet/tx/702e44034cdb122687105ea6f0d2d7524ce1dd94bac156f5979c4e55719b48bb) |
| C-04 | owner set_params back to balanced — [1682663fb33c53ab2ab11f7565dc5ddd7f88aa3eb4d2d122f8b669188a183457](https://stellar.expert/explorer/testnet/tx/1682663fb33c53ab2ab11f7565dc5ddd7f88aa3eb4d2d122f8b669188a183457) |
| C-06 | owner set_paused(true) — [873ae629595dcedb0a04157400c1585a3b550e6e6c3235b6b346ed86655de7e8](https://stellar.expert/explorer/testnet/tx/873ae629595dcedb0a04157400c1585a3b550e6e6c3235b6b346ed86655de7e8) |
| C-06 | pay 1000 while paused (op would exceed the sweep limit) — [328ca5f5c7e40c264a921f2e0c44bf45f1e689ca8160cb75fd67edb6f60330f5](https://stellar.expert/explorer/testnet/tx/328ca5f5c7e40c264a921f2e0c44bf45f1e689ca8160cb75fd67edb6f60330f5) |
| C-08 | owner withdraw 10 WHILE PAUSED — [3ea7d561878172dd9eee64adaea524ea0912adc1d35aba7100b24d084cb8df69](https://stellar.expert/explorer/testnet/tx/3ea7d561878172dd9eee64adaea524ea0912adc1d35aba7100b24d084cb8df69) |
| C-09 | owner vault_withdraw_all (still paused) — [986cdde6e4e2d02e8ad22ab822db55235fae92e3bcf8cf6ee215deb0157f69ba](https://stellar.expert/explorer/testnet/tx/986cdde6e4e2d02e8ad22ab822db55235fae92e3bcf8cf6ee215deb0157f69ba) |
| C-06 | owner set_paused(false) — [4f3bd1f9975d056a24e99f494fb5ce3412da30672b163daff8858f937f70a000](https://stellar.expert/explorer/testnet/tx/4f3bd1f9975d056a24e99f494fb5ce3412da30672b163daff8858f937f70a000) |
| C-06 | keeper sweep after unpause (autonomous) — [45317ecb5e4b8de2858eb6281e90fe4a54a4aa4f7f2873f6bf9ba253bb26226c](https://stellar.expert/explorer/testnet/tx/45317ecb5e4b8de2858eb6281e90fe4a54a4aa4f7f2873f6bf9ba253bb26226c) |
| R-01 | pay A=60 while backend is up — [723e1d402dbc9810da38b613841df125f2dc6982dadf60e717130117cbdd4c4b](https://stellar.expert/explorer/testnet/tx/723e1d402dbc9810da38b613841df125f2dc6982dadf60e717130117cbdd4c4b) |
| R-01 | pay B=70 while the backend is DOWN — [e4e0888bae11d1ed38b33e34fc8802bc3307fd4c0b1722b0daa199c7fbb33a9c](https://stellar.expert/explorer/testnet/tx/e4e0888bae11d1ed38b33e34fc8802bc3307fd4c0b1722b0daa199c7fbb33a9c) |

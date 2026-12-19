# Feature test run — 2026-12-19 (ALL PASS)

Script: `scripts/feature-test.ts` · own treasury `CDCXTF2EJJ44AECUGPH72FMF6MDYVU3VYONSNHUECFVS35A5PI4LWTUG` · own DB `data/feature-test.db` · backend port 8790 · real testnet. 🧪 payer = demo payer script (not a wallet).

| ID | Check | Result | Detail |
|---|---|---|---|
| S-01 | all 10 private endpoints reject a missing API key with 401 | PASS | all 401 |
| S-02 | wrong and empty API key -> 401 on all private endpoints | PASS | all 401 |
| S-03 | public endpoints stay public (/health 200, /config 200, /pay/<unknown> 404, not 401) | PASS | 200/200/404 |
| S-04 | demo-pay endpoint is disabled by default (DEMO_PAY_ENABLED=0 -> 404) | PASS |  |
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
| C-10 | NON-OWNER REJECTED on withdraw / refund / set_params / set_paused / vault_withdraw_all (rejected: simulation error or on-chain tx FAILED for missing owner auth), state unchanged | PASS | withdraw (payer): REJECTED tx FAILED 0dd003ebf3648358c05b70f64c914b0fac6e57dc55fd47780c66e70d7caf // withdraw (supplier): REJECTED tx FAILED e6f1a257aee45dca89a754b76a053c20fa0035810ed0e15089d553ade9ca // refund (payer): REJECTED tx FAILED d6bf35264bb23727439f3975c6f6a6560d24f49bb637ac27f36bc6900280 // set_params (payer): REJECTED tx FAILED f1cdba42717b25c0a985c1754809688dd51ab341c385d8808a9d7857e703 // set_paused(false) (payer): REJECTED tx FAILED 7175395cd179db2426cdea0d51bd5790baa42477e5ff2d44d463ba139014 // vault_withdraw_all (payer): REJECTED tx FAILED 388dfd5858eaf94dfe76a738c19aca3822356093f18da64bd863de130cd9 |
| C-09 | VAULT_WITHDRAW_ALL (owner): vault emptied into op; total conserved (±0.1%) | PASS | vault 299.9999998 -> 0.0000000, op 1590.0000000 -> 1889.9999998, total 1889.9999998 -> 1889.9999998 |
| C-09 | second vault_withdraw_all with nothing in the vault is rejected (NothingToDo) | PASS | HostError: Error(Contract, #4) |
| C-06 | UNPAUSE: keeper resumes and sweeps the excess | PASS | 10 s after unpause |
| R-01 | backend killed (health no longer answers) | PASS |  |
| R-01 | INDEXER RECOVERY: payment made while the backend was down is picked up after restart (B -> paid), A not double-counted | PASS | B payment ledger 6325351 > last indexed ledger at kill 6325349 (so it can only have been indexed after the restart); B paid 0.0 s after restart; A payments=1, B payments=1 |
| R-02 | health after recovery: lag small, rpc ok | PASS | {"rpc_ok":true,"last_indexed_ledger":6325355,"lag_ledgers":0,"keeper_state":"ok","last_keeper_run":{"ts":1797650396,"decision":"sweep","ok":true}} |
| C-11 | CONSERVATION: op + vault ≈ total in − total out (±0.1%) | PASS | op 630.0000000 + vault 1389.9999997 = 2019.9999997; in 2460.0000000 − out 440.0000000 |

| ID | Transaction |
|---|---|
| 0 | deploy test treasury CDCXTF2EJJ44AECUGPH72FMF6MDYVU3VYONSNHUECFVS35A5PI4LWTUG (Seimbang W=500) — [4f21f01afef78d7b6bb16216f381ada8853b60bfd505e4a0905f3b91bfe55a5f](https://stellar.expert/explorer/testnet/tx/4f21f01afef78d7b6bb16216f381ada8853b60bfd505e4a0905f3b91bfe55a5f) |
| C-01 | pay invoice 1200 (🧪 demo payer) — [893d471b2233ea52ed521cf233dc8fe29d41b149864f95b4a7d4564699119677](https://stellar.expert/explorer/testnet/tx/893d471b2233ea52ed521cf233dc8fe29d41b149864f95b4a7d4564699119677) |
| C-01 | keeper sweep (autonomous) — [de3b8d0885550792b97bf460c8f529ddd3070db4ee55fe81dfe2d8830c45932f](https://stellar.expert/explorer/testnet/tx/de3b8d0885550792b97bf460c8f529ddd3070db4ee55fe81dfe2d8830c45932f) |
| C-02 | owner withdraw 400 to supplier (owner-signed unsigned XDR) — [08a8bb35109032e6039ef6dc9cfed56a83eb237056e81aaa424fd64b922d4d57](https://stellar.expert/explorer/testnet/tx/08a8bb35109032e6039ef6dc9cfed56a83eb237056e81aaa424fd64b922d4d57) |
| C-02 | keeper refill (autonomous) — [61acfd224c9ea39204e5c379f7f9a30d7ed6fc4e95afdd83012c7944880237e8](https://stellar.expert/explorer/testnet/tx/61acfd224c9ea39204e5c379f7f9a30d7ed6fc4e95afdd83012c7944880237e8) |
| C-03 | pay 130 on invoice 100 (over-payment) — [ca27c9d455161ec5c4b2af07442985bfead65a2f2847907d73801cf683354419](https://stellar.expert/explorer/testnet/tx/ca27c9d455161ec5c4b2af07442985bfead65a2f2847907d73801cf683354419) |
| C-03 | owner refund 30 (owner-signed unsigned XDR) — [af0fbc2e7c13ec29047d20f8b964557ffce4cd53089d1106a0e0cba924789f84](https://stellar.expert/explorer/testnet/tx/af0fbc2e7c13ec29047d20f8b964557ffce4cd53089d1106a0e0cba924789f84) |
| C-04 | owner set_params conservative — [5021ff15d2d866158a3a0de04d797dacd1e157c90ebbd7c16db40c1744918a69](https://stellar.expert/explorer/testnet/tx/5021ff15d2d866158a3a0de04d797dacd1e157c90ebbd7c16db40c1744918a69) |
| C-04 | owner set_params back to balanced — [b3f9bfa8f564028a42f0c9458f9f5e6176782dcc645dcb28ad90e4b6a21979ab](https://stellar.expert/explorer/testnet/tx/b3f9bfa8f564028a42f0c9458f9f5e6176782dcc645dcb28ad90e4b6a21979ab) |
| C-06 | owner set_paused(true) — [2020233932e33436cdb9fd3edbddd88c67be7322a63eac7761c9051b4e715b92](https://stellar.expert/explorer/testnet/tx/2020233932e33436cdb9fd3edbddd88c67be7322a63eac7761c9051b4e715b92) |
| C-06 | pay 1000 while paused (op would exceed the sweep limit) — [3acbfe2581d2a9de3c27fcb7b35bbeea06928e9573255c826d6394b0882e1e6b](https://stellar.expert/explorer/testnet/tx/3acbfe2581d2a9de3c27fcb7b35bbeea06928e9573255c826d6394b0882e1e6b) |
| C-08 | owner withdraw 10 WHILE PAUSED — [62cd6060009c49f9b273d7f478147b1183df7791010fd988840885a52f9e3ee3](https://stellar.expert/explorer/testnet/tx/62cd6060009c49f9b273d7f478147b1183df7791010fd988840885a52f9e3ee3) |
| C-09 | owner vault_withdraw_all (still paused) — [c85d2f01babdca87968f691d2fa51651b49299c2cf788d7b76ea63c867da5537](https://stellar.expert/explorer/testnet/tx/c85d2f01babdca87968f691d2fa51651b49299c2cf788d7b76ea63c867da5537) |
| C-06 | owner set_paused(false) — [69cfd748a24b54039becd4fc387e5fe39ec27bfab4ca9752356c33320def567d](https://stellar.expert/explorer/testnet/tx/69cfd748a24b54039becd4fc387e5fe39ec27bfab4ca9752356c33320def567d) |
| C-06 | keeper sweep after unpause (autonomous) — [041eac9af4b4b5b8fc1e07eb9e9eecba120a300f57f3824455dda0a28cb3f23e](https://stellar.expert/explorer/testnet/tx/041eac9af4b4b5b8fc1e07eb9e9eecba120a300f57f3824455dda0a28cb3f23e) |
| R-01 | pay A=60 while backend is up — [7ea812e2716bae872630c1ca415aeef0e0e93cbaa95da7daf661ff6cd327af2c](https://stellar.expert/explorer/testnet/tx/7ea812e2716bae872630c1ca415aeef0e0e93cbaa95da7daf661ff6cd327af2c) |
| R-01 | pay B=70 while the backend is DOWN — [1b67a232f7ee6b84959584462c27523bffe39017ac68446a6364101b5c83daed](https://stellar.expert/explorer/testnet/tx/1b67a232f7ee6b84959584462c27523bffe39017ac68446a6364101b5c83daed) |

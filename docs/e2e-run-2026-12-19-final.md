# E2E Kopi Nusantara — 2026-12-19 (testnet, real transactions)

Script: `scripts/e2e-kopi-nusantara.ts` (spec 12.1). Each run deploys a fresh treasury and starts from an EMPTY database.

> 🧪 Payments come from the **demo payer script** (a plain Stellar key, not a wallet): wallet signing of W-address transfers was tested separately by the owner (G5 passed with Freighter on 2026-12-19, see docs/gates.md), not by this script. Refund, withdraw and set_params are signed by the owner key inside the script from the backend's unsigned XDR (each XDR is decoded and asserted first: source = owner, unsigned, one call on the treasury); no browser wallet is involved. No other mocks: the DeFindex vault, USDC SAC and treasury contract are the real testnet ones.

Timing notes: "paid ≤ 15 s" is measured from when the script's own tx-confirmation polling returned (so 0.0 s = the indexer had already ingested it by then); the sweep time is measured from the invoice being paid. Run 1 of the earlier pre-fix attempt is kept in docs/e2e-prefix-attempt-2026-12-18.md.

## Run 1 — PASS (4.4 min)

- treasury: `CA4MUHJGBOR3JI5Q4MU3YCG7MNY5IMHJAWGOLDKV5SULTLACYQ662HLW` (deploy tx [e2fbc707905e3c49f570a52fa920fc49ce18aef70a135269890c35092082d7de](https://stellar.expert/explorer/testnet/tx/e2fbc707905e3c49f570a52fa920fc49ce18aef70a135269890c35092082d7de), start ledger 6327413)
- DB: `data/e2e-run1-1797660731245.db` (new, empty at start); backend :8788, keeper every 5 s, indexer poll 2 s


| Step | Check | Result | Detail |
|---|---|---|---|
| 0 | empty DB + fresh treasury, Seimbang params 500/250/750 | PASS | params target=500.0000000 refill<250.0000000 sweep>750.0000000, balances 0, invoices 0 |
| 1 | invoice id starts at 1001 | PASS | id=1001 |
| 1 | 1001 paid ≤ 15 s after payment confirmed (DoD) | PASS | 0.0 s |
| 1 | op = 300 | PASS | op=300.0000000 vault=0.0000000 |
| 1 | keeper None: no sweep/refill, op unchanged | PASS | op=300.0000000, treasury actions=0 |
| 2 | keeper swept expected amount (1000.0000000) within 90 s (≤ 2 ticks + confirmation) | PASS | swept=1000.0000000 after 4.5 s; reason: Saldo operasional 1500.00 USDC > batas sweep 750.00. Menyimpan 1000.00 USDC ke vault agar saldo kembali ke target 500.00. |
| 2 | op = 500 after sweep | PASS | op=500.0000000 |
| 2 | vault_value ≈ 1000 (±0.1%) | PASS | vault_value=999.9999999 (swept 1000.0000000) |
| 3 | 1003 partial after 600 | PASS | status=partial |
| 3 | 1003 paid after +200 | PASS | status=paid |
| 4 | ids 1004 and 1005 | PASS | ids=1004,1005 |
| 4 | 1004 overpaid + refund of 50 proposed | PASS | refund={"id":1,"invoice_id":1004,"to_addr":"GBKJPRX4DUU3TGXFJJSRRGRJCS6VFGBRZQXIMHLUZN6EB6AYDYW6TRXW","amount":"500000000","status":"proposed","tx_hash":null} |
| 4 | unsigned XDR for refund: source = owner, 0 signatures, 1 call on treasury | PASS | fn=refund |
| 4 | payer received exactly +50 | PASS | Δ=50.0000000 |
| 4 | refund event (invoice_id 1004) in activity; 1004 now paid | PASS | data={"amount":"500000000","pulled_from_vault":"0","to":"GBKJPRX4DUU3TGXFJJSRRGRJCS6VFGBRZQXIMHLUZN6EB6AYDYW6TRXW","invoice_id":"1004"} |
| 5 | 1005 unpaid, due passed -> expired | PASS | expired 125 s after step 4 finished (created at 2-min due) |
| 6 | unsigned XDR for withdraw: source = owner, 0 signatures, 1 call on treasury, args as expected | PASS | fn=withdraw |
| 6 | supplier received exactly +1700 | PASS | Δ=1700.0000000 |
| 6 | withdraw event pulled_from_vault > 0 (op was 500.0000000 → expected pull ≈ 1200.0000000) | PASS | pulled_from_vault=1200.0000001 |
| 7 | refill happened because op < 250.0000000 (op right after withdraw ≈ 0.0000001); op back ≈ target | PASS | op=500.0000000 expected≈500.0000000 vault=499.9999998; reason: Saldo operasional 0.00 USDC < batas refill 250.00. Menarik 499.99 USDC dari vault (nilai vault 999.99). |
| 8 | 'Tidak dikenal' list = exactly this one tx (vault->treasury pulls from refill/withdraw are NOT listed; T-IDX-09) | PASS | unmatched count=1, from=GBKJPRX4 |
| 8 | payment without muxed id -> unmatched (shown in dashboard 'Tidak dikenal') | PASS | amount=10.0000000 match_status=unmatched |
| 9 | derived tables wiped (payments/actions/cursors = 0) | PASS | {"p":0,"a":0,"c":0} |
| 9 | after re-index: statuses 1001–1005, payments, treasury actions, unmatched identical | PASS | identical after 0 s; statuses 1001:paid 1002:paid 1003:paid 1004:paid 1005:expired; 6 payments, 6 treasury events, 1 unmatched |
| 9 | balances identical (op, vault_value) | PASS | op 510.0000000→510.0000000, vault 499.9999998→499.9999998 |
| 10 | op + vault_value ≈ total in − total out (±0.1%) | PASS | op 510.0000000 + vault 499.9999998 = 1009.9999998; in 2760.0000000 − out 1750.0000000 = 1010.0000000 |
| 11 | unsigned XDR for set_params: source = owner, 0 signatures, 1 call on treasury | PASS | fn=set_params |
| 11 | on-chain params now Konservatif 1000/500/1500 | PASS | target=1000.0000000 refill<500.0000000 sweep>1500.0000000 min_action=10.0000000 |

| Step | Transaction |
|---|---|
| 0 | deploy treasury (preset Seimbang W=500) — [e2fbc707905e3c49f570a52fa920fc49ce18aef70a135269890c35092082d7de](https://stellar.expert/explorer/testnet/tx/e2fbc707905e3c49f570a52fa920fc49ce18aef70a135269890c35092082d7de) |
| 1 | pay invoice 1001 to W-address (🧪 demo payer script, 300.0000000 USDC) — [754bba2a84e3647e2fb1d2db2ec8ee1628a18c1020acdb58630d9ede79c2c9d0](https://stellar.expert/explorer/testnet/tx/754bba2a84e3647e2fb1d2db2ec8ee1628a18c1020acdb58630d9ede79c2c9d0) |
| 2 | pay invoice 1002 to W-address (🧪 demo payer script, 1200.0000000 USDC) — [45e44f1c2fcf3a7d34fb444b51b4496a82ab87d60ca6baf44f479252757879c5](https://stellar.expert/explorer/testnet/tx/45e44f1c2fcf3a7d34fb444b51b4496a82ab87d60ca6baf44f479252757879c5) |
| 2 | keeper sweep (autonomous, no click) — [3269c3ba867091f7214737b4703d139d7d72df996b9a2b939fac0b47eade3eb4](https://stellar.expert/explorer/testnet/tx/3269c3ba867091f7214737b4703d139d7d72df996b9a2b939fac0b47eade3eb4) |
| 3 | pay invoice 1003 part 1 to W-address (🧪 demo payer script, 600.0000000 USDC) — [f186757321be3b0cbdf2e5a2dade9bb6089a5bda1197e67ddb51b65b5669b87d](https://stellar.expert/explorer/testnet/tx/f186757321be3b0cbdf2e5a2dade9bb6089a5bda1197e67ddb51b65b5669b87d) |
| 3 | pay invoice 1003 part 2 to W-address (🧪 demo payer script, 200.0000000 USDC) — [7d583b252bec36f58f52f0580fd23524459eea86be66922bbe085e3e871a6162](https://stellar.expert/explorer/testnet/tx/7d583b252bec36f58f52f0580fd23524459eea86be66922bbe085e3e871a6162) |
| 4 | pay invoice 1004 450 (overpay) to W-address (🧪 demo payer script, 450.0000000 USDC) — [e442ef8c6f44749d8bfc3c03c1f9bc14604442d16dbd8408113315a64b241d2c](https://stellar.expert/explorer/testnet/tx/e442ef8c6f44749d8bfc3c03c1f9bc14604442d16dbd8408113315a64b241d2c) |
| 4 | refund 50 for invoice 1004 (owner key signed unsigned xdr from backend) — [e89617a0114bbb5f665fd45ab271e1addc60eb8ccdb172df32a964c358da6e57](https://stellar.expert/explorer/testnet/tx/e89617a0114bbb5f665fd45ab271e1addc60eb8ccdb172df32a964c358da6e57) |
| 6 | owner withdraw 1700 to supplier (owner key signed unsigned xdr from backend) — [664b56dbb8587d0b8e85f644ce14648d32d25f49c2005d4bcd4acd5af5e5caad](https://stellar.expert/explorer/testnet/tx/664b56dbb8587d0b8e85f644ce14648d32d25f49c2005d4bcd4acd5af5e5caad) |
| 7 | keeper refill (autonomous) — [1d84b71806d9c10ed51573d29294e7d570ffbb758097c46b704742d51136dddb](https://stellar.expert/explorer/testnet/tx/1d84b71806d9c10ed51573d29294e7d570ffbb758097c46b704742d51136dddb) |
| 8 | plain 10 USDC to treasury C-address (no muxed id) (🧪 demo payer script, 10.0000000 USDC) — [28b34efc0a8f245bf0106dce69652b4ced4894b4a68461ed651e6107791cf99d](https://stellar.expert/explorer/testnet/tx/28b34efc0a8f245bf0106dce69652b4ced4894b4a68461ed651e6107791cf99d) |
| 11 | owner set_params conservative (W=500 -> 1000/500/1500) (owner key signed unsigned xdr from backend) — [5d75cef6a7249f53cb207ac4b62b976f591474731d5745d1875eea7cf50d368e](https://stellar.expert/explorer/testnet/tx/5d75cef6a7249f53cb207ac4b62b976f591474731d5745d1875eea7cf50d368e) |

## Run 2 — PASS (4.3 min)

- treasury: `CCO5PICKJOTCKL4HRP5TEGT3RBRVW2NIWOI67WWEXTU5KPPFATJRMHZZ` (deploy tx [a6be8ea79be4ae7732946210e134283725707ad2392b64855b3979450a71aae2](https://stellar.expert/explorer/testnet/tx/a6be8ea79be4ae7732946210e134283725707ad2392b64855b3979450a71aae2), start ledger 6327466)
- DB: `data/e2e-run2-1797660996576.db` (new, empty at start); backend :8788, keeper every 5 s, indexer poll 2 s


| Step | Check | Result | Detail |
|---|---|---|---|
| 0 | empty DB + fresh treasury, Seimbang params 500/250/750 | PASS | params target=500.0000000 refill<250.0000000 sweep>750.0000000, balances 0, invoices 0 |
| 1 | invoice id starts at 1001 | PASS | id=1001 |
| 1 | 1001 paid ≤ 15 s after payment confirmed (DoD) | PASS | 0.0 s |
| 1 | op = 300 | PASS | op=300.0000000 vault=0.0000000 |
| 1 | keeper None: no sweep/refill, op unchanged | PASS | op=300.0000000, treasury actions=0 |
| 2 | keeper swept expected amount (1000.0000000) within 90 s (≤ 2 ticks + confirmation) | PASS | swept=1000.0000000 after 4.5 s; reason: Saldo operasional 1500.00 USDC > batas sweep 750.00. Menyimpan 1000.00 USDC ke vault agar saldo kembali ke target 500.00. |
| 2 | op = 500 after sweep | PASS | op=500.0000000 |
| 2 | vault_value ≈ 1000 (±0.1%) | PASS | vault_value=999.9999999 (swept 1000.0000000) |
| 3 | 1003 partial after 600 | PASS | status=partial |
| 3 | 1003 paid after +200 | PASS | status=paid |
| 4 | ids 1004 and 1005 | PASS | ids=1004,1005 |
| 4 | 1004 overpaid + refund of 50 proposed | PASS | refund={"id":1,"invoice_id":1004,"to_addr":"GBKJPRX4DUU3TGXFJJSRRGRJCS6VFGBRZQXIMHLUZN6EB6AYDYW6TRXW","amount":"500000000","status":"proposed","tx_hash":null} |
| 4 | unsigned XDR for refund: source = owner, 0 signatures, 1 call on treasury | PASS | fn=refund |
| 4 | payer received exactly +50 | PASS | Δ=50.0000000 |
| 4 | refund event (invoice_id 1004) in activity; 1004 now paid | PASS | data={"amount":"500000000","pulled_from_vault":"0","to":"GBKJPRX4DUU3TGXFJJSRRGRJCS6VFGBRZQXIMHLUZN6EB6AYDYW6TRXW","invoice_id":"1004"} |
| 5 | 1005 unpaid, due passed -> expired | PASS | expired 125 s after step 4 finished (created at 2-min due) |
| 6 | unsigned XDR for withdraw: source = owner, 0 signatures, 1 call on treasury, args as expected | PASS | fn=withdraw |
| 6 | supplier received exactly +1700 | PASS | Δ=1700.0000000 |
| 6 | withdraw event pulled_from_vault > 0 (op was 450.0000000 → expected pull ≈ 1250.0000000) | PASS | pulled_from_vault=1250.0000001 |
| 7 | refill happened because op < 250.0000000 (op right after withdraw ≈ 0.0000001); op back ≈ target | PASS | op=500.0000000 expected≈500.0000000 vault=499.9999998; reason: Saldo operasional 0.00 USDC < batas refill 250.00. Menarik 499.99 USDC dari vault (nilai vault 999.99). |
| 8 | 'Tidak dikenal' list = exactly this one tx (vault->treasury pulls from refill/withdraw are NOT listed; T-IDX-09) | PASS | unmatched count=1, from=GBKJPRX4 |
| 8 | payment without muxed id -> unmatched (shown in dashboard 'Tidak dikenal') | PASS | amount=10.0000000 match_status=unmatched |
| 9 | derived tables wiped (payments/actions/cursors = 0) | PASS | {"p":0,"a":0,"c":0} |
| 9 | after re-index: statuses 1001–1005, payments, treasury actions, unmatched identical | PASS | identical after 0 s; statuses 1001:paid 1002:paid 1003:paid 1004:paid 1005:expired; 6 payments, 6 treasury events, 1 unmatched |
| 9 | balances identical (op, vault_value) | PASS | op 510.0000000→510.0000000, vault 499.9999998→499.9999998 |
| 10 | op + vault_value ≈ total in − total out (±0.1%) | PASS | op 510.0000000 + vault 499.9999998 = 1009.9999998; in 2760.0000000 − out 1750.0000000 = 1010.0000000 |
| 11 | unsigned XDR for set_params: source = owner, 0 signatures, 1 call on treasury | PASS | fn=set_params |
| 11 | on-chain params now Konservatif 1000/500/1500 | PASS | target=1000.0000000 refill<500.0000000 sweep>1500.0000000 min_action=10.0000000 |

| Step | Transaction |
|---|---|
| 0 | deploy treasury (preset Seimbang W=500) — [a6be8ea79be4ae7732946210e134283725707ad2392b64855b3979450a71aae2](https://stellar.expert/explorer/testnet/tx/a6be8ea79be4ae7732946210e134283725707ad2392b64855b3979450a71aae2) |
| 1 | pay invoice 1001 to W-address (🧪 demo payer script, 300.0000000 USDC) — [687b2025ce01afe2a2e563f18316415e8f02eba03186600382fdbbf14422ae9f](https://stellar.expert/explorer/testnet/tx/687b2025ce01afe2a2e563f18316415e8f02eba03186600382fdbbf14422ae9f) |
| 2 | pay invoice 1002 to W-address (🧪 demo payer script, 1200.0000000 USDC) — [9f43f2c9f0c7f7b14e2534e4308f422661c03d46c0871e219230ace17815f749](https://stellar.expert/explorer/testnet/tx/9f43f2c9f0c7f7b14e2534e4308f422661c03d46c0871e219230ace17815f749) |
| 2 | keeper sweep (autonomous, no click) — [784e0cacd88c2fcb4fb953f9f44c8cf0c614cc41b522d997fed7a48cd547902d](https://stellar.expert/explorer/testnet/tx/784e0cacd88c2fcb4fb953f9f44c8cf0c614cc41b522d997fed7a48cd547902d) |
| 3 | pay invoice 1003 part 1 to W-address (🧪 demo payer script, 600.0000000 USDC) — [fb3e1abb03f4f09e73bb562217481b7af09ba96cb32d440b88ae93336b1917c5](https://stellar.expert/explorer/testnet/tx/fb3e1abb03f4f09e73bb562217481b7af09ba96cb32d440b88ae93336b1917c5) |
| 3 | pay invoice 1003 part 2 to W-address (🧪 demo payer script, 200.0000000 USDC) — [2b2fddc94a69660333576e28450f1d3a37a996e247c47d57cb123525e72479c5](https://stellar.expert/explorer/testnet/tx/2b2fddc94a69660333576e28450f1d3a37a996e247c47d57cb123525e72479c5) |
| 4 | pay invoice 1004 450 (overpay) to W-address (🧪 demo payer script, 450.0000000 USDC) — [91923f6cfb6333c75e10a529ad0c50f20cddf3e2ed6e76c8af10871d2d8b3449](https://stellar.expert/explorer/testnet/tx/91923f6cfb6333c75e10a529ad0c50f20cddf3e2ed6e76c8af10871d2d8b3449) |
| 4 | refund 50 for invoice 1004 (owner key signed unsigned xdr from backend) — [8430a0e175940b0333e9ee6e68955b755605c3189f63f151231af2839bbc948b](https://stellar.expert/explorer/testnet/tx/8430a0e175940b0333e9ee6e68955b755605c3189f63f151231af2839bbc948b) |
| 6 | owner withdraw 1700 to supplier (owner key signed unsigned xdr from backend) — [58f3b68def059003b7afca88bd050c7d836b5aa258e795152f608d00c71da331](https://stellar.expert/explorer/testnet/tx/58f3b68def059003b7afca88bd050c7d836b5aa258e795152f608d00c71da331) |
| 7 | keeper refill (autonomous) — [94d187edfcf34dece752d623e2d8aad3d3a9e74e15821f8a42fb7c4814168fe9](https://stellar.expert/explorer/testnet/tx/94d187edfcf34dece752d623e2d8aad3d3a9e74e15821f8a42fb7c4814168fe9) |
| 8 | plain 10 USDC to treasury C-address (no muxed id) (🧪 demo payer script, 10.0000000 USDC) — [ce9f0c9b8c862f667d0d4c698f3d032938c72d9bb6d6df07d855381cef616196](https://stellar.expert/explorer/testnet/tx/ce9f0c9b8c862f667d0d4c698f3d032938c72d9bb6d6df07d855381cef616196) |
| 11 | owner set_params conservative (W=500 -> 1000/500/1500) (owner key signed unsigned xdr from backend) — [ba07656d38cd6092aab1e675115edecda9b794f48a4151a545b20330636cd229](https://stellar.expert/explorer/testnet/tx/ba07656d38cd6092aab1e675115edecda9b794f48a4151a545b20330636cd229) |


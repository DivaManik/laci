# E2E Kopi Nusantara — 2026-12-19 (testnet, real transactions)

Script: `scripts/e2e-kopi-nusantara.ts` (spec 12.1). Each run deploys a fresh treasury and starts from an EMPTY database.

> 🧪 Payments come from the **demo payer script** (a plain Stellar key, not a wallet): wallet signing of W-address transfers was tested separately by the owner (G5 passed with Freighter on 2026-12-19, `docs/gates.md`), not by this script. Refund, withdraw and set_params are signed by the owner key inside the script from the backend's unsigned XDR (each XDR is decoded and asserted first: source = owner, unsigned, one call on the treasury); no browser wallet is involved. No other mocks: the DeFindex vault, USDC SAC and treasury contract are the real testnet ones.

Timing notes: "paid ≤ 15 s" is measured from when the script's own tx-confirmation polling returned (so 0.0 s = the indexer had already ingested it by then); the sweep time is measured from the invoice being paid. Run 1 of the earlier pre-fix attempt is kept in docs/e2e-prefix-attempt-2026-12-18.md.

## Run 1 — PASS (4.4 min)

- treasury: `CAGWE7EGPN5VRQMG5GWV4HCDGHYRLKFYCA4K5ORAMMCNQQBKYKTA3KZW` (deploy tx [a9fc784f883ef7c8e8c9cbda3062c3258da28c112f1f78d4d9db753179083651](https://stellar.expert/explorer/testnet/tx/a9fc784f883ef7c8e8c9cbda3062c3258da28c112f1f78d4d9db753179083651), start ledger 6325374)
- DB: `data/e2e-run1-1797650536929.db` (new, empty at start); backend :8788, keeper every 5 s, indexer poll 2 s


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
| 5 | 1005 unpaid, due passed -> expired | PASS | expired 120 s after step 4 finished (created at 2-min due) |
| 6 | unsigned XDR for withdraw: source = owner, 0 signatures, 1 call on treasury, args as expected | PASS | fn=withdraw |
| 6 | supplier received exactly +1700 | PASS | Δ=1700.0000000 |
| 6 | withdraw event pulled_from_vault > 0 (op was 450.0000000 → expected pull ≈ 1250.0000000) | PASS | pulled_from_vault=1250.0000002 |
| 7 | refill happened because op < 250.0000000 (op right after withdraw ≈ 0.0000002); op back ≈ target | PASS | op=500.0000000 expected≈500.0000000 vault=499.9999998; reason: Saldo operasional 0.00 USDC < batas refill 250.00. Menarik 499.99 USDC dari vault (nilai vault 999.99). |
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
| 0 | deploy treasury (preset Seimbang W=500) — [a9fc784f883ef7c8e8c9cbda3062c3258da28c112f1f78d4d9db753179083651](https://stellar.expert/explorer/testnet/tx/a9fc784f883ef7c8e8c9cbda3062c3258da28c112f1f78d4d9db753179083651) |
| 1 | pay invoice 1001 to W-address (🧪 demo payer script, 300.0000000 USDC) — [b46cf5b1a7c7ecba467066d46018453a282493002ad5858610b531994bb18d09](https://stellar.expert/explorer/testnet/tx/b46cf5b1a7c7ecba467066d46018453a282493002ad5858610b531994bb18d09) |
| 2 | pay invoice 1002 to W-address (🧪 demo payer script, 1200.0000000 USDC) — [1ecc71930d52582937e863427c3724687c21b3ee4cc308d99b9f1d2cc4dcc023](https://stellar.expert/explorer/testnet/tx/1ecc71930d52582937e863427c3724687c21b3ee4cc308d99b9f1d2cc4dcc023) |
| 2 | keeper sweep (autonomous, no click) — [e3b8195c27fb775dc889ad8bb73baa4c2ad101f1215af7565d12de3a8d9bf82b](https://stellar.expert/explorer/testnet/tx/e3b8195c27fb775dc889ad8bb73baa4c2ad101f1215af7565d12de3a8d9bf82b) |
| 3 | pay invoice 1003 part 1 to W-address (🧪 demo payer script, 600.0000000 USDC) — [89a167cd6ac34f7b3ae6a46645ab2deaae0d134b417b50da46fe1d0cde318079](https://stellar.expert/explorer/testnet/tx/89a167cd6ac34f7b3ae6a46645ab2deaae0d134b417b50da46fe1d0cde318079) |
| 3 | pay invoice 1003 part 2 to W-address (🧪 demo payer script, 200.0000000 USDC) — [505ee3ef6185348a22424fcc101186349e7cd73c53eeb123dae2944b9a35e7a9](https://stellar.expert/explorer/testnet/tx/505ee3ef6185348a22424fcc101186349e7cd73c53eeb123dae2944b9a35e7a9) |
| 4 | pay invoice 1004 450 (overpay) to W-address (🧪 demo payer script, 450.0000000 USDC) — [45373fed0b0e5363eafe91258f2cbb21dda8bb8439698e7d2cb11bc6f4d19220](https://stellar.expert/explorer/testnet/tx/45373fed0b0e5363eafe91258f2cbb21dda8bb8439698e7d2cb11bc6f4d19220) |
| 4 | refund 50 for invoice 1004 (owner key signed unsigned xdr from backend) — [2734428392d4c2f92975956b87beec63140865d2f9dea593d48c71704ea981ca](https://stellar.expert/explorer/testnet/tx/2734428392d4c2f92975956b87beec63140865d2f9dea593d48c71704ea981ca) |
| 6 | owner withdraw 1700 to supplier (owner key signed unsigned xdr from backend) — [ba3bc0afd2fae496165bcce8a9e17768e737ca6526aa8a95f04f6df7235c1738](https://stellar.expert/explorer/testnet/tx/ba3bc0afd2fae496165bcce8a9e17768e737ca6526aa8a95f04f6df7235c1738) |
| 7 | keeper refill (autonomous) — [570512e680dd4915d7e967150fc85adbf4f7c4924d77e8c611ffdd9ffe25fb9a](https://stellar.expert/explorer/testnet/tx/570512e680dd4915d7e967150fc85adbf4f7c4924d77e8c611ffdd9ffe25fb9a) |
| 8 | plain 10 USDC to treasury C-address (no muxed id) (🧪 demo payer script, 10.0000000 USDC) — [a5531027b4b7223471af6abf269fcb7cefd07e2c4e758cdd565d19493fe9eb7b](https://stellar.expert/explorer/testnet/tx/a5531027b4b7223471af6abf269fcb7cefd07e2c4e758cdd565d19493fe9eb7b) |
| 11 | owner set_params conservative (W=500 -> 1000/500/1500) (owner key signed unsigned xdr from backend) — [4efc09d10f7fdb5352e3eaad9bd23feb7666cd75918b9dc5250893d2f20396cd](https://stellar.expert/explorer/testnet/tx/4efc09d10f7fdb5352e3eaad9bd23feb7666cd75918b9dc5250893d2f20396cd) |

## Run 2 — PASS (4.3 min)

- treasury: `CAOOWVZDXID3WFLIRGPCI5Q7YW7N4ZNEIHLPRT7CXDXVZ2TQ5MUBVT6T` (deploy tx [9e68e5b2f5d1353cbe8e7f700c2d72045a5e5c762511f4fce199a64f8efc3cb6](https://stellar.expert/explorer/testnet/tx/9e68e5b2f5d1353cbe8e7f700c2d72045a5e5c762511f4fce199a64f8efc3cb6), start ledger 6325426)
- DB: `data/e2e-run2-1797650795518.db` (new, empty at start); backend :8788, keeper every 5 s, indexer poll 2 s


| Step | Check | Result | Detail |
|---|---|---|---|
| 0 | empty DB + fresh treasury, Seimbang params 500/250/750 | PASS | params target=500.0000000 refill<250.0000000 sweep>750.0000000, balances 0, invoices 0 |
| 1 | invoice id starts at 1001 | PASS | id=1001 |
| 1 | 1001 paid ≤ 15 s after payment confirmed (DoD) | PASS | 0.0 s |
| 1 | op = 300 | PASS | op=300.0000000 vault=0.0000000 |
| 1 | keeper None: no sweep/refill, op unchanged | PASS | op=300.0000000, treasury actions=0 |
| 2 | keeper swept expected amount (1000.0000000) within 90 s (≤ 2 ticks + confirmation) | PASS | swept=1000.0000000 after 4.5 s; reason: Disimpan ke vault: 1000.00 USDC (saldo operasional 1500.00 → 500.00). |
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
| 0 | deploy treasury (preset Seimbang W=500) — [9e68e5b2f5d1353cbe8e7f700c2d72045a5e5c762511f4fce199a64f8efc3cb6](https://stellar.expert/explorer/testnet/tx/9e68e5b2f5d1353cbe8e7f700c2d72045a5e5c762511f4fce199a64f8efc3cb6) |
| 1 | pay invoice 1001 to W-address (🧪 demo payer script, 300.0000000 USDC) — [0149312fffc3a80e66c7514c48c85ada669b4eb889738bf5e6f07047a9a35b7e](https://stellar.expert/explorer/testnet/tx/0149312fffc3a80e66c7514c48c85ada669b4eb889738bf5e6f07047a9a35b7e) |
| 2 | pay invoice 1002 to W-address (🧪 demo payer script, 1200.0000000 USDC) — [f26320689f97138d66ba8e45c7a92cc14d61d4b3bb6046f3032a42dd25a7a600](https://stellar.expert/explorer/testnet/tx/f26320689f97138d66ba8e45c7a92cc14d61d4b3bb6046f3032a42dd25a7a600) |
| 2 | keeper sweep (autonomous, no click) — [8fe800fe0153eef27e791ef238dc1b98d60f69e3cb9293d5936fa93752f0ced6](https://stellar.expert/explorer/testnet/tx/8fe800fe0153eef27e791ef238dc1b98d60f69e3cb9293d5936fa93752f0ced6) |
| 3 | pay invoice 1003 part 1 to W-address (🧪 demo payer script, 600.0000000 USDC) — [824f91e4731916364966f64624c7d5aad5a6d4fa64894270d03fb576240104e2](https://stellar.expert/explorer/testnet/tx/824f91e4731916364966f64624c7d5aad5a6d4fa64894270d03fb576240104e2) |
| 3 | pay invoice 1003 part 2 to W-address (🧪 demo payer script, 200.0000000 USDC) — [b21ac0ef29cc828862480a745f01e718d2b9c7c84650f5296ecb73979a9737ec](https://stellar.expert/explorer/testnet/tx/b21ac0ef29cc828862480a745f01e718d2b9c7c84650f5296ecb73979a9737ec) |
| 4 | pay invoice 1004 450 (overpay) to W-address (🧪 demo payer script, 450.0000000 USDC) — [06ec98cd0709a382df2648eba49b7001bc94dad337d7dfee15ac27625a0363f3](https://stellar.expert/explorer/testnet/tx/06ec98cd0709a382df2648eba49b7001bc94dad337d7dfee15ac27625a0363f3) |
| 4 | refund 50 for invoice 1004 (owner key signed unsigned xdr from backend) — [7156d041a641d71e53537eb2207d25d251ae84c55f848cbdefdde4b4e046e80f](https://stellar.expert/explorer/testnet/tx/7156d041a641d71e53537eb2207d25d251ae84c55f848cbdefdde4b4e046e80f) |
| 6 | owner withdraw 1700 to supplier (owner key signed unsigned xdr from backend) — [29eb21c4ee38fea92986bb7b7dd098848e238ed2e4b497cac87aa9a603b41caa](https://stellar.expert/explorer/testnet/tx/29eb21c4ee38fea92986bb7b7dd098848e238ed2e4b497cac87aa9a603b41caa) |
| 7 | keeper refill (autonomous) — [375ea86885a659877a4cc4a76ddd0d2109fe1cfae28b4378eb905f790a4c5931](https://stellar.expert/explorer/testnet/tx/375ea86885a659877a4cc4a76ddd0d2109fe1cfae28b4378eb905f790a4c5931) |
| 8 | plain 10 USDC to treasury C-address (no muxed id) (🧪 demo payer script, 10.0000000 USDC) — [9649a8ac2b49ecf69fa5fa777cae90754134a2ee8615c7a97e6ca5a510092ded](https://stellar.expert/explorer/testnet/tx/9649a8ac2b49ecf69fa5fa777cae90754134a2ee8615c7a97e6ca5a510092ded) |
| 11 | owner set_params conservative (W=500 -> 1000/500/1500) (owner key signed unsigned xdr from backend) — [a43203f4d5e1b75587db5002ca522a8f544c96f5efeecc833ca7acc4103ea528](https://stellar.expert/explorer/testnet/tx/a43203f4d5e1b75587db5002ca522a8f544c96f5efeecc833ca7acc4103ea528) |


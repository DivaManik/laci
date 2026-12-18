# E2E Kopi Nusantara — 2026-12-18 (testnet, real transactions)

Script: `scripts/e2e-kopi-nusantara.ts` (spec 12.1). Each run deploys a fresh treasury and starts from an EMPTY database.

> 🧪 Payments come from the **demo payer script** (a plain Stellar key, not a wallet): gate G5 (wallet signing for W-addresses) is **not verified**. Refund and withdraw are signed by the owner key inside the script from the backend's unsigned XDR; no browser wallet is involved. No other mocks: the DeFindex vault, USDC SAC and treasury contract are the real testnet ones.

> ⚠️ **PRE-FIX ATTEMPT (kept as evidence, not the final result).** Run 1 below passed all of its own assertions, but its step 9 detail shows `3 unmatched` / `8 payments` where only 1 unmatched (the 10 USDC plain transfer) is correct: the indexer also stored the two vault→treasury transfers (the withdraw pull of 1200 and the refill of 500, `from` = DeFindex vault `CBMVK2JK…`) as unknown payments. The step-8 check only looked for the specific tx, so it missed it. Fixed in the indexer (spec 8.3 note, test T-IDX-09); step 8 now also asserts the full unmatched list. Run 2 of this invocation was aborted by me (backend code changed mid-run; its treasury `CDR77E7DQZOK5GKKXLUOQ24OBVGEV2X6PG3TVDECDBZJBENSPTH7C6PS` was drained back to the owner, tx 84494efc04771bd59c3ec4c47bad44c9b916f71340441187b9fafc4b6f6a2387). The final 2× result is in `docs/e2e-run-2026-12-18.md`.

## Run 1 (pre-fix) — PASS (4.3 min)

- treasury: `CBV3W4BV5OIY7GPJDEYG4Z5OFRM62ZLZSYZPH7AI354ZR4X2QDS27SOU` (deploy tx [eabe97be2a93e06f7bdf24263f30a42649decdbe846f5e5072d7e41ab4be299f](https://stellar.expert/explorer/testnet/tx/eabe97be2a93e06f7bdf24263f30a42649decdbe846f5e5072d7e41ab4be299f), start ledger 6319824)
- DB: `data/e2e-run1-1797622786365.db` (new, empty at start); backend :8788, keeper every 5 s, indexer poll 2 s


| Step | Check | Result | Detail |
|---|---|---|---|
| 0 | empty DB + fresh treasury, Seimbang params 500/250/750 | PASS | params target=500.0000000 refill<250.0000000 sweep>750.0000000, balances 0, invoices 0 |
| 1 | invoice id starts at 1001 | PASS | id=1001 |
| 1 | 1001 paid ≤ 15 s after payment confirmed (DoD) | PASS | 0.0 s |
| 1 | op = 300 | PASS | op=300.0000000 vault=0.0000000 |
| 1 | keeper None: no sweep/refill, op unchanged | PASS | op=300.0000000, treasury actions=0 |
| 2 | keeper swept expected amount (1000.0000000) within 90 s (≤ 2 ticks + confirmation) | PASS | swept=1000.0000000 after 9.1 s; reason: Saldo operasional 1500.00 USDC > batas sweep 750.00. Menyimpan 1000.00 USDC ke vault agar saldo kembali ke target 500.00. |
| 2 | op = 500 after sweep | PASS | op=500.0000000 |
| 2 | vault_value ≈ 1000 (±0.1%) | PASS | vault_value=999.9999999 (swept 1000.0000000) |
| 3 | 1003 partial after 600 | PASS | status=partial |
| 3 | 1003 paid after +200 | PASS | status=paid |
| 4 | ids 1004 and 1005 | PASS | ids=1004,1005 |
| 4 | 1004 overpaid + refund of 50 proposed | PASS | refund={"id":1,"invoice_id":1004,"to_addr":"GBKJPRX4DUU3TGXFJJSRRGRJCS6VFGBRZQXIMHLUZN6EB6AYDYW6TRXW","amount":"500000000","status":"proposed","tx_hash":null} |
| 4 | payer received exactly +50 | PASS | Δ=50.0000000 |
| 4 | refund event (invoice_id 1004) in activity; 1004 now paid | PASS | data={"amount":"500000000","pulled_from_vault":"0","to":"GBKJPRX4DUU3TGXFJJSRRGRJCS6VFGBRZQXIMHLUZN6EB6AYDYW6TRXW","invoice_id":"1004"} |
| 5 | 1005 unpaid, due passed -> expired | PASS | expired 120 s after step 4 finished (created at 2-min due) |
| 6 | supplier received exactly +1700 | PASS | Δ=1700.0000000 |
| 6 | withdraw event pulled_from_vault > 0 (op was 500.0000000 → expected pull ≈ 1200.0000000) | PASS | pulled_from_vault=1200.0000001 |
| 7 | refill happened because op < 250.0000000 (op right after withdraw ≈ 0.0000001); op back ≈ target | PASS | op=500.0000000 expected≈500.0000000 vault=499.9999996; reason: Saldo operasional 0.00 USDC < batas refill 250.00. Menarik 499.99 USDC dari vault (nilai vault 999.99). |
| 8 | payment without muxed id -> unmatched (shown in dashboard 'Tidak dikenal') | PASS | amount=10.0000000 match_status=unmatched |
| 9 | derived tables wiped (payments/actions/cursors = 0) | PASS | {"p":0,"a":0,"c":0} |
| 9 | after re-index: statuses 1001–1005, payments, treasury actions, unmatched identical | PASS | identical after 0 s; statuses 1001:paid 1002:paid 1003:paid 1004:paid 1005:expired; 8 payments, 6 treasury events, 3 unmatched |
| 9 | balances identical (op, vault_value) | PASS | op 510.0000000→510.0000000, vault 499.9999996→499.9999996 |
| 10 | op + vault_value ≈ total in − total out (±0.1%) | PASS | op 510.0000000 + vault 499.9999996 = 1009.9999996; in 2760.0000000 − out 1750.0000000 = 1010.0000000 |

| Step | Transaction |
|---|---|
| 0 | deploy treasury (preset Seimbang W=500) — [eabe97be2a93e06f7bdf24263f30a42649decdbe846f5e5072d7e41ab4be299f](https://stellar.expert/explorer/testnet/tx/eabe97be2a93e06f7bdf24263f30a42649decdbe846f5e5072d7e41ab4be299f) |
| 1 | pay invoice 1001 to W-address (🧪 demo payer script, 300.0000000 USDC) — [21a9d0efc3dac56292139f12ded2bfb4dfee752dcb8781c06e837b944b1dc659](https://stellar.expert/explorer/testnet/tx/21a9d0efc3dac56292139f12ded2bfb4dfee752dcb8781c06e837b944b1dc659) |
| 2 | pay invoice 1002 to W-address (🧪 demo payer script, 1200.0000000 USDC) — [f96a616fea2f5ae842ed5d5f5a29636fbf08c737314fd58ef35443ce49dd3212](https://stellar.expert/explorer/testnet/tx/f96a616fea2f5ae842ed5d5f5a29636fbf08c737314fd58ef35443ce49dd3212) |
| 2 | keeper sweep (autonomous, no click) — [7665901264f49f9f58b3de2e4dedb3bcabf6bda840315e76325ac6cceb1a2862](https://stellar.expert/explorer/testnet/tx/7665901264f49f9f58b3de2e4dedb3bcabf6bda840315e76325ac6cceb1a2862) |
| 3 | pay invoice 1003 part 1 to W-address (🧪 demo payer script, 600.0000000 USDC) — [c760c3c7978f8ae5ef96739ac0f9543d84fc285b8b489564300c8a09fc133c56](https://stellar.expert/explorer/testnet/tx/c760c3c7978f8ae5ef96739ac0f9543d84fc285b8b489564300c8a09fc133c56) |
| 3 | pay invoice 1003 part 2 to W-address (🧪 demo payer script, 200.0000000 USDC) — [0a832e39b1c0742ed4fdf61c97d19fc8588416a1130aba7799d397e17c55f28c](https://stellar.expert/explorer/testnet/tx/0a832e39b1c0742ed4fdf61c97d19fc8588416a1130aba7799d397e17c55f28c) |
| 4 | pay invoice 1004 450 (overpay) to W-address (🧪 demo payer script, 450.0000000 USDC) — [50cfd3fa9a01b051d3e82c5717f0b0cdd8989c4ad04a0c21f4e9af72f2c264d0](https://stellar.expert/explorer/testnet/tx/50cfd3fa9a01b051d3e82c5717f0b0cdd8989c4ad04a0c21f4e9af72f2c264d0) |
| 4 | refund 50 for invoice 1004 (owner key signed unsigned xdr from backend) — [777c4f0b930244c279662769590d677cb92eb07289eeb676953466df3343223f](https://stellar.expert/explorer/testnet/tx/777c4f0b930244c279662769590d677cb92eb07289eeb676953466df3343223f) |
| 6 | owner withdraw 1700 to supplier (owner key signed unsigned xdr from backend) — [47b9e683fe12682c8e75e462c113e8d0518f105e3f76ade53c7ea0801d35d28e](https://stellar.expert/explorer/testnet/tx/47b9e683fe12682c8e75e462c113e8d0518f105e3f76ade53c7ea0801d35d28e) |
| 7 | keeper refill (autonomous) — [7ab27f2c3e1455e3c8fafa3f4c8cdc7e0529ba5a1f1130ae1fa3d9e6cbfa530e](https://stellar.expert/explorer/testnet/tx/7ab27f2c3e1455e3c8fafa3f4c8cdc7e0529ba5a1f1130ae1fa3d9e6cbfa530e) |
| 8 | plain 10 USDC to treasury C-address (no muxed id) (🧪 demo payer script, 10.0000000 USDC) — [f75ec4c0cf0774a14c7031da6a78420f584e383b77dc890cc54ea1b64fc5849b](https://stellar.expert/explorer/testnet/tx/f75ec4c0cf0774a14c7031da6a78420f584e383b77dc890cc54ea1b64fc5849b) |


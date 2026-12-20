# Keeper untuk semua toko aktif: bukti testnet (2026-12-20)

Desain: `KeeperSet` (`apps/backend/src/keeper/set.ts`), satu loop berurutan, satu `KEEPER_SECRET`. Lihat spec 8.5.

## Cara uji
Backend dijalankan dari workspace cabang ini terhadap **salinan** `app.db` (folder temp, `DB_PATH` diarahkan ke salinan, `PORT=8799`); DB utama tidak disentuh. `TREASURY_ID` di env = Brew & Co. (merchant #2); toko merchant #3 "PT Mencari Cinta Sejati" (owner `GDFIHJ…WBIC`, treasury `CCY3W4BTI4C625LIY7YNLXLLEBDOEWDMYDFIDF4CY2HVR3XVWCJZXCB3`) **bukan** `TREASURY_ID`, jadi sebelum perubahan ini tidak punya keeper.

## Hasil
Log backend (ringkas):
```
[keeper] shop #2 watched (CATQCM…MCVB)
[keeper] shop #3 watched (CCY3W4…XCB3)
[keeper] shop #3: sweep
```
| | op (kas) | vault_value | vault_shares |
|---|---|---|---|
| Sebelum | 50000000000 = 5000.0000000 USDC | 0 | 0 |
| Sesudah | 5000000000 = 500.0000000 USDC | 44999999999 = 4499.9999999 USDC | 44976851255 |

- Sweep nyata: tx `6231d8a5e8d28d367cf081ebbe46b6a66e33b7aa059941d2134fcc621ec7ba02`, ledger 6347905, `successful: true` di Horizon, sumber = akun keeper. Event `swept` terindeks (`treasury_actions`, amount 45000000000).
- `keeper_runs` merchant #3: `sweep` ok dengan alasan "Saldo operasional 5000.00 USDC > batas sweep 750.00. Menyimpan 4500.00 USDC ke vault agar saldo kembali ke target 500.00.", lalu `none` ("Saldo 500.00 USDC dalam rentang aman").
- `vault_snapshots` merchant #3 terisi (32 baris sebelum sweep, snapshot setelah sweep: op 500, vault 4499.9999999).
- Dengan `TREASURY_ID=CCY3W4…` (kunci lama `x-api-key`, salinan DB): `GET /treasury` → op 5000000000, vault_value 44999999999, nama "PT Mencari Cinta Sejati"; `GET /yield` → `vault_value_usdc 4499.9999999`, `swept_total 45000000000`, `put_in_usdc 4500.0000000`, `stale: false`, 35 titik seri.
- `GET /health` → `keeper_state ok, keeper_shops 2, keeper_failing 0, keeper_low_xlm false`.

## Belum terbukti
- Toko pemilik di DB utama belum di-sweep dari DB utama: sweep dilakukan lewat salinan DB; treasury itu kini sudah berisi vault 4500, jadi backend utama akan melihat `None` sampai ada kas baru > 750.
- Pendaftaran dinamis toko baru, retire, serialisasi, backoff: dibuktikan di vitest (T-KEEP-MULTI-01..06) dengan chain palsu, bukan di testnet.
- Peringatan XLM rendah: hanya di vitest; saldo keeper asli di atas ambang.

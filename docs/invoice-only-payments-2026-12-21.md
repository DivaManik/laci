# Hanya pembayaran invoice yang dicatat (2026-12-21)

Keputusan pemilik: transfer USDC ke treasury yang bukan pembayaran invoice Laci tidak dicatat dan tidak tampil sebagai pembayaran. Spec: `docs/spec.md` §8.3 Catatan D9, §8.4.

## Yang berubah
- **Indexer** (`apps/backend/src/indexer/ingest.ts`): transfer ke treasury disimpan ke `payments` hanya bila `muxed_id` cocok dengan invoice **milik toko itu** (`invoices.merchant_id` = toko yang di-index). Tanpa muxed id, id tidak dikenal, atau id invoice toko lain: baris tidak dibuat. Sebelumnya `getInvoice(id)` tidak memeriksa pemilik, jadi id invoice toko lain bisa tercatat "matched" di toko ini; itu ikut diperbaiki. Kursor tetap maju di transaksi yang sama, `INSERT OR IGNORE` per `event_id` tetap menjaga idempotensi. Pengabaian transfer dari vault (termasuk vault lama) tidak diubah.
- **Data lama**: baris `match_status='unmatched'` tidak dihapus. `repo.activity` menyaringnya (`match_status<>'unmatched'`); `GET /activity` tidak lagi mengembalikan field `unmatched` (`listUnmatched` dihapus). Tidak ada tampilan atau angka lain yang membaca baris itu (saldo dan kas dibaca dari chain, bukan dari tabel `payments`).
- **Web**: kartu "Unmatched payments" di dashboard, tipe/badge "Unmatched", `unmatchedRows`, dan CSS-nya dihapus. Tidak ada teks baru.
- **Skrip** `e2e-kopi-nusantara.ts` (langkah 8 dan snapshot langkah 9) dan `e2e-vault-move.ts` disesuaikan; belum dijalankan ulang (butuh testnet nyata).
- Refund tidak bergantung pada pembayaran unmatched (refund hanya dari invoice `overpaid`), jadi tidak terpengaruh.

## Dampak
- Uang yang salah kirim (tanpa muxed id, atau id tak dikenal) **tidak tercatat dan tidak terlihat di dashboard**, tetapi tetap ada di treasury: ikut saldo operasional/Total cash, ikut dihitung Cash rules (keeper membaca saldo chain), dan bisa ditarik owner lewat **Withdraw funds**.
- Pembayaran yang cocok invoice tidak berubah (paid/partial/overpaid/expired/late, duplikat event, refund).
- `recomputeInvoice` masih menautkan baris `unmatched` lama yang `muxed_id`-nya cocok dengan invoice toko itu (menjadi `matched`); itu perilaku lama dan benar untuk pembayaran invoice nyata.

## Hasil tes
Tes baru/diubah: T-IOP-01..05 (`indexer.test.ts`, `api.test.ts`), T-IDX-09, T-IDX-07, T-IDX-11, T-MOVE-12, T-MV-06..08 (data tes diberi invoice karena transfer tanpa invoice kini tidak tercatat), `web.test.ts` (tes `unmatchedRows` dihapus).

- Sebelum perubahan 9 tes gagal (mengharapkan pencatatan unmatched); sesudah penyesuaian dan tes baru: `vitest run` **360 lulus / 26 file** (basis 358 + 5 tes baru − 1 tes `unmatchedRows` dihapus − 2 tes unmatched diganti T-IOP).
- `pnpm run typecheck` bersih; `pnpm exec eslint apps packages scripts --max-warnings 0` bersih.
- `pnpm test:web --no-create` (testnet nyata, hanya baca, port 8791/3100, DB `data/web-test.db`): **40 lulus, 3 dilewati** (tiga spec pembuatan toko nyata, sengaja dilewati). Tidak ada toko dibuat, tidak ada transaksi.

## Belum terbukti
- Skrip E2E testnet nyata (`scripts/e2e-kopi-nusantara.ts` langkah 8, `scripts/e2e-vault-move.ts`) tidak dijalankan ulang; hanya typecheck/lint.
- Tidak diuji pada DB pemilik sebenarnya (sengaja tidak disentuh); perilaku data lama diuji pada DB memori.
- Tampilan dashboard tanpa kartu itu diverifikasi lewat build dan Playwright read-only, bukan dengan transfer nyata tanpa invoice.

## Uji manual
1. Jalankan backend + web. Kirim USDC dari dompet mana pun langsung ke alamat treasury (C...) tanpa W-address.
2. Dashboard: saldo/Total cash naik; tidak ada baris di Recent activity dan tidak ada kartu pembayaran tak dikenal.
3. Buat invoice, bayar ke W-address-nya: baris "Payment for invoice #..." muncul, invoice `paid`.
4. Settings → Withdraw funds menarik uang yang salah kirim.

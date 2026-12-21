# Panduan tes dompet pemilik (G5 + T-WEB-03/04/05)

> ⚠️ **HANYA TESTNET.** Semua langkah di sini memakai jaringan **Stellar Testnet** dan USDC tes (tanpa nilai). Pastikan Freighter berada di **Testnet** sebelum menandatangani apa pun. Jangan pernah memakai akun/kunci mainnet untuk Laci versi ini. Dokumen ini tidak memuat dan tidak meminta secret/seed phrase: **kunci pribadi Anda tidak pernah masuk repo, `.env`, atau backend** — yang menandatangani adalah Freighter.

> **Status (dicatat 2026-12-19):** G5, T-WEB-03 dan T-WEB-04 (tanda tangan dompet) **LULUS** — dites pemilik dengan Freighter Account 1 di Testnet, bukti tx ada di bagian 10. **T-WEB-05 (refund tertanda dompet) BELUM dites.**

## 1. Apa yang sudah disiapkan (tidak perlu Anda lakukan)

| Hal | Nilai |
|---|---|
| Akun owner = **Account 1** di Freighter Anda | `GAYOVAQXABLG5CBBQARSZM3JQWFGZ2V7HFGBRTWFBYJB2QU5V5SYTVEG` (Testnet) |
| Treasury final (owner = akun di atas, di-deploy oleh akun yang sama) | `CDGYEFUFTKFXHDVSI4MGF72WBYCV7UUJMY4BA4S7GVC3A62NM6JAYFYD` — preset Seimbang, W = 500 |
| Deploy tx treasury | `2f804400d5adb92d549698e3915ca808c81d292d37779078395ea74656b5bcdb` ([stellar.expert](https://stellar.expert/explorer/testnet/tx/2f804400d5adb92d549698e3915ca808c81d292d37779078395ea74656b5bcdb)) |
| USDC tes (Blend) — kontrak SAC | `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` (variabel `USDC_SAC`); penerbit `GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56` |
| Akun owner sudah punya | XLM testnet, **trustline** ke USDC Blend di atas, dan saldo USDC tes (ribuan) |

Treasury final **sengaja dibiarkan kosong & bersih** (belum ada pembayaran) supaya hasil tes Anda mudah dibaca. E2E otomatis memakai treasury-nya sendiri (lihat `docs/e2e-run-2026-12-19.md`).

Yang dibaca dari `.env` (hanya **nama variabel**, jangan menyalin nilainya ke mana pun): `TREASURY_ID`, `OWNER_PUBLIC`, `SESSION_SECRET`, `USDC_SAC`, `INDEXER_START_LEDGER`. Bagian rahasia `OWNER_SECRET` **tidak** dibutuhkan untuk tes dompet ini (Freighter yang menandatangani).

## 2. Persiapan di Freighter (sekali)

1. Chrome + ekstensi **Freighter**. Pojok kanan atas Freighter → jaringan **Testnet**.
2. Pilih **Account 1** — alamatnya harus diawali `GAYOVAQX…` dan berakhir `…TVEG`. (Bila beda, berhenti: jangan lanjut, akun lain akan ditolak aplikasi.)
3. Tambahkan token USDC Blend bila belum tampil di daftar aset: **Manage assets / "Add token"** → tempel kontrak `USDC_SAC` (`CAQCFVLO…SRCJU`, lihat tabel). Saldo yang diharapkan: beberapa ribu USDC. (Saldo di rantai sudah ada; "Add token" hanya membuatnya terlihat di Freighter.)
4. Pastikan XLM cukup (akun sudah ≈ 8.000 XLM testnet).

## 3. Jalankan aplikasi lokal (dari checkout utama, `E:\Hackaton\Laci`)

```
pnpm install                 # sekali
pnpm dev:all                 # backend :8787 (indexer + keeper) + web :3000; tombol 🧪 demo-bayar aktif sebagai fallback
```
Buka http://localhost:3000 → **Connect wallet** → Freighter → tanda tangani pesan masuk (login dompet, tanpa API key; lihat `docs/web-freighter-login-test.md`).
> Catatan 2026-12-20: web sekarang diganti total (Tahap 4, login dompet). Teks lama di bawah yang menyebut "API key", "Lunas", "Aktif" mengacu ke UI versi sebelumnya; hasil §10 tetap berlaku untuk UI itu.

Periksa dulu: halaman Dashboard menampilkan treasury `CDGYEFUF…` dengan semua angka 0 dan "Aktif". Backend harus berstatus sehat: http://localhost:8787/health.

Kalau backend belum bisa jalan di mesin Anda: lihat `docs/dev-notes.md` / `docs/deploy.md`.

## 4. G5 — dompet menandatangani transfer ke `W…` (tanpa aplikasi dulu)

Tujuan: membuktikan Freighter bisa **menampilkan dan menandatangani** `USDC.transfer(from, to = W…, amount)`. Cara persis ada di `scripts/gates/g5-wallet.md` (Stellar Lab → Contract → Invoke). Ringkas, dengan akun Anda:

1. https://lab.stellar.org → jaringan **Testnet**; hubungkan Freighter (Account 1).
2. Invoke contract `CAQCFVLO…SRCJU` fungsi `transfer`: `from` = alamat G Account 1, `to` = `WA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJKAAAAAAAAAAD5EXZS`, `amount` = `10000000` (= 1 USDC). Bila Lab menolak `W…` di kolom `to` itu temuan sah: catat "Lab tidak mendukung W" lalu lanjut ke T-WEB-03 (yang membangun transaksi sendiri).
3. Simulate → **Sign with wallet** → Submit.

**Hasil yang diharapkan:** Freighter menampilkan layar konfirmasi tanpa error "unsupported/muxed", transaksi **SUCCESS**, dan di stellar.expert event transfer memuat `to_muxed_id = 1001`. Catat tx hash.
**Bila gagal:** catat pesan error persis; fallback proyek tetap tombol 🧪 "Pay with demo script" (spec Bagian 14, G5) — dan README harus menulis "menunggu dukungan dompet untuk CAP-84".

## 5. T-WEB-03 — bayar invoice dengan dompet

1. `/invoices` → buat invoice **5 USDC** (mis. deskripsi "tes dompet").
2. Buka `/pay/<id>` di Chrome yang ada Freighter-nya → klik **Bayar 5.00 USDC dengan dompet**.
3. Modal Stellar Wallets Kit muncul → pilih **Freighter** → pilih/izinkan akun **Account 1** → Freighter menampilkan transaksi → **Approve**.

**Hasil yang diharapkan:** status di halaman: "Terkirim, menunggu konfirmasi indexer…" lalu, **tanpa refresh**, invoice berubah ke **Lunas** dalam ≈ 10–15 detik. Di Dashboard "Saldo operasional" bertambah 5.00 (belum ada sweep selama < 750). Link transaksi di Aktivitas terbuka di stellar.expert.
**Catatan:** karena pembayar = owner, saldo Account 1 berkurang 5 lalu bertambah lagi hanya bila Anda memakai refund/withdraw (wajar). Jika muncul "Dompet terhubung … bukan owner treasury" itu pesan untuk tombol owner (bagian 6–7), bukan untuk bayar.

## 6. T-WEB-04 (separuh tanda tangan) — ganti aturan kas

1. `/settings` → pilih **Agresif** (W tetap 500) → pratinjau 5 angka berubah (target 250, refill < 125, sweep > 375, min 10, maks-vault 0 — tabel 7.10).
2. Klik **Simpan (tanda tangan dompet owner)** → Freighter: periksa bahwa kontrak yang akan dipanggil = `CDGYEFUF…` dan fungsi `set_params` → **Approve**.

**Hasil yang diharapkan:** pesan "Terkirim & terkonfirmasi" + hash; teks **On-chain sekarang** menampilkan angka baru dalam ≈ 10 detik. Verifikasi independen (opsional, perlu Stellar CLI):
`stellar contract invoke --id CDGYEFUFTKFXHDVSI4MGF72WBYCV7UUJMY4BA4S7GVC3A62NM6JAYFYD --network testnet -- config` → params sama dengan yang ditampilkan.
Kembalikan ke **Seimbang** sesudahnya bila ingin treasury kembali ke keadaan awal (tanda tangan lagi). *Bonus:* **Jeda autopilot** → "DIJEDA" lalu **Lanjutkan autopilot** (fungsi `set_paused`).

## 7. T-WEB-05 — refund

1. Buat invoice **4 USDC** dan salin W-address-nya (halaman `/pay/<id>`, bagian "Bayar manual"). Tombol "dengan dompet" hanya membayar sisa tepat (4.00), jadi kelebihan dibuat dengan transfer 4.5 ke W-address itu lewat **Stellar Lab** (cara G5, `amount` = `45000000`, tanda tangan Freighter). Bila G5/Lab gagal, pakai skrip 🧪 sebagai pembayar pengganti: `pnpm tsx scripts/demo-payer.ts <id> 4.5` (penerima refund = alamat skrip, bukan dompet Anda — tetap sah untuk tes tanda tangan *owner*).
2. Invoice berstatus **Kelebihan**; di detail invoice muncul kartu **Refund** (status `proposed`, 0.50).
3. Klik **Refund (tanda tangan dompet owner)** → Freighter → fungsi `refund` pada `CDGYEFUF…` → **Approve**.

**Hasil yang diharapkan:** "Terkirim & terkonfirmasi"; refund `done`; link tx terbuka di stellar.expert; penerima (alamat pembayar) menerima **+0.50 USDC**; Aktivitas memuat event **refund** untuk invoice itu; invoice menjadi **Lunas**.

## 8. Tes opsional: tarik dana (withdraw)

`/settings` → "Tarik dana": tujuan (default = alamat owner) dan jumlah mis. `2` → **Tarik (tanda tangan dompet owner)** → Approve. Diharapkan penerima +2.00 USDC dan event `withdraw` di Aktivitas; bila saldo operasional kurang, kekurangan ditarik dari vault dalam transaksi yang sama.

## 9. Catatan penting

- **Batas waktu tanda tangan ≈ 10 menit.** Transaksi yang dibuat backend punya batas waktu sekitar 10 menit sejak tombol ditekan; jika terlalu lama, klik tombolnya lagi (backend membuat XDR baru).
- **Akun harus Account 1.** `SignButton` menolak dompet yang bukan owner treasury dengan pesan "Dompet terhubung … bukan owner treasury". Bila Freighter terhubung ke akun lain, ganti akun aktif lalu klik lagi.
- Backend **tidak pernah** memegang kunci owner: ia hanya memberi XDR belum-tertanda; `POST /tx/submit` hanya meneruskan XDR yang sudah ditandatangani dompet.
- Keeper otomatis (sweep/refill) jalan sendiri tanpa tanda tangan Anda; di treasury kosong ini tidak ada yang dilakukan sampai saldo operasional melewati batas sweep (> target×1.5).
- Bila mengulang tes sampai saldo treasury besar: `pnpm tsx scripts/recycle.ts CDGYEFUFTKFXHDVSI4MGF72WBYCV7UUJMY4BA4S7GVC3A62NM6JAYFYD` (memerlukan `OWNER_SECRET` di `.env` lokal) menarik semuanya kembali ke owner.

## 10. Hasil (dites pemilik, 2026-12-19)

Akun penanda tangan untuk semua tx di bawah: Account 1 `GAYOVAQX…TVEG` (Freighter, Testnet). Semua tx di bawah diverifikasi agent lewat Horizon testnet (`successful = true`, source = akun itu).

| ID | Hasil | tx hash | Tanggal |
|---|---|---|---|
| G5 (Lab, `transfer` ke W-address `WA75GOLI…D5EXZS`, 1 USDC) | **LULUS** — Freighter menandatangani, tx SUCCESS (ledger 6325086, 02:58:05Z) | [`7a08c2424971d2abb18ba035e6c9b40b0afb4db740941c2121e880335ecd0058`](https://stellar.expert/explorer/testnet/tx/7a08c2424971d2abb18ba035e6c9b40b0afb4db740941c2121e880335ecd0058) | 2026-12-19 |
| T-WEB-03 bayar dengan dompet | **LULUS** — invoice **1001 = 300 USDC** ("test") pada treasury final dibayar dari Account 1 ke W-address-nya (`WDGYEFUF…D5GYUU`), 3.000.000.000 raw = 300 USDC (ledger 6325020, 02:52:35Z). Backend: invoice 1001 `paid` (paid_total = amount_due), pembayaran `matched` (muxed id 1001, tak ada yang "unmatched") | [`005fd80a483fe868e308adf1f32477c81cf39e72d2218a5897a99d3023789909`](https://stellar.expert/explorer/testnet/tx/005fd80a483fe868e308adf1f32477c81cf39e72d2218a5897a99d3023789909) | 2026-12-19 |
| T-WEB-04 set_params tertanda dompet | **LULUS** (tanda tangan + efek on-chain) — preset **Agresif** W=500; `config()` on-chain kini target 250 / refill < 125 / sweep > 375 / min 10 / maks-vault 0 (ledger 6325032, 02:53:35Z). Backend mencatat event `params` dengan tx ini dan preset `aggressive` | [`1ef9598fadaebbd4282ba485b811af025f4531b47d88149d884bc7154c2a61cc`](https://stellar.expert/explorer/testnet/tx/1ef9598fadaebbd4282ba485b811af025f4531b47d88149d884bc7154c2a61cc) | 2026-12-19 |
| T-WEB-05 refund tertanda dompet | **BELUM DITES** oleh pemilik | — | — |

Catatan kejujuran: batas waktu "≈ 10 detik tanpa refresh" (T-WEB-03/04) tidak diukur agent; yang diverifikasi adalah hasil akhir (status `paid`, params on-chain). Setelah tes, treasury final tidak lagi kosong (op = 300 USDC, belum melewati batas sweep 375, jadi keeper memutuskan `none`) dan preset-nya Agresif, bukan Seimbang.

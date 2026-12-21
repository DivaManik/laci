# Laporan uji fitur menyeluruh — Laci (2026-12-19)

> Catatan 2026-12-22: laporan ini adalah hasil 2026-12-19. Jumlah tes, label UI (kini Inggris), kartu "Unmatched payments" (dihapus) dan "single vault" (kini vault per toko) sudah berubah; keadaan terbaru ada di `docs/*-2026-12-21.md` dan `docs/vault-integration-2026-12-21.md`.

Diminta pemilik: "test semua fitur dulu". Semua yang bertanda **LULUS** di bawah benar-benar dijalankan hari ini oleh agent terhadap **Stellar testnet nyata** (bukan mock; vault DeFindex, USDC SAC dan kontrak treasury asli). Yang butuh dompet browser **tidak bisa diuji agent** dan dipisah di bagian 7. Tidak ada secret di dokumen ini.

> ⚠️ Testnet saja. Pembayar di semua tes otomatis = 🧪 **skrip demo-payer** (kunci biasa, bukan dompet). Penandatangan owner di skrip = kunci owner dari `.env` lokal, **hanya pada treasury uji** (bukan treasury milik pemilik).

## 1. Isolasi dari server pemilik

| Hal | Server pemilik (tidak disentuh) | Tes agent |
|---|---|---|
| Backend / web | :8787 / :3000, `data/app.db` di `E:\Hackaton\Laci` | Playwright: API :8797, web :3100, `data/web-test.db`; feature test: :8790, `data/feature-test.db`; E2E: :8788, `data/e2e-run*.db` (semua di worktree agent) |
| Treasury | `CDGYEFUFTKFXHDVSI4MGF72WBYCV7UUJMY4BA4S7GVC3A62NM6JAYFYD` | treasury baru per tes (deploy oleh owner = deployer), semua dikembalikan ke owner lewat `scripts/recycle.ts` |

(Berlaku untuk tes otomatis bagian 3–5; tes langsung di bagian 7a kemudian mengubah treasury itu atas izin pemilik, op 300 → 302 USDC.) Bukti tidak berubah: setelah semua tes otomatis, API milik pemilik masih melaporkan treasury `CDGYEFUF…` dengan op = 300 USDC, vault = 0, preset `aggressive`, tidak dijeda (sama persis dengan sebelum tes; diperiksa lewat `GET /treasury` di :8787, hanya baca). Catatan: skrip uji memakai akun owner/payer/keeper yang sama dengan stack pemilik; bila pemilik menandatangani tx dari Freighter *persis* saat skrip jalan, bisa terjadi bentrok sequence number (tx ditolak, aman, tinggal ulang).

## 2. Ringkasan

| Kelompok | Hasil | Jumlah |
|---|---|---|
| Suite otomatis (cargo, vitest, typecheck, build web, Playwright) | LULUS | 22 + 79 + typecheck + build + 17 |
| E2E Kopi Nusantara penuh, 2× berturut-turut dari DB kosong | LULUS | 28/28 + 28/28 |
| Uji fitur on-chain / keamanan / pemulihan (`scripts/feature-test.ts`) | LULUS | 30/30 |
| Refund + withdraw + jeda/lanjut pada treasury asli, ditandatangani skrip owner (bukan Freighter) | LULUS | bagian 7a (12/12 + UI 7/7) |
| Tanda tangan Freighter untuk refund / withdraw / jeda | TIDAK BISA DIUJI AGENT | bagian 7b |

Bug ditemukan dan diperbaiki: **1 kecil** (bagian 6). Tidak ada bug besar.

## 3. Suite otomatis

| Fitur / suite | Hasil | Bukti |
|---|---|---|
| Kontrak treasury (Rust): T-C-01..20 + tes ekstra | LULUS | `cargo test -p treasury` → `22 passed; 0 failed` (termasuk `t_c_20_property_conservation_over_200_random_steps`) |
| Backend + shared (vitest): invoice API, indexer, reconcile, keeper, shared, web lib | LULUS | `pnpm test` → 6 file, **80 passed** (api 21, indexer 13, keeper 8, reconcile 11, shared 25, web lib 2); termasuk tes baru 422 di bawah |
| Typecheck (shared, backend, web) | LULUS | `pnpm typecheck` exit 0 |
| Lint & format | LULUS | `pnpm lint` (ESLint flat config, warning = error) bersih; `pnpm typecheck` mencakup `scripts/` dan e2e; `cargo fmt --all --check` dan `cargo clippy --workspace --all-targets -- -D warnings` bersih. Semuanya juga berjalan di CI. |
| Build web (`next build`) | LULUS | dijalankan oleh `scripts/web-test.ts`; runner berhenti bila build gagal, 17 tes Playwright berjalan di atas hasil build itu |
| Playwright (testnet nyata): T-WEB-01/02/03d/04(pratinjau)/06/07 + 11 tes fitur baru | LULUS | `pnpm test:web` (port diganti lewat `TEST_API_PORT=8797 TEST_WEB_PORT=3100`) → `17 passed (2.7m)`; log di sesi agent |
| E2E Kopi Nusantara, 2×, DB kosong tiap run | LULUS | [`docs/e2e-run-2026-12-19-regression.md`](e2e-run-2026-12-19-regression.md): Run 1 PASS (4.4 mnt) treasury `CAGWE7EG…`, Run 2 PASS (4.3 mnt) treasury `CAOOWVZD…`; 56 baris PASS, 0 FAIL; tx hash nyata di file itu |

## 4. Fitur per halaman web (Playwright, tanpa dompet)

Spec: `apps/web/e2e/zz-features.spec.ts` (+ tes lama di `web.spec.ts`).

| Fitur | Hasil | Bukti (nama tes) |
|---|---|---|
| Dashboard: saldo op/vault/total, aksi berikutnya, kesehatan keeper, grafik, aktivitas | LULUS | F-UI-01; T-WEB-01 (angka UI = `balances()` on-chain) |
| Invoices: buat (UI), daftar, halaman detail, deskripsi | LULUS | F-UI-02; T-WEB-02 (QR di-decode = URL bayar) |
| Invoices: jumlah tidak valid (`abc`, `-5`) ditolak dengan pesan, tidak ada invoice dibuat | LULUS | F-UI-02b |
| `/pay/<id>`: jumlah, W-address, QR, tombol 🧪 demo-bayar berlabel, tombol dompet, id tidak ada → "tidak ditemukan" | LULUS | F-UI-03; T-WEB-07 (375 px) |
| Bayar via skrip demo: status berubah ke Lunas tanpa refresh | LULUS | T-WEB-03d (🧪, bukan dompet) |
| Settings: pratinjau 5 angka per preset (Konservatif/Seimbang/Agresif/Custom), W tidak valid, status jeda, form tarik | LULUS | F-UI-04; T-WEB-04 (separuh pratinjau) |
| Aktivitas: baris pembayaran + keputusan keeper, link stellar.expert nyata | LULUS | F-UI-10; T-WEB-06 (setiap link tx ada di testnet) |
| API key kosong/salah → ditolak saat Simpan, pesan jelas, tidak disimpan; benar → jalan; kunci tersimpan basi dihapus; backend mati → pesan "tidak dapat dihubungi" | LULUS | F-UI-05, F-UI-05b |
| Bayar kurang → `partial`, sisa ditampilkan, lunas setelah sisanya | LULUS | F-UI-06 |
| Bayar lebih → `overpaid` + kartu refund `proposed` dengan selisih (10.00) ke alamat pembayar | LULUS | F-UI-07 (tanda tangan refund = bagian 7) |
| Bayar ganda → invoice `paid` lalu pembayaran kedua menjadi `overpaid` dengan refund penuh duplikat (20.00); `demo/pay` menolak 409 | LULUS | F-UI-08 |
| Invoice kedaluwarsa → "Kedaluwarsa", tombol bayar hilang | LULUS | F-UI-09 (jatuh tempo 1 menit, menunggu nyata) |
| Pemulihan indexer setelah backend dimatikan lalu dinyalakan | LULUS | bagian 5 (R-01, R-02) |

## 5. Fitur on-chain, keamanan, pemulihan (`scripts/feature-test.ts`, 30/30)

Detail lengkap + semua tx hash: [`docs/feature-test-run-2026-12-19.md`](feature-test-run-2026-12-19.md) (treasury uji `CDCXTF2E…`, deploy tx `4f21f01a…`).

| Fitur | Hasil | Bukti |
|---|---|---|
| Sweep oleh keeper (1200 → op 500, vault ≈ 700) tanpa klik | LULUS | C-01, tx sweep `de3b8d08…` |
| Withdraw oleh owner lalu refill oleh keeper dari vault | LULUS | C-02, withdraw `08a8bb35…`, refill `61acfd22…` |
| Refund oleh owner (selisih 30, pembayar +30 tepat, invoice → paid) | LULUS | C-03, refund `af0fbc2e…` |
| `set_params` oleh owner (Konservatif 1000/500/1500 terbaca di `config()`) + validasi kontrak menolak params tidak valid (`refill_below` > target) | LULUS | C-04 (`5021ff15…`), C-05 |
| `set_paused`: keeper diam ≥ 4 tick walau op > batas sweep; kontrak menolak `sweep` publik saat dijeda; lanjut → keeper langsung sweep | LULUS | C-06 (`20202339…` jeda, `69cfd748…` lanjut, sweep `041eac9a…`), C-07 |
| Withdraw owner tetap bisa saat dijeda | LULUS | C-08, tx `62cd6060…` |
| `vault_withdraw_all` (vault → 0, total terjaga ±0.1%); panggilan kedua ditolak (NothingToDo) | LULUS | C-09, tx `c85d2f01…` |
| **Non-owner ditolak**: `withdraw`, `refund`, `set_params`, `set_paused`, `vault_withdraw_all` dari akun payer/supplier; state tidak berubah | LULUS | C-10 (6 percobaan; pada run final semuanya ditolak sebagai tx on-chain berstatus FAILED karena auth owner tidak ada; saldo & `paused` sama sebelum/sesudah) |
| Konservasi: op + vault ≈ total masuk − total keluar | LULUS | C-11 |
| Pemulihan indexer: backend dimatikan, pembayaran B dikirim saat mati, backend dinyalakan → B `paid`; A tidak terhitung dobel | LULUS | R-01: ledger pembayaran B > ledger terindeks terakhir saat dimatikan (pasti baru terindeks setelah restart); R-02 health lag 0 |
| Endpoint privat tanpa API key / key salah / key kosong → 401 (10 endpoint × 3 kasus) | LULUS | S-01, S-02 |
| Endpoint publik tetap publik; demo-pay mati secara default (404) | LULUS | S-03, S-04 |
| Tidak ada secret di respons API & header (nilai env persis: 0; pola `S…` 56 karakter: 0; 10 respons termasuk error) | LULUS | S-05 |
| `/tx/submit`: sampah → 4xx/5xx tanpa kirim; XDR owner **belum tertanda** ditolak jaringan; XDR owner bertanda tangan kunci salah ditolak; saldo tak berubah; XDR dari backend 0 tanda tangan & source = owner | LULUS | S-06..S-10 |
| Withdraw melebihi saldo → 4xx bersih; refund invoice tak punya refund → 409 | LULUS (setelah perbaikan) | S-11, S-12 |

## 6. Temuan

1. **Bug kecil — diperbaiki** (commit `0d5c2ec`): `POST /treasury/withdraw` (dan endpoint pembuat XDR lain) yang gagal di simulasi kontrak, mis. tarik lebih dari saldo → `Error(Contract, #5)`, menjawab **HTTP 500 + HostError mentah**. Sekarang **422** `{error:"simulation_failed", detail}`; validasi tetap 400. Tes: `api.test.ts` ("… -> 422 simulation_failed, not 500"). Ditemukan oleh S-11.
2. **Perilaku desain, bukan bug:** `/tx/submit` meneruskan XDR bertanda tangan apa pun milik siapa pun (butuh API key); tidak memeriksa penanda tangan. Keamanan dana bergantung pada kontrak (`require_auth(owner)`), yang terbukti menolak non-owner (C-10). Bagian dari "demo auth" (satu API key bersama).
3. **Catatan:** panggilan non-owner lolos simulasi (mode rekam) dan baru **gagal di rantai** (tx FAILED, memakai fee) — uang tetap aman. ~~Antarmuka tidak memeriksa kunci API saat "Simpan"~~ — diperbaiki: layar masuk kini memanggil `GET /auth/check` (endpoint privat ringan); kunci salah ditolak dengan pesan jelas dan tidak disimpan, kunci tersimpan yang sudah tidak valid dihapus, backend mati menampilkan "tidak dapat dihubungi" (F-UI-05, F-UI-05b; backend S-13).
4. ~~Tidak ada lint~~ — diperbaiki: ESLint + rustfmt + clippy dipasang dan dijalankan di CI (lint juga menemukan satu bug nyata di `scripts/e2e-kopi-nusantara.ts`: backtick di dalam template literal; sudah diperbaiki).
5. `scripts/web-test.ts` sebelumnya memaku port 8787/3000 (bentrok dengan server pemilik). Sekarang bisa diatur lewat `TEST_API_PORT` / `TEST_WEB_PORT` (default tidak berubah); `scripts/e2e-kopi-nusantara.ts` punya `E2E_REPORT=<nama file>` agar laporan ulang tidak menimpa laporan sebelumnya.

## 7. Perlu dites pemilik dengan dompet (TIDAK BISA DIUJI AGENT)

### 7a. Refund / withdraw / jeda pada treasury ASLI pemilik — **LULUS (ditandatangani skrip owner, bukan Freighter)** · 2026-12-19

Atas izin pemilik, agent menjalankan `scripts/live-refund-test.ts --extras` terhadap backend pemilik (:8787) dan treasury `CDGYEFUF…AYFYD` (jumlah kecil, USDC tes). Alurnya sama dengan UI: backend memberi XDR **belum tertanda** → skrip memeriksanya (`xdrcheck`: source = owner, 0 tanda tangan, 1 panggilan fungsi yang benar, argumen yang benar) → ditandatangani dengan `OWNER_SECRET` dari `.env` lokal → `POST /tx/submit`. **Ini bukan bukti tanda tangan Freighter**: T-WEB-05 lewat dompet tetap BELUM terbukti.

| Langkah | Hasil | Bukti |
|---|---|---|
| 1. Invoice 4 USDC "tes refund otomatis" lewat API | LULUS | invoice **1002** |
| 2. Bayar 4.5 USDC memakai skrip 🧪 `demo-payer.ts` (pembayar = akun skrip, bukan dompet pemilik) | LULUS | [`4478ef06…`](https://stellar.expert/explorer/testnet/tx/4478ef068c9593e656f65e2a53c7cb41bd82bbdc8f965569131188d5351f462c) (+ top-up 10 USDC owner → payer [`b238f066…`](https://stellar.expert/explorer/testnet/tx/b238f0663b09eec9daf7ee96011fcb02a8258af1e0b55d3b3eb358e572894628)) |
| 3. Indexer: `overpaid`, refund `proposed` 0.50 ke alamat pembayar; paid_total 4.50 | LULUS | `GET /invoices/1002` |
| 4. Refund ditandatangani skrip owner: penerima **+0.50 tepat**; invoice → `paid`; status refund akhir `done` (label UI: `done`); event `refund` (invoice_id 1002, amount 0.50, pulled_from_vault 0) di Aktivitas; catatan refund menaut ke tx yang dikirim; saldo konsisten (op 300.00 → 304.00 = +4.50 − 0.50; API = rantai) | LULUS | refund [`4fcdfce2…`](https://stellar.expert/explorer/testnet/tx/4fcdfce2fc41481368f3e43385e8c1ecba7b2085c7947e91924264078078ea0a) |
| 5a. Withdraw 2 USDC ke alamat owner: owner +2.00, op treasury −2.00, event `withdraw` | LULUS | [`8788c357…`](https://stellar.expert/explorer/testnet/tx/8788c357aaa61a0f692961559b06a92ae7aa6b57e2b58a7d49acd6a998c1c3e8) |
| 5b. Jeda autopilot: `config().paused = true` di rantai dan di API | LULUS | [`71231187…`](https://stellar.expert/explorer/testnet/tx/712311876ee82d96a823daf7e17d17cad7f682f74066ec565a29949cf9c642c5) |
| 5c. Lanjutkan autopilot: `config().paused = false` | LULUS | [`50ae9379…`](https://stellar.expert/explorer/testnet/tx/50ae937917d5e2af5ad64447fe1d5c71e0fbc7d98a6a809817fd9dfc401b34f1) |
| 6. UI (Playwright, tanpa dompet, halaman `/invoices/1002` di :3000): kartu refund menampilkan 0.50 USDC, status akhir `done`, tautan tx = stellar.expert/…/tx refund, tombol refund tanda-tangan-dompet sudah hilang, badge `paid`, 1 pembayaran; tx refund ada & sukses di Horizon | LULUS | `scripts/live-refund-ui.ts 1002 4fcdfce2…` (7/7), tangkapan `data/live-refund-invoice-1002.png` (lokal) |
| 7. State dipulihkan: tidak dijeda, preset tetap **Agresif**, kelima parameter sama seperti sebelum tes | LULUS | cek 6 di skrip (12/12 cek) |

Perubahan state treasury pemilik akibat tes ini (disengaja, kecil): op 300.00 → **302.00** USDC (+4.50 invoice 1002 − 0.50 refund − 2.00 withdraw), 1 invoice baru (1002, `paid`); 2.00 USDC kembali ke akun owner. Tidak ada perubahan parameter/jeda.

Temuan dari tes ini: tidak ada error. Istilah status refund diseragamkan menjadi `proposed` → `done` di API, UI, dan semua panduan/tes (sebelumnya sebagian dokumen menulis `confirmed`).

### 7b. Yang tetap hanya bisa dites pemilik dengan Freighter

Semua memakai Freighter Account 1 di **Testnet** (lihat `docs/owner-wallet-test.md` untuk persiapan). Akun harus = owner treasury, kalau tidak aplikasi menolak ("Dompet terhubung … bukan owner treasury"). Batas waktu tanda tangan ≈ 10 menit.

| ID | Fitur | Status | Langkah singkat | Hasil yang diharapkan |
|---|---|---|---|---|
| T-WEB-05 | **Refund via dompet** | **BELUM DITES via Freighter** (jalur backend→kontrak→UI sudah LULUS dengan kunci owner di skrip, 7a) | 1) Buat invoice 4 USDC, salin W-address-nya. 2) Kirim 4.5 USDC ke W-address itu (Stellar Lab → Invoke `transfer`, amount `45000000`, tanda tangan Freighter; atau skrip 🧪 `pnpm tsx scripts/demo-payer.ts <id> 4.5`). 3) Buka detail invoice → kartu **Refund** (`proposed`, 0.50) → **Refund (tanda tangan dompet owner)** → setujui di Freighter. | "Terkirim & terkonfirmasi"; status refund `done`; saldo penerima +0.50; event refund di Aktivitas; invoice jadi Lunas. Catat tx hash. |
| W-1 | **Withdraw via dompet** | **BELUM DITES via Freighter** (jalur skrip LULUS, 7a) | `/settings` → "Tarik dana": tujuan (default = owner) + jumlah mis. `2` → **Tarik (tanda tangan dompet owner)** → setujui. | "Terkirim & terkonfirmasi"; penerima +2.00 USDC; event `withdraw` di Aktivitas; bila saldo operasional kurang, kekurangan ditarik dari vault dalam tx yang sama. |
| W-2 | Jeda / lanjut autopilot via dompet | BELUM DITES via Freighter (jalur skrip LULUS, 7a; logika kontrak teruji C-06) | `/settings` → **Jeda autopilot** → setujui; lalu **Lanjutkan autopilot**. | Status "DIJEDA" ↔ "Aktif"; saat dijeda keeper tidak sweep. |
| W-3 | Kembalikan preset ke Seimbang via dompet (opsional) | opsional | `/settings` → Seimbang → **Simpan (tanda tangan dompet owner)**. | "On-chain sekarang" kembali 500/250/750. |
| W-4 | Dompet lain (xBull dll.) membayar ke `W…` | BELUM DITES | Ulangi G5 dengan dompet lain. | Hanya Freighter yang terbukti (G5, `docs/gates.md`). |

Sudah dites pemilik sebelumnya (2026-12-19, `docs/owner-wallet-test.md` §10): G5, T-WEB-03, T-WEB-04 (tanda tangan `set_params`).

## 8. Cara mengulang

```
# tes langsung pada stack & treasury pemilik (butuh izin; mengubah state sedikit): pnpm tsx scripts/live-refund-test.ts --extras ; pnpm tsx scripts/live-refund-ui.ts <invoiceId> <refundTx>
export DOTENV_CONFIG_PATH=<path ke .env utama>   # bila menjalankan dari git worktree
pnpm typecheck && pnpm test && cargo test -p treasury
TEST_API_PORT=8797 TEST_WEB_PORT=3100 pnpm test:web          # Playwright 18 tes (aman di samping :8787/:3000)
pnpm tsx scripts/feature-test.ts                              # 31 cek on-chain/keamanan/pemulihan (port 8790)
E2E_REPORT=e2e-run-<tgl>-regression.md pnpm tsx scripts/e2e-kopi-nusantara.ts --runs=2   # port 8788
```
Jalankan **berurutan, bukan paralel**: semuanya memakai akun owner/payer/keeper testnet yang sama (sequence number).

## 9. Putaran akhir "test semua sampai sempurna" (2026-12-19)

Semua dijalankan ulang berurutan setelah perubahan terakhir (testnet nyata, treasury uji sendiri; stack pemilik tidak disentuh):

| Pemeriksaan | Hasil |
|---|---|
| `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings` | LULUS (bersih) |
| `cargo test -p treasury` | LULUS — 22 |
| `pnpm typecheck` (shared, backend, web, scripts) | LULUS |
| `pnpm lint` (ESLint, warning = error) | LULUS — 0 temuan |
| `pnpm test` (vitest) | LULUS — 80 |
| Playwright (`scripts/web-test.ts`, port 8797/3100) | LULUS — 18/18 (termasuk F-UI-05, F-UI-05b gerbang API key) |
| `scripts/feature-test.ts` | LULUS — 31/31 (termasuk S-13 `/auth/check`) |
| E2E Kopi Nusantara `--runs=2` | LULUS — Run 1 dan Run 2 PASS (`docs/e2e-run-2026-12-19-final.md`) |
| `scripts/prod-smoke.ts` (backend Node produksi + `next build`/`next start`) | LULUS — 12/12 |
| GitHub CI (job `contracts` dengan fmt+clippy, job `typescript` dengan lint) | LULUS — https://github.com/DivaManik/laci/actions/runs/50454092186 |

Diperbaiki dalam putaran ini: ESLint/rustfmt/clippy dipasang + di CI; satu bug di skrip E2E (ditemukan lint); gerbang API key memvalidasi lewat `/auth/check`; istilah status refund `done`; README/AGENTS/dev-notes diperbarui (jumlah tes, perintah lint).

Belum bisa dikerjakan agent (hanya pemilik): refund/withdraw/pause bertanda tangan Freighter (T-WEB-05, W-1, W-2), dompet selain Freighter (W-4), hosting publik (butuh akun Vercel + host backend; langkah di `docs/deploy.md`), dan **restart stack lokal :8787/:3000** agar memuat kode terbaru (backend pemilik masih kode lama: tanpa perbaikan 422 dan tanpa `/auth/check`).

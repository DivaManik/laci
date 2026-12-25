# Audit README: klaim → bukti → status (2026-12-22)

Cabang `DivaManik/readme-truth` (dari `main` 6ea0dfc). Hanya dokumentasi + `LICENSE` + field `license` di `package.json`; tidak ada kode aplikasi/kontrak yang berubah. Testnet saja; tidak ada kunci rahasia dipakai (pembacaan on-chain memakai alamat publik akun keeper hanya sebagai sumber simulasi).

Status: **OK** = terverifikasi langsung hari ini; **OK (dok)** = cocok dengan dokumen/kode repo tetapi tidak dijalankan ulang hari ini; **DIHAPUS** = tidak bisa dibuktikan, dihapus/dilunakkan di README; **BELUM** = tidak terbukti, dinyatakan begitu di README.

## 1. Dibaca langsung dari chain (RPC testnet `soroban-testnet.stellar.org`, read-only, 2026-12-22)

| Klaim di README | Bukti (hasil pembacaan) | Status |
|---|---|---|
| Vault kita `CAPPFOQN…F4WN`: manager, rebalance manager, emergency manager, fee receiver = akun keeper `GB2IVLLW…K554P` | `get_manager`, `get_rebalance_manager`, `get_emergency_manager`, `get_fee_receiver` semuanya `GB2IVLLWQVADONCJJS6RH6CM4XP3F4L4IQH2MWUVGVHJOYJYQUCK554P` | OK |
| Aset vault = USDC SAC; satu strategi `USDC Blend Strategy` `CALLOM5I…FSUY`, tidak di-pause | `get_assets` → `CAQCFVLO…RCJU`, strategi `CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY` paused=false | OK |
| Vault kita: idle 0, invested 2.320,3843263 USDC | `fetch_total_managed_funds`: idle `0`, invested `23203843263`, total `23203843263` stroops | OK (angka berubah tiap waktu; README menulis tanggal baca) |
| Vault tim DeFindex `CBMVK2JK…DWHN`: manager `GDOFDSMF…` (bukan keeper kita), idle 5.083,1632818 USDC, invested 0 | `get_manager`/`get_rebalance_manager` = `GDOFDSMFRPOYTOLWODK4O6BZTGDJ4GRHLHX5THXN4TIFE2SXASQYFLPJ`; `fetch_total_managed_funds`: idle `50831632818`, invested `0` | OK |
| Kedua vault memakai wasm vault DeFindex yang sama | hash wasm `f345228dca59c660…16be` untuk `CAPPFOQN…` dan `CBMVK2JK…` | OK |
| Vault dibuat lewat factory `CDSCWE4G…4A32` | factory ada di chain (wasm `baba1e5e…`); pembuatan: tx `3b908376…` sukses (lihat bagian 2); alamat factory dari `docs/defindex-vault-spike-2026-12-21.md` §1 | OK (alamat dari dok; kontrak ada) |
| Strategi menunjuk pool Blend TestnetV2 `CCEBVDYM…4HGF` | `docs/defindex-vault-spike-2026-12-21.md` §2 (membaca `Config.pool` dari storage strategi via RPC) | OK (dok) |
| Vault dibuat dengan `vault_fee` 0 dan `upgradable=false` | `defindex-vault-spike-2026-12-21.md` §1 (parameter pembuatan); tidak dibaca ulang | OK (dok), README menyebutnya "creation parameters" |
| Registry `CA2RNJ27…SQSB`: wasm `21554821…0a70`; `owner_of("brew & co.")` = `CATQCMZB…MCVB` | wasm via RPC = `21554821479809478a8314439748c3fc22cec0b9ec014882be810298e2c40a70`; `owner_of` = `CATQCMZBILECNLEA52GB7SVR5GHETMCVTRQUETHARVSKE7OWFL7CMCVB` | OK |
| Brew & Co. memakai wasm `78806f14…0495` dan vault tim DeFindex | wasm `78806f14a13e4bcea5f7f4613faaa908da8a13556234b57d7cdd182c36bc0495`; `config().vault` = `CBMVK2JK…` | OK |
| PT Mencari Cinta Sejati (`CCY3W4BT…`) wasm `78806f14…` (tanpa `set_vault`/`upgrade`) | hash wasm dibaca = `78806f14…0495` | OK (hanya dipakai sebagai contoh wasm lama; README tidak menyebut nama toko itu di tabel wasm) |
| Wasm `95f96209…f3af` dipakai treasury `CCZ3XWII…KWD6`, `CCEPMY2L…DJCW` (dan `CC6QHURV…BE7HI`, tidak ditulis di README) | hash wasm dibaca = `95f96209e204fc88be76797b3dacde02accc743673af438cbc6844c843aaf3af` untuk ketiganya | OK |
| Wasm `180c51ac…a8ed` dipakai `CCXQUUTH…SSB` dan `CBSJJKPS…LEAC` | hash wasm dibaca = `180c51ac21d3ade6dc9eca10b3d056bd4f3f2b3c167b62a7f48a66a29fa2ca8a` | OK |
| Wasm `5875ae73…8315` dipakai E2E run 1/2 (`CBZW4ZTK…`, `CDOQLNUV…`), `CDGYEFUF…`, `CDKVWV4K…` | hash wasm dibaca = `5875ae73c9fba3af3c6f2f4ae2ad3f3f79c697772645582c72790532e0178315` untuk keempatnya | OK |
| Treasury lama (180c51ac, 78806f14, 5875ae73) tidak punya `set_vault`/`upgrade` | `docs/spec.md` 7.13 + `docs/vault-integration-2026-12-21.md` §1 ("have neither function and cannot get them"); kontrak lama tidak punya fungsi upgrade (spec 3.2 #5) | OK (dok) |
| Treasury memakai vault yang tertulis: `CCZ3XWII…` → `CAPPFOQN…`, `CCEPMY2L…` → `CAAVC4QN…` | `config().vault` dibaca dari chain | OK |

## 2. Hash transaksi (Horizon testnet `GET /transactions/<hash>` → `successful: true`)

Semua 40 hash berikut dicek hari ini dan semuanya `successful: true` (ledger di kolom kedua):

| Hash (awal) | Ledger | Dipakai di README untuk |
|---|---|---|
| `a84e77b069` | 6323934 | E2E run 1 langkah 1 |
| `0a3c3e54e8` · `5dc1807dcc` | 6323938 · 6323939 | langkah 2 (bayar · sweep) |
| `9c0e749832` · `2fd2ee5e00` | 6323940 · 6323941 | langkah 3 |
| `98a6efd0d4` · `ef1d60f9f0` | 6323942 · 6323943 | langkah 4 (bayar · refund) |
| `a0855297b0` | 6323970 | langkah 6 (withdraw) |
| `b47f80a1cb` | 6323972 | langkah 7 (refill) |
| `ea301b5cc1` | 6323974 | langkah 8 |
| `e90aa2c5b6` | 6323977 | langkah 11 (set_params) |
| `e0d058fc24` | 6319279 | G2 |
| `11191d15c3` · `8b91e2a335` | 6319288 · 6319289 | G3 deposit · withdraw |
| `7a08c24249` | 6325086 | G5 (Freighter) |
| `005fd80a48` · `1ef9598fad` | 6325020 · 6325032 | T-WEB-03 · T-WEB-04 |
| `2f804400d5` · `959c1f39d9` | 6323916 · 6319511 | deploy treasury lama |
| `5dd7aea931` | 6343559 | deploy Brew & Co. |
| `9303f752f1` · `7d90cb12a9` · `c99ea4eacd` | 6348651 · 6348654 · 6348652 | upload wasm registry · upload wasm treasury 180c51ac · deploy registry |
| `df70b7ab13` · `2d21365f44` | 6348660 · 6348661 | legacy claims |
| `3a25c693c0` | 6348778 | rename nama |
| `6df109ae92` | 6348892 | create Playwright (wasm 180c51ac) |
| `3b908376e2` | 6357630 | pembuatan vault kita via factory |
| `39df6868e6` | 6358786 | upload wasm 95f96209 |
| `1fe5468e8a` · `68ec2e2570` · `585c8241676c` · `011f4ec0d6` | 6359091 · 6359092 · 6359095 · 6359096 | `vault_withdraw_all` · `set_vault` · sweep ke vault baru (koreksi 2026-12-22: sebelumnya salah memakai `5f18c56d`, yang adalah sweep ke vault LAMA di ledger 6359088) · `upgrade` (toko S) |
| `8d79ce64cb` | 6358700 | keeper `rebalance Invest` 400 USDC |
| `7fc0dee847` · `13c2bf0633` · `d2e1931fbc` · `3e39e3b447` | 6359101 · 6359103 · 6359107 · 6359108 | migrasi toko M: release · deploy · sweep · invest |
| `1eb332ed9d` · `0c2aa8ea76` | 6359768 · 6359769 | create dengan Autopilot Off: deploy · pause |

Catatan: README lama menulis "start ledger 6343557" untuk Brew & Co.; angka itu ada di `deployments.testnet.json` (entri `start_ledger`), sedangkan tx deploy berada di ledger 6343559. Keduanya benar; README menulis keduanya apa adanya.

Klaim "5 hash acak E2E diverifikasi" dipenuhi dan dilampaui: seluruh hash tabel E2E (langkah 1–8, 11) dicek.

## 3. Tes (dijalankan hari ini di `6ea0dfc`, Windows)

| Klaim | Perintah | Hasil | Status |
|---|---|---|---|
| 410 tes TS lulus / 30 file | `pnpm exec vitest run` | `Test Files 30 passed (30)`, `Tests 410 passed (410)` | OK |
| 41 tes treasury + 14 registry | `cargo test -p treasury -p registry --release` (`RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-msvc`, `CARGO_TARGET_DIR=E:\Hackaton\Laci-Projek\cargo-target-readme`) | registry `14 passed`, treasury `41 passed`, 0 gagal | OK |
| Playwright | `TEST_WEB_PORT=3150 TEST_API_PORT=8851 pnpm test:web --no-create` | `69 passed (4.6m)`, `3 skipped`, 0 gagal | OK |
| Arti "skip" | output Playwright | tiga yang dilewati: `create.spec.ts` T-WEB-12 ×2 (termasuk "register → create"), `create-rules.spec.ts` T-WEB-13 testnet nyata (Autopilot Off). Ketiganya butuh `SPONSOR_SECRET` dan biaya XLM; `--no-create` mengosongkan sponsor | OK |
| typecheck / eslint bersih | `pnpm run typecheck`; `pnpm exec eslint apps packages scripts --max-warnings 0` | keduanya exit 0 | OK |
| QR halaman bayar hanya berisi alamat W | `apps/web/app/pay/[id]/page.tsx:52` (`QRCode.toDataURL(v.w_address)`); T-WEB-02 lulus ("QR decodes to the pay-to address") | OK |

Catatan teknis proses (bukan klaim README): `pnpm test:web` membuat dua build Next yang besar; di mesin ini disk C: hampir penuh, dua percobaan pertama dihentikan (ENOSPC / ambang 800 MB) dan percobaan ketiga, dengan salinan sementara skrip yang mencoba mengarahkan folder build ke E: lewat junction (salinan dihapus; efektivitas junction tidak dipastikan), lulus. Skrip repo `scripts/web-test.ts` tidak diubah. Angka tes di atas berasal dari run lengkap yang lulus itu.

## 4. Fitur yang ditulis di README (dokumen + kode)

| Klaim | Bukti | Status |
|---|---|---|
| Login Google/email (Privy) selain dompet; belum terbukti di peramban nyata | `docs/web-privy-login-test.md`, `docs/privy-e2e-2026-12-20.md`, `apps/web/lib/wallet/privy.ts` | OK (dok) |
| Form create: Preset Conservative/Balanced/Aggressive, Weekly spending, Autopilot On/Off; Off = owner menandatangani `set_paused` | `docs/create-rules-2026-12-21.md`; `apps/web/lib/create.ts:23`; tx `1eb332ed…`, `0c2aa8ea…` | OK |
| Nama preset di UI = Conservative / Balanced / Aggressive (bukan Konservatif/…) | `apps/web/lib/rules.ts:9-11`, `apps/web/lib/create.ts:23` | OK |
| Rasio preset: Conservative 2W/1W/3W, Balanced 1W/0.5W/1.5W, Aggressive 0.5W/0.25W/0.75W | `packages/shared/src/presets.ts:7-12` | OK |
| Status UI: Pending, Paid, Partial, Overpaid, Expired, Needs review (bukan "Lunas") | `apps/web/lib/format.ts:34` | OK |
| Tab status invoice: Pending/Paid/Partial/Overpaid/Expired | `apps/web/app/invoices/page.tsx:16` | OK |
| Settings → Vault → *Move to new vault* / *Continue*; set_vault 2 tanda tangan; migrasi 5 langkah (exit, empty, release, create, fund) | `docs/vault-integration-2026-12-21.md` §1, §3.2; `apps/web/components/MoveVault.tsx`; tx di bagian 2 | OK |
| Keeper `rebalance Invest` hanya bila keeper = rebalance manager; idle ≥ 0,1 USDC | `docs/vault-integration-2026-12-21.md` §1; `apps/backend/src/keeper/invest.ts`; `config.ts` (`VAULT_INVEST_MIN_IDLE` default 1000000 stroops = 0,1 USDC); tx `8d79ce64…`, `3e39e3b4…` | OK |
| Vault per toko (`merchants.vault_id`), `DEFINDEX_VAULT` hanya untuk toko baru | `docs/vault-integration-2026-12-21.md` §1; spec 8.8.1 | OK (dok) |
| Reports: periode (7/30 hari, bulan ini/lalu, custom), CSV, PDF lewat cetak browser, 12 kartu, flag "needs check" | `docs/reports-2026-12-21.md`; `apps/web/lib/reports.ts:6`; `apps/web/app/reports/page.tsx:65-66,99` | OK |
| Tombol Share di halaman bayar (WhatsApp, Telegram, X, Email, Copy link, `navigator.share`), disembunyikan bila paid/expired/needs review; preview tanpa gambar | `docs/share-2026-12-21.md`; `apps/web/components/ShareMenu.tsx:33-34`; Playwright T-SHARE-06..12 lulus hari ini | OK |
| Landing di `/`; Disconnect kembali ke `/`; logo menuju landing/dashboard | `docs/landing-home-2026-12-21.md`; `apps/web/e2e/brand.spec.ts`, `landing.spec.ts` lulus hari ini | OK |
| Hanya pembayaran yang cocok dengan invoice toko itu yang dicatat | `docs/invoice-only-payments-2026-12-21.md`; spec 8.3/8.4 | OK |
| Panel Yield memisahkan *Idle* dan *In Blend*; tile *Blend pool rate* bila belum ada APY | `apps/web/components/DashboardParts.tsx:45-63`; vault-integration §1 | OK |
| Nama toko unik lewat registry; cek live di Register/rename | `docs/name-registry-2026-12-20.md`; T-NAME-15 lulus hari ini | OK |
| Template alasan keeper masih bahasa Indonesia | `packages/shared/src/reasons.ts:6` | OK |
| `/reports` di rute, `/treasury` = create | `apps/web/app/*` (dashboard, invoices, login, pay, register, reports, settings, treasury) | OK |
| Sponsor: limit harian default 50 XLM; create mati tanpa `SPONSOR_SECRET` + `REGISTRY_ID` | `apps/backend/src/config.ts:59`, `apps/backend/src/index.ts:44-45` | OK |
| Sesi cookie HMAC 7 hari, tidak bisa dicabut server-side | `config.ts:27` (`SESSION_TTL_SEC` 7 hari); spec 8.6.2 | OK (dok) |
| TTL nama registry ±30 hari, hanya diperpanjang saat claim/rename; app tidak memanggil `extend` | `contracts/registry/src/lib.rs:19-21,96-102,220`; tidak ada pemanggil `extend` di `apps/backend/src`; `docs/name-registry-2026-12-20.md` "Not proven" | OK |
| Retensi event RPC ±7 hari | `docs/spec.md:480,488` | OK (dok) |
| E2E Kopi Nusantara 28/28 per run, dua kali | `docs/e2e-run-2026-12-19.md` (56 baris `PASS` = 28×2) | OK |
| Share price ≈ 1,0005 USDC/share dan ±1 stroop per round trip (G3, vault tim) | `docs/gates.md:57-59` | OK (dok), README menyebut sumbernya sebagai gate G3 |
| Pool ±79% utilisasi saat diukur; withdraw bisa gagal bila utilisasi dekat `max_util` | `docs/defindex-vault-spike-2026-12-21.md` §8 | OK (dok) |
| APY ≈ 11–12% saat tes (testnet) | spike doc §6 (12,4–12,8%), vault-integration §3.1 (11,6%) | OK (dok) |
| Pembayaran terlambat ke W-address toko lama tidak terlacak; riwayat toko lama tidak ikut; invoice terbuka toko lama kedaluwarsa | `vault-integration` §4; `reports-2026-12-21.md` Batasan | OK (dok) |
| Dana transfer owner ke treasury baru muncul sebagai "Other balance change" di Reports | `reports-2026-12-21.md` definisi "Other balance change" (catatan: vault-integration §4 menyebut "unmatched"; sejak invoice-only itu tidak lagi dicatat, jadi yang tampil di Reports adalah selisih saldo) | OK (dok) |
| T-WEB-05 belum dites pemilik; Pause/Move/Autopilot Off tanpa dompet nyata | `docs/owner-wallet-test.md` §10, `docs/web-tests.md:18`, `AGENTS.md`, vault-integration §4, create-rules "Belum terbukti" | BELUM (dinyatakan di README) |

## 5. Klaim yang diubah atau dihapus dari README

| Klaim lama | Tindakan | Alasan |
|---|---|---|
| "no upgrade function" (diagram, bagian Treasury contract, What's new) | Diganti: treasury wasm `95f96209…` punya `set_vault`/`upgrade` (owner saja, risiko ditulis); wasm lama tidak punya | spec 7.13; hash wasm dibaca on-chain (bagian 1) |
| Tabel Contract IDs menunjuk vault tim DeFindex sebagai vault produk, tanpa registry | Vault kita + strategi + pool + factory + registry ditambahkan; vault tim dijelaskan jujur (manager bukan kita, invested 0) | bagian 1 |
| "Treasury — active ("Brew & Co.")" sebagai satu-satunya aktif | Diubah menjadi tabel per wasm; Brew & Co. disebut apa adanya (wasm lama, vault tim, status `active` di `deployments.testnet.json`), dan dinyatakan bahwa toko yang dibuat lewat jalur sponsor web tidak semuanya ada di file itu | `deployments.testnet.json` status `active` masih Brew & Co.; entri tidak boleh diubah (AGENTS.md); toko baru (mis. `CC6QHURV…`, `CCZ3XWII…`) terbukti ada on-chain tetapi tidak semua tercatat di file |
| Pembayaran "tanpa muxed id" ditampilkan sebagai unmatched | Dijelaskan sebagai tidak dicatat (tetap di saldo, owner bisa menarik) | invoice-only doc |
| Preset "Konservatif/Seimbang/Agresif", status "Lunas", panel "Aktivitas", tombol "Bayar via skrip demo" | Diganti Conservative/Balanced/Aggressive, Paid, Recent activity, "Pay with demo script" | UI sebenarnya (bagian 4). **Pengecualian:** paragraf sesudah blok perintah "How to run" (kata *Lunas*, *Aktivitas*) tidak boleh disentuh (diurus worker lain); **harus diganti oleh yang menggabungkan** (`Paid`, `Recent activity`) |
| Limitations: "CSV export … not implemented" | Dihapus | Reports/CSV ada |
| Limitations: "a single vault" | Diganti: vault per toko, vault baru untuk toko baru dari `DEFINDEX_VAULT`, ada alur pindah | vault-integration |
| Limitations: "Wallet-signed … only T-WEB-05 pending" | Diperluas: tidak ada run dompet nyata untuk Pause/Move/Autopilot Off | dokumen di bagian 4 |
| Limitations: Brew-era "Third-party vault risk: DeFindex vault is upgradable by its manager" | Diubah: vault kita tidak upgradable (parameter pembuatan), tetapi satu kunci (keeper) memegang semua peran; vault tim dikelola pihak ketiga | on-chain roles; spike doc |
| (usulan koordinator) "QR hanya alamat karena Freighter tidak membaca SEP-7 dengan nominal" | **Dipersempit:** hanya "QR berisi alamat W saja, tanpa SEP-7/nominal; wallet mana yang bisa memindainya belum diuji". Klaim tentang perilaku Freighter dihapus | tidak ada bukti di repo tentang perilaku Freighter terhadap SEP-7 |
| Angka "20 Playwright tests (22 with SHOTS_DIR)", "35 treasury tests" | Diganti angka hari ini (bagian 3) | dijalankan ulang |
| "Not deployed publicly yet" | **Tidak diubah** (permintaan koordinator) | — |

## 6. Hal yang BELUM terbukti / catatan untuk pemilik

- `.env.example` masih memberi `DEFINDEX_VAULT=CBMVK2JK…` (vault tim). README memberi tahu agar diganti untuk mendapat yield; mengubah file itu di luar lingkup tugas dokumen ini.
- Paragraf "Then watch the invoice flip to *Lunas* … *Aktivitas*" (di bawah blok perintah "How to run") masih memakai label lama; sengaja tidak disentuh.
- Cargo: `license` **tidak** ditambahkan ke `Cargo.toml` (mengubah metadata paket bisa mengubah hash wasm yang dibangun ulang; ragu → tidak diubah). `package.json` root, `apps/backend`, `apps/web`, `packages/shared` diberi `"license": "MIT"` (sebelumnya kosong; field aman, pnpm-lock tidak berubah).
- Tidak ada pengujian dompet nyata (Freighter) untuk alur baru (pause, move, Autopilot Off, refund).
- Isi vault kita (2.320,38 USDC) berubah tiap waktu; README menulis tanggal pembacaan.
- Tautan relatif README dicek ada semua (33 jalur diperiksa; satu-satunya yang tadinya tidak ada adalah berkas ini).

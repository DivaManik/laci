# Audit klaim usang/salah di luar README (2026-12-22)

Cabang `DivaManik/stale-claims` (dari `main` 6ea0dfc). Cakupan: teks UI web, `docs/*.md`, `docs/spec.md`, `AGENTS.md`, komentar kontrak Rust, komentar skrip, `.env.example`, metadata, `package.json`. Tidak disentuh: `README.md`, bagian "How to run", logika/tata letak/gaya. Hanya teks yang diubah; satu-satunya perubahan di tes adalah satu asersi data (lihat baris 1).

Kebenaran yang dipakai: kode, `docs/*-2026-12-21.md`, `docs/deployments.testnet.json`.

## 1. Temuan yang diperbaiki

| # | File:baris (sebelum) | Teks lama | Teks baru / tindakan |
|---|---|---|---|
| 1 | `apps/web/components/landing/landing-data.ts:10` | Strip "Testnet contracts" di landing menautkan "DeFindex vault" ke `CBMVK2JK…` (vault tim DeFindex, tidak meng-invest) | `CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN` (vault milik Laci, keeper = manager). Komentar `shortId` ikut dibetulkan (`CAPP…F4WN`). Asersi T-HOME-03 yang mengharuskan ID vault ada di `deployments.testnet.json` (tidak ada entri ber-vault itu) diganti: ID harus ada di `docs/vault-integration-2026-12-21.md` (`landing.test.tsx`) |
| 2 | `apps/web/components/landing/Landing.tsx:199` | "They pay … from **any** Stellar wallet. No account needed on their side." (hanya Freighter yang dites, G5) | "…from a Stellar wallet. No Laci account needed on their side." |
| 3 | `.env.example:5` | `DEFINDEX_VAULT=CBMVK2JK…` (vault tim) | `CAPPFOQN…F4WN` + komentar bahwa vault tim tidak meng-invest |
| 4 | `docs/spec.md:219` (blok env) | `DEFINDEX_VAULT=CBMVK2JK…` | `CAPPFOQN…` + komentar |
| 5 | `docs/spec.md:67` (2.1 tabel fakta) | "DeFindex vault USDC `CBMVK2JK…`" tanpa konteks | Dijelaskan: vault tim dipakai gate G1–G3, tidak meng-invest, bukan vault toko baru; vault Laci `CAPPFOQN…` |
| 6 | `docs/spec.md:99` | Interface vault "asumsi, ⚠️ verifikasi" | "terverifikasi di gate G1/G3 (`docs/gates/g3-vault-interface.rs`)" (sesuai `docs/gates.md`) |
| 7 | `docs/spec.md:55` | P1 "F-14 Ekspor CSV" (belum ada) | Dicoret: sudah ada (`/reports`) |
| 8 | `docs/spec.md:556` | `GET /export.csv` "P1 F-14" (endpoint itu tidak ada) | `GET /reports/summary`, `GET /reports/export.csv` (sesi dompet), merujuk `docs/reports-2026-12-21.md` |
| 9 | `docs/spec.md:677` (tabel rute) | `/dashboard (/ → redirect)` | Baris `/` = landing page (bukan redirect), `docs/landing-home-2026-12-21.md`; `/dashboard` terpisah |
| 10 | `docs/spec.md:318` | Contoh Seimbang "sweep >700, refill <200" (bertentangan dengan tabel 7.10: 750/250) | "sweep >750, refill <250" |
| 11 | `docs/spec.md:363-367` (7.10) | Nama preset Indonesia saja | Ditambah nama di UI: Conservative / Balanced / Aggressive |
| 12 | `docs/spec.md` 7.11 | Tabel tes kontrak berhenti di T-C-25 | Baris T-C-26..31 (`set_vault`/`upgrade`) ditambah, sesuai `contracts/treasury/src/test.rs` |
| 13 | `docs/spec.md:162` (tabel teknologi) | Dompet "Freighter/Varial, xBull, Albedo" | Freighter (dites), xBull dan LOBSTR (tersedia, belum dites), Albedo tidak dipakai, plus login Privy (sesuai `apps/web/lib/wallet/kit.ts`) |
| 14 | `docs/spec.md` bagian 5 | Pohon repo (`factory/`, `keeper/submit.ts`, …) tampak seperti keadaan sekarang | Catatan: rencana awal; struktur nyata = `git ls-files` |
| 15 | `docs/spec.md:97` | "G5 sebagian (dompet menunggu tes manual)" | Ditambah catatan: G5 dompet LULUS untuk Freighter 2026-12-19, dompet lain belum dites |
| 16 | `docs/spec.md:171,466,520`, `docs/gates.md:71` | Rujukan berkas mati: `scripts/e2e.ts`, `packages/shared/muxed.ts`, `packages/shared/reasons.ts` | `scripts/e2e-kopi-nusantara.ts`, `packages/shared/src/muxed.ts`, `packages/shared/src/reasons.ts` |
| 17 | `docs/spec.md:813-` dan 9.2 | Tombol "Bayar via skrip demo" | "🧪 Pay with demo script" (teks UI sekarang) |
| 18 | `AGENTS.md:29` | "Kontrak treasury (Rust, tanpa fungsi upgrade)" | Wasm pertama tanpa upgrade; wasm baru punya `set_vault` + `upgrade` hanya-owner (spec 7.13) |
| 19 | `AGENTS.md:29` | Tes kontrak "T-C-01..25" | "T-C-01..31" (41 tes treasury) |
| 20 | `AGENTS.md:42`, `docs/deploy.md`, `docs/dev-notes.md`, `docs/gates.md:80`, `docs/owner-wallet-test.md:50`, `scripts/dev-all.ts:42` | Tombol "Bayar via skrip demo" | "🧪 Pay with demo script" |
| 21 | `docs/deploy.md:24,78` | "The default vault (`CBMVK2JK…`) belongs to the DeFindex team" | "The older default…"; vault Laci `CAPPFOQN…` kini default di `.env.example` |
| 22 | `docs/dev-notes.md:15,14` | "105 tests"; "T-C-01..25 + T-NAME (35) / registry (14)" | 30 file / 410 tes vitest (diukur 2026-12-22); treasury 41 tes, registry 14 |
| 23 | `docs/dev-notes.md` (Known limitations) | "Vault is third-party (DeFindex)" | Vault DeFindex milik Laci (keeper = manager) untuk toko baru; vault tim hanya untuk toko lama; kode vault tetap bisa di-upgrade oleh manager-nya |
| 24 | `docs/demo-script.md` | UI berbahasa Indonesia (Seimbang, Lunas, Aktivitas, Sweep/Refill, footer "TESTNET ONLY"), alur `/` langsung dashboard, rujukan bagian README yang bisa berganti nama, "auth demo", "vault … pihak ketiga" | Disesuaikan dengan UI Inggris (Balanced, Paid, Recent activity, Moved to savings, Brought back, lencana Testnet), `/` landing → Launch app, rujukan "README", keterbatasan: dompet selain Freighter, kode vault upgradable (manager vault Laci = keeper) |

## 2. Catatan "diganti oleh" pada dokumen sejarah

| File | Catatan |
|---|---|
| `docs/defindex-vault-spike-2026-12-21.md` | Butir 4 ("tidak ada fungsi upgrade") hanya berlaku untuk wasm pertama; diganti oleh `docs/vault-integration-2026-12-21.md` dan spec 7.13 |
| `docs/vault-integration-2026-12-21.md` | Pembayaran "unmatched" sudah tidak dicatat/ditampilkan (`docs/invoice-only-payments-2026-12-21.md`) |
| `docs/feature-test-report.md` | Hasil 2026-12-19; label UI, jumlah tes, kartu Unmatched, "single vault" sudah berubah |
| `docs/web-tests.md` | Teks tombol Indonesia dan bagian "Gerbang API key" adalah riwayat; UI sekarang Inggris |

## 3. Diperiksa dan sengaja dibiarkan

| Lokasi | Alasan |
|---|---|
| `docs/deployments.testnet.json`, `docs/gates/*`, `docs/d3-smoke-*`, `docs/name-deploy-*`, `docs/*-run*.md`, `docs/e2e-run-*` (menyebut `CBMVK2JK…`, "G5 not verified", "unmatched") | Catatan sejarah pada tanggalnya; AGENTS.md melarang mengedit entri deployments. Fakta lama benar pada tanggalnya |
| `scripts/gates/g1-sac.ts`, `g3-vault.ts` (default ke vault tim) | Skrip gate yang memverifikasi vault tim waktu itu; mengubahnya mengubah arti bukti gate |
| `apps/backend/src/testkit.ts`, `state.test.ts`, `set.test.ts` (konstanta `CBMVK2…`) | Alamat kontrak sembarang untuk fixture tes |
| `contracts/treasury/src/lib.rs:5` ("First wasm: no upgrade function … This wasm adds …") | Sudah benar |
| `contracts/registry/src/lib.rs:5`, spec 7.12 ("registry … tanpa fungsi upgrade") | Benar: registry memang tidak punya `upgrade` |
| `docs/spec.md:147,303,668` ("kontrak lama tidak bisa di-upgrade") | Benar untuk wasm pertama; teksnya sudah menyebut wasm baru |
| `docs/spec.md` tabel 8.6 (sebagian endpoint baru hanya di 8.8) | Tidak salah, hanya tersebar |
| Klaim APY di UI (`dashboard`, `reports`, `DashboardParts`) | Tidak ada angka tetap: APY dihitung dari snapshot harga share (`apps/backend/src/yield.ts`) dan "Blend pool rate" dibaca dari pool; kosong ("—"/"Needs 1 hour of vault data") bila belum ada data. Angka 11-13% hanya ada di dokumen bukti (`vault-integration-2026-12-21.md`, 11.6%) |
| Landing: "Is Laci audited? No…", badge "Open source", "Only you can withdraw", FAQ "Is this real money? No" | Sesuai kode dan jujur; tidak ada klaim audited/mainnet/guaranteed/TVL/jumlah pengguna di UI, metadata (`layout.tsx`, `pay/[id]/layout.tsx`), maupun `package.json` (tidak ada `description`) |
| Teks UI | Semua berbahasa Inggris. Alasan keeper dalam bahasa Indonesia disimpan di DB tetapi tidak ditampilkan (`apps/web/lib/activity.ts` membangun teks Inggris dari data rantai) |

## 4. Pemeriksaan secret/PII (nilai tidak dicetak)

| Pemeriksaan | Hasil |
|---|---|
| Pola `S[A-Z2-7]{55}` di pohon file terlacak (`git grep`, semua berkas kecuali `pnpm-lock.yaml`) | 0 kecocokan |
| Pola yang sama di seluruh riwayat (`git log --all -p`, baris tambahan) | 0 kecocokan |
| Token umum (`sk-…`, `ghp_…`, `AKIA…`, blok `BEGIN … PRIVATE KEY`, JWT) di pohon dan riwayat | 0 kecocokan |
| Alamat email gmail/yahoo/hotmail/outlook/icloud di pohon dan riwayat | 0 kecocokan |
| Penugasan `*_SECRET/_API_KEY/_TOKEN/_PASSWORD = <nilai>` di kode terlacak | hanya fixture tes (`apps/backend/src/testkit.ts`, nilai palsu berlabel "test") |
| `.env`, `*.db` terlacak di git | tidak ada; `.env` ter-gitignore |
| Email penulis commit | hanya alamat `users.noreply.github.com` |

## 5. Verifikasi

Dijalankan 2026-12-22 di cabang ini: `pnpm run typecheck` bersih; `pnpm exec eslint apps packages scripts --max-warnings 0` bersih; `pnpm test` 30 file / 410 tes lulus (sebelum dan sesudah perubahan); `TEST_WEB_PORT=3250 TEST_API_PORT=8951 pnpm test:web --no-create`: **69 lulus**, 3 dilewati (tes buat-treasury nyata, dimatikan oleh `--no-create`), 0 gagal. Dua percobaan awal tidak dihitung: satu bentrok port 3150/8851 dengan proses worker lain (EADDRINUSE), satu build Next `.next-e2e` gagal sesaat; build yang sama dijalankan sendiri keluar 0 dan percobaan ulang lulus.

Tidak diverifikasi: tautan eksternal (stellar.expert, GitHub), kebenaran semua angka di dokumen sejarah, dan apakah README yang ditulis ulang worker lain konsisten dengan dokumen ini.

## 6. Tambahan: kartu bukti landing diganti ke vault CAPPFOQN (2026-12-22)

Kartu "Verified on the test network" tadinya memakai 4 tx dari E2E 2026-12-19 run 1 yang masuk/keluar vault tim `CBMVK2JK…` (Moved to savings, Brought back) dan sebuah Refund. Sekarang hanya tx yang terbukti menyentuh vault `CAPPFOQN…`. Tiap hash diperiksa di Horizon testnet (`successful: true`) dan event Soroban-nya dibaca lewat RPC `getTransaction` (tidak ada tx baru yang dijalankan).

| Kartu | Tx | Horizon | Bukti keterkaitan dengan vault CAPPFOQN | Sumber catatan |
|---|---|---|---|---|
| Invoice paid, +300.00 USDC | `9afa21b67aa4e759…fca5251` (ledger 6358699) | successful | Event `transfer` 300 USDC (`to_muxed_id` 1002) ke treasury shop B `CC6JJGHG…`; tx ini sendiri tidak menyentuh vault, tapi treasury yang sama menyetor ke CAPPFOQN di kartu berikutnya | `vault-integration-2026-12-21.run.txt` |
| Moved to savings, 200.00 USDC | `be910f9f6db7f42971cd4e15ad1fc79ef055946a3a71866d525cc80f4d353580` (6358701) | successful | Event `swept` (op 300 → 100, amount 200) + `DeFindexVault deposit` dan `mint` di CAPPFOQN, lalu `BlendStrategy deposit` dari CAPPFOQN | `vault-integration-2026-12-21.run.txt` |
| Invested in Blend, 100.00 USDC | `0507b45f5ec23b9c4bc95ac8a93144f34e957aa986a05d72e303603f328f9fd2` (6357643) | successful | Event `DeFindexVault rebalance` di CAPPFOQN dan `BlendStrategy deposit` dari CAPPFOQN; ditandatangani akun keeper. Ini tes vault, bukan toko | `defindex-vault-spike-2026-12-21.run.txt` |
| Withdrawn from vault, 29.99 USDC | `3928cb0cd5a8b1d9fc4bf8650e27d072df7b47ae14192140773b9809fc651625` (6357651) | successful | Event `burn` shares dan `DeFindexVault withdraw` di CAPPFOQN, `BlendStrategy withdraw`; akun penarik = akun uji, bukan treasury. Ini tes vault, bukan refill treasury | `defindex-vault-spike-2026-12-21.run.txt` |

Dihapus: kartu **Refund** (tidak ada tx refund yang menyentuh CAPPFOQN) dan kartu "Brought back" versi treasury (tidak ada refill treasury dari CAPPFOQN yang tercatat; kartu itu diganti penarikan vault yang labelnya jujur menyebut "vault test"). Label tiap kartu hanya menyatakan apa yang dilakukan tx (angka dari event `swept`, `rebalance`, `withdraw`). Tes T-HOME-03 sekarang mencocokkan hash dan jumlah dengan kedua file log tersebut, bukan dengan `e2e-run-2026-12-19.md`.

**Temuan tambahan: hash salah di catatan.** `docs/vault-integration-2026-12-21.md` (dan baris PASS di `…move-run.txt`, log tidak diedit) menyebut `5f18c56d…` sebagai "sweep berikutnya masuk ke vault baru". Horizon/RPC menunjukkan `5f18c56d…` (ledger 6359088) adalah sweep PERTAMA 300 USDC ke vault lama `CBMVK2JK…`; sweep sesudah `set_vault` adalah `585c8241676c62def81f965cdd0c66d83f2eea402bcc599316a984f85b581fe7` (ledger 6359095, event `swept` op 4.0 → 1.0, menyentuh CAPPFOQN). Teks di `vault-integration-2026-12-21.md` sudah dikoreksi dengan catatan; hash lama tidak dipakai di mana pun. Hash `1fe5468e…` (exit) dan `68ec2e25…` (event `vault` old CBMVK2JK → new CAPPFOQN) benar.

**Verifikasi bagian 6 (2026-12-22):** `pnpm run typecheck` bersih; `pnpm exec eslint apps packages scripts --max-warnings 0` bersih; `pnpm test` 30 file / 410 tes lulus (T-HOME-03 versi baru termasuk); `TEST_WEB_PORT=3350 TEST_API_PORT=9051 pnpm test:web --no-create`: 69 lulus, 3 dilewati, 0 gagal. Tidak diverifikasi: tx diperiksa di Horizon/RPC testnet pada 2026-12-22 saja; tx kartu 3 dan 4 adalah tes vault (akun keeper dan akun uji), bukan aksi sebuah toko.

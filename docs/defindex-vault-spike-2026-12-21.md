# Spike vault DeFindex milik sendiri → Blend (testnet), 2026-12-21

> Catatan 2026-12-22: butir 4 di bagian kesimpulan ("tidak ada fungsi upgrade") berlaku hanya untuk treasury dari wasm pertama (`180c51ac…`). Wasm baru (`95f96209…`) punya `set_vault` dan `upgrade` hanya-owner; diganti oleh `docs/vault-integration-2026-12-21.md` dan spec 7.13. Vault `CAPPFOQN…` kini menjadi default (`.env.example`).

Status: **terbukti** — vault buatan kita menyetor ke pool Blend TestnetV2 dan harga share naik secara nyata.
Tidak ada kode aplikasi (`apps/*`, `contracts/*`) yang diubah. Skrip: `scripts/spike/defindex-vault.ts` (aksi) dan
`scripts/spike/defindex-vault-read.ts` (baca-saja). Log mentah semua langkah (termasuk hash): `docs/defindex-vault-spike-2026-12-21.run.txt`.

## 1. Alamat

| Peran | Alamat |
|---|---|
| **Vault baru** (`DEFINDEX_VAULT_NEW`) | `CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN` (wasm vault sama dengan vault lama: `f345228d…16be`) |
| Factory | `CDSCWE4GLNBYYTES2OCYDFQA2LLY4RBIAX6ZI32VSUXD7GO6HRPO4A32` |
| Aset | USDC SAC `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` |
| Strategi (dipakai) | `USDC Blend Strategy` `CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY` |
| Pool Blend | TestnetV2 `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF` |
| Roles 0/1/2/3 (emergency / fee receiver / manager / rebalance) | semuanya KEEPER `GB2IVLLWQVADONCJJS6RH6CM4XP3F4L4IQH2MWUVGVHJOYJYQUCK554P` |
| `vault_fee` / `upgradable` | 0 / false |
| Penyetor uji (akun baru, bukan kunci pemilik) | `GDRWUU2BCEDU3XZOIM7VDSZCA4F4EWJTWAPLUB64NLYIEBXYDWGCH3OU` |
| Instans spike-vault (peniru treasury) | `CAAJOITR5XVNXAGINTSHE5GZ52K3AWZUY5ZTMXBO63VYXE6YHDMBOHDW` (owner = keeper) |
| Vault lama (tidak disentuh) | `CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN`, manager DeFindex |

## 2. Langkah 1 — Factory

- Interface dibaca dari kontrak on-chain (spec wasm lewat RPC, `contract.Client.from`; CLI `stellar` tidak terpasang). Signature persis:
  `create_defindex_vault(roles: Map<u32,address>, vault_fee: u32, assets: Vec<AssetStrategySet>, soroswap_router: address, name_symbol: Map<string,string>, upgradable: bool) -> Result<address,FactoryError>`;
  `AssetStrategySet{address, strategies: Vec<Strategy{address,name,paused}>}`; `name_symbol` berkunci `"name"` dan `"symbol"`.
  Juga ada `create_defindex_vault_deposit(caller, …, amounts)`.
- **Akun biasa boleh.** `create_defindex_vault` tidak punya `require_auth` admin; keeper (akun biasa) berhasil. Admin factory hanya untuk setter (`set_*`). Factory sudah membuat 488 vault.
- `soroswap_router` wajib (argumen konstruktor): `CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD` (tabel alamat testnet di docs DeFindex; sama dengan `router` di config strategi).
- **Jebakan yang ditemukan:** nama vault diberi awalan `DeFindex-Vault-` (15 karakter) lalu ditulis ke metadata token. Nama `"Laci USDC Vault (spike)"` membuat konstruktor vault *trap* (`UnreachableCodeReached` → ke pemanggil muncul sebagai `Error(Context, InvalidAction)`, tanpa pesan jelas). Hasil bisect lewat simulasi (varian lain tetap gagal: fee 100, upgradable=true, strategi ke-2):

  | `name` | hasil simulasi |
  |---|---|
  | `Laci USDC Vault (spike)` (23) | gagal |
  | `Laci` (4), `LaciUSDC` (8) | OK |
  | `Laci USDC` (9, dipakai) | OK (tx nyata sukses) |

  Praktis: awalan + nama harus ≤ 32 byte. Jaga `name` ≤ ~17 karakter.
- Strategi (storage instance dibaca via RPC): `CALLOM5I…FSUY` memiliki `Config.pool = CCEBVDYM…4HGF` (TestnetV2), `reserve_id=3`, asset = USDC SAC → **strategi yang benar**. `CDY2C6TL…DXIF` (v2.1) menunjuk pool lain `CB3447A4…OA52Q`, jadi tidak dipakai/tidak perlu dites.

## 3. Hash transaksi (semua dicek di Horizon testnet: `successful: true`)

| # | Langkah | Hash | Ledger |
|---|---|---|---|
| 1 | `create_defindex_vault` (keeper) | `3b908376e2f4a77abff5d003ac370c2b62fc00150b297bd06dd079b06828b5ef` | 6357630 |
| 2 | klaim faucet Blend (penyetor) → 1.000 USDC | `530ca3af92a4de7a0a98a51bb08f74bd71dbc11ae20388c02e81784fadfb87d6` | 6357637 |
| 3 | `deposit` 100 USDC `invest=true` (pertama) | `017713acb81ca9fcb3e514a3014a1132f02a79abf14a951646c7e598894001b5` | 6357640 |
| 4 | `rebalance` `Invest(CALLOM…, 100 USDC)` | `0507b45f5ec23b9c4bc95ac8a93144f34e957aa986a05d72e303603f328f9fd2` | 6357643 |
| 5 | `deposit` 50 USDC `invest=true` | `584184a7d3f254f6b0b55e5c12d12d7001b98a75266a61f248f72691a00dce85` | 6357646 |
| 6 | `withdraw` 20% shares | `3928cb0cd5a8b1d9fc4bf8650e27d072df7b47ae14192140773b9809fc651625` | 6357651 |
| 7 | deploy instans spike-vault (owner keeper) | `83c1832f7664ded794433a973db85f6c22aed880299d770697517fdaf6059d97` | 6357666 |
| 8 | USDC penyetor → spike (30) | `66fe19b655a6dfaae1e4956c5eee970efc06106bab1931815f1625ec448cfeb2` | 6357667 |
| 9 | spike `vault_deposit` 30 (invest=true, pemanggil kontrak) | `5da8e9ec7d30f3d7b5c01ab1dfe4b2f9befda908cd220cabc9aacc5925e83c65` | 6357668 |
| 10 | spike `vault_withdraw` semua share | `83ac2ebb3f7d35f64f6b52757a080bfcfab0524ae9ae0ab4a07347d81732921a` | 6357669 |
| 11 | spike `pay_out` → penyetor | `1ed65cfc961333d0b5132b121f62892183d899d7bbbaebc650cb4b9369ab1745` | 6357670 |
| 12 | `withdraw` 100% share penyetor | `eaa1d759b4b3f8b61a9e0caf6a34956186bc1b63192306ae0e240c26900866d4` | 6358099 |
| 13 | `deposit` 20 USDC `invest=true` (setelah keluar penuh) | `19a44882e71bc8fa1779886766ed160219d46c37c3a6f74c26869478c6ecb8c9` | 6358103 |

## 4. Langkah 2–4 — setor, invest, setoran berikutnya, tarik (angka dari chain)

| Kejadian | idle | invested | supply share | Catatan |
|---|---|---|---|---|
| Setelah deposit #1 (100 USDC, `invest=true`) | 100,0000000 | 0 | 1.000.000.000 | **tetap idle** (vault baru belum punya alokasi); 1000 share terkunci |
| Setelah `rebalance Invest` 100 USDC | 0 | **99,9999999** | — | `b_supply` pool 1.879.792.838.684 → 1.880.717.652.716 (**+924.814.032 b-token** × b_rate 1,0813 ≈ 100 USDC) |
| Setelah deposit #2 (50 USDC, `invest=true`) | **0** | 100,0000040 → **150,0000060** | 1.499.999.970 | **otomatis ter-invest, tanpa rebalance lagi** |
| Setelah withdraw 20% (299.999.794 share) | 0 | 150,0000150 → 120,0000369 | 1.200.000.176 | diterima 29,9999841 USDC ≥ perkiraan 29,9999829 |
| Spike (kontrak) deposit 30 `invest=true` | 0 | 120,0000756 → 150,0000780 | — | otomatis ter-invest; withdraw semua → out 30,0000005 |
| Penyetor withdraw 100% | 0 | 120,0010807 → 0,0001001 | 1000 | tersisa debu 1001 unit + 1000 share terkunci |
| Deposit 20 USDC lagi (`invest=true`) | 0 | 0,0001001 → **20,0001000** | 199.801.199 | **tetap otomatis ter-invest** walau sebelumnya nol (debu menjaga alokasi) |

Kesimpulan langkah 3: **keeper cukup memanggil `rebalance` satu kali** (deposit pertama). Setelah itu setiap `deposit(invest=true)` mengikuti alokasi vault. Bahkan setelah penarikan penuh, debu 1001 unit yang terkunci menjaga alokasi ke strategi.

## 5. Langkah 4 — kecocokan alur treasury

`contracts/treasury/src/vault.rs` memanggil `deposit(&[x], &[x*995/1000], &self, &true)` (dengan `authorize_as_current_contract` untuk `USDC.transfer(self→vault, x)`), dan `withdraw(shares, [need*999/1000], &self)` dengan `shares = ceil(need*shares_owned/value)`.
Treasury asli **tidak** di-deploy (tidak boleh menyentuh treasury pemilik, dan tidak ada setter vault). Sebagai gantinya, instans baru `spike-vault` (kontrak G3 yang meniru panggilan persis di atas; wasm `b3c6879b…bf2c` sudah ter-install) dijalankan dengan owner = keeper:
- `vault_deposit(invest=true)` 30 USDC dari **pemanggil kontrak** → sukses, otomatis ter-invest (baris 9), toleransi min 99,5% terpenuhi (minted shares sesuai).
- `vault_withdraw(shares, min_out = 99,9% nilai)` → sukses, `out=300000005` ≥ nilai (baris 10). Penarikan menarik dari strategi Blend (invested turun 150,0000780 → 120,0000804).
Toleransi 0,5% (deposit) dan 0,1% (withdraw) cukup: selisih pembulatan yang teramati hanya beberapa stroop. **Belum dites:** treasury sungguhan (kode Rust treasury) terhadap vault baru.

## 6. Langkah 5 — yield nyata

Penyetor memegang ±120 USDC di vault selama pengamatan. Harga share = `total_amount / total_supply` dari `fetch_total_managed_funds`. t0 = 00:12:03Z, poll tiap 5 menit.

| t (menit) | harga share (USDC) | total (stroop) | b_rate pool | APY linear harga vs t0 | APY linear b_rate vs t0 | util pool | supply APR pool (rumus) |
|---|---|---|---|---|---|---|---|
| 0,0 | 1,0000001817 | 1.200.000.394 | 1.081.298.667.994 | — | — | 79,75% | 12,70% |
| 5,0 | 1,0000014092 | 1.200.001.867 | 1.081.299.995.666 | 12,80% | 12,80% | 79,75% | 12,70% |
| 10,1 | 1,0000026167 | 1.200.003.316 | 1.081.301.301.591 | 12,70% | 12,70% | 79,75% | 12,70% |
| 15,1 | 1,0000038175 | 1.200.004.757 | 1.081.302.600.283 | 12,63% | 12,64% | 79,36% | 12,35% |
| 20,2 | 1,0000049925 | 1.200.006.167 | 1.081.303.870.699 | 12,54% | 12,54% | 79,36% | 12,35% |
| 25,2 | 1,0000061550 | 1.200.007.562 | 1.081.305.127.398 | 12,45% | 12,45% | 78,97% | 12,01% |
| 30,3 | 1,0000072975 | 1.200.008.933 | 1.081.306.362.923 | **12,36%** | 12,36% | 78,97% | 12,01% |

- Harga share naik monoton, **identik dengan pertumbuhan `b_rate`** pool → yield datang langsung dari bunga lender Blend (bukan mock). APY terannualisasi linear ≈ **12,4–12,8%** (menurun pelan karena utilisasi turun 79,8% → 79,0%), sejalan dengan perkiraan bunga lender pool ≈ 12–12,7%.
- Hasil nyata di akun: penyetor mulai 1000 USDC, akhir 1000,0009698 + 20 USDC deposit ulang → keuntungan bersih +0,0009698 USDC dari sekitar 120 USDC selama ±37 menit (≈ 0,0008% — kecil dalam nominal, tetapi konsisten dengan ~12,5%/tahun).
- Catatan: `defindex_fee` factory = 2000 bps (20%), tetapi itu bagian dari *vault fee*; dengan `vault_fee = 0` tidak ada pemotongan yang teramati (`get_fees` = `[0, 2000]`, `report().locked_fee = 0`). Jika nanti `vault_fee > 0`, harga share akan lebih lambat dari b_rate.
- Pengamatan berhenti di 30 menit (7 titik), cukup memenuhi syarat minimum; belum ada pengamatan multi-jam.
- Skrip `watch` pada run ini memakai harga 1e7 (terlalu kasar: label APY di `run.txt` 13,58% dst. berlebih karena pembulatan); sudah diganti ke skala 1e12 dan kolom di atas dihitung ulang dari harga eksak dan `b_rate`.

## 7. Langkah 6 — apa yang bisa dibaca UI dari chain saja (`defindex-vault-read.ts`)

Semua lewat simulasi RPC (tanpa kunci, tanpa DB):

| Data UI | Panggilan |
|---|---|
| idle vs invested vs total | `vault.fetch_total_managed_funds()` → `[{idle_amount, invested_amount, total_amount, strategy_allocations[{strategy_address, amount, paused}]}]` |
| harga share | `total_amount / vault.total_supply()` (skala 1e12 di skrip; jangan float untuk uang) |
| nilai posisi sebuah akun/treasury | `vault.balance(addr)` → `vault.get_asset_amounts_per_shares(shares)` |
| utilisasi | `pool.get_reserve(usdc).data`: `d_supply*d_rate / (b_supply*b_rate)` (b_rate/d_rate 12 desimal) |
| bunga borrow | kurva Blend 3 segmen dari `reserve.config` (`util=0,70`, `r_base=0,0005`, `r_one=0,03`, `r_two=0,10`, `r_three=1,00`) dikali `ir_mod` (skala 7 desimal di pool ini) |
| bunga lender (APY tampilan) | `borrowApr × utilisasi × (1 − bstop_rate)`, `bstop_rate` dari `pool.get_config()` (=10%) |
| APY realisasi | selisih harga share antar dua sampel, diannualisasi linear (`linearApy`) |

Pembacaan kurva dikalibrasi terhadap data: hasil 12,74% saat `b_rate` nyata tumbuh 12,8%. Catatan: skala `ir_mod` (7 desimal) disimpulkan dari data, bukan dari spesifikasi.

## 8. Terbukti / belum

**Terbukti (hash + angka di atas):**
1. Akun biasa boleh membuat vault lewat factory testnet; vault dengan manager = keeper berjalan.
2. Strategi `CALLOM…` benar-benar menyetor ke pool TestnetV2 (`b_supply` pool naik ≈ setara 100 USDC).
3. Deposit pertama tetap idle; satu `rebalance Invest` mengaktifkan alokasi; deposit berikutnya (akun maupun kontrak) otomatis ter-invest.
4. Withdraw sebagian dan penuh mengembalikan USDC, `invested` turun; toleransi 0,5% / 0,1% milik treasury cukup.
5. Harga share naik selaras `b_rate` Blend (≈12,4–12,8%/tahun linear pada 30 menit).

**Belum / batasan:**
- Treasury Rust asli belum dijalankan terhadap vault baru (hanya peniru G3 dengan panggilan identik).
- Indexer/backend belum dites dengan vault baru (lihat rekomendasi: filter D8 membandingkan `from == DEFINDEX_VAULT`).
- Hanya 30 menit; belum ada pengamatan jam/hari, belum ada `harvest` (strategi dikelola keeper DeFindex `GDOFDSMF…`, klaim BLND tidak diuji).
- Likuiditas withdraw dibatasi pool: supply ≈ 203k USDC vs borrow ≈ 162k USDC (utilisasi ~79%) → penarikan besar bisa gagal bila utilisasi mendekati `max_util` 95%. Strategi ini juga dipakai vault DeFindex lain (±110k USDC) — saldo per vault terpisah (share per `from`), tetapi likuiditas pool bersama.
- Pool/strategi testnet bukan jaminan mainnet; testnet bisa di-reset berkala (docs DeFindex menyebut reset terjadwal 16 Des 2026, alamat harus dicek ulang bila itu terjadi).

## 9. Rekomendasi arsitektur langkah berikutnya

1. **Pakai vault baru** `CAPPFOQN…F4WN`; manager/rebalance = keeper (`KEEPER_SECRET`), jadi keeper (kunci yang sudah ada di backend) memegang `rebalance`. Tidak perlu kunci pemilik.
2. **Kapan rebalance:** sekali setelah deposit pertama ke vault (instruksi `Invest(strategi, idle)`); sesudahnya tidak perlu karena `deposit(invest=true)` mengikuti alokasi. Keeper hanya perlu cek berkala: bila `fetch_total_managed_funds.idle_amount` > ambang (mis. saat strategi pernah di-pause atau ada transfer langsung USDC ke vault), panggil `rebalance(caller=KEEPER, [Invest(strategi, idle)])`. Tidak ada LLM di jalur ini (AGENTS.md #9), keputusannya deterministik dari chain.
3. **Mengganti `DEFINDEX_VAULT`:** isi `DEFINDEX_VAULT` di `.env` backend dengan alamat baru (sebelum itu `DEFINDEX_VAULT_NEW` sudah ditambahkan sebagai baris publik). Nilai itu dipakai `apps/backend/src/config.ts`, `sponsor/create.ts` (deploy treasury baru), indexer, `scripts/lib/deploy.ts`, dan `docs/deploy.md`/`docs/spec.md` (dokumen perlu diperbarui lebih dulu sesuai AGENTS.md #11).
4. **Treasury lama tidak bisa diarahkan ke vault baru:** kontrak treasury menyimpan `Key::Vault` di konstruktor dan tidak punya setter (tidak ada fungsi upgrade, spec 3.2 #5). Jalur migrasi: (a) `vault_withdraw_all` pada treasury lama (dana kembali ke treasury; saldo di vault lama sebesar ±5.682 USDC idle tidak menghasilkan apa pun), (b) deploy treasury baru dengan `vault = CAPPFOQN…` (entri baru di `docs/deployments.testnet.json`, jangan edit entri lama), (c) pindahkan saldo/arahkan invoice baru ke treasury baru. Treasury lama tetap bisa dipakai tetapi tanpa yield.
5. **Hal yang harus diuji sebelum mengganti produksi:** satu putaran E2E (sweep → refill → withdraw → refund) dengan treasury baru ke vault baru; cek aturan indexer D8 (`from == vault` diabaikan) karena indexer saat ini hanya memahami satu alamat vault; bila treasury lama dan baru hidup bersamaan, indexer perlu daftar vault (atau satu instans per konfigurasi).
6. **UI APY:** tampilkan APY realisasi dari selisih harga share (data nyata) dan, sebagai estimasi, bunga lender dari `get_reserve` + `get_config`; beri label bahwa angkanya variabel (utilisasi pool berubah) dan pool testnet.
7. **Operasional:** biarkan 1000 share + debu terkunci (jangan dicoba dikeluarkan); batasi `name` vault ≤ 17 karakter bila membuat vault lagi; bila `vault_fee` diaktifkan, hitung ulang APY tampilan.

## 10. Keadaan akhir testnet (untuk pemilik)

Penyetor uji masih memegang ±20 USDC di vault baru (ter-invest, terus menghasilkan) dan ±1.000 USDC bebas; instans spike-vault kosong. Semua milik akun uji sekali-pakai/keeper; kunci hanya di `.env` lokal (gitignored). Kunci OWNER_SECRET tidak dipakai; vault lama, treasury toko pemilik, dan DB utama tidak disentuh.

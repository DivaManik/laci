# Laci — Autopilot Kas Merchant di Stellar — Spesifikasi Build MVP (untuk manusia & AI agent)

> **Nama proyek: Laci** (dipilih pemilik 2026-12-19). Tagline: "The cash drawer that pays itself interest". Gunakan nama repo `laci` (bukan `merchant-autopilot` di Bagian 5).

> Hackathon: **Stellar Hacks: Full Orbit** (DoraHacks) — deadline **2026-12-29 20:00 UTC = 30 Des 03:00 WIB**.
> Target internal: **submit 2026-12-29 16:00 UTC** (4 jam cadangan).
> Versi dokumen: 2026-12-19 (klaim usang dibetulkan 2026-12-22, lihat `docs/stale-claims-2026-12-22.md`). Bahasa: Indonesia, identifier teknis dalam bahasa Inggris.
> Penanda: ✅ = sudah dicek (ada & aktif di testnet), ⚠️ = BELUM diverifikasi (wajib dicek hari 1), 🧪 = mock/tiruan (wajib dilabeli jujur).

---

## 0. Cara memakai dokumen ini

1. **AI agent: baca Bagian 16 (Aturan untuk AI agent) dulu**, lalu Bagian 2 (fakta vs gate), lalu kerjakan sesuai urutan Bagian 11 (rencana per hari).
2. Setiap fitur punya **ID** (F-xx) dan setiap tes punya **ID** (T-xx). Commit message & PR menyebut ID-nya.
3. Hari 1 adalah **hari gate**: 5 hal yang belum pasti (G1–G5) harus dibuktikan dengan skrip kecil. Kalau gagal, ikuti pohon keputusan di Bagian 14 — **jangan diam-diam mengganti dengan mock**.
4. "Proyek sudah berjalan" didefinisikan di Bagian 13 — itu checklist yang harus hijau semua sebelum submit.

---

## 1. Produk

### 1.1 Masalah (bahasa sederhana)
Toko/merchant yang menerima USDC di Stellar punya 2 masalah:
1. **Mencocokkan pembayaran** — 10 pelanggan bayar ke 1 alamat yang sama, toko bingung "uang ini untuk invoice yang mana?". Memo sering lupa diisi.
2. **Uang menganggur** — saldo USDC numpuk di dompet tanpa hasil, padahal sebagian besar tidak dipakai minggu ini.

### 1.2 Solusi (1 kalimat)
Setiap invoice dapat **alamat bayar unik (W-address / muxed contract address)** yang otomatis dicocokkan, dan **kelebihan kas otomatis disimpan ke vault yield DeFindex** lalu ditarik kembali saat kas operasional menipis — dengan aturan berupa **angka**, bukan AI.

### 1.3 Pengguna
| Peran | Apa yang dia lakukan |
|---|---|
| **Merchant (owner)** | Buat invoice, lihat status, atur preset kas, tarik dana, refund. |
| **Pembayar (payer)** | Buka link/QR, bayar USDC dengan dompet. |
| **Keeper (bot)** | Proses backend yang memanggil `sweep`/`refill` (siapa saja boleh, permissionless). |
| **Juri / pengamat** | Lihat dashboard, tx hash di stellar.expert, README. |

### 1.4 Ruang lingkup
**MVP (P0, wajib):**
- F-01 Kontrak Treasury (penampung kas per merchant) di testnet.
- F-02 Buat invoice → W-address unik + QR + link bayar.
- F-03 Halaman bayar (payer) dengan dompet.
- F-04 Indexer: baca event transfer USDC, cocokkan `to_muxed_id` → invoice.
- F-05 Status invoice: menunggu / lunas / kurang bayar / kelebihan / kedaluwarsa / perlu ditinjau / tak dikenal.
- F-06 Aturan kas (5 angka) + 3 preset.
- F-07 `sweep` otomatis (kelebihan → vault DeFindex).
- F-08 `refill` otomatis (vault → kas operasional).
- F-09 Keeper deterministik + teks alasan dari template.
- F-10 Dashboard merchant (saldo, invoice, aktivitas, link tx).
- F-11 Tarik dana (withdraw) oleh owner, otomatis menarik kekurangan dari vault.
- F-12 Refund (kelebihan bayar dikembalikan ke pengirim asal).
- F-13 README jujur + AGENTS.md + "How to run" + daftar contract ID & tx hash.

**P1 (kalau waktu cukup):** ~~F-14 Ekspor CSV~~ (sudah ada: halaman `/reports`, bagian 9.1), F-15 buffer berbasis jadwal pembayaran (payout terjadwal), F-16 factory multi-merchant, F-17 registry invoice on-chain.

**Di luar lingkup (JANGAN dibuat):** fiat on/off-ramp, KYC, token tiruan buatan sendiri (kecuali fallback yang dilabeli), oracle sendiri, LLM/AI untuk keputusan, lintas-chain (CCTP — ditunda pemilik), mainnet.

---

## 2. Fakta terverifikasi vs gate yang belum pasti

### 2.1 ✅ Sudah dicek (stellar.expert, testnet, 2026-12-19)
| Komponen | Alamat testnet |
|---|---|
| DeFindex factory | `CDSCWE4GLNBYYTES2OCYDFQA2LLY4RBIAX6ZI32VSUXD7GO6HRPO4A32` |
| DeFindex vault USDC (vault tim DeFindex, dipakai gate G1–G3) | `CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN` (wasm `f345228d…16be`). Tidak meng-invest dan bukan vault toko baru; vault milik Laci: `CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN` (`docs/vault-integration-2026-12-21.md`) |
| DeFindex vault XLM | `CCLV4H7WTLJQ7ATLHBBQV2WW3OINF3FOY5XZ7VPHZO7NH3D2ZS4GFSF6` |
| Strategi USDC_blend | `CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY` |
| Strategi USDC_blend-v2.1 | `CDY2C6TLNPDNETNU5Z6764MJ7WXOX7EB77YGH6HT73XCWA6ANFZJDXIF` |
| Blend TestnetV2 pool | `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF` |
| Blend test USDC | `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` |
| XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Soroswap router | `CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD` |

Sumber alamat: `github.com/paltalabs/defindex/public/testnet.contracts.json`, `github.com/blend-capital/blend-utils/testnet.contracts.json`. **Alamat bisa berubah kalau testnet di-reset — selalu baca ulang dari file itu saat D1.**

**Muxed contract address (CAP-84, Protocol 30 "Bell")** ✅ terdokumentasi resmi (developers.stellar.org → "send and receive C accounts"):
- W-address = alamat kontrak C + ID u64.
- **Hanya** berlaku sebagai argumen `to` di `transfer` milik **Stellar Asset Contract (SAC)**.
- ID muncul di event transfer sebagai `to_muxed_id`.
- SAC **tidak menjalankan kode apa pun** di kontrak penerima → kontrak kita **tidak tahu** ada uang masuk. Pencocokan **harus off-chain** dari event.
- Kontrak penerima **wajib** punya fungsi sendiri untuk memindahkan dana keluar (kalau tidak, dana terkunci selamanya).
- Contoh repo: `github.com/fazzatti/c-address-payment-examples`.

**Versi (tab Resources hackathon):** Stellar CLI 30.0.1, soroban-sdk (Rust) 30.0.0, `@stellar/stellar-sdk` 17.4.0, Node ≥ 22.12.

### 2.2 ⚠️ Gate hari 1 (WAJIB dibuktikan dengan skrip, hasil dicatat di `docs/gates.md`)
| ID | Pertanyaan | Cara cek | Lulus jika |
|---|---|---|---|
| **G1** | Aset vault USDC DeFindex itu SAC? | Panggil `get_assets` / baca config vault → alamat aset. Bandingkan dengan `stellar contract id asset --asset USDC:<issuer> --network testnet`. Atau `stellar contract info interface --id <aset>` lalu cek nama/`admin`. | Alamat aset = hasil `contract id asset` dari aset klasik → SAC. |
| **G2** | Transfer ke W-address menghasilkan `to_muxed_id`? Bentuk JSON-nya? | Deploy kontrak dummy, buat W-address id=1001, `transfer` 1 USDC dari akun tes, ambil event via RPC `getEvents`. Simpan raw JSON ke `docs/gates/g2-event.json`. | Event ada, `to` = alamat C kontrak, ID 1001 terbaca. |
| **G3** | Kontrak bisa `deposit` & `withdraw` di vault DeFindex? | Kontrak spike `spike-vault` yang memanggil `vault.deposit(...)` dengan `from = current_contract_address()`, pakai `env.authorize_as_current_contract` untuk transfer USDC bersarang. Lalu `withdraw`. | Dua tx sukses, saldo share > 0 lalu kembali ~0. |
| **G4** | Dari mana dapat USDC tes untuk aset itu? | Cek: faucet Circle testnet, faucet Blend (`blend-utils` mint), swap XLM→USDC lewat Soroswap. | Akun tes punya ≥ 2.000 USDC tes. |
| **G5** | Dompet (Stellar Wallets Kit: Freighter/Varial, xBull, dll.) bisa tanda-tangan tx dengan argumen W? JS SDK 17.4.0 bisa encode/decode W? | `Address.fromString('W...')` → `toScVal()`; bangun tx `transfer`, minta sign via wallet di browser. | Tx tersign & sukses di testnet. |

> **Hasil D1 (2026-12-19): G1–G4 LULUS, G5 sebagian (SDK ✅, dompet menunggu tes manual).** *Diperbarui: G5 dompet LULUS untuk Freighter pada 2026-12-19 (`docs/gates.md`); dompet lain belum dites.* Detail, tx hash & fixture: `docs/gates.md`. Koreksi dari hasil gate: (1) `Address.muxedContract` di SDK 17.4.0 menerima 40 byte mentah (contract id + mux id u64 big-endian), bukan `(C,id)`; (2) event transfer: topik `to` = alamat C biasa, data = `map{amount:i128,to_muxed_id:u64}`; (3) auth deposit: transfer bersarang `usdc(self→VAULT)`; (4) share vault ≠ 1:1 (≈1,0005 USDC/share) → refill harus lewat `get_asset_amounts_per_shares`; (5) pin `soroban-sdk = "=30.0.0"`; di Windows pakai toolchain Rust `stable-x86_64-pc-windows-msvc`.

**Interface vault DeFindex (terverifikasi di gate G1/G3, `docs/gates/g3-vault-interface.rs`; dibaca dengan `stellar contract info interface --id CBMVK2…DWHN --network testnet`):**
```
deposit(amounts_desired: Vec<i128>, amounts_min: Vec<i128>, from: Address, invest: bool) -> (Vec<i128>, i128, Option<...>)
withdraw(withdraw_shares: i128, min_amounts_out: Vec<i128>, from: Address) -> Vec<i128>
balance(id: Address) -> i128                 // share token (vault = token SEP-41)
total_supply() -> i128
get_asset_amounts_per_shares(vault_shares: i128) -> Vec<i128>
fetch_total_managed_funds() -> ...
get_assets() -> Vec<AssetStrategySet>
```
Kalau signature berbeda: **ikuti hasil `contract info interface`**, perbarui dokumen ini, jangan menebak.

---

## 3. Arsitektur

### 3.1 Gambaran besar
```
                    ┌──────────────────────────── STELLAR TESTNET ─────────────────────────────┐
                    │                                                                           │
 Payer wallet ──────┼─► USDC SAC.transfer(from=payer, to=W(treasury, invoiceId), amt)           │
 (Freighter/xBull)  │        │  event: transfer {from, to=C(treasury), amount, to_muxed_id}     │
                    │        ▼                                                                  │
                    │   ┌─────────────┐  sweep()  ┌──────────────────┐  invest  ┌─────────────┐ │
                    │   │  Treasury   │──────────►│ DeFindex Vault   │─────────►│ Strategy →  │ │
                    │   │  (kontrak   │◄──────────│ USDC (share token)│◄────────│ Blend pool  │ │
                    │   │   kita)     │  refill() └──────────────────┘          └─────────────┘ │
                    │   └─────────────┘                                                         │
                    │     ▲    │ withdraw()/refund() (owner only)                               │
                    └─────┼────┼────────────────────────────────────────────────────────────────┘
                          │    ▼
        Keeper (tx sweep/refill)   Merchant wallet
                          │
 ┌────────────────────────┴──────────── BACKEND (1 proses Node) ─────────────────────────────┐
 │  indexer (poll getEvents)  →  SQLite (cache, bisa dibangun ulang)  ←  api (Fastify)        │
 │  keeper (loop 30 dtk: preview → sweep/refill)                                               │
 └──────────────────────────────────────────────┬─────────────────────────────────────────────┘
                                                │ REST JSON
                              ┌─────────────────┴────────────────┐
                              │ Web (Next.js): Dashboard + /pay   │
                              └───────────────────────────────────┘
```

### 3.2 Prinsip desain (dari pola Cermin)
1. **Rantai = sumber kebenaran, DB = cache.** Hapus DB → jalankan indexer dari ledger awal → hasil harus sama persis (tes T-IDX-08).
2. **Strategi = angka, bukan kode.** 5 angka tervalidasi; preset hanya mengisi angka.
3. **Aksi permissionless, uang hanya ke tempat aman.** `sweep`/`refill` bisa dipanggil siapa saja, tapi hanya bisa memindahkan dana antara treasury ↔ vault yang sudah dikonfigurasi. Tidak bisa ke alamat lain.
4. **Hanya owner yang bisa mengeluarkan uang** (withdraw/refund/ubah parameter/pause).
5. **Kontrak lama (wasm pertama) tidak bisa di-upgrade dan tidak punya setter vault.** Wasm baru (2026-12-21, permintaan pemilik) punya `set_vault` dan `upgrade`, keduanya hanya owner (lihat 7.4, 7.13). Treasury yang sudah dideploy dengan wasm lama tetap tanpa fungsi itu selamanya.
6. **Keeper deterministik**, tanpa LLM. Alasan = string template berisi angka.
7. **Kejujuran:** apa pun yang mock diberi label di UI & README.

### 3.3 Kenapa invoice off-chain di MVP
SAC tidak memanggil kontrak penerima, jadi kontrak tidak bisa menandai invoice "lunas" sendiri. Registry on-chain (P1, F-17) hanya menyimpan `id → amount, due, merchant` agar bisa diverifikasi publik; status tetap dihitung dari event.

---

## 4. Teknologi & versi
| Lapisan | Pilihan | Versi | Catatan |
|---|---|---|---|
| Kontrak | Rust + `soroban-sdk` | 30.0.0 | target `wasm32v1-none` (ikuti `stellar contract build`) |
| CLI | `stellar` CLI | 30.0.1 | deploy, bindings, `contract info` |
| Bahasa backend | TypeScript, Node | ≥ 22.12 | `"type": "module"` |
| SDK JS | `@stellar/stellar-sdk` | 17.4.0 | RPC client, XDR, Address |
| API | Fastify | 5.x | + `@fastify/cors` |
| DB | SQLite via `better-sqlite3` | terbaru | file `data/app.db`, migrasi SQL polos |
| Validasi | `zod` | 3.x | request body & env |
| Frontend | Next.js (App Router) + Tailwind | 15.x | |
| Dompet | `@creit.tech/stellar-wallets-kit` | terbaru | Freighter (lewat modul `varial` kit; dites 2026-12-19), xBull dan LOBSTR (tersedia di kit, belum dites), Albedo tidak dipakai (tidak bisa menandatangani pesan masuk); selain itu login Privy (Google/email) |
| QR | `qrcode` | terbaru | QR berisi URL `/pay/:id` |
| Tes kontrak | `cargo test` + `soroban-sdk` testutils | | mock vault untuk unit test |
| Tes TS | `vitest` | | unit + integrasi |
| Tes E2E | skrip TS (`scripts/e2e-kopi-nusantara.ts`) + Playwright (opsional) | | skenario "Kopi Nusantara" |
| Monorepo | pnpm workspaces | 9.x | |
| RPC | `https://soroban-testnet.stellar.org` | | passphrase `Test SDF Network ; September 2015` |

---

## 5. Struktur repo
> Rencana awal (hari 0). Struktur yang sebenarnya: `git ls-files` dan bagian peta repo di README; mis. `factory/` (P1) tidak dibuat, `contract-client/` kosong, dan keeper memakai `invest.ts` dan `set.ts`, bukan `submit.ts`.
```
merchant-autopilot/
├─ AGENTS.md                 # aturan untuk AI agent (salin Bagian 16)
├─ README.md                 # pitch, arsitektur, How to run, contract IDs, tx hash, label mock
├─ .env.example
├─ pnpm-workspace.yaml
├─ contracts/
│  ├─ treasury/              # F-01 kontrak utama (Rust)
│  │  ├─ src/lib.rs  src/params.rs  src/vault.rs  src/events.rs  src/errors.rs  src/test.rs
│  ├─ registry/              # F-18 nama toko unik (7.12)
│  ├─ mock-vault/            # 🧪 HANYA untuk unit test (perilaku mirip DeFindex)
│  ├─ spike-vault/           # gate G3, boleh dihapus setelah lulus
│  └─ factory/               # P1 (F-16)
├─ packages/
│  ├─ shared/                # helper W-address, preset, tipe, format amount, template alasan
│  └─ contract-client/       # hasil `stellar contract bindings typescript`
├─ apps/
│  ├─ backend/
│  │  ├─ src/index.ts        # start api + indexer + keeper
│  │  ├─ src/config.ts  src/db/ (schema.sql, migrate.ts, repo.ts)
│  │  ├─ src/indexer/ (poller.ts, parse.ts, reconcile.ts)
│  │  ├─ src/keeper/ (loop.ts, submit.ts, reasons.ts)
│  │  └─ src/api/ (routes.ts, auth.ts)
│  └─ web/
│     ├─ app/(dashboard)/page.tsx  app/invoices/  app/settings/  app/pay/[id]/page.tsx
│     └─ lib/ (api.ts, wallet.ts, tx.ts)
├─ scripts/
│  ├─ gates/ g1-sac.ts g2-muxed-event.ts g3-vault.ts g4-fund.ts g5-wallet.md
│  ├─ deploy.ts  seed.ts  e2e-kopi-nusantara.ts  demo-payer.ts
└─ docs/
   ├─ gates.md  architecture.md  deployments.testnet.json  demo-script.md
```

---

## 6. Konfigurasi (`.env.example`)
```
NETWORK=testnet
RPC_URL=https://soroban-testnet.stellar.org
NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
USDC_SAC=            # hasil G1 (jangan isi tebakan)
DEFINDEX_VAULT=CAPPFOQN2FZDWNQDQ3FJNV6I52D54AUXCOGDZ33NAJTFN74TGZ2VF4WN   # default sejak clean-run 2026-12-22: vault yang sudah menyala (setoran langsung diinvestasikan, tanpa manager keeper); vault tim DeFindex lama CBMVK2JK...: idle, tanpa yield
TREASURY_ID=         # diisi scripts/deploy.ts
OWNER_PUBLIC=        # G... merchant demo
KEEPER_SECRET=       # S... akun keeper, HANYA di .env lokal, JANGAN commit
DEMO_PAYER_SECRET=   # S... untuk demo-payer.ts, JANGAN commit
SESSION_SECRET=      # string acak >= 32 karakter, HANYA di .env lokal; menandatangani cookie sesi login dompet (8.6.2)
PRIVY_APP_ID=        # login Google/Email (8.6.2); kosong = /auth/privy 503
PRIVY_APP_SECRET=    # HANYA backend/.env lokal, JANGAN commit, tidak pernah dikirim ke web
NEXT_PUBLIC_PRIVY_APP_ID=   # sama dengan PRIVY_APP_ID, dibaca web saat build; kosong = tombol Google/email tidak muncul
SPONSOR_SECRET=      # S... akun sponsor TESTNET (8.6.3), HANYA .env lokal, JANGAN commit; kosong = /treasury/create 503
SPONSOR_FUND_XLM=2.5 SPONSOR_DAILY_LIMIT_XLM=50 SPONSOR_MIN_BALANCE_XLM=20 CREATE_RATE_PER_MIN=10
TREASURY_WASM_HASH=95f96209e204fc88be76797b3dacde02accc743673af438cbc6844c843aaf3af   # wasm treasury (registry + set_vault + upgrade) yang sudah ada di testnet
REGISTRY_ID=CA2RNJ27KW53QRBHEYOZMBLQC6TPRGSCGYMLJYO6OQJVHYEHWM26SQSB   # kontrak registry nama toko unik (7.12); admin = sponsor
WEB_ORIGINS=         # origin web yang boleh memanggil API dengan cookie (dipisah koma); default = PUBLIC_BASE_URL
MERCHANT_API_KEY=    # OPSIONAL, hanya untuk skrip/tes (kunci lama). Web tidak memakainya. Kosong = jalur kunci lama mati.
INDEXER_START_LEDGER=# ledger saat treasury dideploy
KEEPER_INTERVAL_MS=30000
INVOICE_ID_START=1001
PUBLIC_BASE_URL=http://localhost:3000
```
`.gitignore` wajib berisi `.env`, `data/`, `*.db`, `target/`, `node_modules/`.
`docs/deployments.testnet.json` = semua contract ID + tx hash deploy (ini yang dibaca juri).

---

## 7. Smart contract: `treasury` (F-01, F-06, F-07, F-08, F-11, F-12)

### 7.1 Satuan
USDC di Stellar = **7 desimal**. Semua jumlah = `i128` dalam stroop (1 USDC = 10_000_000). Jangan pernah pakai float di mana pun (kontrak, backend, DB). DB menyimpan amount sebagai TEXT.

### 7.2 Storage
| Key | Jenis | Isi |
|---|---|---|
| `Owner` | instance | `Address` |
| `Usdc` | instance | `Address` (SAC) |
| `Vault` | instance | `Address` (DeFindex vault) |
| `Params` | instance | `Params` |
| `Paused` | instance | `bool` |
| `Nonce` | instance | `u64` (penghitung aksi, untuk event) |
| `Name` | instance | `String` (nama toko, 2..=64 byte UTF-8; ditambahkan setelah D10) |
| `Registry` | instance | `Address` kontrak registry nama (7.12); hanya treasury dari wasm `180c51ac…` ke atas |

Perpanjang TTL instance di setiap fungsi yang mengubah state (`extend_ttl(threshold ≈ 17_280*7, extend_to ≈ 17_280*30)`) — angka ledger perkiraan, sesuaikan.

### 7.3 Tipe
```rust
#[contracttype]
pub struct Params {
    pub target_op: i128,     // saldo operasional ideal
    pub refill_below: i128,  // refill bila saldo < ini
    pub sweep_above: i128,   // sweep bila saldo > ini
    pub min_action: i128,    // aksi lebih kecil dari ini diabaikan (hemat fee)
    pub max_in_vault: i128,  // batas maksimal nilai di vault (0 = tanpa batas)
}

#[contracttype]
pub enum Action { None, Sweep(i128), Refill(i128) }

#[contracttype]
pub struct Balances { pub op: i128, pub vault_shares: i128, pub vault_value: i128, pub total: i128 }
```
**Validasi params** (`Error::InvalidParams` kalau gagal):
`0 <= refill_below < target_op < sweep_above`, `min_action > 0`, `max_in_vault >= 0`.

### 7.4 Fungsi
| Fungsi | Siapa | Perilaku |
|---|---|---|
| `__constructor(owner, usdc, vault, params, name, registry)` | deploy | validasi params dan `name` (`InvalidName` bila panjang di luar 2..=64 byte), `registry.claim(name, self)` (gagal `NameTaken` bila nama sudah dipakai; butuh auth admin registry = deployer, 7.12), simpan semua, `Paused=false`. |
| `owner()`, `config()` | view | `config() -> Config{owner, usdc, vault, params, paused}` (D2; bentuk `Config` TIDAK berubah, nama tidak masuk `Config`) |
| `name() -> String` | view | nama toko. Treasury lama (sebelum fitur nama) tidak punya fungsi ini. |
| `balances() -> Balances` | view | `op = usdc.balance(self)`; `vault_shares = vault.balance(self)`; `vault_value = vault.get_asset_amounts_per_shares(shares)[0]` (0 bila shares=0). |
| `preview() -> Action` | view | lihat 7.5. |
| `sweep() -> i128` | **siapa saja** | gagal jika paused. Hitung `preview`; jika bukan `Sweep(x)` → `Error::NothingToDo`. Deposit `x` ke vault (lihat 7.6). Emit `swept`. Return x. |
| `refill() -> i128` | **siapa saja** | gagal jika paused. Jika bukan `Refill(x)` → `NothingToDo`. Tarik dari vault (7.7). Emit `refilled`. |
| `set_params(p)` | owner (`require_auth`) | validasi, simpan, emit `params`. |
| `set_paused(b)` | owner | emit `paused`. |
| `set_name(name)` | owner | validasi sama dengan constructor, `registry.rename(self, name)` (atomik: nama lama bebas, nama baru diklaim; `NameTaken` bila sudah dipakai toko lain), simpan, emit `name` (dengan nonce; bentuk event tidak berubah). Hanya kosmetik: tidak dibaca `sweep`/`refill`/`withdraw`/`refund`. |
| `registry() -> Address` | view | registry yang dipakai treasury ini (`config()` tidak berubah). |
| `withdraw(to, amount, reference: u64)` | owner | jika `op < amount`, tarik kekurangan dari vault dulu; lalu `usdc.transfer(self, to, amount)`. Emit `withdraw`. `Error::Insufficient` bila total kurang. **Tidak** diblok pause (owner harus selalu bisa ambil uang). |
| `refund(to, amount, invoice_id: u64)` | owner | sama seperti withdraw, event `refund` dengan `invoice_id`. |
| `vault_withdraw_all()` | owner | tarik semua share ke treasury (tombol darurat). |
| `set_vault(new_vault)` | owner (wasm baru saja) | lihat 7.13. Emit `vault`. |
| `upgrade(new_wasm_hash)` | owner (wasm baru saja) | lihat 7.13. Emit `upgraded`. |

Wasm pertama: **tidak ada** fungsi upgrade, tidak ada fungsi ganti owner/vault/usdc. Wasm baru menambah dua fungsi owner-only: `set_vault(new_vault)` dan `upgrade(new_wasm_hash)` (7.13). Tidak ada penggantian owner/usdc.

### 7.5 Logika `preview` (deterministik)
```
op = saldo USDC treasury
v  = nilai vault milik treasury
if op > sweep_above:
    x = op - target_op
    if max_in_vault > 0: x = min(x, max(0, max_in_vault - v))
    return Sweep(x) if x >= min_action else None
if op < refill_below:
    x = min(target_op - op, v)
    return Refill(x) if x >= min_action else None
return None
```
Contoh "Kopi Nusantara" preset Seimbang / Balanced (target 500, sweep >750, refill <250): saldo 1.500 → `Sweep(1000)`, saldo 50 dengan vault 1.000 → `Refill(450)`.

### 7.6 Sweep → `vault.deposit`
```rust
// transfer bersarang usdc(self → vault) di dalam vault.deposit butuh otorisasi kontrak kita
env.authorize_as_current_contract(vec![&env,
  InvokerContractAuthEntry::Contract(SubContractInvocation {
    context: ContractContext { contract: usdc.clone(), fn_name: symbol_short!("transfer"),
      args: (self_addr.clone(), vault.clone(), x).into_val(&env) },
    sub_invocations: vec![&env],
  })]);
vault_client.deposit(&vec![&env, x], &vec![&env, x * 995 / 1000], &self_addr, &true);
```
⚠️ Bentuk persis auth tergantung implementasi vault (G3). Jika vault memanggil `transfer` ke alamat strategi, bukan ke vault, sesuaikan `args`. **Gunakan hasil spike G3 sebagai sumber kebenaran.**
`amounts_min` 99,5% hanya pagar; untuk deposit 1 aset biasanya 1:1.

### 7.7 Refill → `vault.withdraw`
```
need   = x
shares = ceil(need * total_shares_milik_kita / vault_value)      // pakai i128, cek overflow
shares = min(shares, vault_shares)
min_out = need * 999 / 1000
vault.withdraw(shares, [min_out], self)
```
Setelah tarik, cek ulang `op` (log selisih pembulatan di event).

### 7.8 Event (topik & data)
| Topik | Data |
|---|---|
| `("swept", nonce)` | `{amount, op_before, op_after, vault_value_after}` |
| `("refilled", nonce)` | `{amount, shares_burned, op_before, op_after}` |
| `("withdraw", reference)` | `{to, amount, pulled_from_vault}` |
| `("refund", invoice_id)` | `{to, amount, pulled_from_vault}` |
| `("exit", nonce)` | `{amount, shares_burned}` (dari `vault_withdraw_all`, ditambahkan D2) |
| `("params",)` | `{params: Params}` |
| `("paused",)` | `{paused: bool}` |
| `("name", nonce)` | `{name: String}` (dari `set_name`; memakai penghitung `Nonce` yang sama) |
| `("vault", nonce)` | `{old_vault, new_vault}` (dari `set_vault`, wasm baru) |
| `("upgraded", nonce)` | `{wasm_hash}` (dari `upgrade`, wasm baru) |

### 7.9 Error enum
`NotOwner=1, InvalidParams=2, Paused=3, NothingToDo=4, Insufficient=5, VaultError=6, Overflow=7, BadAmount=8 (amount <= 0), InvalidName=9 (nama di luar 2..=64 byte), NameTaken=10 (nama sudah dipakai toko lain di registry); wasm baru: `VaultNotEmpty=11 (set_vault ditolak: vault lama masih memegang share treasury ini)`, `VaultMismatch=12 (vault baru bukan vault satu-aset USDC treasury ini)`.

### 7.10 Preset (di `packages/shared`, BUKAN di kontrak)
W = perkiraan pengeluaran mingguan yang diisi merchant.
| Preset | target_op | refill_below | sweep_above | min_action |
|---|---|---|---|---|
| Konservatif (UI: Conservative) | 2W | 1W | 3W | max(10 USDC, 2% W) |
| Seimbang (UI: Balanced) | 1W | 0,5W | 1,5W | max(10 USDC, 2% W) |
| Agresif (UI: Aggressive) | 0,5W | 0,25W | 0,75W | max(10 USDC, 2% W) |
Demo: W = 500 USDC → Seimbang = 500 / 250 / 750. (Simulasi sebelumnya pakai 500 / 200 / 700 — itu "Custom"; pilih satu dan konsisten di video.)

### 7.11 Tes kontrak (unit, `cargo test`, pakai `mock-vault` 🧪 + SAC tes via `env.register_stellar_asset_contract_v2`)
| ID | Skenario | Hasil yang diharapkan |
|---|---|---|
| T-C-01 | Constructor params valid | config terbaca sama persis |
| T-C-02 | Params tidak valid (refill ≥ target, target ≥ sweep, min_action = 0, negatif) | `InvalidParams` untuk tiap kasus |
| T-C-03 | `preview` saldo di antara refill & sweep | `None` |
| T-C-04 | `preview` saldo 1.500 (Seimbang 500/250/750) | `Sweep(1000)` |
| T-C-05 | `preview` dengan `max_in_vault` membatasi | `Sweep(sisa kapasitas)` |
| T-C-06 | `preview` saldo 100, vault 1.000 | `Refill(400)` |
| T-C-07 | `preview` refill tapi vault kosong | `None` |
| T-C-08 | Aksi < `min_action` | `None` |
| T-C-09 | `sweep()` oleh alamat acak (bukan owner) | sukses, op turun ke target, shares naik, event `swept` |
| T-C-10 | `sweep()` saat `NothingToDo` | error 4, state tidak berubah |
| T-C-11 | `refill()` | op naik ke target (±pembulatan ≤ 1 stroop… toleransi 0,1%) |
| T-C-12 | `sweep`/`refill` saat paused | `Paused` |
| T-C-13 | `withdraw` oleh non-owner | gagal auth |
| T-C-14 | `withdraw` > op tapi ≤ total | tarik dari vault otomatis, penerima dapat tepat `amount` |
| T-C-15 | `withdraw` > total | `Insufficient` |
| T-C-16 | `withdraw` saat paused | tetap sukses |
| T-C-17 | `refund` | event `refund` memuat invoice_id benar |
| T-C-18 | amount ≤ 0 di withdraw/refund | `BadAmount` |
| T-C-19 | Tidak ada jalur dana ke alamat selain vault/owner-tujuan | review + tes: sweep tidak menerima argumen alamat |
| T-C-20 | Properti: 200 urutan acak (bayar/sweep/refill/withdraw) | `op + vault_value` = total masuk − total keluar (± toleransi pembulatan) |
| T-C-21 | Constructor menyimpan nama; bentuk `Config` tidak berubah; batas 2 dan 64 byte diterima | `name()` = nama awal, `config()` sama seperti T-C-01 |
| T-C-22 | Nama 0/1/65 byte (dan 66 byte UTF-8) di constructor dan `set_name` | `InvalidName`, state tidak berubah |
| T-C-23 | `set_name` oleh non-owner | gagal auth, nama tetap |
| T-C-24 | `set_name` oleh owner | nama berubah, event `name` memuat nonce berurutan |
| T-C-25 | Rename di tengah sweep/refill/withdraw | hasil identik dengan tanpa rename |
| T-C-26..31 | `set_vault` / `upgrade` (wasm baru, 7.13) | `set_vault` hanya owner; ditolak selama vault lama masih punya shares; sweep/refill memakai vault baru; ditolak untuk vault sama, aset lain, bukan vault; event `vault`, params/nama/registry tetap, jalan saat paused; `upgrade` hanya owner |
| T-NAME-01..08 | Treasury ↔ registry | constructor mengklaim nama; nama kembar (huruf besar/kecil, spasi ganda, tab) → deploy gagal `NameTaken`; panjang tetap `InvalidName`; `set_name` ke nama terpakai → `NameTaken` dan state tidak berubah; `set_name` memindahkan klaim (nama lama bebas, toko lain bisa memakainya); ganti kapitalisasi nama sendiri boleh; deploy tanpa auth admin registry gagal (tidak bisa squat); event `name` + saldo tidak terpengaruh |

### 7.12 Kontrak `registry` — nama toko unik di seluruh treasury (`contracts/registry`, F-18)
Tiap treasury adalah instance kontrak sendiri, jadi keunikan global butuh kontrak terpisah. Satu registry (soroban-sdk 30, tanpa fungsi upgrade, tidak memegang uang). Diminta pemilik; keputusan desain:
- **Data (persistent, TTL di-bump saat tulis):** `Name(nama_ternormalisasi) -> treasury` dan `Of(treasury) -> nama_ternormalisasi`; keduanya selalu ditulis/dihapus bersama. Instance: `Admin`.
- **Normalisasi (satu fungsi: `normalize_name` di kontrak = `normalizeName` di `packages/shared/src/names.ts`):** `A-Z` → `a-z` (ASCII saja); spasi ASCII (spasi, tab, LF, CR) di ujung dibuang dan tiap deretan diratakan jadi satu spasi; dibandingkan per byte; 2..=64 byte setelah normalisasi (input mentah > 256 byte ditolak). **Keterbatasan (disengaja):** Unicode tidak dinormalisasi: tanpa NFKC, tanpa case-folding non-ASCII, homoglyph tidak dideteksi (Cyrillic "а" ≠ Latin "a"), NBSP bukan spasi. Backend `cleanName` mengubah spasi Unicode jadi spasi biasa sebelum nama dikirim, tapi pemanggil langsung ke kontrak tidak.
- **Anti-squatting (pilihan (a)):** `claim(name, treasury)`, `release(name)`, `set_admin(a)` hanya **admin registry** (= akun sponsor testnet, yang juga deployer semua treasury baru; auth sumber tx menutupi seluruh pohon pemanggilan, jadi `claim` dari constructor lolos tanpa tanda tangan tambahan). `rename(treasury, new_name)` butuh `treasury.require_auth()`: hanya kontrak treasury itu sendiri yang bisa memanggilnya (dari `set_name`, yang butuh auth owner), jadi tak ada pihak lain yang bisa memindah klaim orang. Alasan memilih (a) dan bukan "claim bebas bila treasury yang memanggil": siapa pun bisa men-deploy kontrak mana saja yang memanggil `claim` atas nama dirinya sendiri, dan registry tidak bisa memeriksa kode treasury; admin = satu-satunya pintu yang dikontrol. Risiko tersisa: admin yang jahat/hilang kunci (ada `set_admin`); squatting lewat alur sponsor dibatasi 1 dompet = 1 toko + `SPONSOR_DAILY_LIMIT_XLM`.
- **Fungsi:** view `admin()`, `normalize(name)`, `is_taken(name) -> bool`, `owner_of(name) -> Option<Address>`, `name_of(treasury) -> Option<String>`; admin `claim`, `release`, `set_admin`; treasury `rename(treasury, new_name)` (atomik; nama sendiri dengan kapitalisasi lain boleh); siapa saja `extend(name)` (bump TTL entri; entri persistent kedaluwarsa tanpa bump: TTL 30 hari ditambah di tiap tulis, `extend` untuk keeper/operator). Event `claimed`, `renamed`, `released`.
- **Error:** `InvalidName=1, NameTaken=2, NotRegistered=3, AlreadyRegistered=4, NotFound=5`. Treasury memetakan `NameTaken` → `Error::NameTaken=10`, kegagalan lain → `InvalidName=9` (kode lama tidak bergeser).
- **Treasury lama tidak terlindungi:** treasury yang dideploy dengan wasm lama tidak memanggil registry (`set_name`-nya tidak memperbarui registry). Dua toko aktif didaftarkan admin sebagai klaim "legacy" (`Brew & Co.` → `CATQ…`, `PT Mencari Cinta Sejati` → `CCY3W4…`; `docs/deployments.testnet.json`). Toko aktif ke-4 dengan nama kembar (`CABNQ…`, nama sama dengan `CCY3W4…`) tidak bisa didaftarkan (nama sudah dipegang) dan tetap tidak terlindungi. Bila toko legacy mengganti nama lewat wasm lama, admin menyesuaikan sendiri (`release` + `claim`).
- **Tes:** `cargo test -p registry -p treasury --release` (debug link gagal di mesin ini).

| ID | Skenario | Diharapkan |
|---|---|---|
| T-REG-01 | Normalisasi pada `docs`-bersama `packages/shared/test-vectors/name-normalization.txt` (35 vektor) | hasil sama persis di Rust (`cargo test`) dan TS (`vitest`) |
| T-REG-02..04 | claim → `is_taken`/`owner_of`/`name_of`; nama kembar (besar/kecil, spasi, tab) | `NameTaken`; batas panjang 2/64 byte, input mentah > 256 |
| T-REG-05..07 | non-admin tak bisa `claim`/`release`/`set_admin`; satu nama per treasury | gagal auth / `AlreadyRegistered`, tanpa jejak |
| T-REG-08..12 | `rename` memindah klaim; ke nama terpakai → `NameTaken` tanpa perubahan; ganti kapitalisasi sendiri; treasury tak terdaftar → `NotRegistered`; auth admin/orang lain tak cukup untuk `rename` | sesuai |
| T-REG-13 | TTL: ~30 hari saat tulis; menurun; `extend` memulihkan; entri hidup setelah TTL awal habis | sesuai |
| T-REG-14 | homoglyph / NBSP | dianggap nama berbeda (keterbatasan terdokumentasi) |

---

## 8. Backend (`apps/backend`, 1 proses)

### 8.1 Skema DB (`schema.sql` + `migrate.ts`)
Aturan: **1 wallet = 1 toko**. Backend menjamin satu `owner_pk` aktif hanya punya satu `merchants` dan satu treasury (`UNIQUE`). Mengganti treasury untuk wallet yang sama (rotasi) **mempensiunkan** baris lama (`retired_at` terisi, riwayat tetap) dan membuat baris baru; indeks unik `owner_pk` hanya berlaku untuk baris aktif (`retired_at IS NULL`), `treasury_id` unik di semua baris. DB = **cache** dari rantai (kecuali data master invoice, lihat catatan D4).
```sql
CREATE TABLE merchants(id INTEGER PRIMARY KEY, owner_pk TEXT NOT NULL, treasury_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL, name_source TEXT NOT NULL DEFAULT 'off-chain' CHECK(name_source IN ('chain','off-chain')),
  preset TEXT NOT NULL, weekly_outflow TEXT NOT NULL,
  created_at INTEGER NOT NULL, start_ledger INTEGER, retired_at INTEGER);        -- start_ledger NULL = belum diketahui (baris hasil migrasi)
CREATE UNIQUE INDEX merchants_owner_active ON merchants(owner_pk) WHERE retired_at IS NULL;
CREATE TABLE invoices(id INTEGER PRIMARY KEY,           -- = muxed id (u64), mulai 1001; urutan id global satu DB
  merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  w_address TEXT NOT NULL UNIQUE, amount_due TEXT NOT NULL, description TEXT,
  created_at INTEGER NOT NULL, due_at INTEGER NOT NULL, status TEXT NOT NULL,
  paid_total TEXT NOT NULL DEFAULT '0', paid_at INTEGER);
CREATE TABLE payments(event_id TEXT PRIMARY KEY,        -- id event dari RPC (idempoten)
  merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  ledger INTEGER NOT NULL, tx_hash TEXT NOT NULL, from_addr TEXT NOT NULL,
  to_contract TEXT NOT NULL, muxed_id TEXT, amount TEXT NOT NULL, ts INTEGER NOT NULL,
  invoice_id INTEGER REFERENCES invoices(id), match_status TEXT NOT NULL); -- matched|late (old rows may hold unmatched: hidden, never written again)
CREATE TABLE treasury_actions(event_id TEXT PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  kind TEXT NOT NULL, -- swept|refilled|exit|withdraw|refund|params|paused|name
  amount TEXT, data_json TEXT NOT NULL, tx_hash TEXT NOT NULL, ledger INTEGER NOT NULL, ts INTEGER NOT NULL, reason TEXT);
CREATE TABLE refunds(id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL, to_addr TEXT NOT NULL,
  amount TEXT NOT NULL, status TEXT NOT NULL, tx_hash TEXT);   -- proposed|submitted|done
CREATE TABLE cursors(merchant_id INTEGER NOT NULL REFERENCES merchants(id), name TEXT NOT NULL,
  ledger INTEGER NOT NULL, paging_token TEXT, PRIMARY KEY(merchant_id, name));   -- satu cursor indexer per toko
CREATE TABLE keeper_runs(id INTEGER PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  ts INTEGER NOT NULL, decision TEXT NOT NULL, amount TEXT, reason TEXT NOT NULL, tx_hash TEXT, ok INTEGER NOT NULL, error TEXT);
-- cache baca cepat (1 baris per toko), ditulis dari balances()/config()/preview()/name() setelah event dan berkala
CREATE TABLE treasury_state(merchant_id INTEGER PRIMARY KEY REFERENCES merchants(id), name TEXT, owner TEXT NOT NULL,
  usdc TEXT NOT NULL, vault TEXT NOT NULL, params_json TEXT NOT NULL, paused INTEGER NOT NULL, preview_json TEXT NOT NULL,
  op TEXT NOT NULL, vault_shares TEXT NOT NULL, vault_value TEXT NOT NULL, total TEXT NOT NULL, ledger INTEGER NOT NULL, updated_at INTEGER NOT NULL);
-- deret waktu untuk grafik hasil dan APY; satu baris per (toko, ledger)
CREATE TABLE vault_snapshots(id INTEGER PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id), ts INTEGER NOT NULL,
  ledger INTEGER NOT NULL, vault_shares TEXT NOT NULL, vault_value TEXT NOT NULL, op TEXT NOT NULL, UNIQUE(merchant_id, ledger));
CREATE INDEX payments_muxed ON payments(muxed_id);  CREATE INDEX payments_merchant ON payments(merchant_id, ledger);
CREATE INDEX actions_merchant ON treasury_actions(merchant_id, ledger);  CREATE INDEX keeper_merchant ON keeper_runs(merchant_id, ts);
CREATE INDEX invoices_merchant ON invoices(merchant_id, status);  CREATE INDEX snapshots_merchant_ts ON vault_snapshots(merchant_id, ts);
```
**Migrasi** (`migrate.ts`, versi di `PRAGMA user_version`): DB kosong → `schema.sql` langsung. DB lama (v0, skema D5–D10) → v1: tabel dibangun ulang (salin-lalu-ganti, `foreign_keys` dimatikan sementara lalu `foreign_key_check`), semua baris lama diberi `merchant_id` toko tunggal; kursor lama `events` menjadi milik toko itu; `name_source='off-chain'`; `start_ledger` NULL diisi dari konfigurasi saat start. Bila ada baris turunan tetapi jumlah merchant ≠ 1, migrasi **berhenti dengan error** (tidak menebak). Migrasi dijalankan dalam satu transaksi dan idempoten.

### 8.2 F-02 Pembuatan invoice
- `id` = `max(id)+1` (mulai `INVOICE_ID_START`), dalam transaksi DB.
- `w_address` = encode muxed contract address dari `TREASURY_ID` + `id` (helper di `packages/shared/src/muxed.ts`; ⚠️ pakai API SDK 17.4.0 hasil G5; kalau SDK belum punya helper, encode StrKey sendiri sesuai SEP-23/CAP-84 dan **uji round-trip**).
- `due_at` default = sekarang + 24 jam.
- Response: `{id, w_address, amount_due, pay_url, qr_png_data_url}`.

### 8.3 F-04 Indexer
- Loop tiap 5 dtk: `rpc.getEvents({ startLedger | cursor, filters: [{ type:'contract', contractIds:[USDC_SAC], topics:[['transfer','*', <ScVal C treasury>, '*']] }] })`.
  ⚠️ Topik transfer SAC = `["transfer", from, to, asset_name_sep11]`; verifikasi dengan G2. Bila filter topik bermasalah, ambil semua `transfer` USDC dan saring di kode.
- Juga ambil event dari `TREASURY_ID` (swept/refilled/withdraw/refund/params/paused) → `treasury_actions`.
- **Parse `to_muxed_id`** (`indexer/parse.ts`) harus menangani 2 bentuk data (⚠️ G2 menentukan mana yang benar, simpan keduanya di tes):
  1. data = `i128` (tanpa muxed) → `muxed_id = null`
  2. data = `map { amount: i128, to_muxed_id: u64|string|bytes }` → ambil keduanya
- **Catatan D4:** data master invoice (jumlah, jatuh tempo, deskripsi) hanya ada di SQLite; tes T-IDX-08 menghapus tabel TURUNAN (payments, treasury_actions, cursors, refunds, status invoice) lalu membangunnya ulang dari rantai; baris master invoice dipertahankan. Registry on-chain = P1 (F-17).
- **Catatan D8 (temuan E2E):** transfer USDC yang **berasal dari vault** (`from == DEFINDEX_VAULT`, yaitu dana yang ditarik kembali oleh `refill`/`withdraw`/`refund`/`vault_withdraw_all`) adalah aliran internal treasury↔vault yang sudah tercatat sebagai event treasury; indexer **tidak** boleh menyimpannya sebagai pembayaran. Tes T-IDX-09.
- **Catatan D9 (hanya pembayaran invoice, 2026-12-21):** indexer hanya menyimpan transfer ke treasury yang `muxed_id`-nya cocok dengan invoice **milik toko itu**. Transfer lain (tanpa muxed id, id tidak dikenal, id invoice toko lain) tidak disimpan; uangnya tetap di treasury (saldo dibaca dari chain) dan bisa ditarik lewat Withdraw funds. Baris `unmatched` lama tidak dihapus, tetapi disembunyikan dari `/activity` dan UI. Lihat `docs/invoice-only-payments-2026-12-21.md`. Tes T-IOP-01..05.
- Idempoten: `INSERT OR IGNORE` dengan `event_id`. Cursor disimpan **dalam transaksi DB yang sama** dengan insert.
- RPC hanya menyimpan event ±7 hari (retensi terbatas) → simpan `INDEXER_START_LEDGER` saat deploy, dan demo jangan bergantung pada event > 7 hari.

**Perluasan (nama, banyak treasury, cache):**
- Event `name` (`NameChanged`, spec 7.8) di-parse (`TreasuryKind` bertambah `name`), disimpan di `treasury_actions`, dan memperbarui `merchants.name` (`name_source='chain'`) + `treasury_state.name`.
- **Banyak treasury:** satu cursor per toko (`cursors(merchant_id, name)`), filter per treasury toko itu; `IndexerSet` menjalankan satu indexer per baris `merchants` aktif dan menyinkronkan daftar tiap tick. Backfill mulai dari `merchants.start_ledger` (untuk toko tanpa nilai: `INDEXER_START_LEDGER`).
- **Nama awal tidak ada event-nya** (constructor tidak mengeluarkan event), jadi nama bersumber dari `name()` on-chain lewat penyegaran state; treasury lama tanpa `name()` tetap memakai nama off-chain (`MERCHANT_NAME`), `name_source='off-chain'`. Nama `chain` tidak pernah ditimpa oleh nilai off-chain.
- **Penyegaran state** (`indexer/state.ts`): setelah tick yang memasukkan event treasury baru (atau pembayaran), dan berkala tiap `STATE_REFRESH_SEC` (default 300), baca `balances()`, `config()`, `preview()`, `name()` (satu ledger) → upsert `treasury_state` dan sisipkan `vault_snapshots` (idempoten per ledger). Kegagalan baca dicatat dan dicoba lagi; tidak menjatuhkan indexer.
- **Chain = kebenaran:** `treasury_state`/`vault_snapshots`/`merchants.name` hanyalah cache; menghapusnya dan menjalankan ulang penyegaran menghasilkan isi yang sama (snapshot historis tidak bisa dibangun ulang dari rantai: hanya yang sudah diambil).
- **Retensi event RPC publik (~7 hari):** `getEvents` hanya melayani ledger yang masih disimpan RPC. Backfill dari `start_ledger` yang lebih tua dari retensi gagal atau tidak lengkap, sehingga `/yield` (yang menjumlah event) tidak dapat diandalkan untuk treasury yang lebih tua dari retensi kecuali DB sudah mengindeksnya sebelum event kedaluwarsa. Pakai RPC dengan arsip (atau indexer sendiri) untuk produksi.

### 8.4 F-05 Rekonsiliasi (`reconcile.ts`, fungsi murni + tes)
Untuk setiap payment baru:
```
if muxed_id null atau bukan invoice toko ini    → tidak dicatat sebagai payment (D9)
else if ts > invoice.due_at dan invoice belum lunas → 'late', invoice.status = 'needs_review'
else → 'matched', invoice.paid_total += amount
status invoice (dihitung ulang dari semua payment matched):
  paid_total == 0 dan now <= due     → 'pending'   (menunggu)
  0 < paid_total < due_amount        → 'partial'   (kurang bayar)
  paid_total == amount_due           → 'paid'      (lunas)
  paid_total >  amount_due           → 'overpaid'  (kelebihan) → buat refunds(proposed, selisih, ke from_addr pembayaran terakhir)
  paid_total == 0 dan now > due      → 'expired'   (kedaluwarsa, cron tiap menit)
  partial dan now > due              → 'needs_review'
```
Status selalu bisa dihitung ulang dari tabel `payments` (fungsi `recomputeInvoice(id)`), jangan simpan increment yang tak bisa diulang.

### 8.5 F-09 Keeper
```
setiap KEEPER_INTERVAL_MS:
  if ada tx keeper in-flight → skip
  action = simulate(treasury.preview())
  if None → catat keeper_runs(decision='none', reason=template) setiap 10 menit saja (hindari spam)
  else:
    tx = build(treasury.sweep() | treasury.refill(), source=keeper)
    simulate → prepareTransaction → sign(KEEPER_SECRET) → sendTransaction → poll getTransaction (maks 30 dtk)
    catat keeper_runs + reason
  gagal → failures++, backoff 30s·2^n (maks 10 menit); 5 gagal beruntun → /health = degraded
```
**Banyak toko (`KeeperSet`, `apps/backend/src/keeper/set.ts`).** Satu loop, satu kunci `KEEPER_SECRET` (permissionless; hanya fee payer). Tiap putaran: `sync()` (satu SELECT `merchants WHERE retired_at IS NULL`) menambah `Keeper` untuk toko baru (mis. dari `POST /treasury/create`, tanpa restart) dan membuang toko yang di-retire; lalu toko dikunjungi **berurutan satu per satu** (round-robin). Satu akun keeper = satu sequence number, jadi tidak pernah ada dua tx keeper in-flight (loop tunggal + penjaga `running` bila `tick()` dipanggil tumpang tindih). Isolasi gagal: tiap toko punya `Keeper` sendiri (failures, backoff 30s·2^n, state); error satu toko dicatat di `keeper_runs` toko itu dan toko lain tetap jalan. Keputusan = `preview()` on-chain per treasury, params dibaca dari rantai; logika keputusan tidak berubah, tanpa LLM. Log ringkas: tiap sweep/refill; kegagalan sebuah toko maksimal tiap 10 menit; pemulihan sekali. `/health` memuat angka agregat saja (`keeper_shops`, `keeper_failing`, `keeper_low_xlm`); `keeper_state` = terburuk di antara toko (degraded > ok > idle; satu toko = status toko itu). Saldo XLM akun keeper dicek lewat Horizon tiap ≤ 10 menit; di bawah `KEEPER_MIN_XLM` (20) → peringatan di log dan `keeper_low_xlm: true`, tanpa crash. Skala: biaya per putaran ≈ N panggilan `preview` (read) + tx hanya untuk toko yang perlu aksi (± 5–30 dtk per tx, berurutan); aman sampai puluhan toko dengan `KEEPER_INTERVAL_MS` 30 dtk. Di atas itu, sweep yang lama menunda toko di belakangnya; solusinya beberapa akun keeper (satu `KeeperSet` per kunci, toko dipartisi), belum dibangun.
**Template alasan** (`packages/shared/src/reasons.ts`, deterministik, angka diformat 2 desimal):
- Sweep: `"Saldo operasional {op} USDC > batas sweep {sweep_above}. Menyimpan {x} USDC ke vault agar saldo kembali ke target {target}."`
- Refill: `"Saldo operasional {op} USDC < batas refill {refill_below}. Menarik {x} USDC dari vault (nilai vault {v})."`
- None: `"Saldo {op} USDC dalam rentang aman ({refill_below}–{sweep_above}). Tidak ada aksi."`
- Refill terbatas: `"... vault hanya {v} USDC, ditarik semua."`

### 8.8 Banyak vault, invest dana menganggur, pindah vault
**8.8.1 Satu vault per toko.** `merchants.vault_id` (migrasi v3). Kebenaran = `treasury.config().vault` di chain; kolom ini cache yang diisi oleh `StateRefresher` (menimpa bila beda) dan `makeVaultResolver` (DB, lalu `treasury_state`, lalu baca chain; tidak pernah menebak dari env). `DEFINDEX_VAULT` hanya vault untuk toko BARU (dipakai `POST /treasury/create`). Indexer memfilter "transfer dari vault = aliran internal" memakai vault toko itu sendiri (tiap tick); vault tidak diketahui → tidak ada yang di-ingest (error di /health) sampai diketahui.
**8.8.2 Keeper meng-invest dana menganggur** (`keeper/invest.ts`, tanpa LLM). Sesudah langkah sweep/refill tiap toko: bila keeper = `get_rebalance_manager` vault toko itu dan `fetch_total_managed_funds.idle_amount` ≥ `VAULT_INVEST_MIN_IDLE`, kirim `rebalance(keeper, [Invest(strategi, idle)])` (strategi = yang pertama tidak di-pause). Bukan rebalance manager → lewati diam-diam (satu baris log per vault). Cek paling cepat tiap `VAULT_INVEST_EVERY_SEC` (langsung sesudah sweep), backoff 30 dtk·2^n per toko (maks 10 menit), baris `keeper_runs` (decision `invest`/`error`), tidak pernah memblokir toko lain. `GET /yield/pool` (baca saja, cache singkat): split idle/in-Blend toko (nilai toko × idle/total vault) dan angka pool Blend (utilisasi, bunga lender) dari `get_reserve`/`get_config`; angka pool BUKAN klaim APY toko (APY toko = harga share, `yield.ts`).
**8.8.3 Pindah vault** (`vault-move.ts`, tes T-MOVE-01..14, bukti testnet `scripts/e2e-vault-move.ts`). Tujuan = `DEFINDEX_VAULT`. `GET /treasury/vault-change` → `{mode: none|set_vault|migrate, needed, current_vault, target_vault, steps, migration}`; `POST /treasury/vault-change` = satu panggilan idempoten yang mengerjakan semua langkah milik backend dan berhenti di langkah yang harus ditandatangani owner (`status:"needs_signature"`, `xdr` TAK BERTANDA, sumber = wallet sesi; dompet menandatangani, `POST /tx/submit` mengirim, lalu POST lagi) atau `status:"done"`. Hanya sesi wallet (bukan API key), tidak terikat toko aktif (di tengah migrasi toko lama sudah pensiun dan yang baru belum ada), rate limit 30/menit. Sementara pindah vault berlangsung (baris `vault_migrations` terbuka, maks 30 menit sejak langkah terakhir) keeper TIDAK menyentuh toko itu, kalau tidak sweep akan memasukkan uangnya lagi ke vault lama. (a) Wasm baru: `POST /treasury/vault-change` membangun XDR TAK BERTANDA langkah berikutnya (`vault_withdraw_all` bila ada share, lalu `set_vault(DEFINDEX_VAULT)`); langkah dibaca dari chain sehingga bisa dilanjutkan. Dukungan `set_vault` dideteksi dengan simulasi (tanpa mengubah state). (b) Wasm lama (tanpa `set_vault`): migrasi ke treasury BARU dengan nama, preset, weekly_outflow yang sama. Mesin status `vault_migrations` (satu baris terbuka per toko; `step` = tempat melanjutkan; tiap langkah melihat chain dulu sehingga gagal di mana pun cukup diulang, tombol UI jadi "Continue"):
1. `exit`: bila ada share di vault lama, owner menandatangani `vault_withdraw_all`.
2. `empty`: owner menandatangani `withdraw(to=wallet owner, amount=seluruh op, reference=id migrasi)`; `pending` = jumlah yang diminta, ditambahkan ke `amount` begitu op terlihat 0 (dihitung sekali walau diminta dua kali). Uang singgah di wallet owner, backend tidak pernah memegangnya.
3. `release`: HANYA bila treasury lama kosong (op=0, share=0) dan registry `owner_of(nama)` = treasury lama, sponsor (admin registry) memanggil `registry.release(nama)`. Ada uang lagi (sweep keeper / pembayaran terlambat) → mundur ke `exit`/`empty`. Nama dipegang treasury lain → berhenti (`name_holder_mismatch`), tidak ada release.
4. `create`: toko lama pensiun (`retired_at`, riwayat tetap), invoice terbukanya kedaluwarsa (`due_at`=sekarang; baris tidak dihapus), lalu `TreasuryCreator.run` men-deploy treasury baru (wasm sekarang, vault = `DEFINDEX_VAULT`) dengan salt `treasurySalt(owner, generation)` (`generation` = 1 + jumlah migrasi wallet itu; generasi 0 = salt lama, tidak berubah). 1 wallet = 1 toko aktif, rate limit dan batas harian sponsor tetap berlaku (wallet sudah ada, jadi tidak memakai jatah XLM harian).
5. `fund`: owner menandatangani transfer USDC wallet → treasury baru sebesar `amount`; selesai bila total treasury baru ≥ amount − 100 stroop; keeper lalu sweep dan invest. Saldo wallet kurang → `wallet_balance_low`, tidak setengah jalan.
Selama migrasi terbuka `/treasury/create` ditolak (`move_in_progress`) dan `/auth/me` memuat `move`. Batasan: pembayaran ke W-address toko lama sesudah migrasi tidak dilacak (toko pensiun tidak di-index; uang tetap di treasury lama, owner bisa menariknya dengan kontrak lama); transfer pendanaan owner ke treasury baru tercatat sebagai pembayaran "unmatched" (jujur, tanpa label khusus); indexer mengabaikan transfer dari vault LAMA setelah event `vault` (`VaultChanged`). Backend tidak pernah memegang kunci owner.

### 8.6 API (Fastify)
| Method & path | Auth | Fungsi |
|---|---|---|
| `POST /auth/nonce` `{address}` | publik | nonce sekali pakai + pesan yang harus ditandatangani (8.6.2) |
| `POST /auth/verify` `{address, message, signature}` | publik | verifikasi tanda tangan pesan (SEP-53) → set cookie sesi |
| `POST /auth/privy` `{access_token, address}` | publik | login Google/Email lewat Privy: verifikasi token akses Privy + kepemilikan alamat → cookie sesi yang sama (8.6.2); 503 bila Privy tidak dikonfigurasi |
| `POST /auth/logout` | publik | hapus cookie sesi |
| `POST /treasury/create` `{name, preset?, weekly_outflow?, signed_xdr?}` | sesi dompet (tanpa toko) | buat treasury lewat sponsor testnet, idempotent (8.6.3) |
| `GET /names/check?name=` | publik (rate limit 60/mnt/IP) | `{available: boolean}`; normalisasi sama dengan kontrak; cek toko aktif di DB DAN registry on-chain; tanpa data pemilik; 400 `bad_name`; 503 `registry_unavailable` bila registry tak terbaca (tidak menebak "bebas") (8.6.4) |
| `GET /auth/me` | sesi | `{address, merchant: {id, name, name_source, treasury_id} atau null}`; 401 bila tidak ada sesi |
| `POST /invoices` `{amount, description?, due_hours?, due_at?}` | sesi | buat invoice (F-02). `due_hours` > 0, maks 720, default 24. `due_at` = waktu ABSOLUT (epoch detik UTC, bilangan bulat); jika dikirim ia didahulukan dari `due_hours`, dan harus `now+3600 <= due_at <= now+30*24*3600` menurut jam server, kalau tidak 400 `bad_due_at`. Form web: pilihan cepat (1j, 6j, 24j, 3h, 7h, 30h) mengirim `due_hours`; "Custom…" membuka pemilih tanggal + jam (24 jam, zona waktu browser, maks 30 hari) dan mengirim `due_at` |
| `GET /invoices?status=` | sesi | daftar |
| `GET /invoices/:id` | sesi | detail + payments |
| `GET /pay/:id` | publik | `{id, merchant_name, w_address, amount_due, paid_total, status, due_at, usdc_sac}` (tanpa data sensitif; `merchant_name` dari DB = nama on-chain bila ada). `GET /config` juga memakai nama itu. |
| `POST /invoices/:id/refund` | sesi | return **XDR belum ditandatangani** `treasury.refund(to, amount, id)` untuk ditandatangani owner di dompet |
| `POST /tx/submit` `{xdr}` | sesi | kirim tx yang sudah ditandatangani, return hash |
| `GET /treasury` | sesi | `balances`, `config`, `preview`, preset aktif (+ `name`, `cached`, `as_of_ledger`, `updated_at`). Dibaca dari `treasury_state`; bila cache lebih tua dari `TREASURY_CACHE_MAX_AGE_SEC` (default 120) atau kosong → baca langsung dari rantai dan perbarui cache. Bentuk lama tidak berubah, hanya ada field tambahan. |
| `GET /yield?limit=&window_hours=` | sesi | hasil vault: `put_in`, `earned`, `vault_value`, `swept_total`, `refilled_total`, `pulled_total`, `series` (dari `vault_snapshots`), `apy_estimate` (atau `null`). Lihat 8.6.1. |
| `POST /treasury/params` | sesi | return XDR `set_params` (owner tanda tangan) |
| `GET /activity?limit=` | sesi | gabungan payments + treasury_actions + keeper_runs, urut waktu |
| `GET /reports/summary`, `GET /reports/export.csv` | sesi dompet | laporan keuangan per periode dan unduhan CSV (F-14; `docs/reports-2026-12-21.md`) |
| `GET /health` | publik | `{rpc_ok, last_indexed_ledger, lag_ledgers, keeper_state, keeper_shops, keeper_failing, keeper_low_xlm, last_keeper_run}` |

### 8.6.1 `GET /yield` (hanya baca, dihitung dari `treasury_actions` + `treasury_state` + `vault_snapshots`)
- `swept_total = Σ swept.amount`, `refilled_total = Σ refilled.amount`, `pulled_total = Σ (withdraw.pulled_from_vault + refund.pulled_from_vault + exit.amount)`.
- `put_in = swept_total − refilled_total − pulled_total` (pokok bersih yang masih ada di vault menurut aliran).
- `earned = vault_value − put_in` (`vault_value` dari `treasury_state`); bernilai kecil/negatif karena pembulatan 1 stroop itu normal, tidak disembunyikan. Semua angka = string desimal stroop (+ `*_usdc` terformat). Tanpa float.
- `series`: baris `vault_snapshots` (urut waktu, maks `limit`, default 500, dalam `window_hours` terakhir bila diberikan) dengan `earned` pada ledger tersebut (`vault_value − put_in sampai ledger itu`).
- `apy_estimate`: dari perubahan harga share `vault_value / vault_shares` antara snapshot pertama dan terakhir (hanya snapshot dengan `vault_shares > 0`), dianualisasi linear: `(p1/p0 − 1) × 31 536 000 / Δt`, dihitung dengan bigint. Dikembalikan `null` bila kurang dari 2 snapshot berbagi, rentang < `APY_MIN_WINDOW_SEC` (env, default 3600 dtk, batas 60..31 536 000; nilai bawaan tidak berubah), atau harga awal 0. Tidak pernah mengarang angka; berisi `{apy_percent, from_ts, to_ts, window_seconds, method}`.

**Backend tidak pernah memegang kunci owner.** Semua aksi owner = XDR → dompet. Sumber akun XDR = alamat dompet pada sesi (yang harus sama dengan `owner_pk` toko).

### 8.6.2 Login dompet & sesi (menggantikan API key di web)
- **Satu dompet = satu toko.** Toko sesi dicari lewat `merchants.owner_pk` (baris aktif, `retired_at IS NULL`). Semua rute privat HANYA memakai toko sesi: invoice, aktivitas, `/treasury*`, `/yield` milik toko lain tidak pernah terlihat (invoice toko lain → 404). Dompet tanpa toko: `/auth/me` → `merchant: null`; rute privat yang butuh toko → `403 {error:"no_shop"}`.
- `POST /auth/nonce {address}`: `address` harus `G…` valid; header `Origin` harus ada di `WEB_ORIGINS`. Respons `{nonce, message, expires_at}`. Nonce 128-bit acak (hex), berlaku 5 menit, **terikat ke alamat + origin**, sekali pakai (disimpan di memori proses; maks 5 nonce terbuka per alamat — yang tertua dibuang, 10 000 total). Pesan (format tetap, dibangun server):
  ```
  {host} wants you to sign in with your Stellar account:
  {address}

  Sign in to Laci. No fee, no transaction.

  URI: {origin}
  Network: Stellar testnet
  Nonce: {nonce}
  Issued At: {iso}
  Expiration Time: {iso}
  ```
- `POST /auth/verify {address, message, signature}`: nonce diambil dari baris `Nonce:` pada pesan lalu **dikonsumsi pada percobaan pertama** (berhasil atau tidak). Ditolak 401 bila: nonce tidak dikenal / sudah dipakai / kedaluwarsa, `address` ≠ alamat nonce, `Origin` ≠ origin nonce, `message` ≠ pesan yang dibangun server (byte demi byte), atau tanda tangan salah. Tanda tangan = ed25519 atas `sha256("Stellar Signed Message:\n" + message)` (SEP-53; base64 atau hex), diverifikasi di server dengan `Keypair.fromPublicKey(address).verify`. Hanya alamat `G…` (ed25519).
- Sukses → cookie `laci_session`: `HttpOnly; SameSite=Lax; Path=/; Max-Age=SESSION_TTL_SEC` (default 7 hari), `Secure` bila `NODE_ENV=production`. Isi = `base64url({a: alamat, iat, exp}) + "." + HMAC-SHA256(SESSION_SECRET)` (stateless; logout menghapus cookie di browser, token yang sudah dicuri tetap berlaku sampai `exp` — risiko tercatat). Respons verify = bentuk yang sama dengan `/auth/me`.
- Rute privat menerima cookie sesi. Header lama `x-api-key` diterima **hanya** bila `MERCHANT_API_KEY` diisi di env (skrip/tes) dan mewakili toko default (`TREASURY_ID`). Web tidak pernah memakai/menyimpan kunci itu.
- Cookie + CORS: `Access-Control-Allow-Origin` = origin dari `WEB_ORIGINS` (bukan `*`), `Allow-Credentials: true`. Permintaan non-GET berbasis cookie dengan header `Origin` di luar `WEB_ORIGINS` → 403 (anti-CSRF, di atas SameSite=Lax).
- `POST /treasury/name {name}` (sesi): XDR `set_name` belum ditandatangani (2–50 karakter setelah normalisasi spasi), ditandatangani owner di dompet.
- **Login Privy (Google / email)** — `POST /auth/privy {access_token, address}`. Peramban login lewat Privy, membuat/mengambil wallet Stellar milik pengguna (`useCreateWallet`, `chainType: 'stellar'`; `createOnLogin` hanya ada untuk Ethereum/Solana), lalu mengirim token akses Privy dan alamat `G…` wallet itu. Backend: (1) memverifikasi token (ES256, JWKS app `https://auth.privy.io/api/v1/apps/{PRIVY_APP_ID}/jwks.json`, `iss=privy.io`, `aud=PRIVY_APP_ID`, belum kedaluwarsa, `sub=did:privy:…`; pustaka `jose`, bukan percaya klaim klien); (2) membaca `GET https://api.privy.io/v1/users/{sub}` dengan app secret dan hanya menerima `address` bila itu salah satu `linked_accounts` bertipe `wallet`, `chain_type=stellar` milik user itu; (3) menerbitkan cookie `laci_session` yang sama persis dengan login dompet (HttpOnly, SameSite=Lax, HMAC). Alamat dari klien tidak pernah dipercaya tanpa langkah (2). Syarat: header `Origin` ∈ `WEB_ORIGINS` (403), maks 30 percobaan/menit per IP (429), Privy API tidak terjangkau → 502 (tidak pernah dianggap "diizinkan"). Dipilih dibanding tantangan SEP-53 lewat raw sign karena Privy sudah membuktikan identitas pengguna dan kepemilikan wallet; tidak ada nonce baru yang perlu dijaga, dan raw sign tetap hanya dipakai untuk transaksi. Login dompet (Freighter dll., `/auth/nonce` + `/auth/verify`) tidak berubah.
- **Penandatanganan Privy** — wallet Stellar Privy adalah milik pengguna (`user_can_sign=true`): kunci tidak pernah ada di server Laci dan server tidak bisa menandatangani untuk pengguna. Peramban menandatangani hash transaksi 32 byte (`tx.hash()`) dengan `useSignRawHash` (`@privy-io/react-auth/extended-chains`), tanda tangan Ed25519 dipasang ke envelope dengan hint 4 byte terakhir kunci publik. Soroban: auth sumber-akun tercakup tanda tangan envelope yang sama. Backend tetap hanya mengembalikan XDR belum bertanda tangan dan mengirim yang sudah bertanda tangan (`POST /tx/submit`). `PRIVY_APP_SECRET` hanya di backend (dipakai membaca user Privy), tidak pernah dikirim ke web.
- Logout: `POST /auth/logout` menghapus cookie, dan web memanggil `logout()` Privy.
- Pembuatan treasury dari web: 8.6.3.

### 8.6.3 Buat treasury lewat sponsor testnet (`POST /treasury/create`)
Hanya testnet. Akun `SPONSOR_SECRET` (backend, `.env`) membayar pembuatan akun dan deploy; pengguna hanya menandatangani trustline USDC. Satu panggilan mengerjakan sebanyak mungkin langkah dan **idempotent**: tiap langkah memeriksa rantai/DB lebih dulu, jadi panggilan yang gagal di tengah cukup diulang.
1. **account** — akun pengguna belum ada → sponsor `CreateAccount` `SPONSOR_FUND_XLM` (default 2,5 XLM: reserve akun 1 + trustline 0,5 + sisa untuk fee). Sudah ada → lewati (tanpa pendanaan).
2. **trustline** — USDC dibaca dari nama SAC (`CODE:ISSUER`). Belum ada → respons `{status:"needs_signature", step:"trustline", xdr}` (XDR `changeTrust` BELUM bertanda tangan, sumber = akun pengguna). Klien menandatangani lewat dompetnya dan memanggil lagi dengan `signed_xdr`. Backend memeriksa ketat sebelum mengirim: satu operasi `changeTrust` USDC pada akun pengguna, bukan penghapusan (limit 0), fee ≤ 0,1 XLM, bertanda tangan pemilik; selain itu 400 `bad_trustline_tx`.
3. **deploy** — sponsor sebagai sumber tx men-deploy dari wasm yang sudah di-upload (`TREASURY_WASM_HASH`; backend tidak pernah meng-upload) dengan constructor `(owner = alamat G pengguna, usdc, vault, params dari preset, name, registry)` (sponsor = deployer = admin registry, jadi `claim` nama lolos auth). Constructor tidak memanggil `require_auth` pada owner, jadi tanpa tanda tangan pengguna. **Salt = sha256("laci/treasury/v1/" + owner)**: satu salt per dompet, id kontrak dapat dihitung (`predictContractId`) dan deploy ulang jatuh ke id yang sama. Bila kontrak di id itu sudah ada dan `owner()` = pengguna → diadopsi (nama dari rantai, `start_ledger` dari entri instance), tidak pernah deploy dua kali; owner lain → 409.
4. **register** — `upsertMerchant` (owner_pk, treasury_id, name, preset, weekly_outflow default `WEEKLY_OUTFLOW_USDC`, `start_ledger` = ledger deploy) lalu refresh state (nama dibaca dari rantai → `name_source='chain'`). `IndexerSet.sync()` memunculkan indexer toko baru pada tick berikutnya tanpa restart. `KeeperSet` (8.5) juga mengawasi toko baru pada putaran berikutnya tanpa restart.
- **Pulihkan toko (tes T-RESTORE-01..08, `docs/restore-active-2026-12-25.md`):** dompet tanpa toko di database ini tetapi sudah punya treasury di chain (database baru, pulih dari chain) mendapat treasury yang AKTIF. Panggilan create biasa (tanpa `generation`, bukan langkah migrasi) memeriksa generasi salt 0, 1, 2, … milik dompet itu (berhenti bila generasi 0 tak ada; celah ≤ 4 generasi dilewati, maks 40) lalu memilih: (1) buang treasury yang namanya kini dipegang `registry.owner_of` oleh treasury LAIN milik dompet yang sama (itu yang sudah dimigrasi = pensiun); (2) dari sisanya utamakan yang memegang namanya sendiri; (3) lalu generasi tertinggi (terbaru). Registry tak terbaca / tak dikonfigurasi → generasi tertinggi. Treasury legacy tanpa pengganti (satu-satunya, atau nama belum terdaftar) tetap dipulihkan dan tetap bisa dimigrasi. Langkah migrasi (`create` di 8.8.3) meminta generasinya sendiri dan tidak memindai.
- **Batas penyalahgunaan sponsor:** 1 dompet = 1 toko (dompet yang sudah punya toko mendapat tokonya, tanpa langkah sponsor); `SPONSOR_DAILY_LIMIT_XLM` (default 50) total pendanaan dalam 24 jam (tabel `sponsor_grants`, 429 `sponsor_daily_limit`); saldo sponsor − pendanaan < `SPONSOR_MIN_BALANCE_XLM` (default 20) → 503 `sponsor_low_balance` (juga sebelum deploy); `CREATE_RATE_PER_MIN` (default 10) panggilan per dompet per menit (429); satu create berjalan per dompet (409 `in_progress`); tx yang ditandatangani sponsor diserialkan. Tanpa `SPONSOR_SECRET` → 503 `sponsor_disabled`. Respons tidak pernah memuat secret. Sesi API-key lama → 403.
- **Nama:** langkah 0 (sebelum akun didanai) memeriksa nama (8.6.4); `409 name_taken` tanpa XLM sponsor keluar. Constructor mengirim `registry = REGISTRY_ID`; tanpa `REGISTRY_ID` alur ini mati (503 `sponsor_disabled`).
- Validasi: `name` 2–50 karakter setelah normalisasi spasi (sama dengan `/treasury/name`); `preset` ∈ conservative/balanced/aggressive; `weekly_outflow` bilangan bulat USDC > 0.

### 8.6.4 Nama toko unik (`GET /names/check`, F-18)
`apps/backend/src/names.ts` (`NameChecker`): kunci = `normalizeName` dari `@laci/shared` (identik dengan kontrak, tes paritas T-REG-01). Nama **tersedia** bila (1) tidak ada toko aktif lain di tabel `merchants` dengan kunci sama (menutup toko legacy yang tak terdaftar; toko retired membebaskan namanya) DAN (2) `registry.owner_of(nama)` kosong atau = treasury si penanya (rename / retry deploy yang setengah jalan). Registry tak terbaca → `NameCheckError` (503), tidak pernah menebak "bebas". Dipakai oleh: `GET /names/check` (publik, hanya `{available}`), `POST /treasury/create` (`409 name_taken` sebelum akun didanai; bila deploy gagal sesudah cek lolos, nama dicek ulang: terpakai sekarang → 409; RPC hanya menjawab `Error(Context, InvalidAction)` untuk constructor gagal), `POST /treasury/name` (`409 name_taken` sebelum XDR dibuat; nama sendiri dengan kapitalisasi lain boleh). Nama di DB berubah lewat event `name` (indexer), jadi nama lama baru bebas di sisi DB setelah event diproses; registry on-chain langsung. `REGISTRY_ID` (env) mengaktifkan cek on-chain; kosong = hanya DB.
Web: Register dan dialog ganti nama di Settings memanggil `/names/check` (debounce 350 ms) dan menampilkan satu baris: "Checking…" / "Available" / "Name already taken"; tombol submit nonaktif bila terpakai; error race 409 di layar Create treasury menampilkan "Name already taken" + tombol "Change name".

### 8.7 Tes backend
| ID | Skenario | Diharapkan |
|---|---|---|
| T-INV-01 | Buat 3 invoice | id 1001, 1002, 1003 berurutan, W-address unik |
| T-INV-02 | Round-trip W-address | decode(encode(C, id)) = (C, id) untuk id 0, 1, 1001, 2^64−1 |
| T-INV-03 | amount ≤ 0 / bukan angka / > 7 desimal | 400 |
| T-INV-04 | Tanpa sesi / tanpa API key | 401 |
| T-AUTH-01 | Nonce | 5 menit, sekali pakai, terikat alamat + origin; alamat/origin salah → ditolak |
| T-AUTH-02 | Verifikasi tanda tangan SEP-53 | valid → cookie sesi; tanda tangan orang lain / pesan diubah / format salah → 401 |
| T-AUTH-03 | Nonce kedaluwarsa & replay | kedaluwarsa → 401; pakai ulang pesan+tanda tangan yang sama → 401 |
| T-AUTH-04 | Cookie sesi | ditandatangani HMAC, HttpOnly, SameSite=Lax, Secure di production; dirusak/kedaluwarsa → 401; logout menghapus |
| T-AUTH-05 | Isolasi per toko | dua dompet dua toko: daftar invoice, detail invoice, refund, aktivitas, treasury tidak bocor lintas toko |
| T-AUTH-06 | 1 dompet = 1 toko | `/auth/me` dompet tanpa toko → `merchant: null`; rute privat → 403 `no_shop`. T-AUTH-06b: dompet pemilik Brew & Co. (`GAYO…TVEG`) → `/auth/me` mengembalikan toko `CATQ…CVB` |
| T-AUTH-07 | Kunci lama | diterima hanya bila `MERCHANT_API_KEY` diisi; kosong → 401 |
| T-AUTH-08 | CORS/CSRF | origin asing tidak mendapat `Allow-Origin`; POST ber-cookie dari origin asing → 403 |
| T-PRIVY-01..06 | Login Privy | token valid → cookie sesi; tanda tangan/issuer/audience/kedaluwarsa/alg salah → 401; alamat bukan wallet milik user → 401 `address_not_owned`; asal salah 403; Privy API gagal 502; rate limit 429; tanpa konfigurasi 503 |
| T-PRIVY-07..09 | Sisi peramban (provider Privy, bridge palsu) | daftar dompet: Google/email teratas; connect/login ditutup = `rejected`; `signTransaction` memasang tanda tangan sah dengan hint kunci; alamat/tanda tangan salah ditolak |
| T-CREATE-01..08 | Buat treasury | alur penuh; idempotensi (akun ada, trustline ada, deploy gagal lalu diulang, deploy sudah ada → diadopsi); batas harian, saldo rendah, rate limit, sponsor mati; validasi XDR trustline; HTTP; migrasi v2. Uji nyata testnet: `scripts/e2e-privy-create.ts` (`docs/privy-e2e-2026-12-20.md`) |
| T-WEB-12 | Layar create (dompet uji) | register → create → dompet menandatangani trustline → treasury ter-deploy, nama on-chain; dompet bertoko diarahkan ke dashboard |
| T-NAME-10..14 | Nama unik di backend | `NameChecker` (DB + registry, retired, diri sendiri, invalid, registry mati → error); `GET /names/check` (publik, hanya `{available}`, 400, rate limit 429, 503); create 409 sebelum XLM keluar (DB, registry, race, retry sendiri, adopsi, tanpa `REGISTRY_ID`); `/treasury/name` 409/503/nama sendiri. Uji nyata: `scripts/e2e-name-registry.ts` (`docs/name-registry-2026-12-20.md`) |
| T-API-06 | `POST /treasury/name` | XDR `set_name` dengan sumber = dompet sesi; nama <2 / >50 → 400 |
| T-IDX-01 | Parse event bentuk i128 | muxed_id null |
| T-IDX-02 | Parse event bentuk map (fixture asli dari G2) | muxed_id & amount benar |
| T-IDX-03 | Event yang sama diproses 2× | 1 baris payment |
| T-IDX-04 | Restart di tengah | lanjut dari cursor, tanpa duplikat, tanpa lompat |
| T-IDX-05 | Transfer USDC ke alamat lain | diabaikan |
| T-IDX-06 | Transfer token lain ke treasury | diabaikan |
| T-IDX-07 | RPC error/timeout | retry, tidak crash, /health menunjukkan lag |
| T-IDX-08 | Hapus DB, index ulang dari start ledger | seluruh status invoice identik dengan sebelumnya |
| T-IDX-09 | Transfer USDC dari alamat vault ke treasury (hasil refill/withdraw) | diabaikan sebagai pembayaran; transfer dari alamat lain dengan muxed id invoice tetap dicatat; tanpa muxed id tidak dicatat (T-IOP-01) |
| T-DB-01 | Migrasi DB lama (skema D5–D10 berisi 1 toko, invoice, payments, aksi, kursor) | semua baris selamat, `merchant_id` terisi, kursor milik toko, `foreign_key_check` bersih, idempoten |
| T-DB-02 | Dua toko dengan `owner_pk` aktif sama / `treasury_id` sama | ditolak (UNIQUE); rotasi mempensiunkan baris lama |
| T-IDX-10 | Event `name` (NameChanged) | `merchants.name` + `treasury_state.name` berubah, `name_source='chain'` |
| T-IDX-11 | Dua treasury dalam satu DB | cursor, payments, aksi terpisah per toko, tidak tercampur |
| T-IDX-12 | Penyegaran state | `treasury_state` + `vault_snapshots` cocok dengan hasil baca rantai; ulang pada ledger sama = 1 snapshot |
| T-API-03 | `/yield` | put_in/earned sesuai rumus 8.6.1; `apy_estimate=null` bila data kurang; angka benar bila cukup |
| T-APY-WIN-01..03 | `APY_MIN_WINDOW_SEC` | default tetap 3600 (3599 dtk → `null`); nilai lebih kecil/besar mengubah ambang di `apyEstimate` dan `GET /yield`; env di luar 60..31 536 000 ditolak |
| T-DUE-01..03 | Durasi invoice (web) | pilihan cepat mengirim `due_hours` dan tampil di `/pay` ("Expires in"); Custom tanpa pilihan ditolak sebelum request; popover pemilih muat di 390px dan 1440px tanpa scroll samping |
| T-DUE-04 | `due_at` (backend) | batas bawah `now+3600` dan atas `now+30d` diterima (inklusif), di luar → 400 `bad_due_at`; `due_at` mengalahkan `due_hours`; format salah di salah satunya → 400 |
| T-DUE-05 | Pemilih tanggal + jam (web) | logika murni (batas, penjepitan jam, grid bulan, epoch; jam dibekukan) + Playwright: hari/jam di luar jangkauan nonaktif, jam dijepit ke batas, keyboard (panah, PageUp/PageDown, Enter, Esc), klik luar menutup |
| T-API-04 | `/treasury` cache vs fallback | cache segar → tanpa baca rantai; basi/kosong → baca rantai; bentuk respons lama utuh |
| T-API-05 | Nama di `/config` dan `/pay/:id` | nama dari DB (bersumber rantai) |
| T-REC-01..07 | Tabel status 8.4 (pending, partial, paid, overpaid+refund proposal, expired, late→needs_review; transfer tanpa invoice tidak dicatat, T-IOP-01..05) | sesuai tabel |
| T-REC-08 | Bayar 2× (600 lalu 200) untuk invoice 800 | partial → paid |
| T-KEEP-01 | preview None | tidak kirim tx |
| T-KEEP-02 | preview Sweep | 1 tx, keeper_runs ok, reason sesuai template |
| T-KEEP-03 | Dua tick bersamaan | hanya 1 tx in-flight |
| T-KEEP-04 | tx gagal | backoff, failures naik, /health degraded setelah 5 |
| T-KEEP-05 | Template alasan | snapshot test string |
| T-KEEP-MULTI-01 | Dua toko aktif, keduanya Sweep | keduanya di-sweep ke treasury masing-masing, bukan hanya `TREASURY_ID` |
| T-KEEP-MULTI-02 | Satu toko gagal (tx / RPC) | toko lain tetap jalan; backoff & failures per toko |
| T-KEEP-MULTI-03 | Toko dibuat saat jalan; toko di-retire | toko baru diawasi tanpa restart; toko retired berhenti |
| T-KEEP-MULTI-04 | `tick()` tumpang tindih, 3 toko | maks 1 tx in-flight (serialisasi) |
| T-KEEP-MULTI-05 | Gagal beruntun | log gagal ≤ 1 per 10 menit, 1 baris recovered |
| T-KEEP-MULTI-06 | XLM keeper < ambang | peringatan sekali + `keeper_low_xlm`, tanpa crash; parsing stroops Horizon |
| T-API-01 | `/pay/:id` tidak bocorkan data lain | hanya field publik |
| T-API-02 | refund XDR | XDR decode → kontrak & fungsi & argumen benar |

---

### 7.13 `set_vault` dan `upgrade` (wasm baru, permintaan pemilik 2026-12-21)
Hanya treasury yang dideploy dari wasm baru punya dua fungsi ini. Treasury lama (wasm `180c51ac…` dan sebelumnya) tidak punya dan tidak bisa ditambah (tidak ada fungsi upgrade di sana): pindah vault untuk mereka lewat migrasi ke treasury baru (8.8.3).
- `set_vault(new_vault)`, owner (`require_auth`). Urutan cek: `new_vault == vault` → `NothingToDo`; `vault.balance(self) > 0` → `VaultNotEmpty` (dana tidak boleh tersangkut di vault lama: owner menjalankan `vault_withdraw_all` dulu); `new_vault.get_assets()` harus tepat satu aset dan itu USDC treasury → kalau tidak `VaultMismatch`. Lalu simpan `Key::Vault`, emit `("vault", nonce){old_vault,new_vault}`, perpanjang TTL. Params, nama, registry, owner tidak berubah. Tidak diblok pause.
- `upgrade(new_wasm_hash)`, owner. Emit `("upgraded", nonce){wasm_hash}` lalu `update_current_contract_wasm`. Risiko (sengaja): owner punya kuasa penuh atas kode treasury-nya sendiri, dan wasm yang dipilih bisa berbuat apa saja; storage dan alamat tetap, kode baru berlaku mulai pemanggilan berikutnya. Hash harus sudah di-upload dan TTL kodenya dijaga.

## 9. Frontend (`apps/web`)

### 9.1 Halaman
UI = port mockup (`Laci-mockup`: gaya Neo, kartu bayangan keras, Inter + Space Grotesk, teks Inggris). Semua data dari API nyata; tanpa data contoh. Mockup "dock", akun demo, dan penandatanganan simulasi TIDAK ikut. Badge "Testnet" di header tetap.

| Rute | Akses | Isi | Fitur |
|---|---|---|---|
| `/login` | publik | Hubungkan dompet → tanda tangan pesan gratis (SEP-53) → sesi; atau "Continue with Google / email" (Privy) → token akses → sesi. Dompet bertoko → `/dashboard`; tanpa toko → `/register`. | 8.6.2 |
| `/register` | sesi tanpa toko | Nama bisnis (2–50 karakter), tervalidasi. Lanjut ke `/treasury`. | — |
| `/treasury` | sesi | "Create your treasury" untuk dompet tanpa toko, nama dari `/register`: tombol memanggil `POST /treasury/create` (progres per langkah; dompet menandatangani trustline USDC); sesudah sukses kartu "Your treasury" (nama, kontrak). Dompet yang sudah bertoko → `/dashboard`; tanpa nama → `/register`. | 8.6.3 |
| `/` | publik | Landing page (bukan redirect; "Launch app" ke `/dashboard`; Disconnect kembali ke sini). `docs/landing-home-2026-12-21.md`. | — |
| `/dashboard` | sesi + toko | Saldo operasional, vault (+ chip yield, panel Yield), total, grafik op vs vault, Next action, Keeper health, Recent activity (laci tx). | F-10 |
| `/reports` | sesi + toko | Laporan keuangan per periode (kartu angka, rincian transaksi), unduh CSV, PDF lewat cetak browser. API: `GET /reports/summary`, `GET /reports/export.csv` (hanya sesi dompet). Definisi angka: `docs/reports-2026-12-21.md`. | — |
| `/invoices` | sesi + toko | Buat cepat (jumlah + deskripsi), tab status, tabel. | F-02, F-05 |
| `/invoices/[id]` | sesi + toko | Ringkasan bayar, timeline, kartu Refund (tanda tangan dompet owner), tautan halaman bayar. | F-12 |
| `/pay/[id]` | **publik, tanpa login** | Nama toko (dari `/pay/:id`), jumlah, status langsung (poll 3 dtk), tombol "Pay with wallet", W-address + QR, bayar manual. Tombol "🧪 Pay with demo script" hanya bila `/config.demo_pay_enabled`. | F-03 |
| `/settings` | sesi + toko | Business name (+ Edit lewat `set_name`), Cash rules (preset/Custom, pratinjau angka, tanda tangan `set_params`), Emergency (pause, withdraw). | F-06, F-11 |

Header: menu dompet (Copy address / Switch account / Disconnect), toast. Switch = keluar lalu login dengan dompet lain.

**Lapisan login = antarmuka `WalletProvider`** (`connect`, `getAddress`, `signMessage`, `signTransaction`, `disconnect`) sehingga penyedia kedua bisa ditambah nanti tanpa menyentuh layar. Implementasi sekarang: **Privy** (Google / email; wallet Stellar milik pengguna, tanda tangan raw hash di peramban; **login nyata di peramban belum teruji agen**, lihat `docs/web-privy-login-test.md`) paling atas di dialog bila `NEXT_PUBLIC_PRIVY_APP_ID` diisi, lalu Stellar Wallets Kit (Freighter teruji di testnet; xBull/Albedo/LOBSTR muncul di dialog tetapi BELUM diuji — jangan mengklaim dukungan umum) + penyedia uji E2E yang aktif HANYA bila `NEXT_PUBLIC_E2E_WALLET=1` (kunci sementara, bukan kunci owner nyata; tidak boleh masuk build produksi — dijaga tes). Smart Account Kit / embedded wallet / SDP = di luar lingkup.

### 9.2 Alur bayar (F-03)
1. Connect wallet (Stellar Wallets Kit).
2. Bangun tx: `USDC_SAC.transfer(from=payer, to=Address(W), amount=sisa_tagihan)`; simulate → prepare.
3. `kit.signTransaction(xdr, {networkPassphrase})` → `sendTransaction` → poll.
4. Tampilkan "Terkirim, menunggu konfirmasi indexer…" → status jadi Lunas saat indexer mencocokkan (target < 15 dtk).
5. Fallback jika G5 gagal (dompet tidak bisa W): tombol "🧪 Pay with demo script" **dilabeli** dan `scripts/demo-payer.ts` (tanda tangan dari secret lokal). Catat di README.

### 9.3 Tes frontend
| ID | Skenario | Diharapkan |
|---|---|---|
| T-WEB-01 | Dashboard memuat data `/treasury` | angka sama dengan `balances()` on-chain |
| T-WEB-02 | Buat invoice dari UI | QR terbaca (scan HP) → membuka `/pay/:id` |
| T-WEB-03 | Bayar dari `/pay/:id` dengan Freighter testnet | tx sukses, status berubah ke Lunas tanpa refresh |
| T-WEB-04 | Ganti preset | 5 angka berubah sesuai tabel 7.10; setelah tanda tangan, `config()` on-chain berubah |
| T-WEB-05 | Refund | penerima menerima selisih, invoice punya event refund |
| T-WEB-06 | Link stellar.expert tiap aksi | membuka tx yang benar |
| T-WEB-07 | Tampilan HP (lebar 375px) halaman `/pay` | dapat dipakai |
| T-NAME-15 | Cek nama di Register dan dialog ganti nama (`apps/web/e2e/names.spec.ts`, registry testnet nyata, hanya baca) | nama terpakai → "Name already taken" + tombol nonaktif; nama bebas → "Available"; nama sendiri tak pernah bentrok |
| T-WEB-08 | Login dompet (penyedia uji E2E): dompet bertoko → dashboard; dompet tanpa toko → register; sesi bertahan setelah reload; Disconnect → `/login` | lulus (Playwright) |
| T-WEB-09 | Rute privat tanpa sesi → `/login`; `/pay/:id` tetap terbuka tanpa login | lulus |
| T-WEB-10 | Build produksi tanpa `NEXT_PUBLIC_E2E_WALLET` tidak memuat penyedia uji | lulus (runner `pnpm test:web` membangun dua kali: build tanpa bendera dipindai bersih, build berbendera harus mengandung penanda = kontrol positif; plus tes vitest `wallet.test.ts`) |
| T-WEB-11 | Login Freighter nyata (tanda tangan pesan) | MANUAL pemilik, `docs/web-freighter-login-test.md` |

---

## 10. Alur end-to-end (urutan langkah)

**A. Pembayaran normal**
```
Merchant UI → POST /invoices → DB(1001, W…, 300) → QR
Payer → /pay/1001 → wallet sign transfer(payer → W(T,1001), 300)
Ledger → event transfer{to=T, amount=300, to_muxed_id=1001}
Indexer → payments(+1) → recompute(1001) = paid → UI Lunas
```
**B. Sweep:** saldo op T 1.500 > 750 → keeper `preview`=Sweep(1000) → `sweep()` → vault.deposit → event swept → activity + alasan.
**C. Refill:** owner `withdraw(supplier, 450)` → op turun ke 50 < 250 → keeper `refill()` → vault.withdraw → op 500.
**D. Kelebihan bayar:** invoice 400 dibayar 450 → overpaid → refund proposed 50 → owner klik Refund → XDR → sign → event refund.
**E. Kedaluwarsa:** invoice 250 tidak dibayar 24 jam (demo: due 2 menit) → expired. Pembayaran sesudahnya → needs_review.

---

## 11. Rencana kerja per hari (WIB = UTC+7)

| Hari | Tanggal | Target | Selesai bila |
|---|---|---|---|
| **D1** | Min 20 Des | **Gate G1–G5**, scaffold monorepo, akun testnet (owner, keeper, payer) di-fund friendbot | `docs/gates.md` berisi hasil + tx hash tiap gate. Keputusan fallback dicatat. |
| D2 | Sen 21 Des | Kontrak treasury + mock-vault + T-C-01..19 | `cargo test` hijau |
| D3 | Sel 22 Des | Integrasi vault DeFindex asli, deploy testnet, `deployments.testnet.json`, T-C-20 | sweep & refill nyata di testnet dengan tx hash |
| D4 | Rab 23 Des | Backend: DB, invoice API, W-address helper, indexer + rekonsiliasi | T-INV, T-IDX, T-REC hijau; bayar via skrip → status Lunas |
| D5 | Kam 24 Des | Keeper + alasan + /health + refund XDR | T-KEEP, T-API hijau |
| D6 | Jum 25 Des | Frontend: dashboard, invoices, pay | T-WEB-01..03 |
| D7 | Sab 26 Des | Settings/preset, withdraw, refund UI, aktivitas | T-WEB-04..07 |
| D8 | Min 27 Des | **E2E Kopi Nusantara** di testnet, perbaikan bug, P1 jika sempat (CSV) | `scripts/e2e-kopi-nusantara.ts` lulus 2× berturut-turut dari DB kosong |
| D9 | Sen 28 Des | README, AGENTS.md, diagram, video demo ≤ 3 menit, deploy web (Vercel) + backend (Railway/Fly/VPS) | orang lain bisa ikuti How to run dari nol |
| D10 | Sel 29 Des | Freeze kode pagi, submit DoraHacks **≤ 23:00 WIB (16:00 UTC)** | BUIDL terkirim, link dicek dari browser incognito |

Aturan waktu: jika D1 gate G3 belum lulus sampai **Sen 21 Des 12:00 WIB**, langsung pakai fallback (Bagian 14). Jangan buang > 1 hari di satu gate.

---

## 12. Tes integrasi testnet & skrip E2E

### 12.1 `scripts/e2e-kopi-nusantara.ts` (dijalankan pada testnet asli)
Setup: deploy treasury baru (preset Seimbang W=500 → 500/250/750), DB kosong, backend jalan.
| Langkah | Aksi | Cek (assert) |
|---|---|---|
| 1 | Invoice 1001 = 300, payer bayar 300 | 1001 `paid`; op = 300; keeper None |
| 2 | Invoice 1002 = 1.200, bayar 1.200 | 1002 `paid`; op 1.500 → keeper sweep 1.000 dalam ≤ 2 tick; op = 500; vault_value ≈ 1.000 (±0,1%) |
| 3 | Invoice 1003 = 800, bayar 600 lalu 200 | `partial` lalu `paid` |
| 4 | Invoice 1004 = 400, bayar 450 | `overpaid`; refund proposed 50; owner refund → payer +50; event refund id 1004 |
| 5 | Invoice 1005 = 250, due 2 menit, tidak dibayar | `expired` |
| 6 | Owner withdraw 1.700 ke akun supplier (op 1.500 → perlu tarik dari vault) | supplier +1.700 tepat; event withdraw `pulled_from_vault` > 0 |
| 7 | Keeper setelah op turun | refill bila op < 250, op kembali ≈ 500 bila vault cukup |
| 8 | Transfer 10 USDC ke treasury **tanpa** muxed id | tidak dicatat sebagai payment dan tidak tampil; saldo treasury bertambah 10 USDC (sejak 2026-12-21, D9) |
| 9 | Hapus DB, index ulang | status 1001–1005 & saldo identik |
| 10 | Invariant | `op + vault_value` ≈ total masuk − total keluar (±0,1%) |
Output skrip: tabel lulus/gagal + semua tx hash → simpan ke `docs/e2e-run-<tanggal>.md` (dipakai di README sebagai bukti).

(Angka langkah 6–7 menyesuaikan saldo aktual; skrip menghitung ekspektasi dari `balances()` sebelum aksi, bukan angka hardcode.)

### 12.2 Tes manual sebelum submit
- Bayar dari HP pakai dompet mobile (jika didukung) atau desktop Freighter.
- Matikan backend 5 menit sambil ada pembayaran → nyalakan → pembayaran tetap tercatat.
- Buka web di browser bersih (incognito), ikuti How to run README.

---

## 13. "Apakah proyek sudah berjalan?" — Definition of Done
Centang semua sebelum submit:
- [ ] Treasury terdeploy di testnet; contract ID di README & `deployments.testnet.json`.
- [ ] Minimal 1 tx nyata untuk tiap: pembayaran ke W-address, sweep, refill, withdraw, refund (hash tercantum).
- [ ] Pembayaran ke W-address berstatus Lunas di dashboard ≤ 15 detik setelah konfirmasi.
- [ ] Keeper berjalan sendiri (tanpa klik) dan alasan tampil di aktivitas.
- [ ] `/health` hijau, `lag_ledgers` < 10.
- [ ] `cargo test` & `pnpm test` hijau di CI (GitHub Actions) — badge di README.
- [ ] E2E Kopi Nusantara lulus 2× di testnet; laporan di `docs/`.
- [ ] Re-index dari nol menghasilkan status identik (T-IDX-08).
- [ ] Tidak ada secret di repo (`git log -p | grep -E "S[A-Z2-7]{55}"` kosong).
- [ ] Semua mock/fallback dilabeli di UI + README (atau tertulis "tidak ada mock").
- [ ] README: masalah, solusi, arsitektur (diagram), cara jalan (≤ 10 perintah), contract ID, tx hash, keterbatasan, perbandingan dengan prior art.
- [ ] Web publik bisa dibuka juri; video demo ≤ 3 menit (opsional tapi sangat disarankan).

---

## 14. Risiko & pohon keputusan fallback
```
G1: aset vault USDC DeFindex = SAC?
 ├─ YA → jalur utama.
 └─ TIDAK → (a) cari vault DeFindex lain yang asetnya SAC (cek testnet.contracts.json),
            (b) deploy vault DeFindex sendiri via factory dengan aset SAC + strategi USDC_blend yang cocok,
            (c) pakai XLM SAC + vault XLM DeFindex (USDC diganti XLM untuk demo, beri label),
            (d) terakhir: USDC SAC (Circle testnet) + 🧪 mock-vault berlabel.
G2: event tidak memuat to_muxed_id?
 └─ STOP, laporkan ke pemilik. Ini inti ide. Alternatif: M-address klasik + akun G (ide berubah).
G3: kontrak tidak bisa deposit/withdraw DeFindex?
 ├─ coba deposit langsung ke Blend TestnetV2 pool (supply USDC) dari treasury,
 └─ terakhir: 🧪 mock-vault berlabel; README jelaskan kenapa.
G4: tidak dapat USDC tes → swap XLM→USDC via Soroswap; atau mint dari faucet Blend; atau gunakan aset yang ada (lihat G1-c).
G5: dompet tidak bisa W → tombol "bayar via skrip demo" berlabel + catat di README "menunggu dukungan dompet untuk CAP-84".
```
| Risiko lain | Mitigasi |
|---|---|
| Testnet reset / alamat berubah | Baca alamat dari JSON resmi, skrip deploy idempoten, simpan seluruh tx hash. |
| Retensi event RPC ±7 hari | Start ledger dicatat, demo dibuat ulang pada D8–D9. |
| Pembulatan share vault | Toleransi 0,1%, `min_out`, tes T-C-11/20. |
| Rate limit RPC publik | Poll 5 dtk, backoff, opsi RPC alternatif di `.env`. |
| Juri anggap mirip TroqPay / proposal SCF | README bagian "Apa yang baru": invoice berbasis W-address kontrak (Protocol 30, baru), status dihitung dari event, sweep sadar likuiditas + alasan transparan, permissionless keeper. |
| Waktu habis | Potong P1 dulu, lalu refund UI (refund via skrip), lalu grafik. **Jangan potong** F-02/F-04/F-07/F-08/F-13. |

---

## 15. Checklist submit DoraHacks
- [ ] Repo publik GitHub + README + "How to run" + AGENTS.md.
- [ ] Contract ID & tx hash testnet.
- [ ] Link web demo + video (YouTube/Loom unlisted).
- [ ] Deskripsi BUIDL: masalah, solusi, teknologi Stellar yang dipakai (CAP-84 muxed contract address, SAC, DeFindex, Blend, Soroban), keterbatasan jujur.
- [ ] Tidak masuk kategori "overdone" (bukan shielded pool, x402, agent registry, ZK KYC, PoR, game).
- [ ] Submit ≤ 29 Des 16:00 UTC; screenshot konfirmasi.
- [ ] Siapkan untuk pemenang: KYC Didit + formulir pajak (W-8BEN) dalam 14 hari.

---

## 16. Aturan untuk AI agent (salin ke `AGENTS.md`)
1. **Jangan memalsukan.** Jangan pernah menulis tx hash, contract ID, atau hasil tes yang tidak benar-benar terjadi.
2. **Gate dulu.** Jangan menulis kontrak utama sebelum G1–G3 punya hasil tertulis di `docs/gates.md`.
3. **Gate gagal → berhenti & laporkan** dengan bukti (perintah, output). Ikuti Bagian 14; setiap mock wajib label 🧪 di UI, README, dan nama file.
4. **Jangan commit secret** (`S...`, API key). Pakai `.env`; cek sebelum commit.
5. **Tanpa float** untuk uang. `i128`/`bigint`/TEXT.
6. **Interface eksternal dibaca, bukan ditebak:** `stellar contract info interface --id <ID> --network testnet` sebelum memanggil kontrak orang lain.
7. **Setiap fitur = tes dengan ID di dokumen ini.** PR tanpa tes untuk fitur P0 tidak boleh di-merge.
8. **Rantai = kebenaran.** Logika status harus bisa dihitung ulang dari event.
9. **Tidak ada LLM** di jalur keputusan keeper.
10. Versi terkunci (Bagian 4). Jangan upgrade mayor tanpa alasan tertulis.
11. Perubahan desain → perbarui dokumen ini dulu (bagian terkait), baru kode.
12. Commit kecil, pesan menyebut ID fitur/tes (mis. `feat(F-07): sweep via DeFindex deposit [T-C-09]`).

---

## 17. Sumber
- Hackathon: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail
- Muxed/C-address: https://developers.stellar.org (cari "send and receive C accounts"), CAP-84; contoh https://github.com/fazzatti/c-address-payment-examples
- DeFindex: https://github.com/paltalabs/defindex (public/testnet.contracts.json), docs.defindex.io
- Blend: https://docs.blend.capital, https://github.com/blend-capital/blend-utils
- Soroban RPC getEvents: https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getEvents
- Stellar Wallets Kit: https://github.com/Creit-Tech/Stellar-Wallets-Kit
- Explorer: https://stellar.expert/explorer/testnet
- Pola desain: Cermin (Mezo) https://blog.bccukdw.xyz/cermin-self-driving-bitcoin-banking

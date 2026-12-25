# Hasil Gate D1 (G1–G5) — Laci

Dijalankan 2026-12-18/19 (UTC) di **Stellar testnet**. Semua hash di bawah nyata (dari log `docs/gates/run.txt`); lihat di
`https://stellar.expert/explorer/testnet/tx/<hash>`. Skrip: `scripts/gates/`. Tidak ada mock yang dipakai.

| Gate | Status | Ringkasan |
|---|---|---|
| **G1** | ✅ LULUS | Aset vault USDC DeFindex = SAC dari `USDC:GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56` |
| **G2** | ✅ LULUS | Transfer ke W-address menghasilkan event dengan `to_muxed_id` (u64) di data map |
| **G3** | ✅ LULUS | Kontrak (spike) bisa `deposit` lalu `withdraw` ke vault DeFindex asli |
| **G4** | ✅ LULUS | 2.901 USDC (owner) + 999 USDC (payer) lewat faucet resmi Blend testnet |
| **G5** | ✅ LULUS (2026-12-19) | Bagian SDK ✅. Bagian dompet: Freighter (Account 1, Testnet) menandatangani `USDC.transfer` ke W-address via Stellar Lab, tx sukses: `7a08c2424971d2abb18ba035e6c9b40b0afb4db740941c2121e880335ecd0058` (dicatat pemilik; diverifikasi di Horizon) |

Keputusan: **jalur utama (tanpa mock)**. Tidak ada fallback Bagian 14 yang dipicu. Tes dompet G5 sudah lulus (lihat bawah); `demo-payer.ts` tetap ada sebagai fallback berlabel 🧪 untuk demo tanpa dompet.

---

## Akun uji (lokal; secret hanya di `.env`, tidak di-commit)
| Peran | Alamat publik |
|---|---|
| owner | `GCXUBGS7DDSXRO232BOG3LOILC4MRGIGKK4KF4I3OPI6VUJST3KVYE4Z` |
| keeper | `GB2IVLLWQVADONCJJS6RH6CM4XP3F4L4IQH2MWUVGVHJOYJYQUCK554P` |
| demo payer | `GBKJPRX4DUU3TGXFJJSRRGRJCS6VFGBRZQXIMHLUZN6EB6AYDYW6TRXW` |
| supplier | `GDDWPQ3WCSNLYAI4KEVAOEZTJ35UW4JMCCGSBQ6UBVGX4MM22XJAL4R4` |

Friendbot (XLM) — hash: owner `6ba7bce3…9d57`, keeper `4093f0d1…bb06`, payer `505b2cf6…49e6`, supplier `97364ce8…62cc`
(lengkap di `docs/gates/run.txt`). Keeper & supplier belum punya trustline USDC (supplier perlu sebelum E2E langkah 6).

---

## G1 — Aset vault = SAC? ✅
- Perintah: `pnpm tsx scripts/gates/g1-sac.ts` → `vault.get_assets()` (simulasi) mengembalikan 1 aset:
  `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU`, strategi `USDC Blend Strategy` (`CALLOM5I…FSUY`, tidak di-pause).
- Executable aset di ledger = `contractExecutableStellarAsset` (SAC). Metadata: `name=USDC:GATALT…5V56, symbol=USDC, decimal=7`, admin = issuer.
- Hitung ulang lokal dari aset klasik → `CAQCFVLO…RCJU` (cocok). Verifikasi independen CLI:
  `stellar contract id asset --asset USDC:GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56 --network testnet` → `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU`.
- **`USDC_SAC = CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU`** (= `USDC` di `blend-utils/testnet.contracts.json`). Raw: `docs/gates/g1-result.json`.
- Interface vault dibaca dengan `stellar contract info interface` → `docs/gates/g3-vault-interface.rs`. Asumsi spec 2.2 **benar**: `deposit(Vec<i128>, Vec<i128>, Address, bool) -> (Vec<i128>, i128, Option<Vec<Option<AssetInvestmentAllocation>>>)`, `withdraw(i128, Vec<i128>, Address) -> Vec<i128>`, `balance`, `total_supply`, `get_asset_amounts_per_shares(i128) -> Vec<i128>`, `get_assets`, `fetch_total_managed_funds`.
  ⚠️ Vault punya `upgrade` (oleh manager DeFindex) — catat sebagai risiko pihak ketiga di README.

## G2 — Event `to_muxed_id` ✅
- Penerima: kontrak spike `CA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJLGS2` (deploy tx `47e5d139ed460669ea41e61b3b70f679e85f9ac4cf91b86942eda42359cdd857`).
- W-address id 1001: `WA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJKAAAAAAAAAAD5EXZS`.
- Transfer 1 USDC dari payer → W: tx `e0d058fc24ba1a7cdb5509ec69ae775b566d870f7004c19d5a491c36f89bd820`, ledger 6319279.
- Event (`getEvents`, raw JSON di **`docs/gates/g2-event.json`**, fixture untuk T-IDX-02):
  - `contractId` = USDC SAC; `topic` = `["transfer", from(G…), to(C… biasa, BUKAN W), "USDC:GATALT…"]`
  - `value` (XDR `scvMap`) = `{ amount: i128 = 10000000, to_muxed_id: u64 = 1001 }`
  - **Bentuk final untuk parser (T-IDX-01/02): data = `i128` ATAU `map{amount:i128, to_muxed_id:u64}`**; `to_muxed_id` bertipe `scvU64`.
- Filter indexer `topics: [["transfer","*",<ScVal C penerima>,"*"]]` diuji (`g2b-filter.ts`): cocok (3 event ke kontrak itu: G2, pendanaan G3, withdraw vault G3), filter `to` lain → 0 event. ✅

## G3 — Kontrak ↔ vault DeFindex ✅
Kontrak `spike-vault` (`contracts/spike-vault`, soroban-sdk =30.0.0) memanggil vault dengan `from = current_contract_address()`.
**Bentuk auth yang benar (sumber kebenaran untuk `treasury`)**: `authorize_as_current_contract([Contract(usdc.transfer(self, VAULT, amount))])` — transfer bersarang tujuannya adalah **alamat vault** (bukan strategi); vault sendiri mengurus otorisasi ke strategi. `deposit(&[amount], &[amount*995/1000], &self, &true)`.
| Langkah | Tx hash | Hasil |
|---|---|---|
| fund spike (owner→spike, 99 USDC) | `aa5e71acc8b667abed6e6909e5e54fc107d06c17a0c090056f6ea110b1853162` | spike = 100 USDC |
| `vault_deposit` 100 USDC | `11191d15c379ef4cbbc4e2f1149bbd29c85a662420673b1617628ec303efb909` | mint **999.485.584** shares; nilai shares = 999.999.999 stroop |
| `vault_withdraw` semua shares | `8b91e2a33596f6b2bd9bd8c8ce007d3667e6785eef0f0fccede50b14097159f3` | keluar 999.999.999 stroop; shares → 0 |
- Catatan: harga share ≠ 1:1 (≈ 1,0005 USDC/share) → perhitungan `refill` WAJIB pakai `get_asset_amounts_per_shares`. Pembulatan: selisih **1 stroop** per putaran deposit→withdraw (dalam toleransi 0,1%).
- Log lengkap: `docs/gates/run.txt` (baris `G3:`).

## G4 — USDC uji ✅
- Jalur: **faucet resmi Blend testnet** (`GET https://ewqw4hx7oa.execute-api.us-east-1.amazonaws.com/getAssets?userId=<G>` — endpoint yang dipakai UI Blend). Mengembalikan tx (changeTrust + payment dari issuer): **1.000 USDC** (+ BLND 5.000, wETH 0,5, wBTC 0,05) **sekali per akun** (klaim ke-2 = tx kosong). Skrip men-decode & memeriksa op sebelum menandatangani. Alamat G publik yang dikirim ke faucet adalah kunci uji sekali-pakai.
- Untuk ≥ 2.000 USDC: 2 akun faucet sekali-pakai (`FAUCET_SECRET_1/2` di `.env`) mengklaim lalu meneruskan ke owner.
- Tx: owner klaim `a30d5c2a99a78ff6584d7f97c2de073ccd22d585d2d2a28a2028d775e54b77bb`; payer klaim `9f940a8af141f33cfb949c971c7d163d04cdc0ef9653802c93b11043dbaf6124`; faucet#1 klaim `c9b60843…b427` → owner `5cfd54c223494bf71d3ba228437e6adb61bea1cdbb90e74ac19c7690ac4fbb3e`; faucet#2 klaim `d935a829…e1c4` → owner `64bc40c36b312dcd2e1200f3ea08807974fa80a93ff70fcaeb22997a0c93414b`.
- Saldo terukur (`g4-balance.ts`, SAC `balance`): **owner 2.901,0000000 USDC**, **payer 999,0000000 USDC** (setelah G2/G3 memakai 100). ≥ 2.000 ✅.
- Cadangan jika perlu lebih banyak USDC: buat akun faucet baru (`g4b-faucet-farm.ts <N> <TARGET_VAR>`); atau swap XLM→USDC (Soroswap) — belum dicoba, tidak diperlukan.

## G5 — SDK & dompet ✅ (dompet lulus 2026-12-19)
**Bagian SDK ✅** (`g5-sdk-encode.ts`, `@stellar/stellar-sdk` 17.4.0):
- ⚠️ API tidak seperti dugaan spec: `Address.muxedContract(buffer)` menerima **40 byte mentah** (32 byte contract id + 8 byte big-endian mux id), bukan `(C, id)`. Tidak ada helper `(C,id)`; kita tulis `encode/decode` sendiri (di `packages/shared/src/muxed.ts`, D4) memakai `StrKey.decodeContract` + `Address.muxedContract` / `StrKey.decodeMuxedContract`.
- Round-trip lulus untuk id 0, 1, 1001, 2^64−1. `Address.fromString(W).toScVal()` → `ScAddress` tipe `scAddressTypeMuxedContract`; `Address.fromScVal` mengembalikan W yang sama.
- Transfer SAC dengan `to = W` berhasil di-simulate, di-prepare, ditandatangani **kunci lokal** dan dikirim (tx G2 di atas). Itu = jalur `scripts/demo-payer.ts` (fallback G5 siap pakai).
- XDR tx belum-ditandatangani untuk tes dompet: `docs/gates/g5-unsigned-transfer.xdr` (dari `GBKJPRX4…TRXW`, 1 USDC → W(spike,1001)).

**Bagian dompet ✅ LULUS — 2026-12-19, dites manual oleh pemilik** (Freighter, akun "Account 1" `GAYOVAQXABLG5CBBQARSZM3JQWFGZ2V7HFGBRTWFBYJB2QU5V5SYTVEG`, jaringan Testnet, lewat Stellar Lab, panduan `scripts/gates/g5-wallet.md`):
- Tx [`7a08c2424971d2abb18ba035e6c9b40b0afb4db740941c2121e880335ecd0058`](https://stellar.expert/explorer/testnet/tx/7a08c2424971d2abb18ba035e6c9b40b0afb4db740941c2121e880335ecd0058) — `USDC.transfer(from = Account 1, to = W-address WA75GOLI…D5EXZS, amount = 10000000)` (1 USDC ke W-address spike dengan mux id 1001), ditandatangani Freighter. Status SUCCESS, ledger 6325086, 2026-12-19 02:58:05Z, source `GAYOVAQX…TVEG`.
- Diverifikasi agent lewat Horizon testnet (`successful = true`, source akun owner). Argumen `to` pada operasi = alamat muxed-contract dengan id `1001` (didekode dari XDR). Menurut pemilik, simulasi di Lab menunjukkan event `to_muxed_id = 1001`; agent tidak membaca ulang event itu di rantai pada pencatatan ini.
- Yang BELUM dibuktikan oleh tes ini: xBull / dompet lain (hanya Freighter yang dites); tombol "Bayar dengan dompet" di app untuk G5 sendiri — itu dicatat sebagai T-WEB-03 di `docs/owner-wallet-test.md`.
- Kesimpulan: tidak ada fallback Bagian 14 (G5) yang dipicu; tombol "🧪 Pay with demo script" (dulu "Bayar via skrip demo") tetap berlabel sebagai cadangan.

---

## Keputusan & dampak ke desain
1. Jalur utama, tanpa mock. `USDC_SAC` & `DEFINDEX_VAULT` final (lihat `.env.example`).
2. Treasury memakai pola auth G3 (transfer bersarang ke alamat vault).
3. Parser indexer: dua bentuk data (i128 | map{amount,to_muxed_id:u64}); topik `to` = alamat C biasa (filter topik bisa dipakai).
4. Refill dihitung dengan `get_asset_amounts_per_shares` (share ≠ 1:1); `shares = ceil(need * shares_milik / value)`.
5. Toolchain Windows: Rust default di mesin ini = `gnu` tanpa gcc → pakai `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-msvc` (VS Build Tools di `E:\VS2022`) + target `wasm32v1-none`; `soroban-sdk` di-pin `=30.0.0` (tanpa `=`, Cargo mengambil 30.1.0). `stellar` CLI 30.0.1 prebuilt di `E:\Hackaton\Laci-Projek\tools\stellar-cli`.
6. Spike `CA75GOLI…LGS2` masih memegang ≈ 99,9999999 USDC uji (boleh ditarik via `pay_out`); kontrak spike boleh dihapus dari repo setelah treasury selesai.

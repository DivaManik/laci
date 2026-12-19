# Tes web (T-WEB-01..07)

## Otomatis (Playwright, testnet nyata)
```
export PLAYWRIGHT_BROWSERS_PATH=E:/Hackaton/tools/playwright-browsers   # sesuaikan; sekali: npx playwright install chromium
pnpm tsx scripts/web-test.ts        # = pnpm test:web
```
`scripts/web-test.ts`: top-up payer bila < 400 USDC → deploy treasury baru → DB kosong `data/web-test.db` → backend nyata (`DEMO_PAY_ENABLED=1`, keeper 10 dtk) → `next build && next start` → `playwright test` → matikan proses → `recycle.ts` (kembalikan USDC ke owner).

| ID | Spec | Otomatis? | Cara |
|---|---|---|---|
| T-WEB-01 | angka dashboard = `balances()` on-chain | ✅ otomatis | `web.spec.ts` membandingkan UI dengan `balances()` on-chain (helper `onChainBalances`) |
| T-WEB-02 | buat invoice dari UI → QR terbaca → `/pay/:id` | ✅ otomatis | QR di-decode dengan `jsqr` dari screenshot; URL hasil decode dibuka |
| T-WEB-03 | bayar dari `/pay/:id` dengan Freighter | ✅ **LULUS manual 2026-12-19** (tx `005fd80a…9909`, lihat `owner-wallet-test.md` §10) | langkah di bawah. Varian otomatis **T-WEB-03d** 🧪 memakai tombol "Bayar via skrip demo" (bukan dompet) dan memverifikasi status berubah ke Lunas tanpa refresh |
| T-WEB-04 | ganti preset → 5 angka sesuai tabel 7.10; setelah tanda tangan `config()` berubah | ✅ pratinjau otomatis; **tanda tangan LULUS manual 2026-12-19** (tx `1ef9598f…61cc`) | angka preview (separuh pertama) otomatis; **tanda tangan = MANUAL** |
| T-WEB-05 | refund: penerima menerima selisih, event refund | ⚠️ **MANUAL — BELUM dites pemilik** | tanda tangan owner di dompet browser; logika refund-nya sudah diuji end-to-end (D3 smoke, T-C-17, dan e2e Kopi Nusantara memakai kunci owner di skrip, tanpa dompet) |
| T-WEB-06 | link stellar.expert tiap aksi | ✅ otomatis | setiap link tx di Aktivitas dicek berpola `stellar.expert/explorer/testnet/tx/<64 hex>` dan tx itu benar-benar ada di testnet (Horizon mengembalikan 200) |
| T-WEB-07 | `/pay` di 375px | ✅ otomatis (+ cek mata) | tanpa scroll horizontal, tombol ≥ 44px, W-address terbaca. Screenshot: `data/pay-375.png` |

## Prasyarat tes MANUAL (T-WEB-03, 04-tanda-tangan, 05)
- Ekstensi **Freighter** (atau xBull) di Chrome, jaringan **Testnet**.
- **G5 dulu**: ikuti `scripts/gates/g5-wallet.md`. T-WEB-03 hanya berarti bila dompet bisa menandatangani transfer ke alamat `W…`. Bila G5 gagal, T-WEB-03 dinyatakan GAGAL-DIKETAHUI dan fallback 🧪 (tombol demo) tetap dipakai — jangan dicatat sebagai lulus.
- Backend + web jalan lokal: `cd apps/backend && pnpm tsx src/index.ts` (port 8787) dan `cd apps/web && pnpm dev` (port 3000, `NEXT_PUBLIC_API_URL=http://localhost:8787`).
- Akun dompet untuk T-WEB-03: punya XLM + trustline + USDC testnet (`USDC:GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56`; faucet Blend).
- Akun dompet untuk T-WEB-04/05: **akun owner** treasury (`OWNER_PUBLIC` di `.env` = **Account 1** di Freighter pemilik, tanpa impor secret apa pun). Hanya testnet; jangan pernah memakai akun mainnet. Panduan lengkap + hasil yang diharapkan: [`owner-wallet-test.md`](owner-wallet-test.md).

### T-WEB-03 — bayar dengan dompet
1. Buka `/invoices`, buat invoice 5 USDC.
2. Buka `/pay/<id>` di Chrome yang punya Freighter. Klik **Bayar … dengan dompet**.
3. Freighter membuka dialog. Catat: apakah tujuan `W…` tampil benar? ada error "unsupported/muxed"?
4. Setujui. **Lulus bila** tx sukses, dan dalam ≈ 10 dtk halaman berubah ke **Lunas** tanpa refresh.
5. Catat tx hash + hasil (lulus/gagal + pesan error) di `docs/gates.md` bagian G5 dan baris T-WEB-03 di README.

### T-WEB-04 (separuh tanda tangan) — preset
1. `/settings` → pilih "Agresif" → angka pratinjau berubah ke tabel 7.10 → **Terapkan (tanda tangan dompet owner)**.
2. Setujui di Freighter. **Lulus bila** teks "On-chain sekarang" memuat angka baru dalam ≈ 10 dtk, dan `stellar contract invoke --id <TREASURY> --network testnet -- config` menampilkan params yang sama.

### T-WEB-05 — refund
1. Buat invoice 4 USDC, bayar 4.5 (lewat dompet, atau `pnpm tsx scripts/demo-payer.ts <id> 4.5` 🧪).
2. Detail invoice → kartu **Refund** (status `proposed`, 0.50) → **Refund (tanda tangan dompet owner)** → setujui.
3. **Lulus bila** status refund `done` (nilai status refund: `proposed` → `done`), tx link terbuka di stellar.expert, saldo payer naik 0.50, dan Aktivitas memuat event refund untuk invoice itu.

## Gerbang API key (F-UI-05, F-UI-05b — `apps/web/e2e/zz-features.spec.ts`)
Tombol "Simpan" memanggil `GET /auth/check` dengan key yang diketik. Kosong → ditolak di klien; 401 → "API key salah… Key tidak disimpan"; backend mati → "Backend tidak dapat dihubungi" (key tidak disimpan); 200 → key disimpan di `localStorage`. Key tersimpan divalidasi lagi saat halaman dibuka; yang tidak valid dihapus. Playwright total sekarang 18 tes.

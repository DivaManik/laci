# Naskah demo (≤ 3 menit) — Laci

Tujuan: juri melihat **(1)** invoice dengan alamat bayar unik yang otomatis cocok, **(2)** kas menganggur otomatis ke vault yield DeFindex dan kembali saat menipis, **(3)** alasan keputusan berupa angka (tanpa AI), **(4)** semua nyata di testnet. Jujur soal batas: dompet W-address (G5) dan label 🧪.

## Persiapan (sebelum merekam, tidak direkam)
1. Backend + web jalan (lihat README), buka `/` (landing) → **Launch app** → **Connect wallet** (Freighter, Testnet) dan tanda tangani pesan masuk (gratis, bukan transaksi).
2. Siapkan 2 tab: dashboard merchant (`/dashboard`) dan HP/jendela sempit 375 px untuk `/pay/:id`.
3. Treasury memakai preset **Balanced** (target 500 · refill < 250 · sweep > 750). Saldo awal 0.
4. USDC tes untuk payer sudah ada (`scripts/top-up.ts`). Jika memakai dompet Freighter: hanya Freighter yang dites (G5 lulus); kalau tidak, pakai tombol 🧪 "Pay with demo script" (hanya muncul bila `DEMO_PAY_ENABLED=1`) dan katakan itu fallback.
5. Buka stellar.expert testnet di tab ketiga.

## Alur rekaman
| Waktu | Layar | Ucapan (ringkas) |
|---|---|---|
| 0:00–0:15 | Dashboard kosong, lencana "Testnet" | "Toko yang menerima USDC punya dua masalah: sulit mencocokkan siapa membayar apa, dan uang menganggur. Laci menyelesaikan keduanya di Stellar testnet." |
| 0:15–0:45 | `/invoices` → buat invoice 1.200 → QR + alamat `W…` | "Tiap invoice punya alamat bayar unik — muxed contract address, CAP-84. Tanpa memo. Kontrak treasury sama, id invoice ada di alamatnya." |
| 0:45–1:15 | Buka `/pay/:id` di tampilan HP → bayar (dompet bila G5 lulus, jika tidak tombol 🧪 "Pay with demo script" berlabel) | "Pembayar cukup membuka link. Setelah transaksi terkonfirmasi, status berubah **Paid** tanpa refresh — dihitung dari event rantai." |
| 1:15–1:55 | Dashboard: saldo operasional 1.200 → beberapa detik kemudian **Moved to savings** muncul di Recent activity dengan alasan | "Saldo melewati batas sweep 750, keeper — bot tanpa LLM, aturannya angka — memindahkan kelebihan ke vault DeFindex. Alasannya tertulis dengan angka (mis. saldo operasional 1200 di atas batas sweep 750, jadi kelebihan dipindah agar kembali ke target 500). Siapa pun boleh memanggil sweep, tapi dana hanya bisa pindah treasury ↔ vault." |
| 1:55–2:20 | `/settings` → Withdraw 800 ke akun supplier → tanda tangan owner → Recent activity: withdraw `pulled_from_vault` > 0, lalu **Brought back** (refill) | "Owner menarik 800; kekurangan ditarik otomatis dari vault. Saat kas < 250, keeper mengisi ulang ke target." |
| 2:20–2:40 | Klik link tx di Recent activity → stellar.expert; tampilkan `docs/e2e-run-<tanggal>.md` | "Semua aksi punya tx hash nyata. Skenario E2E 'Kopi Nusantara' lulus 2× berturut-turut dari database kosong, termasuk hapus-DB-lalu-index-ulang dengan hasil identik." |
| 2:40–3:00 | README (daftar keterbatasan) | "Yang belum: tes dompet selain Freighter, kode vault DeFindex bisa di-upgrade manajernya (di vault Laci manajernya = kunci keeper), invoice masih di database (registry invoice on-chain = P1). Semuanya tertulis di README." |

## Hal yang TIDAK boleh diklaim di video
- "Bisa bayar pakai Freighter" — boleh (G5 lulus untuk Freighter, 2026-12-19, `docs/gates.md`). "xBull / dompet lain" — jangan diklaim, belum dites.
- "Aman untuk uang sungguhan" — ini testnet; kontrak belum diaudit.
- "AI memutuskan" — keeper deterministik, tanpa LLM.

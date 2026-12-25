# Naskah demo (≈ 2:36) — Laci

Video demo dibuat **otomatis** dari situs live (`https://laci-wine.vercel.app`, web di Vercel, backend + keeper di VPS, Stellar testnet), bukan dari app lokal. Teks narasi (Inggris): [`demo-narration.md`](demo-narration.md). Perintah ulang ada di bawah. MP4 dan rekaman mentah tidak di-commit (hasil: `E:\Hackaton\Laci-Projek\video\laci-demo.mp4`, rekaman mentah bersih tanpa teks di `E:\Hackaton\Laci-Projek\video\raw` dan `...\work`).

## Teks di layar (versi 2)
Hanya: subtitle narasi, kartu pembuka (masalah, solusi, tautan demo `https://laci-wine.vercel.app`, lencana "Stellar testnet") dan kartu penutup (dua tautan: GitHub `https://github.com/DivaManik/laci` dan Website `https://laci-wine.vercel.app`). Tidak ada label kecepatan, tidak ada catatan "emulated" di layar, tidak ada kartu keterbatasan/receipts (atas permintaan pemilik).

## Yang harus tetap diketahui (tidak lagi ditulis di layar)
- Perekaman memakai Playwright. **Dompet browser di-EMULASI oleh skrip** (`scripts/demo/freighter-emu.ts`: menjawab protokol pesan dompet dari kunci yang dipegang skrip; kode produk tidak diubah). UI aplikasi menampilkan nama dompet pada tombolnya, itu bukan bukti dompet nyata (bukti dompet nyata: `docs/gates.md` G5, `docs/owner-wallet-test.md`). Narasi hanya menyebut "a test wallet".
- Pemilik toko demo = kunci sekali pakai yang dibuat skrip; pembayar = akun sekali pakai yang dibuat skrip dan didanai friendbot + faucet USDC Blend testnet (1.000 USDC tes), tanpa kunci pemilik. Kunci hanya ada di `state.json` folder kerja (bukan repo) dan dihapus dari sana setelah rekaman. Toko demo ("Kopi Demo xxxx") tersimpan di database publik.
- Semua tx di layar nyata dan dicek di Horizon (`scripts/demo/verify-tx.ts`: `successful: true`). Beberapa penantian (sign-in, deploy, reaksi keeper 20–45 dtk) dipotong/dipercepat di editing tanpa label; keeper tidak dipalsukan.
- Tidak diklaim: dompet lain, "aman untuk uang sungguhan", "AI memutuskan" (keeper = angka, tanpa LLM). Keterbatasan produk ada di README (bagian Limitations).

## Alur
| Waktu | Layar | Isi |
|---|---|---|
| 0:00–0:20 | Kartu pembuka, lalu landing | Masalah (siapa bayar apa, kas menganggur) dan solusi (alamat bayar unik, kas lebih ke vault Blend lewat aturan angka) |
| 0:20–0:47 | Connect wallet → Sign → Register → Create treasury | Nama unik (registry on-chain), preset Balanced, sponsor testnet men-deploy, dompet hanya menandatangani trustline |
| 0:47–1:05 | Buat invoice 800 USDC → halaman bayar | Alamat bayar unik `W…` (muxed contract address, CAP-84), tanpa memo, QR |
| 1:05–1:23 | Halaman bayar di layar 375 px, bayar | Status berubah **Paid** sendiri; dihitung dari event rantai |
| 1:23–1:46 | Dashboard → baris Sweep + alasan | Kas 800 > batas sweep 750; keeper (tanpa AI) memindah 300 ke vault DeFindex/Blend; alasan berupa angka |
| 1:46–1:57 | stellar.expert: tx sweep + kontrak treasury | Semua aksi punya tx nyata dan ID kontrak |
| 1:57–2:30 | Settings → Withdraw 400 → keeper Refill + alasan | Kas turun ke 100 < batas isi ulang 250; keeper menarik 300 kembali |
| 2:30–2:37 | Kartu penutup | "This is Laci. Code on GitHub, try it live." |

## Membuat ulang
```bash
# 1. rekam (situs live; satu toko demo per percobaan; pembayar sekali pakai maks 1.000 USDC, dijaga skrip)
export PLAYWRIGHT_BROWSERS_PATH=<folder chromium>            # atau: npx playwright install chromium
pnpm tsx scripts/demo/record.ts --stage=create               # toko + sign-in
pnpm tsx scripts/demo/record.ts --stage=invoice              # invoice + halaman bayar
pnpm tsx scripts/demo/record.ts --stage=live                 # pembayar sekali pakai (faucet Blend), bayar 375 px, keeper sweep, tx, withdraw, keeper refill
#    (pembayar lain: PAYER_SECRET=S... atau PAYER_ENV_FILE=<.env> PAYER_ENV_KEY=<nama>)
pnpm tsx scripts/demo/verify-tx.ts                           # semua hash harus OK di Horizon
# 2. edit ulang tanpa merekam lagi (rekaman mentah + marks-*.json di folder kerja)
pnpm tsx scripts/demo/cards.ts                               # kartu pembuka / penutup
pip install -U edge-tts && python scripts/demo/build-video.py --doc docs/demo-narration.md   # suara + subtitle + MP4 + SRT
```
`scenes.json` berisi narasi, potongan klip (detik sumber, dibaca dari frame), kecepatan; `docs/demo-narration.md` dibuat darinya.

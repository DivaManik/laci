# Naskah demo (≤ 3 menit) — Laci

Video demo dibuat **otomatis** dari situs live (`https://laci-wine.vercel.app`, web di Vercel, backend + keeper di VPS, Stellar testnet), bukan dari app lokal. Teks narasi (Inggris): [`demo-narration.md`](demo-narration.md). Perintah ulang ada di bawah. MP4 tidak di-commit (hasil: `E:\Hackaton\video\laci-demo.mp4`).

## Batas kejujuran (tertulis di layar dan di sini)
- Perekaman otomatis memakai Playwright. **Dompet browser di-EMULASI oleh skrip perekaman** (`scripts/demo/freighter-emu.ts`: menjawab protokol pesan dompet dari kunci yang dipegang skrip; tidak ada kode produk yang diubah). Teks di layar: "Automated recording of the live app. Wallets are emulated by the recording script. Real Stellar testnet transactions." UI aplikasi menampilkan nama dompet pada tombolnya; ini bukan bukti dompet nyata. Bukti dompet nyata tetap ada di `docs/gates.md` (G5) dan `docs/owner-wallet-test.md`.
- Pemilik toko demo = kunci sekali pakai yang dibuat skrip; pembayar = akun testnet berdana (kunci dibaca dari environment saat jalan, tidak pernah ditulis/dicetak). Toko demo ("Kopi Demo xxxx") tersimpan di database publik; hanya itu yang disentuh.
- Semua hash di layar dicek di Horizon (`successful: true`) oleh `scripts/demo/verify-tx.ts`. Bagian yang dipercepat diberi label `SPED UP ×N` / `TIME-LAPSE ×N` beserta durasi aslinya.
- Tidak diklaim: dompet lain, "aman untuk uang sungguhan", "AI memutuskan" (keeper = angka, tanpa LLM).

## Alur (≈ 2:45)
| Waktu | Layar | Isi |
|---|---|---|
| 0:00–0:15 | Kartu judul, landing, lencana Testnet | Masalah toko USDC: mencocokkan pembayaran dan kas menganggur |
| 0:15–0:41 | Connect wallet → Sign → Register → Create treasury | Nama unik (registry on-chain), preset Balanced, sponsor testnet men-deploy, dompet hanya menandatangani trustline |
| 0:41–1:01 | Buat invoice 800 USDC → halaman bayar | Alamat bayar unik `W…` (muxed contract address, CAP-84), tanpa memo, QR |
| 1:01–1:19 | Halaman bayar di layar 375 px, bayar dengan dompet | Status berubah **Paid** sendiri; dihitung dari event rantai |
| 1:19–1:42 | Dashboard → baris Sweep + alasan | Kas 800 > batas sweep 750; keeper (tanpa AI) memindah 300 ke vault DeFindex/Blend; alasan berupa angka |
| 1:42–1:53 | stellar.expert: tx sweep + kontrak treasury | Semua aksi punya tx nyata dan ID kontrak |
| 1:53–2:25 | Settings (aturan Custom/preset) → Withdraw 400 → keeper Refill + alasan | Kas turun ke 100 < batas isi ulang 250; keeper menarik 300 kembali |
| 2:25–2:45 | Kartu keterbatasan + kartu receipts (hash dan ID) | Testnet, belum diaudit, batas tertulis di README |

## Membuat ulang
```bash
# 1. rekam (situs live; satu toko demo per percobaan; pembayar maks 1.000 USDC total, dijaga skrip)
export PLAYWRIGHT_BROWSERS_PATH=<folder chromium>            # atau: npx playwright install chromium
export PAYER_ENV_FILE=<.env berisi kunci pembayar> PAYER_ENV_KEY=OWNER_SECRET   # atau PAYER_SECRET=S...
pnpm tsx scripts/demo/record.ts --stage=create               # toko + sign-in
pnpm tsx scripts/demo/record.ts --stage=invoice              # invoice + halaman bayar
pnpm tsx scripts/demo/record.ts --stage=live                 # bayar (375 px), keeper sweep, tx, withdraw, keeper refill
pnpm tsx scripts/demo/verify-tx.ts                           # semua hash harus OK di Horizon
pnpm tsx scripts/demo/cards.ts                               # kartu judul / keterbatasan / receipts
pip install -U edge-tts && python scripts/demo/build-video.py --doc docs/demo-narration.md   # suara + subtitle + MP4
```
`scenes.json` berisi narasi, potongan klip (detik sumber), kecepatan, dan teks layar; `docs/demo-narration.md` dibuat darinya.

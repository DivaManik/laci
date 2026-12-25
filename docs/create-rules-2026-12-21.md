# Cash rules + Autopilot saat membuat toko (2026-12-21)

Cabang `DivaManik/create-rules` (dari main a62ea66). Testnet saja. Tidak ada perubahan kontrak/wasm.

## Yang diubah
- **`/treasury` (web):** di bawah ringkasan toko ada dropdown **Preset** (Conservative / Balanced / Aggressive, komponen `Select` Neo; Custom tetap di Settings), input **Weekly spending** (USDC bulat 1..999.999.999), satu baris ringkasan (`Keep 500 · Save above 750`, dihitung `presetParams` dari `@laci/shared`) dan segmented **Autopilot On / Off** (default On). Pesan error satu baris; tombol Create nonaktif bila angka salah. Tanpa teks penjelasan baru.
- **API:** `POST /treasury/create` menerima `autopilot` (boolean, default `true`) selain `preset`/`weekly_outflow` yang sudah ada. `web/lib/api.ts` `createTreasury(name, rules?, signed_xdr?)` mengirim ketiganya.
- **Autopilot Off = toko dibuat lalu di-pause di chain.** `set_paused` hanya boleh dipanggil **owner** (`require_owner`) dan konstruktor selalu `paused=false`, jadi tanpa mengubah kontrak ada satu tanda tangan owner tambahan. Alurnya sama dengan aksi owner lain: backend mengembalikan XDR `set_paused(true)` **belum ditandatangani** (`status: "needs_signature", step: "pause"`), dompet menandatangani, `POST /tx/submit` mengirim, lalu create diulang dan menjawab `done`. Total tanda tangan: trustline (bila belum ada) + pause. Autopilot On tetap satu tanda tangan seperti sebelumnya.
- **Idempoten:** create ulang tidak mengubah toko yang sudah ada. Langkah pause hanya ditawarkan untuk toko yang baru dibuat (<= 30 menit) dan belum paused; toko yang lebih tua, atau create dengan Autopilot On, selalu `done` tanpa XDR. Preset/weekly dicatat di `merchants` dan dipakai sebagai parameter konstruktor (chain = DB).
- Bug kecil yang ditemukan: dua `signTx` berurutan memakai dialog yang sama (tampilan "working" tertinggal). `LaciProvider` kini memberi `key` per dialog.
- `scripts/web-test.ts`: satu dompet pembuat tambahan (`E2E_CREATE2_SECRET`) dan `PW_ARGS` untuk memilih spec Playwright.

## Hasil tes
| Tes | Hasil |
|---|---|
| `pnpm test` (vitest) | 358 lulus (26 file); baru: backend T-CREATE-11 (6), web T-RULES-01..04 (8) |
| `pnpm run typecheck` | bersih |
| `pnpm exec eslint apps packages scripts --max-warnings 0` | bersih |
| Playwright T-WEB-13 (layar: opsi, ringkasan, validasi, toggle, body request, tanpa overflow 390/1440) | lulus |
| Playwright T-WEB-13 testnet nyata (Aggressive, 1000, Autopilot Off) | lulus (33 d) |
| Playwright seluruh suite (`pnpm test:web`, sebelum perbaikan dialog) | 42 lulus; satu gagal = tes nyata baru (bug dialog di atas, sudah diperbaiki; tes diulang lulus). Tes lama T-WEB-12 (buat toko default) lulus di run penuh itu. Setelah perbaikan dialog, hanya `create-rules` yang dijalankan ulang. |

## Bukti nyata (testnet, dompet uji sekali pakai)
- Toko `Rules Warung 474949`, treasury `CC6QHURVTX3RSLEOUL6XCPXOMYFQJFYQW5HQX6JEXZMEORDVJEJBE7HI`, owner `GANEWSBS3QDPOAOJNN6FQ6V7QFJXHRT64YWJGSDQ5BYLT7A6D4UX27AO`.
- Fund (sponsor): `818d2848832269c1b3b3ca822a59e00653d4c3714178251fb2d8b3edef0a4b8d`
- Trustline (owner): `ad7d59bf6d36605f03cb664a9218d2066cdca19360928b6f8c5217c1c919d379`
- **Deploy/pembuatan (sponsor, CreateContractV2): `1eb332ed9df5624ba743312ae1ddf93fb0ba505f5b343b2400ead9aa0609d271`**
- Pause (owner, `set_paused(true)`): `0c2aa8ea76406f98c9a0bd58dcbbd4943936ab1b7fbb2e461577ea296be7b1dd`
- Tes memeriksa `GET /treasury`: `preset=aggressive`, `weekly_outflow=1000`, params chain `target_op 5000000000 / refill_below 2500000000 / sweep_above 7500000000` stroops (500 / 250 / 750 USDC), `config.paused=true`; create ulang dengan preset/weekly/autopilot lain mengembalikan toko yang sama dan tetap paused.
- Screenshot (di luar repo): `E:\Hackaton\Laci-Projek\evidence\create-rules-2026-12-21\` — `create-rules-1440.png`, `create-rules-390.png`, `create-rules-off-390.png`, `settings-after-create-1440.png`, `settings-after-create-390.png`. Settings menampilkan Aggressive, 1000, banner "Autopilot paused", tombol "Resume autopilot".
- Toko nyata yang dibuat selama pengerjaan (semua dompet uji sekali pakai): 4 — 1 oleh T-WEB-12 (default, run penuh), 3 oleh tes Autopilot Off (2 percobaan gagal karena bug dialog/locator tes, belum paused, tidak dipakai; 1 lulus di atas).
- Treasury uji ini tidak ditambahkan ke `docs/deployments.testnet.json` (dompet uji dibuang, bukan toko pemilik).

## Belum terbukti / batasan
- Tanda tangan dompet nyata (Freighter) untuk langkah pause belum dites; tes memakai dompet uji E2E. Dompet lain belum dites.
- Jeda antara deploy dan pause: toko sudah terdaftar dan keeper bisa berjalan sebelum pause ditandatangani. Treasury baru kosong, jadi tidak ada yang di-sweep; bila pengguna menutup jendela tanda tangan, toko tetap Autopilot On (pesan di layar menyuruh menekan Create lagi, atau pause di Settings).
- Create ulang dengan Autopilot Off setelah 30 menit tidak menawarkan pause lagi (memakai Pause di Settings).
- Server tanpa `pauseXdr`/`isPaused` di lapisan jaringan menolak Autopilot Off dengan 503 `autopilot_off_unavailable` (belum ada uang keluar).

## Uji manual
1. Login dengan dompet tanpa toko, isi nama di `/register`, lanjut ke `/treasury`.
2. Ganti Preset dan Weekly spending: baris ringkasan berubah. Isi `0`, `1.5` atau `abc`: pesan singkat, tombol nonaktif.
3. Pilih Autopilot Off, tekan Create treasury, tanda tangani trustline (bila diminta) lalu tanda tangani "Pause autopilot".
4. Buka Settings: preset/weekly sesuai pilihan, banner "Autopilot paused", tombol "Resume autopilot" berfungsi.
5. Ulangi dengan Autopilot On: tidak ada tanda tangan pause, Settings tidak paused.

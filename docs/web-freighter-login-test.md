# Tes login Freighter (T-WEB-11) — panduan pemilik

Tujuan: memastikan **Freighter asli** bisa dipakai untuk masuk ke web Laci (tanda tangan pesan, bukan transaksi, tanpa biaya) dan bahwa dompet pemilik Brew & Co. langsung masuk ke dashboard. Playwright memakai "Test wallet" buatan sendiri, jadi Freighter asli hanya bisa dites oleh Anda. Hasilnya **belum ada**: jangan menulis "lulus" di mana pun sebelum Anda mencatatnya di bagian "Catatan hasil" di bawah.

## Persiapan
1. Freighter di Chrome, jaringan **Testnet**, **Account 1** = `GAYOVAQXABLG5CBBQARSZM3JQWFGZ2V7HFGBRTWFBYJB2QU5V5SYTVEG` (berakhir `…TVEG`).
2. Dari checkout utama (`E:\Hackaton\Laci`), cabang ini, `.env` berisi (hanya nama variabel, jangan salin nilainya): `TREASURY_ID` (= `CATQ…CVB`, Brew & Co.), `OWNER_PUBLIC` (= `GAYO…TVEG`), `INDEXER_START_LEDGER`, `KEEPER_SECRET`, `SESSION_SECRET` (acak ≥ 32 karakter; `pnpm setup:local` membuatnya, atau tambahkan sendiri: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` lalu tempel ke `.env`, jangan di-commit).
3. `pnpm install`, lalu `pnpm dev:all` (backend :8787 + web :3000). Cek http://localhost:8787/health → `rpc_ok: true`.

## Langkah
| # | Lakukan | Hasil yang diharapkan |
|---|---|---|
| 1 | Buka http://localhost:3000 (belum masuk) | Diarahkan ke `/login`: "Sign in to Laci", tombol **Connect wallet**. Tidak ada kolom API key. |
| 2 | **Connect wallet** | Daftar: **Freighter** (chip "Tested on testnet"), xBull, LOBSTR. |
| 3 | Pilih **Freighter** | Freighter meminta izin berbagi alamat → setujui. |
| 4 | Dialog "Sign in to Laci" | Menampilkan alamat Anda; tombol **Sign** membuka Freighter dengan **pesan teks** (bukan transaksi): "…wants you to sign in with your Stellar account… Nonce… Expiration Time…". Biaya: tidak ada. |
| 5 | Tanda tangani di Freighter | Toast masuk, **langsung ke Dashboard** "Brew & Co. cash" (bukan register). Angka = saldo on-chain treasury. Tombol dompet di kanan atas memuat `GAYO…TVEG`. |
| 6 | Muat ulang halaman (F5) | Tetap masuk (cookie sesi). |
| 7 | Menu dompet → **Copy address**, **Switch account**, **Disconnect** | Copy menyalin alamat; Disconnect → `/login`, `/dashboard` kini kembali ke `/login`. |
| 8 | Masuk lagi, tutup Freighter / **Reject** saat diminta tanda tangan | "Signature declined" + **Try again**; tetap keluar (cek `/auth/me` → 401). |
| 9 | Di Freighter pilih akun lain (tanpa toko), **Switch account** (atau Disconnect lalu masuk) | Diarahkan ke `/register` ("Register your business"); nama 2–50 karakter; setelah itu `/treasury`. **Create treasury** kini tersambung (testnet sponsor, langkah 3 di `docs/web-privy-login-test.md`); jangan menekannya di sini kecuali sengaja membuat treasury baru — pesan lama "not available yet" sudah tidak ada. |
| 10 | Kembali sebagai Account 1 → **Settings** → ubah preset → **Save** | Freighter menampilkan **transaksi** `set_params`; setujui → config on-chain berubah (ini bagian dari T-WEB-04 versi UI baru). |

Opsional: **Pause autopilot** (tanda tangan `set_paused`) dan **Edit** nama bisnis (`set_name`); keduanya meminta tanda tangan transaksi. Refund (T-WEB-05) **masih belum dites** — hanya muncul bila ada invoice overpaid.

## Bila gagal
- "Sign in" tidak terjadi / 401: pastikan `SESSION_SECRET` ada dan backend dimulai ulang; alamat web harus `http://localhost:3000` (backend hanya menerima origin itu, `WEB_ORIGINS`).
- Freighter tidak muncul di daftar: ekstensi harus aktif di profil Chrome yang sama; versi lama Freighter mungkin tidak mendukung penandatanganan pesan (perbarui).
- Dompet di jaringan Public: pindah ke **Testnet**.
- Catat pesan galat persis dan kirim; jangan kirim secret.

## Catatan hasil (diisi pemilik)
| Tanggal | Dompet/versi | Langkah 1–10 | Hasil | Catatan |
|---|---|---|---|---|
| | | | | |

## Hal yang sudah dites otomatis (tanpa Freighter)
`pnpm test:web` (Test wallet, bukan Freighter): login dompet-bertoko → dashboard, dompet tanpa toko → register, sesi bertahan setelah reload, Disconnect, tanda tangan ditolak, rute privat → `/login`, `/pay/:id` terbuka, build produksi tidak memuat Test wallet. Backend: nonce, tanda tangan SEP-53 benar/salah/kedaluwarsa/replay, sesi, isolasi per toko (`pnpm test`, T-AUTH-01..08).

# Tes login Google / email (Privy) + buat treasury — panduan pemilik

Tujuan: memastikan login **Google / email sungguhan** lewat Privy dan pembuatan treasury lewat sponsor testnet bekerja di browser. Agen **tidak bisa** login dengan akun Google/email nyata, jadi bagian bertanda ⛔ di bawah **belum terbukti** sampai Anda mencatat hasilnya di bagian "Catatan hasil". Testnet saja.

## Yang sudah terbukti agen vs yang belum
| Hal | Status | Bukti |
|---|---|---|
| Backend memverifikasi token akses Privy (tanda tangan ES256, issuer, audience, kedaluwarsa, alg) dan hanya menerima alamat yang dimiliki user Privy itu | ✅ tes otomatis (JWKS lokal) | `apps/backend/src/api/privy.test.ts` (T-PRIVY-01..06) |
| Pemetaan alamat: Privy API mengembalikan wallet Stellar **milik pengguna** (`user_can_sign=true`) dan backend membacanya | ✅ nyata (API Privy) | `docs/privy-e2e-2026-12-20.md` bagian A |
| Alur create nyata di testnet: sponsor buat akun, trustline ditandatangani Privy raw sign, deploy, indexer mengenali, `name()` terbaca | ✅ nyata (wallet Privy app-owned sebagai "pengguna") | `docs/privy-e2e-2026-12-20.md` (hash tx) |
| Layar create di web dengan dompet uji (Playwright, deploy nyata) | ✅ | `pnpm test:web` (T-WEB-12) |
| Provider Privy di browser: penandatanganan hash → DecoratedSignature sah | ✅ unit (bridge palsu) | `apps/web/lib/wallet/privy.test.ts` |
| Tombol "Continue with Google / email" paling atas di dialog; menekannya membuka modal Privy asli (kolom email + tombol Google) dan dialog Laci menyingkir; menutup modal Privy mengembalikan dialog dengan pesan "declined" | ✅ dicoba agen di browser (tanpa login) | smoke manual agen, dev server, Chromium |
| Modal Privy hanya mau dibingkai di origin yang diizinkan (`http://localhost:3000`); di port lain Privy memblokir frame (CSP `frame-ancestors`) | ✅ teramati | gunakan **port 3000** |
| ⛔ Login Google/email benar-benar selesai dan sesi Laci terbentuk | **belum** | langkah 2 |
| ⛔ `useCreateWallet({chainType:'stellar'})` membuat wallet Stellar milik user di browser | **belum** | langkah 2 |
| ⛔ `useSignRawHash` menandatangani trustline di browser (tanpa modal konfirmasi Privy) | **belum** | langkah 3 |
| ⛔ Sesi pulih setelah reload, logout menutup sesi Privy | **belum** | langkah 5 |

## Persiapan
1. `.env` di root checkout berisi (nama saja): `PRIVY_APP_ID`, `PRIVY_APP_SECRET`, `NEXT_PUBLIC_PRIVY_APP_ID`, `SPONSOR_SECRET`, `SESSION_SECRET`, `TREASURY_ID`, `OWNER_PUBLIC`, `INDEXER_START_LEDGER`, `KEEPER_SECRET` + yang lama. Jangan tempel nilainya ke chat.
2. Di dashboard Privy (app masih mode development): login method **Google** dan **Email** menyala; di **Allowed origins** ada `http://localhost:3000`; wallet Stellar/extended chains tersedia untuk app.
3. `pnpm install`, lalu `pnpm dev:all`. Cek http://localhost:8787/health → `rpc_ok: true`.

## Langkah
| # | Lakukan | Hasil yang diharapkan |
|---|---|---|
| 1 | Buka http://localhost:3000 | `/login` → **Connect wallet**. |
| 2 | Di dialog, tombol paling atas **Continue with Google / email** (di atas Freighter, xBull, LOBSTR). Pilih, login dengan Google (atau email + kode). | Modal Privy muncul (dialog Laci menyingkir); setelah login modal tertutup dan Anda masuk. Pengguna baru → diarahkan ke `/register` ("Wallet verified…"). Header memuat alamat `G…` (wallet Stellar Privy). |
| 3 | `/register`: isi nama bisnis (2–50 karakter) → **Create my store** → `/treasury` → **Create treasury** | Progres: *Fund your account* selesai → dialog **Add USDC to your account** (aset USDC (test), jaringan testnet) → **Sign** → *Deploy your treasury* → kartu **Your treasury** (nama, alamat kontrak `C…`, tombol explorer). Tanpa popup konfirmasi Privy tambahan (konfigurasi `showWalletUIs:false`; bila popup muncul catat). |
| 4 | **Go to dashboard** | Dashboard toko baru (saldo 0). Nama toko = nama yang diketik; badge **On-chain** muncul sesaat setelah backend membaca `name()`. |
| 5 | Muat ulang (F5), lalu menu dompet → **Disconnect**, lalu **Continue with Google / email** lagi | Reload: tetap masuk. Disconnect: kembali ke `/login`; login ulang dengan akun yang sama → **langsung dashboard** (alamat `G…` sama, tidak membuat wallet baru). |
| 6 | Buka `/treasury` dan `/register` saat sudah punya toko | Keduanya langsung ke `/dashboard`. |
| 7 | Verifikasi: salin alamat kontrak → https://stellar.expert/explorer/testnet/contract/`C…` ; atau `stellar contract invoke --id C… --network testnet -- name` dan `-- owner` | `name` = nama yang diketik; `owner` = alamat `G…` yang tampil di header. |
| 8 | **Settings** → ubah preset → Save (owner signs `set_params`) | Dialog meninjau, tanda tangan lewat Privy, tx terkirim, config on-chain berubah. Ini mencoba `useSignRawHash` pada **transaksi Soroban** (auth sumber-akun). |
| 9 | Dompet lain: Disconnect → **Connect wallet → Freighter** (Account 1) | Freighter tetap bekerja persis seperti di `docs/web-freighter-login-test.md`. |

## Batasan yang perlu diketahui
- Toko yang dibuat lewat web diawasi keeper otomatis (`KeeperSet`, tanpa restart; butuh `KEEPER_SECRET` di backend). Saldo/aktivitas/invoice toko baru berjalan, dan sweep/refill otomatis juga (bukti nyata: `docs/keeper-multi-2026-12-20.md`).
- Faucet USDC testnet terbatas; toko baru mulai dengan saldo USDC 0 (trustline saja).
- Sponsor testnet: 2,5 XLM per akun baru, batas harian `SPONSOR_DAILY_LIMIT_XLM` (50), tolak bila saldo sponsor < 20 XLM.
- Hanya Privy + Freighter yang dirancang; xBull/LOBSTR tetap belum diuji.

## Bila gagal
- Modal Privy tidak muncul / "origin not allowed": tambahkan `http://localhost:3000` di Allowed origins dashboard Privy.
- Toast "Sign-in failed": cek `data/dev-backend.log`; `invalid_token` = `PRIVY_APP_ID` backend ≠ `NEXT_PUBLIC_PRIVY_APP_ID`; `address_not_owned` = wallet Stellar di Privy bukan milik user itu; `privy_unreachable` = `PRIVY_APP_SECRET` salah.
- "Create" gagal dengan `sponsor_disabled`: `SPONSOR_SECRET` kosong. `sponsor_low_balance` / `sponsor_daily_limit`: lihat batasan.
- Gagal di tengah (mis. jaringan): tekan **Create treasury** lagi; langkah yang sudah selesai dilewati (idempotent), tidak ada deploy ganda.
- Catat pesan galat persis dan kirim; jangan kirim secret.

## Pulih wallet setelah reload (tanpa dialog "Connect a wallet")
Perubahan: aksi owner (Pause/Resume, Save cash rules, Withdraw, ganti nama) yang butuh wallet saat sesi backend masih ada tetapi wallet di memori kosong (reload / tab baru) kini memulihkan wallet otomatis, lalu langsung membuka dialog review. `localStorage` hanya menyimpan `laci_wallet_name` dan `laci_wallet_kind` (id jenis wallet: `privy` / `freighter` / `xbull` / `lobstr`), bukan kunci atau token; Disconnect menghapus keduanya.

**Terbukti agen:** logika pemulihan (vitest `restore.test.ts`, T-RESTORE-01..04, dengan Privy dan wallet palsu) dan alur dengan wallet uji di browser nyata (Playwright `restore.spec.ts`, T-RESTORE-05..09: reload lalu Pause/Save langsung ke dialog review; wallet tak tersedia, akun lain, atau penanda tak ada → dialog Connect; Disconnect menghapus penanda).
**BELUM terbukti (butuh akun/ekstensi nyata, diisi pemilik):** Privy sungguhan dan Freighter sungguhan.

| # | Lakukan | Hasil yang diharapkan | Hasil pemilik |
|---|---|---|---|
| R1 | Login **Google/email**. Buka **Settings**, tekan **F5**. Tekan **Pause autopilot** (atau pilih preset lain → **Save**). | Tanpa dialog "Connect a wallet"; langsung dialog review (judul "Pause autopilot" / "Save … rules"). Kartu wallet menampilkan "Continue with Google / email" dan alamat `G…` yang sama dengan header. **Approve** menandatangani lewat Privy tanpa modal tambahan. | |
| R2 | Sama seperti R1, tetapi buka **tab baru** ke `/settings` (cookie sesi masih ada). | Sama seperti R1. | |
| R3 | Login **Freighter**, **F5**, tekan **Pause**/**Save**. | Tanpa dialog Connect; dialog review langsung muncul; pop-up Freighter muncul saat **Approve** (bukan sebelumnya). Bila Freighter meminta izin situs lagi, setujui; catat bila muncul. | |
| R4 | Freighter: ganti akun aktif di ekstensi ke **Account lain** (bukan pemilik), **F5**, tekan **Pause**. | Dialog **Connect a wallet** muncul (alamat berbeda). Pilih Freighter → dialog review → **Approve** → "This wallet is not the owner wallet you signed in with…". | |
| R5 | Freighter: kunci ekstensi (atau nonaktifkan), **F5**, tekan **Pause**. | Dialog **Connect a wallet** muncul tanpa galat mentah. | |
| R6 | Google/email: **Disconnect**, login Freighter, **F5**, **Pause**. Lalu di DevTools → Application → Local Storage periksa `laci_wallet_kind`. | `laci_wallet_kind` = `freighter` (bukan `privy`); pemulihan lewat Freighter. Setelah Disconnect, kedua kunci `laci_wallet_*` hilang. | |
| R7 | Login lama (sebelum perubahan ini, tanpa `laci_wallet_kind`), Google/email aktif, **F5**, **Pause**. | Tetap pulih lewat Privy (sesi Privy ada). Akun Freighter lama tanpa penanda: sekali dialog Connect, sesudahnya penanda tersimpan dan reload berikutnya pulih. | |

## Login Google/email langsung ke dashboard (tanpa klik ganda)
**Penyebab yang diperbaiki:** login Google di Privy adalah *redirect satu halaman penuh* (Google lalu kembali ke `/login?privy_oauth_code=…`). Halaman yang tadi menekan "Connect wallet" hilang, dan bersamanya alur sign-in di memori (`signIn` → `POST /auth/privy`). Privy memulihkan sesinya sendiri, tetapi tidak ada yang memanggil `/auth/privy`, jadi `/login` menampilkan lagi "Connect wallet". Klik kedua baru jalan karena Privy sudah login (tanpa redirect). Kini `/login` mendeteksi "Privy sudah login, sesi Laci belum ada" dan masuk sendiri.

**Terbukti agen:**
- Logika keputusan (vitest `login-recovery.test.ts`, T-LOGIN-01..03).
- Di browser nyata dengan Privy palsu (Playwright `login-privy.spec.ts`, T-LOGIN-05..11): kembali dari redirect → dashboard tanpa klik; wallet Stellar belum ada → status "Creating your wallet…" lalu dashboard; sesi Laci hilang tapi Privy masih login → kembali ke halaman asal (`next`); sesi valid → `/login` langsung ke dashboard; Disconnect tidak masuk lagi otomatis; sign-in senyap ditolak → hanya satu percobaan lalu layar Connect; login wallet uji tetap satu klik.
- Log dev web pemilik memperlihatkan polanya: `GET /login?privy_oauth_state=…&privy_oauth_code=…` diikuti `HEAD /login`, tanpa `/dashboard` sesudahnya sampai klik berikutnya.

**BELUM terbukti (butuh akun Google/email nyata, diisi pemilik):** redirect Google sungguhan dan pembuatan wallet Stellar Privy sungguhan. Tes di atas memakai Privy palsu; yang nyata hanya backend, cookie, dan UI.

| # | Lakukan | Hasil yang diharapkan | Hasil pemilik |
|---|---|---|---|
| L1 | Keluar semua (Disconnect). Buka `http://localhost:3000/login`, **Connect wallet** → **Continue with Google / email** → login Google. | Setelah Google mengembalikan ke Laci: layar singkat "Signing you in…" lalu **langsung dashboard** (atau `/register` bila belum punya toko). Tidak kembali ke layar "Connect wallet"; tidak ada klik kedua. | |
| L2 | Pengguna Google **baru** (belum punya wallet Stellar di Privy). | "Creating your wallet…" lalu `/register`. Tidak kembali ke layar awal. | |
| L3 | Sudah masuk, tekan **F5** di dashboard, lalu di tab baru buka `/login`. | F5 tetap di dashboard; `/login` langsung ke dashboard. | |
| L4 | Hapus cookie `laci_session` saja (DevTools → Application → Cookies), muat ulang `/settings`. Privy masih login. | Otomatis masuk lagi dan kembali ke `/settings` tanpa klik. | |
| L5 | **Disconnect** dari menu wallet. | Pindah ke `/login`, layar Connect tampil dan **tetap** di sana (tidak masuk otomatis). F5: tetap layar Connect. | |
| L6 | Freighter: **Connect wallet** → Freighter → **Sign**. | Dashboard seperti sebelumnya (satu alur, tidak berubah). | |
| L7 | Bila ada "Sign-in failed" saat L1: catat toast dan status `/auth/privy` di `data/dev-backend.log`. | Sesudah gagal, layar Connect muncul; **Connect wallet** lagi tidak perlu login Google ulang. | |

## Catatan hasil (diisi pemilik)
| Tanggal | Akun | Langkah 1–9 | Hasil | Catatan |
|---|---|---|---|---|
| | | | | |

# Halaman awal = landing, Disconnect kembali ke landing (2026-12-21)

Cabang `DivaManik/landing-home` (dari `main` e947ccd). Testnet saja.

## Perilaku
| Aksi | Hasil |
|---|---|
| Buka `/` (masuk atau tidak) | Landing, tanpa redirect. Muat ulang `/` saat login tetap landing. |
| "Launch app" (nav, hero, pita bawah) | `/dashboard`; belum masuk → `/login?next=/dashboard` (guard yang sudah ada). |
| **Disconnect** (menu akun, Privy maupun ekstensi dompet) | Sesi dibersihkan (cookie, dompet, Privy), lalu `router.replace("/")`. Tidak lewat `/dashboard` atau `/login`. |
| **Sesi kedaluwarsa** / belum masuk di halaman privat | `/login?next=<halaman>` (tetap), supaya bisa masuk lagi di tempat. |

Cara membedakan keduanya: `signOut()` di `LaciProvider.tsx` menyalakan flag `leaving` sebelum `apply(null)`; `useGuard` tidak mengirim ke `/login` selama `leaving` menyala. Flag padam saat `pathname === "/"`. Kedaluwarsa tidak menyalakan flag, jadi guard bekerja seperti biasa. `loggedOut` (mencegah Privy yang masih terbuka masuk lagi) tidak berubah.

Berkas: `app/page.tsx` (server component, metadata), `components/landing/{Landing.tsx,charts.ts,landing-data.ts}`, `app/styles/landing.css`, `public/landing/*`, `Shell.tsx` (`routeKey("/") = "home"`: tanpa topbar aplikasi), `LaciProvider.tsx`.

## Porting
- Sumber: `E:\Hackaton\Laci-Projek\Laci-landing\` (hanya dibaca). `styles.css` + `neo.css` diubah mesin: semua selector di bawah `.lp`, semua kelas berawalan `lp-`, keyframes `lp-*`, id gradien `lp-*`. CSS aplikasi tidak bisa mengubah landing dan sebaliknya. Gaya Neo, animasi grafik (wipe kiri→kanan), floating chip, bentuk melayang, parallax, FAQ satu-terbuka dipertahankan.
- Responsif: tes `T-HOME-09` memeriksa tiap elemen (bukan hanya `scrollWidth`) di 390, 762, 1440 px. Perbaikan atas mockup: strip kontrak menumpuk di ≤ 980 px (penyebab overflow ±762 px), nav tautan disembunyikan di ≤ 900 px, form dan tabel fitur menumpuk di ≤ 760 px.

## Klaim palsu: semua perubahan dari mockup
| Mockup | Sekarang |
|---|---|
| Bar "Test mode demo · No real funds" | Bar berisi satu kata: "Testnet" (+ chip Testnet di kartu hero) |
| Tombol "Open the live demo" → `../Laci-mockup/index.html` (3 tempat) | "Launch app" → `/dashboard` |
| Kartu dasbor hero: "Brew & Co.", saldo 302.00/0.00 USDC, grafik tanggal "Nov 19…Today", Invoice #1002/#1001/#0998 dengan jumlah | "Your store", tanpa angka/tanggal/nomor invoice; grafik tetap beranimasi sebagai ilustrasi tanpa sumbu; tiga baris aktivitas hanya jenis kejadian |
| Chip melayang "Invoice #1002 · Paid ✓ 5.00 USDC · matched in 4 s", "Moved 1,000 USDC to savings · keep 500" | "Invoice paid ✓ / Matched to its invoice", "Moved to savings / Cash above your limit" |
| Ticker "Demo activity": 46 / 44 / 3,250 USDC, naik sendiri (acak) | Dibuang. Diganti strip "Testnet contracts": vault DeFindex, strategi Blend USDC, registry nama toko, masing-masing tautan Stellar Expert ke kontrak nyata (`docs/deployments.testnet.json`, README) |
| Kartu masalah: "+5.00", "#1002 or #1005", "12.00 USDC", "4,800.00 / 0.00" | Teks netral tanpa angka |
| Langkah 1–3: "Invoice #1002 5.00 USDC", `laci.test/pay/1002` (domain palsu), "Maya scans the QR 5.00", "marked Paid in seconds" | Label netral ("Payment link and QR", "Customer pays"), "marked Paid automatically" |
| Fitur 1: form berisi Maya Tan / Oat latte / 5.00 / "Today, 5:00 PM" + pratinjau invoice + kartu QR tak terbaca ("Scan with any Stellar wallet") | Form dengan nama kolom aplikasi (Amount, Description, Expires in) berisi placeholder; pratinjau tanpa data; kartu QR dibuang (QR palsu bukan QR nyata) |
| Fitur 2: tabel invoice #1001/#1003/#1004/#0997 dengan nama, jumlah, tombol "Approve refund" yang berpura-pura, "Resend link" (tidak ada di produk), status "Expired" | Tabel status → apa yang tampil → apa yang dilakukan, memakai istilah aplikasi (Settled, Partially paid, Overpaid, Expired unpaid); tombol/toast palsu dibuang |
| Fitur 3: paket "Careful / Balanced / Growth" dengan "Keep 2,000/1,000/500 USDC", saldo 302/620 USDC, anotasi "Moved 1,000 USDC", sumbu angka | Preset nyata Conservative / Balanced / Aggressive dalam kelipatan pengeluaran mingguan (`packages/shared/src/presets.ts`); grafik tanpa angka, bentuknya mengikuti preset; anotasi "Moved → savings", "Brought back" |
| Tabel bukti: 4 hash palsu (`a41f…9c2e`, `7d08…e51b`, `c93a…10f4`, `5be2…77ad`), tautan "View receipt" ke `#trust` | 4 transaksi nyata dari E2E 2026-12-19 run 1 (`docs/e2e-run-2026-12-19.md`, README): bayar 1.200, sweep 1.000, refill 499,99, refund 50; tautan ke Stellar Expert. Keempat hash dicek ada di Horizon testnet (HTTP 200) |
| FAQ "Is this real money? … Nothing you click here moves real funds", "approve a refund … with one click", "When is the real launch? … no launch date yet" | "No. Laci runs on Stellar's test network…", refund dari dompet, "Is Laci audited? No…" (README: Not audited) |
| CTA "Try the full flow in two minutes" | "Create an invoice, pay it, and watch it turn Paid." |
| Footer "Demo video" (`#top`), tautan docs | "Demo video" dibuang; GitHub `https://github.com/DivaManik/laci`, Docs `…#readme` |
| Nav "Open the live demo" | "Launch app"; tambah tautan "On-chain" |
| Tombol interaktif palsu (Approve refund, Copy `laci.test/pay/1002`), toast, hitung-naik angka | Dibuang |

Tidak ditambahkan teks penjelasan baru. Teks yang tersisa (judul, subjudul, FAQ) berasal dari mockup, dengan klaim yang tidak bisa dibuktikan dibuang atau diganti. Gambar ilustrasi (`public/landing/img/*.webp`) disalin apa adanya; tidak berisi angka.

## Tes
Vitest `components/landing/landing.test.tsx` (T-HOME-01..04): kunci rute, CTA ke `/dashboard`, tanpa tautan `#`/sisa mockup, ID kontrak dan hash/jumlah cocok dengan `docs/deployments.testnet.json`, README, laporan E2E, dan preset.
Playwright `apps/web/e2e/landing.spec.ts` (T-HOME-05..09): `/` tanpa redirect; CTA → `/dashboard` → `/login`; muat ulang `/` saat login tetap landing; Disconnect dari dashboard dan dari settings mendarat di `/` tanpa melewati `/login`/`/dashboard` dan sesi hilang; sesi kedaluwarsa → `/login`; tanpa overflow di 390/762/1440 px.
Tes lama yang disesuaikan: `auth.spec.ts` (T-WEB-09 `/`, T-WEB-08 Disconnect), `restore.spec.ts` (T-RESTORE-09), `login-privy.spec.ts` (T-LOGIN-09: Disconnect mendarat di `/`, Privy tidak masuk lagi, CTA → `/login` menampilkan Connect).

Hasil (2026-12-21): `pnpm run typecheck` bersih; `pnpm exec eslint apps packages scripts --max-warnings 0` bersih; `pnpm test` 27 file / 365 tes lulus; `pnpm test:web --no-create` 48 lulus, 3 dilewati (spek pembuatan treasury, sengaja karena `--no-create`), 0 gagal. Dijalankan di port 3140/8841 agar tidak bentrok dengan server lain.
Screenshot: `E:\Hackaton\Laci-Projek\evidence\landing-home-2026-12-21\` (`landing-1440*.png`, `landing-390*.png`, `landing-762*.png`, `disconnect-1-menu-*.png` → `disconnect-2-landing-after-*.png`). Dibuat oleh `landing.spec.ts` bila `HOME_SHOTS_DIR` diisi.

## Belum dibuktikan
- Disconnect dengan Freighter/Privy asli (hanya dompet tes + Privy tiruan di Playwright); jalurnya sama (`signOut` lalu `router.replace("/")`).
- Tampilan di peramban selain Chromium.

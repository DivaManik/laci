# Spike Privy + Stellar (2026-12-20)

Uji kecil, **testnet saja**, bukan fitur produk. Skrip: `scripts/spike/create-sponsor.ts` dan `scripts/spike/privy-stellar.ts` (dapat dijalankan ulang: `pnpm tsx scripts/spike/privy-stellar.ts`; membaca secret dari `.env` utama lewat path, tidak mencetaknya).

Legenda: ✅ **terbukti dijalankan** di testnet | 📖 **hanya dari dokumentasi** (belum dijalankan).

## Akun sponsor (Bagian A) ✅
- Alamat: `GDRUAWJPDMAQL6NFFBZOTWXIQCCFD4IXB3QAR4ZF55TYBUPMLL5Y7B6T`
- Didanai friendbot testnet, saldo awal 10.000 XLM (diverifikasi di Horizon testnet).
- `SPONSOR_SECRET` ditambahkan ke `.env` utama (gitignored). Tidak ada di repo.

## Hasil

### B1 — Wallet Stellar lewat API Privy ✅
- `POST https://api.privy.io/v1/wallets` dengan `{"chain_type":"stellar"}` berhasil (HTTP 200). Auth: `Authorization: Basic base64(APP_ID:APP_SECRET)` + header `privy-app-id`.
- **`chain_type` = `stellar`** (ada di enum `WalletChainType` bersama `sui`, `aptos`, `near`, `ton`, dst.).
- Alamat dikembalikan format **`G...`** (strkey ed25519 valid, dicek dengan `Keypair.fromPublicKey`).
- `public_key` dikembalikan sebagai hex **33 byte**: prefiks `00` + 32 byte kunci mentah. Byte 1..32 cocok dengan isi strkey G. Jadi jangan pakai `public_key` mentah untuk `signatureHint`; pakai alamat G (`Keypair.fromPublicKey(address)`).
- Wallet uji (app-owned, dibuat server): id `naaizhm1r4yxl8et58hke5x1`, alamat `GBYNC3T6PYKEJQGBT3LX5Z6M7HZFTAQUSILKFT7FHL6C2B3Q75BDUSRE`. (Beberapa run sebelumnya, termasuk yang gagal oleh bug skrip, meninggalkan wallet uji lain; semua testnet, tanpa nilai.)
- Privy mengelompokkan Stellar sebagai **Tier 2** (Privy dapat mendekode & menandatangani transaksi, tetapi **tidak** mengirimkannya; kita broadcast sendiri). Sumber: https://docs.privy.io/wallets/overview/chains.md

### B2 — Payment ditandatangani Privy `raw_sign` ✅
Alur: bangun tx dengan `@stellar/stellar-sdk` → `tx.hash()` (32 byte; di SDK 17 ini `Uint8Array`, bungkus `Buffer.from(...)` sebelum `.toString('hex')`) → `POST /v1/wallets/{id}/raw_sign` dengan `{"params":{"hash":"0x<hex>"}}` → respons `data.signature` hex 64 byte (`0x...`) → `tx.addDecoratedSignature(new xdr.DecoratedSignature({hint: keypair.signatureHint(), signature}))` → submit ke Horizon. Tanda tangan diverifikasi lokal (`keypair.verify`) sebelum dikirim.

| Langkah | Hash tx | Hasil |
|---|---|---|
| Sponsor `CreateAccount` 5 XLM → wallet uji | `85ca1abbbf0cf244f3bb392d02b6689d1415a369f0fa46036f9c3a551157f343` | sukses |
| Payment 1 XLM wallet uji → sponsor (**tanda tangan Privy**) | `12022cfac97b0942508b4160fc37d5ce2a5ca8f0b0951a4ed81283c952285e1f` | sukses, ledger 6346805, hash Horizon = `tx.hash()` lokal |

Horizon: https://horizon-testnet.stellar.org/transactions/12022cfac97b0942508b4160fc37d5ce2a5ca8f0b0951a4ed81283c952285e1f

### B3 — Soroban dengan sumber akun wallet Privy ✅ (terbatas, view)
- Memanggil `name()` pada treasury `CATQCMZBILECNLEA52GB7SVR5GHETMCVTRQUETHARVSKE7OWFL7CMCVB` (hasil simulasi: `"Brew & Co."`), sumber tx = wallet Privy. Alur: `simulateTransaction` → `rpc.assembleTransaction` → `tx.hash()` → Privy `raw_sign` → `sendTransaction` → `pollTransaction`.
- Hash: `11b0f8e8f18bd216e248960c28a633b5d446c260343e4892af9ded6777c1040e`, status **SUCCESS**, ledger 6346806 (Horizon `successful: true`, sumber akun = wallet Privy).
- **Batas:** `name()` tidak butuh auth. Jadi yang dibuktikan hanya bahwa tx Soroban yang di-assemble (footprint + resource fee) dan ditandatangani Privy **diterima dan dieksekusi** node. Fungsi owner-only (mis. `set_params`) memakai auth **source-account** bila alamat owner = sumber tx; itu tercakup tanda tangan envelope yang sama (tidak perlu menandatangani `SorobanAuthorizationEntry` terpisah). Auth entry **alamat lain** (bukan sumber tx) tidak diuji; itu butuh menandatangani preimage `HashIdPreimageSorobanAuthorization` lewat `raw_sign` juga (secara teknis sama: hash 32 byte), belum dijalankan. Tidak ada tes state-changing yang sah.

### B4 — Penandatanganan wallet milik pengguna dari browser 📖 (tidak dijalankan; butuh login browser)
- **Server (app secret):** wallet app-owned (seperti uji ini) cukup app secret. Untuk wallet **user-owned** (owner = user Privy), Privy mewajibkan tanda tangan otorisasi dari kunci pengguna (user key, didapat dari access token pengguna) pada setiap permintaan; server tidak bisa menandatangani sendiri. Sumber: https://docs.privy.io/recipes/wallets/server-side-user-wallets.md dan https://docs.privy.io/controls/authorization-keys/keys/create/user/request
- **Browser (React SDK):** dokumentasi menyebut hook `useSignRawHash` dari `@privy-io/react-auth/extended-chains` dengan `signRawHash({address, chainType: 'stellar', hash: '0x...'}) → {signature}`. Contoh dokumen secara eksplisit menulis `'cosmos' // or 'stellar', 'sui', etc.` Jadi **dari dokumentasi, penandatanganan raw hash Stellar dari browser untuk wallet milik pengguna ada**. Sumber: https://docs.privy.io/wallets/using-wallets/other-chains.md (tab React) dan https://docs.privy.io/wallets/using-wallets/whitelabel.md (tab "Other chains"). **Belum dibuktikan**: butuh `@privy-io/react-auth` + sesi login nyata di browser; tidak dijalankan di spike ini.
- Pembuatan wallet user dari browser: `useCreateWallet` dari `@privy-io/react-auth/extended-chains`, `createWallet({chainType: 'stellar'})` → `{user, wallet}`. Sumber: https://docs.privy.io/wallets/wallets/create/create-a-wallet.md
- Implikasi: kunci tidak pernah ada di server kita; browser memegang tanda tangan lewat enclave Privy. Tetap harus bangun tx (sequence, simulate) di sisi kita lalu pasang tanda tangan; `tx.hash()` dihitung di klien atau dikirim dari backend.

### B5 — Login Google/Email otomatis membuat wallet Stellar? 📖 (belum terbukti)
- **Tampaknya tidak.** Opsi `embeddedWallets.<chain>.createOnLogin` (`'all-users' | 'users-without-wallets' | 'off'`, default `off`) hanya didokumentasikan untuk **`ethereum` dan `solana`** (tab Ethereum, Solana, Ethereum & Solana). Tidak ada entri `stellar`. Sumber: https://docs.privy.io/basics/react/advanced/automatic-wallet-creation.md
- Untuk Stellar, wallet dibuat terpisah **setelah login** lewat `useCreateWallet` (extended-chains, `chainType: 'stellar'`) atau lewat server (`POST /v1/wallets` dengan `owner: {user_id}`). Sumber: create-a-wallet.md di atas.
- Catatan: dokumen juga menyebut pembuatan otomatis tidak berlaku untuk login whitelabel. Perilaku nyata (apakah login membuat wallet Stellar tanpa konfigurasi) **belum dijalankan** karena butuh browser.

## Rekomendasi arsitektur (singkat)
1. **Penandatangan = Privy (raw_sign Ed25519); transaksi dibangun & dikirim oleh kita.** Pola `tx.hash()` → `raw_sign` → `DecoratedSignature` → submit sudah terbukti untuk payment klasik dan invokeHostFunction.
2. **Untuk aksi owner (refund, withdraw, set_params, pause):** jadikan wallet Privy milik pengguna sebagai `owner` kontrak; backend tetap hanya mengembalikan XDR belum bertanda tangan (aturan repo: backend tidak memegang kunci owner), dan klien menandatangani lewat `useSignRawHash` (📖, perlu dibuktikan di browser). Jangan memakai wallet app-owned untuk owner: itu berarti app secret kita = kunci owner.
3. **Wallet app-owned + app secret hanya untuk peran server** (mis. keeper) dan uji; jaga `PRIVY_APP_SECRET` hanya di backend.
4. **Sponsor** (`SPONSOR_SECRET`, testnet) mendanai akun baru (CreateAccount ~2–5 XLM) karena wallet Privy baru belum ada di ledger. Untuk mainnet perlu desain pendanaan/reserve terpisah.
5. **Risiko/kendala yang tersisa:** (a) B4 dan B5 belum dibuktikan di browser; (b) tanda tangan auth-entry Soroban untuk alamat selain sumber tx belum diuji; (c) `public_key` Privy berprefiks `00`, hindari salah pakai; (d) jangan klaim dukungan dompet umum (aturan AGENTS.md) — ini hanya Privy.

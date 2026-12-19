# G5 — tes dompet dengan tujuan W-address (MANUAL, butuh browser + ekstensi dompet)

Tujuan: apakah Freighter / xBull / dompet lain bisa **menampilkan dan menandatangani** transaksi `USDC.transfer(from, to=W…, amount)`.
Agent tidak bisa menjalankan ini (ekstensi browser interaktif). Hasilnya dicatat pemilik di `docs/gates.md` (bagian G5).

> Versi lengkap untuk pemilik (G5 + T-WEB-03/04/05, akun Freighter "Account 1"): `docs/owner-wallet-test.md`.

## Cara paling cepat (tanpa kode): Stellar Lab
1. Buka https://lab.stellar.org, ganti jaringan ke **Testnet**.
2. Di dompet (Freighter, jaringan Testnet) impor akun uji payer — ATAU gunakan akun Freighter Anda sendiri (jangan impor secret dari `.env` kalau tidak mau; alternatifnya bangun ulang tx di bawah dengan akun Anda).
   - Akun Anda butuh XLM (friendbot) + trustline & saldo USDC `USDC:GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56` (faucet Blend: `pnpm tsx scripts/gates/g4-fund.ts <ROLE>` atau UI Blend testnet).
3. Lab → **Contract → Invoke contract**: contract `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU`, fungsi `transfer`,
   `from` = alamat G Anda, `to` = `WA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJKAAAAAAAAAAD5EXZS`, `amount` = `10000000` (1 USDC).
   (Jika Lab menolak W di kolom `to`, itu temuan: catat "Lab tidak mendukung W".)
4. Simulate → **Sign with wallet** (Freighter) → Submit.
5. Catat: (a) apakah Freighter menampilkan layar konfirmasi dengan benar? (b) apakah error "unsupported address / muxed"? (c) tx hash bila sukses.

## Alternatif: XDR yang sudah disiapkan
`docs/gates/g5-unsigned-transfer.xdr` = tx belum-tertanda dari `GBKJPRX4…TRXW` (akun payer uji). Hanya bisa ditandatangani dengan kunci payer — untuk dompet lain, bangun ulang dengan langkah 3.

## Lulus bila
Tx tersign oleh dompet dan sukses di testnet, event memuat `to_muxed_id = 1001` (lihat `docs/gates/g2-event.json` untuk bentuknya).

## Gagal → fallback (spec Bagian 14, G5)
Tombol "Bayar via skrip demo" **berlabel** + `scripts/demo-payer.ts`; README: "menunggu dukungan dompet untuk CAP-84".

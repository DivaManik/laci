# AGENTS.md — Aturan untuk AI agent (Laci)

Sumber kebenaran: `docs/spec.md`. Aturan di bawah disalin dari Bagian 16 spec.

1. **Jangan memalsukan.** Jangan pernah menulis tx hash, contract ID, atau hasil tes yang tidak benar-benar terjadi.
2. **Gate dulu.** Jangan menulis kontrak utama sebelum G1–G3 punya hasil tertulis di `docs/gates.md`.
3. **Gate gagal → berhenti & laporkan** dengan bukti (perintah, output). Ikuti Bagian 14; setiap mock wajib label 🧪 di UI, README, dan nama file.
4. **Jangan commit secret** (`S...`, API key). Pakai `.env`; cek sebelum commit.
5. **Tanpa float** untuk uang. `i128`/`bigint`/TEXT.
6. **Interface eksternal dibaca, bukan ditebak:** `stellar contract info interface --id <ID> --network testnet` sebelum memanggil kontrak orang lain.
7. **Setiap fitur = tes dengan ID di dokumen ini.** PR tanpa tes untuk fitur P0 tidak boleh di-merge.
8. **Rantai = kebenaran.** Logika status harus bisa dihitung ulang dari event.
9. **Tidak ada LLM** di jalur keputusan keeper.
10. Versi terkunci (Bagian 4). Jangan upgrade mayor tanpa alasan tertulis.
11. Perubahan desain → perbarui dokumen ini dulu (bagian terkait), baru kode.
12. Commit kecil, pesan menyebut ID fitur/tes (mis. `feat(F-07): sweep via DeFindex deposit [T-C-09]`).

---

13. Nama repo: `laci`. Kunci/secret testnet hanya di `.env` lokal (gitignored).

---

## Peta repo & perintah (untuk agent yang melanjutkan)
Baca dulu: `docs/spec.md` (sumber kebenaran) → `docs/gates.md` (hasil gate) → `docs/dev-notes.md` (toolchain Windows, perintah) → `README.md`.

| Area | Lokasi | Tes | Perintah |
|---|---|---|---|
| Kontrak treasury (Rust; wasm pertama tanpa fungsi upgrade, wasm baru punya `set_vault` + `upgrade` hanya-owner, spec 7.13) | `contracts/treasury` | T-C-01..31 (+ ekstra) | `cargo test -p treasury` |
| 🧪 mock-vault (HANYA unit test kontrak) | `contracts/mock-vault` | dipakai T-C-* | — |
| Shared (W-address, uang, preset, template alasan) | `packages/shared` | `shared.test.ts` | `pnpm test` |
| Backend (DB, indexer, reconcile, keeper, API) | `apps/backend` | T-IDX, T-REC, T-KEEP, T-INV, T-API | `pnpm test` |
| Web (Next.js) | `apps/web` | T-WEB-01..07 (`docs/web-tests.md`) | `pnpm test:web` (testnet nyata) |
| E2E Kopi Nusantara | `scripts/e2e-kopi-nusantara.ts` | spec 12.1 | `pnpm tsx scripts/e2e-kopi-nusantara.ts --runs=2` |
| Gate | `scripts/gates/*` | `docs/gates.md` | `pnpm gate:g1` … |

Sebelum commit: `pnpm typecheck && pnpm lint && pnpm test && cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test -p treasury`, lalu pindai secret:
`git diff --cached | grep -E '^\+' | grep -E 'S[A-Z2-7]{55}'` harus kosong.

Aturan tambahan yang sudah berlaku di repo ini:
- **Backend tidak pernah memegang kunci owner.** Aksi owner (refund, withdraw, set_params, pause) = backend mengembalikan XDR *belum ditandatangani*; dompet owner yang menandatangani; `POST /tx/submit` hanya mengirim.
- **Tombol "🧪 Pay with demo script"** (`DEMO_PAY_ENABLED=1`, default `0`) = 🧪 fallback gate G5, berlabel di UI. Jangan menyebutnya "bayar dengan dompet".
- **Gate G5 lulus untuk Freighter (2026-12-19, dicatat di `docs/gates.md`).** T-WEB-03 dan separuh tanda tangan T-WEB-04 juga lulus (`docs/owner-wallet-test.md` §10). **T-WEB-05 (refund tertanda dompet) belum dites** — jangan menulis lulus sebelum pemilik mencatatnya. Dompet lain (xBull dll.) belum dites; jangan mengklaim dukungan umum.
- Tes testnet memakai USDC tes yang terbatas (faucet Blend 1.000/akun): jalankan `scripts/recycle.ts <treasury>` sesudahnya; tambah USDC via `scripts/gates/g4b-faucet-farm.ts`.
- Setiap deploy treasury menambah entri nyata ke `docs/deployments.testnet.json`; jangan menghapus/mengedit entri.

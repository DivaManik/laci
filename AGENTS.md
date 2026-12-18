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

export const STATUS_LABEL: Record<string, string> = { pending: "Menunggu", partial: "Kurang bayar", paid: "Lunas", overpaid: "Kelebihan", expired: "Kedaluwarsa", needs_review: "Perlu ditinjau" };
export const STATUS_COLOR: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800", partial: "bg-orange-100 text-orange-800", paid: "bg-emerald-100 text-emerald-800",
  overpaid: "bg-sky-100 text-sky-800", expired: "bg-slate-200 text-slate-700", needs_review: "bg-rose-100 text-rose-800",
};
export const ACTION_LABEL: Record<string, string> = { swept: "Simpan ke vault", refilled: "Tarik dari vault", exit: "Tarik darurat", withdraw: "Penarikan owner", refund: "Refund", params: "Ubah parameter", paused: "Jeda/lanjut", payment: "Pembayaran masuk", sweep: "Keeper: sweep", refill: "Keeper: refill", none: "Keeper: tidak ada aksi", error: "Keeper: gagal", skipped: "Keeper: dilewati" };
export const expertTx = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
export const expertContract = (c: string) => `https://stellar.expert/explorer/testnet/contract/${c}`;
export const when = (ts: number) => new Date(ts * 1000).toLocaleString("id-ID", { hour12: false });
export const short = (s: string, n = 6) => (s.length > 2 * n + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);

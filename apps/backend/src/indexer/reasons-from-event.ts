import type { TreasuryEvent } from "./parse.js";
import { fmt2 } from "@laci/shared";

/** Human text for treasury-originated actions (deterministic template; keeper runs carry their own reason). */
export function sweepReasonFromEvent(a: TreasuryEvent): string | null {
  const n = (k: string) => (a.data[k] !== undefined ? fmt2(BigInt(String(a.data[k]))) : "?");
  switch (a.kind) {
    case "swept": return `Disimpan ke vault: ${n("amount")} USDC (saldo operasional ${n("op_before")} → ${n("op_after")}).`;
    case "refilled": return `Ditarik dari vault: ${n("amount")} USDC (saldo operasional ${n("op_before")} → ${n("op_after")}).`;
    case "exit": return `Penarikan darurat dari vault: ${n("amount")} USDC.`;
    case "withdraw": return `Owner menarik ${n("amount")} USDC (dari vault: ${n("pulled_from_vault")}).`;
    case "refund": return `Refund ${n("amount")} USDC untuk invoice ${String(a.data.invoice_id)}.`;
    case "params": return "Parameter kas diperbarui oleh owner.";
    case "name": return `Nama toko diubah menjadi "${String(a.data.name)}".`;
    case "vault": return "Vault toko diganti oleh owner.";
    case "upgraded": return "Kode kontrak diperbarui oleh owner.";
    case "paused": return a.data.paused ? "Autopilot dijeda oleh owner." : "Autopilot dilanjutkan oleh owner.";
  }
}

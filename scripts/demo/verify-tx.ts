// Checks every transaction hash the recording saw (state.json) against Horizon: it must exist and be `successful: true`. Prints a table; exit 1 if any fails.
// Usage: pnpm tsx scripts/demo/verify-tx.ts [--out=<work dir>]
import { readFileSync } from "node:fs";
const WORK = process.argv.find((a) => a.startsWith("--out="))?.slice(6) ?? process.env.DEMO_WORK_DIR ?? "E:/Hackaton/Laci-Projek/video/work";
const state = JSON.parse(readFileSync(`${WORK}/state.json`, "utf8")) as { tx: { label: string; hash: string }[] };
let bad = 0;
for (const t of state.tx) {
  const r = await fetch(`https://horizon-testnet.stellar.org/transactions/${t.hash}`);
  const j = r.ok ? await r.json() as { successful: boolean; ledger: number; created_at: string } : null;
  const ok = !!j?.successful; if (!ok) bad++;
  console.log(`${ok ? "OK  " : "FAIL"} ${t.hash}  ledger ${j?.ledger ?? "-"}  ${j?.created_at ?? ""}  ${t.label}`);
}
process.exit(bad ? 1 : 0);

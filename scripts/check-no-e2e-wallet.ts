// T-WEB-10: the E2E test wallet must not be in a production build. Usage: tsx scripts/check-no-e2e-wallet.ts <distDir> [--expect-present]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const MARKER = "E2E_TEST_WALLET_PROVIDER";
export function filesWithMarker(dir: string): string[] {
  const hits: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n); const s = statSync(p);
      if (s.isDirectory()) { if (n !== "cache") walk(p); } else if (/\.(js|mjs|cjs|html|json|map|txt)$/.test(n) && s.size < 20_000_000 && readFileSync(p, "utf8").includes(MARKER)) hits.push(p);
    }
  };
  walk(dir);
  return hits;
}
if (process.argv[1]?.endsWith("check-no-e2e-wallet.ts")) {
  const dir = process.argv[2]; const expect = process.argv.includes("--expect-present");
  const hits = filesWithMarker(dir);
  if (expect ? hits.length === 0 : hits.length > 0) { console.error(expect ? `✖ marker not found in ${dir} (the scan would miss it)` : `✖ test wallet found in production build ${dir}:\n  ${hits.join("\n  ")}`); process.exit(1); }
  console.log(expect ? `✔ marker present in ${dir} (${hits.length} files): scan works` : `✔ no test wallet in ${dir}`);
}

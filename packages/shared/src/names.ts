// Store-name normalization: IDENTICAL to contracts/registry (`normalize_name`); parity is tested against test-vectors/name-normalization.txt
// from both sides (cargo test -p registry, vitest names.test.ts). ASCII A-Z -> a-z; ASCII whitespace (space, \t, \n, \r) trimmed at both ends and every
// run collapsed to one space; compared byte for byte; 2..64 UTF-8 bytes after that. NOT handled (documented limit): Unicode case folding/NFKC, homoglyphs, NBSP.
export const NAME_MIN_BYTES = 2;
export const NAME_MAX_BYTES = 64;
const RAW_MAX_BYTES = 256;

const isWs = (b: number) => b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d;

/** The registry key of a store name, or null when the name is not valid (too short/long after normalizing). */
export function normalizeName(name: string): string | null {
  const raw = new TextEncoder().encode(name);
  if (raw.length > RAW_MAX_BYTES) return null;
  const out: number[] = [];
  let gap = false;
  for (const b of raw) {
    if (isWs(b)) { gap = out.length > 0; continue; }
    if (out.length + (gap ? 2 : 1) > NAME_MAX_BYTES) return null;
    if (gap) { out.push(0x20); gap = false; }
    out.push(b >= 0x41 && b <= 0x5a ? b + 0x20 : b);
  }
  if (out.length < NAME_MIN_BYTES) return null;
  return new TextDecoder().decode(Uint8Array.from(out));
}

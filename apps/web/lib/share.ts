// Share text + links for the public pay page. Pure functions (unit-tested); the page passes the amount and store name it already shows.
const NAME_MAX = 50;

/** One line, no control characters or lone surrogates, collapsed spaces, capped length (by code point). */
export function cleanShareName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const s = name.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/\s+/g, " ").trim();
  const cp = [...s];
  return cp.length > NAME_MAX ? cp.slice(0, NAME_MAX - 1).join("").trimEnd() + "…" : s;
}

/** "Pay 25.00 USDC to Toko Baja Ringan". `amount` is the text the page already shows (no address, no hash). */
export const shareText = (amount: string, merchant: string) => `Pay ${amount} USDC to ${cleanShareName(merchant) || "this store"}`;

export interface ShareLinks { whatsapp: string; telegram: string; x: string; email: string }
const enc = encodeURIComponent;
export function shareLinks(text: string, url: string): ShareLinks {
  return {
    whatsapp: `https://wa.me/?text=${enc(`${text}\n${url}`)}`,
    telegram: `https://t.me/share/url?url=${enc(url)}&text=${enc(text)}`,
    x: `https://twitter.com/intent/tweet?text=${enc(text)}&url=${enc(url)}`,
    email: `mailto:?subject=${enc(text)}&body=${enc(`${text}\n\n${url}`)}`,
  };
}

/** Only an unpaid, still-open invoice can be shared. */
export const canShare = (status: string) => status === "pending" || status === "partial";

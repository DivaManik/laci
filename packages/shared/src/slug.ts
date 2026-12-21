/** "Kopi Nusantara!" -> "kopi-nusantara": lower-case ASCII letters/digits separated by single dashes, at most 40 chars; "shop" when nothing is left. */
export function slugName(name: string): string {
  const s = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
  return s || "shop";
}

// Share text and links for the pay page (T-SHARE-01..04). Pure, no browser.
import { describe, expect, it } from "vitest";
import { canShare, cleanShareName, shareLinks, shareText } from "./share";

const URL_ = "https://laci.example/pay/1042";

describe("share text and links", () => {
  it("T-SHARE-01 text names the amount and the store, nothing else", () => {
    expect(shareText("25.00", "Toko Baja Ringan")).toBe("Pay 25.00 USDC to Toko Baja Ringan");
    expect(shareText("1,250.50", "Kopi Nusantara")).toBe("Pay 1,250.50 USDC to Kopi Nusantara");
    expect(shareText("5.00", "   ")).toBe("Pay 5.00 USDC to this store");
  });
  it("T-SHARE-02 links are encoded: spaces, &, ?, #, quotes, unicode, emoji", () => {
    const text = shareText("25.00", `Warung "Ibu" & Anak? #1 – café ☕`);
    const l = shareLinks(text, URL_);
    expect(l.whatsapp).toBe(`https://wa.me/?text=${encodeURIComponent(`${text}\n${URL_}`)}`);
    expect(l.telegram).toBe(`https://t.me/share/url?url=${encodeURIComponent(URL_)}&text=${encodeURIComponent(text)}`);
    expect(l.x).toBe(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(URL_)}`);
    expect(l.email).toBe(`mailto:?subject=${encodeURIComponent(text)}&body=${encodeURIComponent(`${text}\n\n${URL_}`)}`);
    // every link survives a round trip and its query has no raw & ? # inside the values
    const wa = new globalThis.URL(l.whatsapp); expect(wa.searchParams.get("text")).toBe(`${text}\n${URL_}`);
    const tg = new globalThis.URL(l.telegram); expect(tg.searchParams.get("url")).toBe(URL_); expect(tg.searchParams.get("text")).toBe(text);
    const x = new globalThis.URL(l.x); expect(x.searchParams.get("url")).toBe(URL_); expect(x.searchParams.get("text")).toBe(text);
    expect(decodeURIComponent(l.email.split("subject=")[1].split("&body=")[0])).toBe(text);
    expect(l.email).not.toMatch(/\+/); // mailto needs %20, not +
  });
  it("T-SHARE-03 the page link keeps its own query and hash intact inside the encoded value", () => {
    const u = "http://localhost:3100/pay/7?ref=a&b=c#top";
    const l = shareLinks("Pay 3.00 USDC to X", u);
    expect(new globalThis.URL(l.telegram).searchParams.get("url")).toBe(u);
    expect(new globalThis.URL(l.x).searchParams.get("url")).toBe(u);
  });
  it("T-SHARE-04 store names: emoji kept, newlines/controls/lone surrogates removed, long names cut by characters", () => {
    expect(cleanShareName("Toko 🍜 Mie  Ayam")).toBe("Toko 🍜 Mie Ayam");
    expect(cleanShareName("A\nB\r\nC\tD")).toBe("A B C D");
    expect(cleanShareName("Bad\ud83dName")).toBe("BadName");
    const long = cleanShareName("🍜".repeat(80)); expect([...long].length).toBe(50); expect(long.endsWith("…")).toBe(true);
    expect(() => encodeURIComponent(shareText("1.00", "x\ud83d"))).not.toThrow();
    expect(shareText("1.00", "Toko\nX: bcc=evil@x.com")).toBe("Pay 1.00 USDC to Toko X: bcc=evil@x.com");
  });
  it("T-SHARE-05 only an open invoice can be shared", () => {
    expect(canShare("pending")).toBe(true); expect(canShare("partial")).toBe(true);
    for (const s of ["paid", "overpaid", "expired", "needs_review"]) expect(canShare(s)).toBe(false);
  });
});

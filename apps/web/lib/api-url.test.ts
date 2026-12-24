// T-PROXY-01..04: where the web finds the backend (browser vs server, relative "/api" vs absolute) and the /api rewrite.
import { describe, expect, it } from "vitest";
import { DEFAULT_API, apiBase } from "./api-url";

describe("T-PROXY-01 browser", () => {
  it("no env = the local default (dev and tests unchanged)", () => expect(apiBase({}, false)).toBe(DEFAULT_API));
  it("absolute URL is used as is; trailing slashes are dropped", () => {
    expect(apiBase({ NEXT_PUBLIC_API_URL: "http://localhost:8791" }, false)).toBe("http://localhost:8791");
    expect(apiBase({ NEXT_PUBLIC_API_URL: "https://api.example.org///" }, false)).toBe("https://api.example.org");
  });
  it("the relative /api stays relative, so every fetch goes to the web's own origin", () => {
    expect(apiBase({ NEXT_PUBLIC_API_URL: "/api" }, false)).toBe("/api");
    expect(apiBase({ NEXT_PUBLIC_API_URL: "/api/" }, false)).toBe("/api");
  });
  it("API_INTERNAL_URL is never used in the browser", () => expect(apiBase({ NEXT_PUBLIC_API_URL: "/api", API_INTERNAL_URL: "https://b.example" }, false)).toBe("/api"));
  it("an empty value counts as not set", () => expect(apiBase({ NEXT_PUBLIC_API_URL: "  " }, false)).toBe(DEFAULT_API));
});

describe("T-PROXY-02 server (SSR / generateMetadata)", () => {
  it("API_INTERNAL_URL wins, even when the public URL is relative or absolute", () => {
    expect(apiBase({ NEXT_PUBLIC_API_URL: "/api", API_INTERNAL_URL: "https://laci-backend.example/" }, true)).toBe("https://laci-backend.example");
    expect(apiBase({ NEXT_PUBLIC_API_URL: "https://pub.example", API_INTERNAL_URL: "https://int.example" }, true)).toBe("https://int.example");
  });
  it("no internal URL: an absolute public URL is used", () => expect(apiBase({ NEXT_PUBLIC_API_URL: "http://localhost:8791" }, true)).toBe("http://localhost:8791"));
  it("no internal URL and a relative public URL (cannot be fetched on the server): the local default", () => {
    expect(apiBase({ NEXT_PUBLIC_API_URL: "/api" }, true)).toBe(DEFAULT_API);
    expect(apiBase({}, true)).toBe(DEFAULT_API);
  });
});

describe("T-PROXY-03 next.config rewrites", () => {
  const load = async (target?: string) => {
    const old = process.env.API_PROXY_TARGET; if (target === undefined) delete process.env.API_PROXY_TARGET; else process.env.API_PROXY_TARGET = target;
    try { return await (await import("../next.config.mjs?t=" + Math.random())).default.rewrites(); } finally { if (old === undefined) delete process.env.API_PROXY_TARGET; else process.env.API_PROXY_TARGET = old; }
  };
  it("not set / blank = no rewrite", async () => { expect(await load()).toEqual([]); expect(await load("  ")).toEqual([]); });
  it("set = /api/* goes to the target's root, no /api prefix, no double slash", async () => {
    expect(await load("https://laci-backend.example")).toEqual([{ source: "/api/:path*", destination: "https://laci-backend.example/:path*" }]);
    expect(await load("https://laci-backend.example/")).toEqual([{ source: "/api/:path*", destination: "https://laci-backend.example/:path*" }]);
  });
});

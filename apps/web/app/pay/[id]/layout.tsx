import type { Metadata } from "next";
import { fmt } from "@/lib/format";
import { API } from "@/lib/api-url"; // server side: API_INTERNAL_URL first (NEXT_PUBLIC_API_URL may be the relative "/api")

// Link preview (Open Graph) for a shared pay link. The page itself is client-rendered, so the preview text is read here, on the server,
// from the same public endpoint the page uses (GET /pay/:id): store name + amount only. No address, no hash. Any failure = a plain static preview.
const fallback = { title: "Pay with Laci", description: "A payment link on Laci. Stellar testnet." };

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  let meta = fallback;
  try {
    const r = await fetch(`${API}/pay/${encodeURIComponent(id)}`, { cache: "no-store", signal: AbortSignal.timeout(2500) });
    if (r.ok) {
      const v = (await r.json()) as { merchant_name?: string; amount_due?: string; paid_total?: string; status?: string };
      if (v.merchant_name && v.amount_due && v.paid_total) {
        const due = BigInt(v.amount_due), paid = BigInt(v.paid_total), left = due > paid ? due - paid : 0n;
        const open = v.status === "pending" || v.status === "partial";
        meta = open
          ? { title: `Pay ${fmt(left)} USDC · ${v.merchant_name}`, description: `Pay ${v.merchant_name} on Laci. Stellar testnet.` }
          : { title: `Payment link · ${v.merchant_name}`, description: `A payment link from ${v.merchant_name} on Laci. Stellar testnet.` };
      }
    }
  } catch { /* backend unreachable: keep the static preview */ }
  return { title: meta.title, description: meta.description, openGraph: { title: meta.title, description: meta.description, type: "website", siteName: "Laci" }, twitter: { card: "summary", title: meta.title, description: meta.description } };
}

export default function PayLayout({ children }: { children: React.ReactNode }) { return children; }

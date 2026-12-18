import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Nav } from "@/components/Nav";
import { Footer } from "@/components/Footer";

export const metadata: Metadata = { title: "Laci — kas merchant yang membayar bunga sendiri", description: "Autopilot kas merchant di Stellar testnet" };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id"><body>
      <Nav />
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
      <Footer />
    </body></html>
  );
}

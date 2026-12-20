import "./styles/styles.css";
import "./styles/neo.css";
import "./styles/treasury.css";
import "./styles/laci.css";
import type { Metadata, Viewport } from "next";
import { Shell } from "@/components/Shell";

export const metadata: Metadata = {
  title: "Laci",
  description: "Laci is a cash-flow autopilot for small businesses on Stellar testnet.",
  icons: { icon: [{ url: "/assets/favicon.ico" }, { url: "/assets/laci-app-icon-small.svg", type: "image/svg+xml" }] },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Space+Grotesk:wght@500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body suppressHydrationWarning><Shell>{children}</Shell></body>
    </html>
  );
}

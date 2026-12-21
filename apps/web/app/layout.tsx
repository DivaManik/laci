import "./styles/styles.css";
import "./styles/neo.css";
import "./styles/treasury.css";
import "./styles/laci.css";
import "./styles/landing.css";
import type { Metadata, Viewport } from "next";
import { Shell } from "@/components/Shell";
import { PrivyRoot } from "@/components/PrivyRoot";

// Google / email login exists only when the Privy app id is configured; otherwise the page is exactly what it was.
const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID;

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
      <body suppressHydrationWarning>{PRIVY_APP_ID ? <PrivyRoot appId={PRIVY_APP_ID}><Shell>{children}</Shell></PrivyRoot> : <Shell>{children}</Shell>}</body>
    </html>
  );
}

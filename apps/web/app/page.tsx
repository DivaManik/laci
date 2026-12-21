import type { Metadata } from "next";
import { Landing } from "@/components/landing/Landing";

export const metadata: Metadata = {
  title: "Laci · The cash drawer that pays itself interest",
  description: "Laci is a cash autopilot for small businesses and online merchants on Stellar testnet. Every invoice gets its own payment link, payments are matched automatically, and spare cash earns in savings.",
};

// The first screen is the landing page, never a redirect: a signed-in visitor still sees it, and "Launch app" goes to /dashboard
// (which sends a signed-out visitor to /login).
export default function Home() { return <Landing />; }

"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
const LINKS = [["/", "Dashboard"], ["/invoices", "Invoice"], ["/settings", "Pengaturan"]] as const;
export function Nav() {
  const p = usePathname();
  if (p.startsWith("/pay/")) return <header className="border-b border-slate-200 bg-white px-4 py-3 font-semibold">Laci <span className="text-xs font-normal text-slate-500">· bayar invoice</span></header>;
  return (
    <header className="border-b border-slate-200 bg-white px-4 py-3">
      <div className="mx-auto flex max-w-5xl items-center gap-4">
        <span className="font-semibold">Laci</span><span className="hidden text-xs text-slate-500 sm:inline">laci kas yang membayar bunga sendiri</span>
        <nav className="ml-auto flex gap-3 text-sm">{LINKS.map(([h, l]) => <Link key={h} href={h} className={p === h ? "font-semibold underline" : "text-slate-600 hover:underline"}>{l}</Link>)}</nav>
      </div>
    </header>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, WalletCards, BrainCircuit, ArrowLeftRight, Bot, ShieldCheck, Plug, Settings2 } from "lucide-react";

const GROUPS = [
  { label: "WORKSPACE", items: [
    { href: "/command-center", label: "Overview", icon: LayoutDashboard },
    { href: "/dashboard", label: "Budgets & ledger", icon: WalletCards, match: ["/dashboard", "/account", "/transaction"] },
    { href: "/intelligence", label: "AI intelligence", icon: BrainCircuit },
  ]},
  { label: "CONTROL", items: [
    { href: "/fx", label: "Currency & FX", icon: ArrowLeftRight },
    { href: "/agents", label: "Agent operations", icon: Bot },
    { href: "/risk", label: "Risk & audit", icon: ShieldCheck },
  ]},
  { label: "CONFIGURATION", items: [
    { href: "/integrations", label: "Integrations", icon: Plug },
    { href: "/settings", label: "Settings", icon: Settings2 },
  ]},
];

export default function WolverineNav() {
  const path = usePathname();
  return (
    <nav aria-label="Primary" className="space-y-7">
      {GROUPS.map((group) => (
        <div key={group.label}>
          <p className="mb-2 px-3 text-[10px] font-semibold tracking-[0.18em] text-slate-500">{group.label}</p>
          <ul className="space-y-1">
            {group.items.map((item) => {
              const active = (item.match ?? [item.href]).some((m) => path === m || path.startsWith(m + "/"));
              const Icon = item.icon;
              return <li key={item.href}>
                <Link href={item.href} aria-current={active ? "page" : undefined}
                  className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400 ${active ? "bg-amber-400/10 text-amber-300 ring-1 ring-inset ring-amber-400/15" : "text-slate-400 hover:bg-white/[0.045] hover:text-slate-100"}`}>
                  <Icon size={17} strokeWidth={1.8} className={active ? "text-amber-300" : "text-slate-500 group-hover:text-slate-300"} />
                  {item.label}
                </Link>
              </li>;
            })}
          </ul>
        </div>
      ))}
      <div className="mx-3 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-300"><span className="h-2 w-2 rounded-full bg-emerald-400" /> Financial controls active</div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">Approvals, audit history and agent actions stay under your control.</p>
      </div>
    </nav>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/command-center", label: "Command Center" },
  { href: "/dashboard", label: "Financial Operations", match: ["/dashboard", "/account", "/transaction"] },
  { href: "/intelligence", label: "AI Intelligence" },
  { href: "/fx", label: "Cross-Border & FX" },
  { href: "/agents", label: "Agent Operations" },
  { href: "/risk", label: "Risk & Audit" },
  { href: "/integrations", label: "Integrations" },
  { href: "/settings", label: "Settings" },
];

export default function WolverineNav() {
  const path = usePathname();
  return (
    <nav aria-label="Primary" className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
      <ul className="flex min-w-max items-center gap-1 text-sm">
        {ITEMS.map((i) => {
          const active = (i.match ?? [i.href]).some((m) => path === m || path.startsWith(m + "/"));
          return (
            <li key={i.href}>
              <Link
                href={i.href}
                aria-current={active ? "page" : undefined}
                className={`block whitespace-nowrap rounded px-2.5 py-1.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
                  active ? "bg-ink-700 text-gold" : "text-[#A9B3C2] hover:text-[#EDEFF3]"
                }`}
              >
                {i.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Compass, Layers, Newspaper, Scale, ShieldCheck, Wallet } from "lucide-react";
import type { AppStage } from "@murmur/core";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const NAV_LINKS = [
  { href: "/village", label: "3D Village", icon: Compass },
  { href: "/markets/crypto", label: "Markets", icon: Layers },
  { href: "/oracle", label: "Oracle Tribunal", icon: Scale },
  { href: "/agents", label: "Agent Embassy", icon: ShieldCheck },
  { href: "/news-guild", label: "News Guild", icon: Newspaper },
  { href: "/portfolio", label: "Treasury", icon: Wallet },
] as const;

export function SiteHeader({ appStage }: { appStage: AppStage }) {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-40 border-b border-border/80 bg-[#070a0f]/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="flex items-center gap-2.5 text-sm font-semibold tracking-tight text-foreground"
          >
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/15 font-mono text-xs font-bold text-emerald-300">
              M
            </span>
            <span>MURMUR</span>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-1 md:flex"
          >
            {NAV_LINKS.map(({ href, label, icon: Icon }) => {
              const active =
                pathname === href ||
                (href === "/markets/crypto" && pathname.startsWith("/markets"));
              return (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <Badge
            variant="outline"
            className="border-amber-500/40 bg-amber-500/10 font-mono text-[10px] uppercase tracking-wider text-amber-300"
          >
            Devnet · {appStage}
          </Badge>
          <Link
            href="/portfolio"
            className="inline-flex h-7 items-center rounded-md border border-border bg-secondary px-2.5 text-xs font-medium text-secondary-foreground transition hover:bg-secondary/80"
          >
            Wallet
          </Link>
        </div>
      </div>

      <nav
        aria-label="Mobile navigation"
        className="flex items-center gap-1 overflow-x-auto border-t border-border/60 px-3 py-1.5 [scrollbar-width:none] md:hidden [&::-webkit-scrollbar]:hidden"
      >
        {NAV_LINKS.map(({ href, label }) => {
          const active =
            pathname === href ||
            (href === "/markets/crypto" && pathname.startsWith("/markets"));
          return (
            <Link
              key={href}
              href={href}
              className={cn(
                "shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                active
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}

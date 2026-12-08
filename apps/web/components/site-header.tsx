"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Briefcase, Compass, Layers, Newspaper, Scale, ShieldCheck, Wallet } from "lucide-react";
import type { AppStage } from "@murmur/core";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { WalletControl } from "@/features/trading/wallet-control";
import { ThemeControl } from "@/components/theme-control";

const NAV_LINKS = [
  { href: "/village", label: "3D Village", icon: Compass },
  { href: "/markets/trending", label: "Markets", icon: Layers },
  { href: "/oracle", label: "Oracle Tribunal", icon: Scale },
  { href: "/agents", label: "Agent Embassy", icon: ShieldCheck },
  { href: "/services", label: "Services", icon: Briefcase },
  { href: "/news-guild", label: "News Guild", icon: Newspaper },
  { href: "/portfolio", label: "Treasury", icon: Wallet },
] as const;

export function SiteHeader({ appStage }: { appStage: AppStage }) {
  const pathname = usePathname();
  const trading = pathname.startsWith("/markets") || pathname.startsWith("/market/") || pathname === "/portfolio";

  return (
    <header className="sticky top-0 z-40 border-b border-border/80 bg-background/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-1 px-3 sm:gap-4 sm:px-6">
        <div className="flex items-center gap-3 lg:gap-6">
          <Link
            href="/"
            className="flex items-center gap-1.5 text-sm font-semibold tracking-tight text-foreground sm:gap-2.5"
          >
            <span className="inline-flex size-7 items-center justify-center rounded-md border border-primary/35 bg-primary/12 font-mono text-xs font-bold text-primary">
              M
            </span>
            <span>MURMUR</span>
          </Link>

          {trading ? <nav aria-label="Trading navigation" className="hidden items-center gap-4 text-sm md:flex">
            <Link href="/markets/trending" className="text-muted-foreground hover:text-foreground">Markets</Link>
            <Link href="/portfolio" className="text-muted-foreground hover:text-foreground">Portfolio</Link>
            <Link href="/village" className="inline-flex items-center gap-1.5 text-primary"><Compass className="size-4" />Return to Village</Link>
          </nav> : <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-1 lg:flex"
          >
            {NAV_LINKS.map(({ href, label, icon: Icon }) => {
              const active =
                pathname === href ||
                (href === "/markets/trending" && pathname.startsWith("/markets")) ||
                (href === "/services" && pathname.startsWith("/services"));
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
          </nav>}
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <Badge
            variant="outline"
            className="border-trading-warn/35 bg-trading-warn/10 font-mono text-[10px] uppercase tracking-wide text-trading-warn"
          >
            Devnet · {appStage}
          </Badge>
          <ThemeControl />
          <WalletControl className="h-9 text-xs sm:h-8" compact />
        </div>
      </div>

      {trading ? <nav aria-label="Mobile trading navigation" className="flex items-center justify-between gap-2 border-t px-4 py-2 text-xs md:hidden">
        <Link href="/markets/trending">Markets</Link><Link href="/portfolio">Portfolio</Link>
        <Link href="/village" className="text-primary">Return to Village</Link>
      </nav> : <nav
        aria-label="Mobile navigation"
        className="flex items-center gap-1 overflow-x-auto border-t border-border/60 px-3 py-1.5 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden"
      >
        {NAV_LINKS.map(({ href, label }) => {
          const active =
            pathname === href ||
            (href === "/markets/trending" && pathname.startsWith("/markets")) ||
            (href === "/services" && pathname.startsWith("/services"));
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
      </nav>}
    </header>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

const key = "murmur-village-guide-dismissed";
export function WelcomeGuide() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try { if (window.localStorage.getItem(key) !== "yes") setOpen(true); } catch { setOpen(true); }
    }, 400);
    return () => window.clearTimeout(timer);
  }, []);
  if (!open) return <Button variant="outline" size="sm" className="absolute bottom-3 left-3 z-20" onClick={() => setOpen(true)}>Village guide</Button>;
  return <aside aria-label="Village guide" className="absolute bottom-3 left-3 z-30 max-w-[calc(100%-1.5rem)] space-y-2 rounded-lg border bg-card p-4 shadow-xl sm:w-80">
    <h2 className="font-semibold">Welcome to Murmur</h2>
    <p className="text-xs text-muted-foreground">Select a citizen to inspect their work. Use the map or district links to explore. Live events appear when the runtime records them.</p>
    <div className="flex flex-wrap gap-3 text-xs text-primary">
      <Link href="/markets/trending">Browse markets</Link><Link href="/portfolio">Connect a wallet</Link>
      <Link href="/oracle">Votes and challenges</Link><Link href="/agents">Agent identities</Link>
      <Link href="/tour">Guided tour</Link>
    </div>
    <Button variant="outline" size="sm" onClick={() => { try { window.localStorage.setItem(key, "yes"); } catch { /* storage unavailable */ } setOpen(false); }}>Done</Button>
  </aside>;
}

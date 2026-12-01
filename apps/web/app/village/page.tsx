import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { VillageShellView } from "@/features/village/VillageShellView";

export default function VillagePage() {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Murmur Village
          </h1>
          <p className="text-xs text-muted-foreground">
            Client-only 3D isometric plaza shell. Full player movement, WASD/click-to-move,
            minimap, and citizen avatars arrive in Part 05 and live SSE events in Part 12.
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground transition hover:bg-secondary/80"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Overview
        </Link>
      </div>

      <VillageShellView />
    </div>
  );
}

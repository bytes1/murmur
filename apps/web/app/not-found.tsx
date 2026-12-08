import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-2xl flex-col items-start justify-center gap-4 px-6 py-16">
      <span className="rounded border border-trading-warn/40 bg-trading-warn/10 px-2.5 py-1 font-mono text-xs uppercase tracking-wider text-trading-warn">
        404 · Route Not Found
      </span>
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
        This Murmur district or market does not exist
      </h1>
      <p className="text-sm text-zinc-400">
        Return to the village plaza or open a supported prediction market hub.
      </p>
      <div className="flex flex-wrap items-center gap-3 pt-2">
        <Link
          href="/village"
          className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 transition hover:bg-emerald-400"
        >
          Enter 3D Village
        </Link>
        <Link
          href="/markets/trending"
          className="rounded-md border border-zinc-800 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800"
        >
          Explore Markets
        </Link>
      </div>
    </div>
  );
}

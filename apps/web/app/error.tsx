"use client";

import Link from "next/link";

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-2xl flex-col items-start justify-center gap-4 px-6 py-16">
      <span className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 font-mono text-xs uppercase tracking-wider text-rose-300">
        Runtime Error
      </span>
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
        Something went wrong while rendering this view
      </h1>
      <p className="text-sm text-zinc-400">
        {error.message || "An unexpected client or shell rendering error occurred."}
      </p>
      <div className="flex flex-wrap items-center gap-3 pt-2">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 transition hover:bg-emerald-400"
        >
          Retry view
        </button>
        <Link
          href="/"
          className="rounded-md border border-zinc-800 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800"
        >
          Return to overview
        </Link>
      </div>
    </div>
  );
}

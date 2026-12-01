export default function RootLoading() {
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-7xl flex-col items-center justify-center gap-3 px-6 py-16">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-700 border-t-emerald-400" />
      <p className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-400">
        Loading Murmur devnet shell...
      </p>
    </div>
  );
}

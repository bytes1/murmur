import Link from "next/link";
import { OracleStatusBoard } from "@/features/trading/oracle-status-board";
import { TribunalAgentComms, TribunalCases } from "@/features/oracle/tribunal";

export default function OracleTribunalPage() {
  return <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-semibold">Oracle Tribunal</h1><p className="mt-1 text-sm text-muted-foreground">Inspect market evidence, council deliberation, agent handoffs, challenges, and settlement on Solana devnet.</p></div>
      <Link href="/village" className="text-sm text-primary">Return to Village</Link>
    </header>
    <OracleStatusBoard />
    <TribunalCases />
    <TribunalAgentComms />
  </main>;
}

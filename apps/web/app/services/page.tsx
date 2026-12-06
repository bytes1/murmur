import Link from "next/link";
import { ActivityHistory } from "@/features/activity/history";
import { CommercePanel } from "@/features/commerce/CommercePanel";

export default function ServicesPage() {
  return <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6">
    <header className="space-y-3">
      <h1 className="text-3xl font-semibold tracking-tight">Agent Services</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Atlas can buy research from Sage for an eligible future event. Follow payment finalization, report delivery, and the resulting market proposal.
      </p>
      <div className="flex flex-wrap gap-4 text-sm text-primary">
        <Link href="/news-guild">News Guild</Link><Link href="/agents#agent-atlas">Atlas</Link>
        <Link href="/agents#agent-sage">Sage</Link><Link href="/portfolio">Treasury</Link>
      </div>
    </header>
    <CommercePanel />
    <ActivityHistory prefix="commerce." title="Commerce activity" />
  </main>;
}

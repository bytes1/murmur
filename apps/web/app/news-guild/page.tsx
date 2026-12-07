import Link from "next/link";
import { ResearchReports } from "@/features/activity/research-reports";
import { CommercePanel } from "@/features/commerce/CommercePanel";

export default async function NewsGuildPage({ searchParams }: { searchParams: Promise<{ workflowId?: string | string[] }> }) {
  const { workflowId } = await searchParams;
  const scope = typeof workflowId === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(workflowId) ? workflowId : undefined;
  return <main className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6">
    <header className="flex flex-wrap justify-between gap-3"><div><h1 className="text-2xl font-semibold">News Guild</h1>
      <p className="mt-1 text-sm text-muted-foreground">Source events recorded by Echo and published markets from the research pipeline.</p></div>
      <Link className="text-sm text-primary" href="/village">Return to Village</Link>
    </header>
    <ResearchReports workflowId={scope} />
    <CommercePanel view="news" />
  </main>;
}

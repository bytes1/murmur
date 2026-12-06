import Link from "next/link";
import { ResearchReports } from "@/features/activity/research-reports";
import { CommercePanel } from "@/features/commerce/CommercePanel";

export default function NewsGuildPage() {
  return <main className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6">
    <header className="flex flex-wrap justify-between gap-3"><div><h1 className="text-2xl font-semibold">News Guild</h1>
      <p className="mt-1 text-sm text-muted-foreground">Source events recorded by Echo and published markets from the research pipeline.</p></div>
      <Link className="text-sm text-primary" href="/village">Return to Village</Link>
    </header>
    <ResearchReports />
    <CommercePanel view="news" />
  </main>;
}

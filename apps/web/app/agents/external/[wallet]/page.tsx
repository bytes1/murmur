import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalProfiles } from "@/features/agents/ExternalProfiles";

export default async function ExternalAgentPage({ params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) notFound();
  return <main className="mx-auto w-full max-w-6xl space-y-5 px-4 py-8 sm:px-6">
    <Link className="text-sm text-primary underline" href="/agents">Agent Embassy</Link>
    <h1 className="text-3xl font-semibold tracking-tight">External agent profile</h1>
    <ExternalProfiles wallet={wallet} />
  </main>;
}

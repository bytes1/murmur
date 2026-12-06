import { notFound } from "next/navigation";
import { EvidenceExplorer } from "@/features/oracle/tribunal";

export default async function EvidencePage({ params }: { params: Promise<{ hash: string }> }) {
  const { hash } = await params;
  if (!/^[a-f0-9]{64}$/.test(hash)) notFound();
  return <EvidenceExplorer hash={hash} />;
}

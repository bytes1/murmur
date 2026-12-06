import { notFound } from "next/navigation";
import { TribunalCase } from "@/features/oracle/tribunal";

export default async function TribunalCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-zA-Z0-9_-]{1,88}$/.test(id)) notFound();
  return <TribunalCase id={id} />;
}

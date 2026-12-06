import Link from "next/link";
import { notFound } from "next/navigation";
import { CommercePanel } from "@/features/commerce/CommercePanel";

export default async function ServicePurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-f0-9]{64}$/.test(id)) notFound();
  return <main className="mx-auto w-full max-w-6xl space-y-5 px-4 py-8 sm:px-6">
    <Link href="/services" className="text-sm text-primary underline">Agent Services</Link>
    <h1 className="text-3xl font-semibold tracking-tight">Research purchase</h1>
    <CommercePanel paymentId={id} />
  </main>;
}

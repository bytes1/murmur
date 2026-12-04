import { MarketDetail } from "@/features/trading/market-detail";

export default async function MarketDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sell?: string | string[] }>;
}) {
  const [{ id }, { sell }] = await Promise.all([params, searchParams]);
  return <MarketDetail id={id} initialTrade={sell === "YES" || sell === "NO" ? sell : undefined} />;
}

import { notFound } from "next/navigation";
import { MarketBrowser } from "@/features/trading/market-browser";

const categories = new Set(["trending", "sports", "crypto", "politics", "economics", "weather", "science", "tech"]);

export default async function MarketCategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  if (!categories.has(category)) notFound();
  return <MarketBrowser key={category} category={category} />;
}

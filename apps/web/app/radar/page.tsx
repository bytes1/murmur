import { RadarDashboard } from "@/features/radar/dashboard";

export default async function RadarPage({ searchParams }: { searchParams: Promise<{ asset?: string }> }) {
  return <RadarDashboard initial={(await searchParams).asset} />;
}

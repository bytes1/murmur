import { VillageExperience } from "@/features/village/components/VillageExperience";

export default async function VillagePage({ searchParams }: {
  searchParams: Promise<{ view?: string | string[]; hub?: string | string[] }>;
}) {
  const { view, hub } = await searchParams;
  return <VillageExperience initialView={view === "2d" ? "2d" : typeof hub === "string" ? "3d" : undefined}
    initialHub={typeof hub === "string" ? hub : undefined} />;
}

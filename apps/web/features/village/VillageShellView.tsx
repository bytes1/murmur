"use client";

import { VillageExperience } from "./components/VillageExperience";

export function VillageShellView({ compact = false }: { compact?: boolean }) {
  return <VillageExperience compact={compact} />;
}

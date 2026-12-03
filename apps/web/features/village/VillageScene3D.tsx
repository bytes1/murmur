"use client";

import { VillageCanvas } from "./components/VillageCanvas";

export function VillageScene3D({
  onSwitchTo2D = () => {},
  compact = false,
}: {
  compact?: boolean;
  onSwitchTo2D?: () => void;
}) {
  return <VillageCanvas compact={compact} onSwitchTo2D={onSwitchTo2D} />;
}

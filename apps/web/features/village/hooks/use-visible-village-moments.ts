"use client";

import { useVillageStore } from "../stores/use-village-store";

export function useVisibleVillageMoments() {
  const live = useVillageStore((state) => state.liveMoments);
  const replay = useVillageStore((state) => state.replayMoment);
  const reducedMotion = useVillageStore((state) => state.reducedMotion);
  return { moments: replay ? [replay] : live, replaying: Boolean(replay), pulse: !replay && !reducedMotion };
}

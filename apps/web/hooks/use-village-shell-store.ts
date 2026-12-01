import { create } from "zustand";

export type VillageViewMode = "3d" | "2d";

interface VillageShellState {
  selectedHubId: string;
  viewMode: VillageViewMode;
  reducedMotion: boolean;
  setSelectedHubId: (hubId: string) => void;
  setViewMode: (mode: VillageViewMode) => void;
  toggleReducedMotion: () => void;
}

export const useVillageShellStore = create<VillageShellState>((set) => ({
  selectedHubId: "crypto-district",
  viewMode: "3d",
  reducedMotion: false,
  setSelectedHubId: (selectedHubId) => set({ selectedHubId }),
  setViewMode: (viewMode) => set({ viewMode }),
  toggleReducedMotion: () =>
    set((state) => ({ reducedMotion: !state.reducedMotion })),
}));

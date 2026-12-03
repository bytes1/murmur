import { HUB_REGISTRY } from "@/features/village/config/hub-registry";
import type { VillageHubConfig } from "@/features/village/types/village";

export interface WorldHubEntry {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly category: string;
  readonly route: string;
  readonly position: readonly [number, number, number];
  readonly rotationY: number;
  readonly interactionRadius: number;
  readonly accentHex: string;
  readonly enabled: boolean;
  readonly kind: "primary_hub" | "service_panel";
}

function toWorldHubEntry(hub: VillageHubConfig): WorldHubEntry {
  return {
    id: hub.id,
    title: hub.name,
    subtitle: hub.subtitle,
    category: hub.category,
    route: hub.route,
    position: hub.position,
    rotationY: hub.rotationY,
    interactionRadius: hub.interactionRadius,
    accentHex: hub.accentHex,
    enabled: hub.enabled,
    kind: hub.isMarketHub ? "primary_hub" : "service_panel",
  };
}

/**
 * Re-exported registry view derived directly from `HUB_REGISTRY` so all routes,
 * tests, and village components share a single source of truth.
 */
export const WORLD_HUBS: readonly WorldHubEntry[] = Object.freeze(
  HUB_REGISTRY.map(toWorldHubEntry),
);

import { ALL_MURMUR_CITIZENS } from "@murmur/core";
import type { CitizenAccessoryStyle, VillageCitizenConfig } from "../types/village";

interface CitizenVisualPreset {
  readonly primaryHex: string;
  readonly accentHex: string;
  readonly cloakHex: string;
  readonly accessory: CitizenAccessoryStyle;
  readonly homeHubOverride?: string;
  readonly patrolHubIds: readonly string[];
  readonly walkSpeed: number;
  readonly heightScale: number;
}

const CITIZEN_VISUALS: Readonly<Record<string, CitizenVisualPreset>> = Object.freeze({
  atlas: {
    primaryHex: "#10b981",
    accentHex: "#6ee7b7",
    cloakHex: "#0f2c27",
    accessory: "architect-crest",
    patrolHubIds: ["crypto-district", "news-guild", "central-plaza", "town-hall"],
    walkSpeed: 2.35,
    heightScale: 1.08,
  },
  mint: {
    primaryHex: "#eab308",
    accentHex: "#fef08a",
    cloakHex: "#2d240b",
    accessory: "treasury-crown",
    homeHubOverride: "treasury",
    patrolHubIds: ["treasury", "central-plaza", "crypto-district", "agent-embassy"],
    walkSpeed: 2.15,
    heightScale: 1.04,
  },
  bull: {
    primaryHex: "#22c55e",
    accentHex: "#86efac",
    cloakHex: "#132a1d",
    accessory: "bull-horns",
    patrolHubIds: ["crypto-district", "sports-arena", "central-plaza", "treasury"],
    walkSpeed: 2.7,
    heightScale: 1.06,
  },
  bear: {
    primaryHex: "#f97316",
    accentHex: "#fdba74",
    cloakHex: "#2c1910",
    accessory: "bear-ears",
    patrolHubIds: ["observatory", "crypto-district", "central-plaza", "town-hall"],
    walkSpeed: 2.3,
    heightScale: 1.05,
  },
  "oracle-alpha": {
    primaryHex: "#f43f5e",
    accentHex: "#fda4af",
    cloakHex: "#31101a",
    accessory: "oracle-halo",
    patrolHubIds: ["oracle-temple", "central-plaza", "observatory"],
    walkSpeed: 2.05,
    heightScale: 1.06,
  },
  "oracle-beta": {
    primaryHex: "#ec4899",
    accentHex: "#f9a8d4",
    cloakHex: "#2e1023",
    accessory: "oracle-halo",
    patrolHubIds: ["oracle-temple", "sports-arena", "agent-embassy"],
    walkSpeed: 2.0,
    heightScale: 1.04,
  },
  "oracle-gamma": {
    primaryHex: "#e11d48",
    accentHex: "#fecdd3",
    cloakHex: "#2b0d17",
    accessory: "oracle-halo",
    patrolHubIds: ["oracle-temple", "news-guild", "town-hall"],
    walkSpeed: 1.95,
    heightScale: 1.04,
  },
  echo: {
    primaryHex: "#fb923c",
    accentHex: "#ffedd5",
    cloakHex: "#2a1b12",
    accessory: "scout-antenna",
    homeHubOverride: "news-guild",
    patrolHubIds: ["news-guild", "observatory", "sports-arena", "central-plaza"],
    walkSpeed: 2.6,
    heightScale: 0.96,
  },
  sage: {
    primaryHex: "#a78bfa",
    accentHex: "#ddd6fe",
    cloakHex: "#1d1633",
    accessory: "sage-visor",
    homeHubOverride: "news-guild",
    patrolHubIds: ["news-guild", "observatory", "oracle-temple", "central-plaza"],
    walkSpeed: 2.1,
    heightScale: 0.98,
  },
  sentinel: {
    primaryHex: "#f59e0b",
    accentHex: "#fde68a",
    cloakHex: "#271d0c",
    accessory: "sentinel-shield",
    patrolHubIds: ["town-hall", "central-plaza", "treasury", "crypto-district"],
    walkSpeed: 2.2,
    heightScale: 1.05,
  },
  keeper: {
    primaryHex: "#22d3ee",
    accentHex: "#a5f3fc",
    cloakHex: "#0d2630",
    accessory: "keeper-ring",
    patrolHubIds: ["agent-embassy", "central-plaza", "oracle-temple", "treasury"],
    walkSpeed: 2.25,
    heightScale: 1.02,
  },
  vigil: {
    primaryHex: "#38bdf8",
    accentHex: "#bae6fd",
    cloakHex: "#0f2233",
    accessory: "vigil-lens",
    patrolHubIds: ["oracle-temple", "town-hall", "agent-embassy", "central-plaza"],
    walkSpeed: 2.35,
    heightScale: 0.99,
  },
});

const FALLBACK_VISUAL: CitizenVisualPreset = {
  primaryHex: "#94a3b8",
  accentHex: "#e2e8f0",
  cloakHex: "#1e293b",
  accessory: "vigil-lens",
  patrolHubIds: ["central-plaza"],
  walkSpeed: 2.1,
  heightScale: 1.0,
};

/**
 * Canonical visual registry for all 12 Murmur citizens derived directly from
 * `@murmur/core` so execution agents (7) and supporting services (5) stay
 * permanently aligned with backend/on-chain definitions.
 */
export const VILLAGE_CITIZENS: readonly VillageCitizenConfig[] = Object.freeze(
  ALL_MURMUR_CITIZENS.map((citizen) => {
    const visual = CITIZEN_VISUALS[citizen.id] ?? FALLBACK_VISUAL;
    return {
      ...citizen,
      homeHubId: visual.homeHubOverride ?? citizen.homeHubId,
      primaryHex: visual.primaryHex,
      accentHex: visual.accentHex,
      cloakHex: visual.cloakHex,
      accessory: visual.accessory,
      patrolHubIds: visual.patrolHubIds,
      walkSpeed: visual.walkSpeed,
      heightScale: visual.heightScale,
    };
  }),
);

export const VILLAGE_EXECUTION_AGENTS: readonly VillageCitizenConfig[] =
  Object.freeze(VILLAGE_CITIZENS.filter((c) => c.kind === "execution_agent"));

export const VILLAGE_SUPPORTING_SERVICES: readonly VillageCitizenConfig[] =
  Object.freeze(VILLAGE_CITIZENS.filter((c) => c.kind === "supporting_service"));

export function getCitizenConfigById(id: string): VillageCitizenConfig | undefined {
  return VILLAGE_CITIZENS.find((c) => c.id === id);
}

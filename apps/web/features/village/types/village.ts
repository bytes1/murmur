import type {
  AgentCapabilityName,
  CitizenKind,
  PublicAgentTrustSummary,
} from "@murmur/core";

export type Vector3Tuple = readonly [number, number, number];
export type Vector2Tuple = readonly [number, number];

export type HubArchitectureId =
  | "central-plaza"
  | "crypto-district"
  | "sports-arena"
  | "town-hall"
  | "observatory"
  | "oracle-temple"
  | "agent-embassy"
  | "news-guild"
  | "treasury";

export type HubCategory =
  | "plaza"
  | "crypto"
  | "sports"
  | "politics"
  | "weather"
  | "oracle"
  | "agents"
  | "research"
  | "treasury";

export interface VillageHubConfig {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly subtitle: string;
  readonly description: string;
  readonly category: HubCategory;
  readonly route: string;
  readonly architecture: HubArchitectureId;
  readonly position: Vector3Tuple;
  readonly rotationY: number;
  /** Navigable standing point just outside the building's front entrance. */
  readonly entrancePoint: Vector2Tuple;
  /** Radial collision footprint centered on the building's position. */
  readonly collisionRadius: number;
  /** Proximity radius within which the player sees the building interaction prompt. */
  readonly interactionRadius: number;
  readonly accentHex: string;
  readonly secondaryHex: string;
  readonly associatedAgentIds: readonly string[];
  readonly enabled: boolean;
  readonly isMarketHub: boolean;
  readonly integrationNote: string;
}

export type CitizenAccessoryStyle =
  | "architect-crest"
  | "treasury-crown"
  | "bull-horns"
  | "bear-ears"
  | "oracle-halo"
  | "scout-antenna"
  | "sage-visor"
  | "sentinel-shield"
  | "keeper-ring"
  | "vigil-lens";

export interface VillageCitizenConfig {
  readonly id: string;
  readonly name: string;
  readonly kind: CitizenKind;
  readonly roleLabel: string;
  readonly capability: AgentCapabilityName | null;
  readonly capabilityMask: number;
  readonly derivationIndex: number | null;
  readonly homeHubId: string;
  readonly responsibility: string;
  readonly primaryHex: string;
  readonly accentHex: string;
  readonly cloakHex: string;
  readonly accessory: CitizenAccessoryStyle;
  readonly patrolHubIds: readonly string[];
  readonly walkSpeed: number;
  readonly heightScale: number;
}

export interface RuntimeAgentSnapshot {
  readonly id: string;
  readonly name: string;
  readonly kind: CitizenKind;
  readonly roleLabel: string;
  readonly capability: AgentCapabilityName | null;
  readonly capabilityMask: number;
  readonly derivationIndex: number | null;
  readonly solanaPublicKey: string | null;
  readonly concordiumStatus: string;
  readonly agentCardUrl: string | null;
  readonly agentCardSha256: string | null;
  readonly active: boolean;
  readonly trust?: PublicAgentTrustSummary;
}

export interface RuntimeConfigSnapshot {
  readonly runtimeStage: string;
  readonly authorityMode: string;
  readonly autonomousExecutionEnabled: boolean;
  readonly bootIntegrityMode: string;
  readonly murmurProgramId: string | null;
  readonly predictProgramId: string | null;
}

export type RuntimeActivityItem = import("../../activity/activity").Activity;

export type VillageMarketFollow = { title: string; workflowId?: string; marketId?: string; sourceEventId?: string };
export type VillageMarketSnapshot = { id: string; category: string; title: string; tradingEndAtUtc: string;
  observationAtUtc: string; onchainStatus: string; marketRecordPda: string | null; proposal?: { sourceEventId: string | null } };
export type VillageMarketBoardSnapshot = {
  stage: string;
  discoveryEnabled: boolean | null;
  schedules: readonly { category: string; nextSlotAtUtc: string }[];
  runs: readonly { id: string; title: string | null; category: string | null; status: string; reason: string | null;
    agentId: string; slotAtUtc: string | null; updatedAt: string; marketId: string | null; sourceEventId: string | null }[];
};

/**
 * Typed live event contract consumed by AgentController.
 * Part 05 uses ambient patrol when no live SSE command is active;
 * Part 12 plugs runtime SSE events directly into this interface.
 */
export interface VillageCitizenEventCommand {
  readonly id: string;
  readonly agentId: string;
  readonly targetHubId: string;
  readonly activityLabel: string;
  readonly kind: "create" | "fund" | "trade" | "vote" | "research" | "verify" | "audit";
  readonly expiresAtMs: number;
  readonly sequence: string;
  readonly priority: number;
}

export type GraphicsPreset = "low" | "medium" | "high";
export type VillageViewMode = "3d" | "2d";

export interface GraphicsProfile {
  readonly preset: GraphicsPreset;
  readonly label: string;
  readonly description: string;
  readonly dpr: readonly [number, number];
  readonly shadows: boolean;
  readonly shadowMapSize: number;
  readonly foliageDensity: number;
  readonly antialias: boolean;
  readonly showAtmosphericParticles: boolean;
}

export interface PlayerPose {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly cameraYaw: number;
  readonly cameraDistance: number;
}

export interface NavWaypoint {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly hubId?: string;
}

export interface CollisionCircle {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface CitizenRuntimePose {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly moving: boolean;
  readonly currentHubId: string;
  readonly targetHubId: string;
  readonly activityLabel: string;
  readonly isLiveEvent: boolean;
}

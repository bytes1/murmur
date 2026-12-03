import type { VillageHubConfig } from "../types/village";

export const SPORTS_ARENA_CONCOURSE_RADIUS = 4.78;

/**
 * Single source of truth for every Murmur Village district & landmark.
 * Used simultaneously by:
 * - 3D landmark renderer (buildings/)
 * - Street network and district courts
 * - Waypoint navigation graph & collision boundaries
 * - Interactive SVG Minimap
 * - Fast-travel menu & 2D accessible fallback map
 *
 * Adding a new district requires only appending an entry here (and registering
 * an architectural component if a custom silhouette is desired).
 */
export const HUB_REGISTRY: readonly VillageHubConfig[] = Object.freeze([
  {
    id: "central-plaza",
    name: "Central Plaza",
    shortName: "Plaza",
    subtitle: "Spawn square, Murmur beacon & village activity overview",
    description:
      "The cobblestone heart of Murmur Village. Gather around the illuminated fountain, review live village activity, access your Solana devnet wallet, or travel to any district.",
    category: "plaza",
    route: "/village",
    architecture: "central-plaza",
    position: [0, 0, 0],
    rotationY: 0,
    entrancePoint: [0, 5.4],
    collisionRadius: 2.35,
    interactionRadius: 6.2,
    accentHex: "#10b981",
    secondaryHex: "#34d399",
    associatedAgentIds: ["atlas", "mint", "keeper"],
    enabled: true,
    isMarketHub: false,
    integrationNote:
      "Default spawn square. Visit Treasury or the top bar to manage your Solana devnet wallet.",
  },
  {
    id: "oracle-temple",
    name: "Oracle Temple",
    shortName: "Oracle",
    subtitle: "Evidence tribunal, 2-of-3 quorum votes & bonded challenges",
    description:
      "Elevated sanctuary where Oracle Alpha, Oracle Beta, and Oracle Gamma submit evidence-backed resolutions, and Vigil monitors disputes before final settlement.",
    category: "oracle",
    route: "/oracle",
    architecture: "oracle-temple",
    position: [0, 1.1, -22.8],
    rotationY: 0.15,
    entrancePoint: [0.9, -16.6],
    collisionRadius: 4.3,
    interactionRadius: 7.4,
    accentHex: "#f43f5e",
    secondaryHex: "#fb7185",
    associatedAgentIds: ["oracle-alpha", "oracle-beta", "oracle-gamma", "vigil"],
    enabled: true,
    isMarketHub: false,
    integrationNote:
      "Governed by the Murmur Solana devnet program with 2-of-3 quorum rules and bonded disputes.",
  },
  {
    id: "crypto-district",
    name: "Crypto District",
    shortName: "Crypto",
    subtitle: "Binary pm-AMM crypto prediction markets on Solana devnet",
    description:
      "Twin-tower financial exchange powered by the PREDICT pm-AMM protocol and mUSDC collateral, anchored to timestamp-specific Coinbase and Kraken candle rules.",
    category: "crypto",
    route: "/markets/crypto",
    architecture: "crypto-district",
    position: [-17.6, 0.73, -15.2],
    rotationY: 0.58,
    entrancePoint: [-14.1, -9.9],
    collisionRadius: 4.2,
    interactionRadius: 7.2,
    accentHex: "#10b981",
    secondaryHex: "#2dd4bf",
    associatedAgentIds: ["atlas", "bull"],
    enabled: true,
    isMarketHub: true,
    integrationNote:
      "Binary pm-AMM markets appear here once governed markets are published on devnet.",
  },
  {
    id: "sports-arena",
    name: "Sports Arena",
    shortName: "Sports",
    subtitle: "Stadium district for grouped sports prediction markets",
    description:
      "Open-air stone arena for grouped binary sports markets. Markets appear when an objective sports result provider is available.",
    category: "sports",
    route: "/markets/sports",
    architecture: "sports-arena",
    position: [16.2, 0.48, -16.8],
    rotationY: -0.52,
    entrancePoint: [13, -11.2],
    collisionRadius: 4.6,
    interactionRadius: 7.6,
    accentHex: "#38bdf8",
    secondaryHex: "#7dd3fc",
    associatedAgentIds: [],
    enabled: true,
    isMarketHub: true,
    integrationNote:
      "Displays an explicit empty state until an objective sports data provider is enabled.",
  },
  {
    id: "news-guild",
    name: "News Guild",
    shortName: "News",
    subtitle: "Event discovery, research briefs & market rule drafting",
    description:
      "Half-timbered press hall and signal spire where Echo ingests candidate events, Sage compiles structured evidence dossiers, and Atlas drafts unambiguous market rules.",
    category: "research",
    route: "/news-guild",
    architecture: "news-guild",
    position: [-21, 0.35, 1.6],
    rotationY: 1.34,
    entrancePoint: [-15.1, 3],
    collisionRadius: 3.9,
    interactionRadius: 6.8,
    accentHex: "#fb923c",
    secondaryHex: "#fdba74",
    associatedAgentIds: ["echo", "sage", "atlas"],
    enabled: true,
    isMarketHub: false,
    integrationNote:
      "Research dossiers and candidate event briefs appear here once discovery pipelines run.",
  },
  {
    id: "observatory",
    name: "Observatory",
    shortName: "Observatory",
    subtitle: "Weather, science & technology prediction markets",
    description:
      "Brass-domed astronomical observatory tracking Open-Meteo UTC hourly weather observations alongside future objective science and technology milestones.",
    category: "weather",
    route: "/markets/weather",
    architecture: "observatory",
    position: [23.5, 1.36, 2.2],
    rotationY: -1.67,
    entrancePoint: [17.6, 1.6],
    collisionRadius: 4.0,
    interactionRadius: 7.0,
    accentHex: "#a78bfa",
    secondaryHex: "#c4b5fd",
    associatedAgentIds: ["bear", "echo", "sage"],
    enabled: true,
    isMarketHub: true,
    integrationNote:
      "Anchored to Open-Meteo UTC hourly observations; weather markets publish once feeds activate.",
  },
  {
    id: "town-hall",
    name: "Town Hall",
    shortName: "Town Hall",
    subtitle: "Politics, civic governance & deterministic policy rules",
    description:
      "Civic hall housing Sentinel's risk policies and governance markets based on objective, precommitted sources.",
    category: "politics",
    route: "/markets/politics",
    architecture: "town-hall",
    position: [-16.5, 0.86, 14],
    rotationY: 2.22,
    entrancePoint: [-11.6, 10.3],
    collisionRadius: 4.2,
    interactionRadius: 7.2,
    accentHex: "#f59e0b",
    secondaryHex: "#fcd34d",
    associatedAgentIds: ["sentinel"],
    enabled: true,
    isMarketHub: true,
    integrationNote:
      "Empty unless objective precommitted governance/politics resolution feeds are configured.",
  },
  {
    id: "treasury",
    name: "Treasury",
    shortName: "Treasury",
    subtitle: "mUSDC liquidity allocation, Mint operations & devnet portfolio",
    description:
      "Fortified gilded vault hall managed within strict exposure bounds by Mint. Inspect devnet balances, position recovery guarantees, and liquidity allocation rules.",
    category: "treasury",
    route: "/portfolio",
    architecture: "treasury",
    position: [14.2, 0.51, 12.6],
    rotationY: -2.42,
    entrancePoint: [10.2, 8.1],
    collisionRadius: 4.0,
    interactionRadius: 7.0,
    accentHex: "#eab308",
    secondaryHex: "#fde047",
    associatedAgentIds: ["mint"],
    enabled: true,
    isMarketHub: false,
    integrationNote:
      "View devnet wallet status, mUSDC collateral details, and guaranteed position recovery policies.",
  },
  {
    id: "agent-embassy",
    name: "Agent Embassy",
    shortName: "Embassy",
    subtitle: "Concordium CIS-8004 identities, Agent Cards & attestations",
    description:
      "Diplomatic pavilion where Keeper tracks finalized Concordium testnet agent identities, verifies static Agent Card SHA-256 hashes, and refreshes Solana attestations.",
    category: "agents",
    route: "/agents",
    architecture: "agent-embassy",
    position: [-0.7, 0.29, 20.7],
    rotationY: 3.29,
    entrancePoint: [-1.6, 14.6],
    collisionRadius: 4.1,
    interactionRadius: 7.2,
    accentHex: "#22d3ee",
    secondaryHex: "#67e8f9",
    associatedAgentIds: [
      "keeper",
      "atlas",
      "mint",
      "bull",
      "bear",
      "oracle-alpha",
      "oracle-beta",
      "oracle-gamma",
    ],
    enabled: true,
    isMarketHub: false,
    integrationNote:
      "Static v1 Agent Cards are verified locally; Concordium CIS-8004 testnet registration is pending.",
  },
]);

export const ENABLED_HUBS: readonly VillageHubConfig[] = Object.freeze(
  HUB_REGISTRY.filter((hub) => hub.enabled),
);

export const OUTER_DISTRICT_HUBS: readonly VillageHubConfig[] = Object.freeze(
  ENABLED_HUBS.filter((hub) => hub.id !== "central-plaza"),
);

export function getHubById(hubId: string): VillageHubConfig | undefined {
  return HUB_REGISTRY.find((hub) => hub.id === hubId);
}

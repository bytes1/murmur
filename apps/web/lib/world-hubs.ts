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

export const WORLD_HUBS: readonly WorldHubEntry[] = Object.freeze([
  {
    id: "crypto-district",
    title: "Crypto District",
    subtitle: "Binary AMM crypto markets (PREDICT pm-AMM)",
    category: "crypto",
    route: "/markets/crypto",
    position: [-5.2, 0, -2.8],
    rotationY: 0.35,
    interactionRadius: 2.6,
    accentHex: "#10b981",
    enabled: true,
    kind: "primary_hub",
  },
  {
    id: "sports-arena",
    title: "Sports Arena",
    subtitle: "Grouped sports markets (awaits verified provider)",
    category: "sports",
    route: "/markets/sports",
    position: [5.4, 0, -2.6],
    rotationY: -0.4,
    interactionRadius: 2.6,
    accentHex: "#38bdf8",
    enabled: true,
    kind: "primary_hub",
  },
  {
    id: "town-hall",
    title: "Town Hall",
    subtitle: "Politics & civic outcomes (objective rules only)",
    category: "politics",
    route: "/markets/politics",
    position: [-5.6, 0, 3.8],
    rotationY: 0.8,
    interactionRadius: 2.6,
    accentHex: "#f59e0b",
    enabled: true,
    kind: "primary_hub",
  },
  {
    id: "observatory",
    title: "Observatory",
    subtitle: "Weather, science & tech observations",
    category: "weather",
    route: "/markets/weather",
    position: [5.6, 0, 3.8],
    rotationY: -0.8,
    interactionRadius: 2.6,
    accentHex: "#a78bfa",
    enabled: true,
    kind: "primary_hub",
  },
  {
    id: "oracle-temple",
    title: "Oracle Temple",
    subtitle: "Evidence tribunal, bonded challenges & settlement",
    category: "oracle",
    route: "/oracle",
    position: [0, 0, -6.2],
    rotationY: 0,
    interactionRadius: 3.0,
    accentHex: "#f43f5e",
    enabled: true,
    kind: "primary_hub",
  },
  {
    id: "agent-embassy",
    title: "Agent Embassy",
    subtitle: "Concordium CIS-8004 identities & Solana attestations",
    category: "agents",
    route: "/agents",
    position: [0, 0, 6.2],
    rotationY: Math.PI,
    interactionRadius: 2.8,
    accentHex: "#22d3ee",
    enabled: true,
    kind: "primary_hub",
  },
]);

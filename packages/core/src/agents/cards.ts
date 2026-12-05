import { z } from "zod";
import { sha256Hex } from "../crypto/canonical";
import rawBundledCardsManifest from "./cards-manifest.json";
import type { MurmurCitizenDefinition } from "./registry";

export const AGENT_CARD_VERSION = "v1" as const;

export const AgentCardV1Schema = z.object({
  schemaVersion: z.literal("murmur.agent-card.v1"),
  cardVersion: z.literal(AGENT_CARD_VERSION),
  agentId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  url: z.string().url(),
  version: z.string().min(1),
  type: z.literal("https://eips.ethereum.org/EIPS/eip-8004#registration-v1").optional(),
  image: z.string().url().optional(),
  services: z.array(z.object({ name: z.string(), endpoint: z.string().url(), version: z.string() })).optional(),
  supportedInterfaces: z.array(z.object({ url: z.string().url(), protocolBinding: z.string(), protocolVersion: z.string() })).optional(),
  defaultInputModes: z.array(z.string()).optional(),
  defaultOutputModes: z.array(z.string()).optional(),
  x402Support: z.literal(false).optional(),
  active: z.literal(true).optional(),
  registrations: z.array(z.object({ agentId: z.number().safe().int().nonnegative(), agentRegistry: z.string() })).optional(),
  provider: z.object({
    organization: z.string().min(1),
    url: z.string().url(),
  }),
  capabilities: z.object({
    streaming: z.boolean(),
    pushNotifications: z.boolean(),
    murmurCapability: z.enum(["CREATE", "FUND", "TRADE", "VOTE"]),
    capabilityMask: z.number().int().positive(),
  }),
  skills: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        description: z.string().min(1),
        tags: z.array(z.string()),
      }),
    )
    .min(1),
  solana: z.object({
    network: z.literal("devnet"),
    genesisHash: z.literal("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"),
    publicKey: z.string().min(32).max(64),
    derivationVersion: z.number().int().positive(),
    derivationIndex: z.number().int().min(0).max(6),
    derivationPath: z.string().min(1),
  }),
  concordium: z.object({
    network: z.literal("testnet"),
    cis8004Registry: z.literal("<12802,0>"),
    cis8Registry: z.literal("<12801,0>"),
    externalReference: z.object({
      kind: z.literal("Cis8"),
      namespace: z.literal("solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1w"),
      keyType: z.literal("ed25519"),
      proofScheme: z.literal("solana-ed25519"),
      identifier: z.string().min(32).max(64),
    }),
  }),
  trustDisclosures: z.array(z.string().min(1)).min(1),
});

export type AgentCardV1 = z.infer<typeof AgentCardV1Schema>;

export const AgentCardManifestEntrySchema = z.object({
  agentId: z.string().min(1),
  cardVersion: z.literal(AGENT_CARD_VERSION),
  relativePublicPath: z.string().min(1),
  publicUrl: z.string().url(),
  solanaPublicKey: z.string().min(32).max(64),
  derivationVersion: z.number().int().positive(),
  derivationIndex: z.number().int().min(0).max(6),
  capabilityMask: z.number().int().positive(),
  sha256Hex: z.string().regex(/^[0-9a-f]{64}$/),
  byteLength: z.number().int().positive(),
});

export type AgentCardManifestEntry = z.infer<typeof AgentCardManifestEntrySchema>;

export const AgentCardsManifestSchema = z.object({
  manifestVersion: z.literal(1),
  cardVersion: z.literal(AGENT_CARD_VERSION),
  derivationVersion: z.number().int().positive(),
  appOrigin: z.string().url(),
  entries: z.array(AgentCardManifestEntrySchema),
});

export type AgentCardsManifest = z.infer<typeof AgentCardsManifestSchema>;

export function buildAgentCardPublicPath(agentId: string): string {
  return `/agents/${agentId}/${AGENT_CARD_VERSION}/agent-card.json`;
}

export function buildAgentCardUrl(appOrigin: string, agentId: string): string {
  const normalizedOrigin = appOrigin.replace(/\/+$/, "");
  return `${normalizedOrigin}${buildAgentCardPublicPath(agentId)}`;
}

/**
 * Builds an exact, deterministic A2A-compatible Murmur v1 Agent Card object
 * with zero private keys, zero seeds, and explicit operator/custody trust disclosures.
 */
export function buildAgentCardV1(params: {
  agent: MurmurCitizenDefinition;
  solanaPublicKey: string;
  derivationVersion: number;
  appOrigin: string;
}): AgentCardV1 {
  const { agent, solanaPublicKey, derivationVersion, appOrigin } = params;
  if (
    agent.kind !== "execution_agent" ||
    agent.capability === null ||
    agent.derivationIndex === null
  ) {
    throw new Error(
      `Agent "${agent.id}" is not an execution agent eligible for a signing Agent Card.`,
    );
  }

  const normalizedOrigin = appOrigin.replace(/\/+$/, "");
  const cardUrl = buildAgentCardUrl(normalizedOrigin, agent.id);
  const derivationPath = `m/44'/501'/${agent.derivationIndex}'/0'`;
  const deploymentFields = normalizedOrigin.startsWith("https://") ? {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    image: `${normalizedOrigin}/globe.svg`,
    services: [{ name: "Murmur Embassy", endpoint: `${normalizedOrigin}/agents#${agent.id}`, version: "1.0.0" }],
    supportedInterfaces: [], defaultInputModes: [], defaultOutputModes: ["application/json"],
    x402Support: false, active: true, registrations: [],
  } : {};

  return AgentCardV1Schema.parse({
    schemaVersion: "murmur.agent-card.v1",
    cardVersion: AGENT_CARD_VERSION,
    agentId: agent.id,
    name: `Murmur ${agent.name}`,
    description: `${agent.roleLabel}: ${agent.responsibility}`,
    url: cardUrl,
    version: "1.0.0",
    ...deploymentFields,
    provider: {
      organization: "Murmur Protocol (Devnet / Testnet)",
      url: normalizedOrigin,
    },
    capabilities: {
      streaming: false,
      pushNotifications: false,
      murmurCapability: agent.capability,
      capabilityMask: agent.capabilityMask,
    },
    skills: [
      {
        id: `murmur-${agent.capability.toLowerCase()}`,
        name: agent.roleLabel,
        description: agent.responsibility,
        tags: [
          "murmur",
          "solana-devnet",
          "concordium-testnet",
          agent.capability.toLowerCase(),
        ],
      },
    ],
    solana: {
      network: "devnet",
      genesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
      publicKey: solanaPublicKey,
      derivationVersion,
      derivationIndex: agent.derivationIndex,
      derivationPath,
    },
    concordium: {
      network: "testnet",
      cis8004Registry: "<12802,0>",
      cis8Registry: "<12801,0>",
      externalReference: {
        kind: "Cis8",
        namespace: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1w",
        keyType: "ed25519",
        proofScheme: "solana-ed25519",
        identifier: solanaPublicKey,
      },
    },
    trustDisclosures: [
      "Operates strictly on Solana devnet and Concordium testnet with no real funds.",
      "All seven Murmur execution agent wallets derive from one operator-controlled devnet master seed; this represents role/context separation rather than independent decentralized custody.",
      "Concordium CIS-8004/CIS-8 identity registration anchors accountability to a verified owner and does not certify model accuracy or investment returns.",
    ],
  });
}

/**
 * Deterministic LF-terminated pretty JSON bytes so local disk bytes, Vercel HTTPS bytes,
 * and SHA-256 hashes match identically across Windows and Linux.
 */
export function serializeAgentCardV1(card: AgentCardV1): string {
  const validated = AgentCardV1Schema.parse(card);
  return `${JSON.stringify(validated, null, 2)}\n`;
}

export async function hashAgentCardBytes(
  serialized: string | Uint8Array,
): Promise<string> {
  return sha256Hex(serialized);
}

export const BUNDLED_AGENT_CARDS_MANIFEST: AgentCardsManifest =
  AgentCardsManifestSchema.parse(rawBundledCardsManifest);

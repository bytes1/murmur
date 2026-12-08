import type { Prisma, PrismaClient } from "./generated/prisma/client";
import { withNeonRetry } from "./neon";

const FORBIDDEN_PAYLOAD_KEYS = [
  "privatekey",
  "secret",
  "seed",
  "mnemonic",
  "apikey",
  "api_key",
  "password",
  "authorization",
  "token",
];

const PUBLIC_EVENT_FIELDS = new Set([
  "status", "reason", "reasonCode", "category", "providerId", "sourceEventId", "sourceIdentifier", "proposalId", "workflowId", "decisionId", "marketId", "title",
  "outcome", "expectedOutcome", "finalOutcome", "upstreamOutcome", "onchainStatus", "publicSummary", "summary", "anomalyCount", "challengeRecommended",
  "evidenceHash", "reviewEvidenceHash", "rulesHash", "direction", "actorClass", "yesPriceBps", "slot", "occurredAtUtc", "stage",
  "challengeDeadline", "appealDeadline", "wallet", "beneficiary", "amountMicro", "liquidityMicro", "collateralMicro", "bondDisposition", "reviewMode",
  "instructionIndex", "innerInstructionIndex",
  "serviceRequestId", "serviceId", "buyerAgentId", "serviceProviderId", "concordiumTxHash", "asset", "amountAtomic", "decimals", "reportHash",
  "externalWallet", "submissionId",
  "handoffFromAgentId", "handoffToAgentId", "model",
]);

function publicReadPayload(input: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(input).filter(([key, value]) => PUBLIC_EVENT_FIELDS.has(key) && (
    typeof value === "boolean" || typeof value === "number" && Number.isFinite(value) ||
    typeof value === "string" && value.length <= 240 && !/https?:\/\/|[\r\n]|(?:secret|apikey|password|bearer)\s*[:=]/i.test(value)
  )));
}

export interface PublicActivityEventDTO {
  readonly sequence: string;
  readonly eventId: string;
  readonly type: string;
  readonly agentId: string | null;
  readonly marketId: string | null;
  readonly txSignature: string | null;
  readonly stage: string;
  readonly payload: Record<string, unknown>;
  readonly createdAtUtc: string;
}

export function sanitizePublicEventPayload(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const lower = key.toLowerCase();
    if (FORBIDDEN_PAYLOAD_KEYS.some((bad) => lower.includes(bad))) {
      continue;
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      sanitized[key] = sanitizePublicEventPayload(
        value as Record<string, unknown>,
      );
    } else if (typeof value === "bigint") {
      sanitized[key] = value.toString(10);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

function toPublicDTO(row: {
  sequence: bigint;
  eventId: string;
  type: string;
  agentId: string | null;
  marketId: string | null;
  txSignature: string | null;
  stage: string;
  payloadJson: Prisma.JsonValue;
  createdAt: Date;
}): PublicActivityEventDTO {
  const payloadObj =
    row.payloadJson &&
    typeof row.payloadJson === "object" &&
    !Array.isArray(row.payloadJson)
      ? (row.payloadJson as Record<string, unknown>)
      : {};

  return {
    sequence: row.sequence.toString(10),
    eventId: row.eventId,
    type: row.type,
    agentId: row.agentId,
    marketId: row.marketId,
    txSignature: row.txSignature,
    stage: row.stage,
    payload: publicReadPayload(payloadObj),
    createdAtUtc: row.createdAt.toISOString(),
  };
}

export async function appendPublicActivityEvent(
  prisma: PrismaClient,
  input: {
    type: string;
    agentId?: string | null;
    marketId?: string | null;
    txSignature?: string | null;
    stage?: "qa" | "public";
    payload: Record<string, unknown>;
  },
): Promise<PublicActivityEventDTO> {
  const cleanPayload = sanitizePublicEventPayload(input.payload);
  const created = await withNeonRetry(() =>
    prisma.activityEvent.create({
      data: {
        type: input.type,
        agentId: input.agentId ?? null,
        marketId: input.marketId ?? null,
        txSignature: input.txSignature ?? null,
        stage: input.stage ?? "qa",
        payloadJson: cleanPayload as Prisma.InputJsonValue,
      },
    }),
  );
  return toPublicDTO(created);
}

export async function readPublicActivityEventsAfter(
  prisma: PrismaClient,
  afterSequence: bigint,
  limit = 100,
  stage?: "qa" | "public",
): Promise<PublicActivityEventDTO[]> {
  const boundedLimit = Math.max(1, Math.min(250, limit));
  const rows = await withNeonRetry(() =>
    prisma.activityEvent.findMany({
      where: {
        ...(stage ? { stage } : {}),
        sequence: {
          gt: afterSequence,
        },
      },
      orderBy: { sequence: "asc" },
      take: boundedLimit,
    }),
  );
  return rows.map(toPublicDTO);
}

export async function readRecentPublicActivityEvents(
  prisma: PrismaClient,
  limit = 50,
  stage?: "qa" | "public",
  scope?: { marketId?: string; agentId?: string; workflowId?: string },
): Promise<PublicActivityEventDTO[]> {
  const boundedLimit = Math.max(1, Math.min(200, limit));
  const { workflowId, ...directScope } = scope ?? {};
  const rows = await withNeonRetry(() =>
    prisma.activityEvent.findMany({
      where: { ...(stage ? { stage } : {}), ...directScope,
        ...(workflowId ? { payloadJson: { path: ["workflowId"], equals: workflowId } } : {}) },
      orderBy: { sequence: "desc" },
      take: boundedLimit,
    }),
  );
  return rows.map(toPublicDTO);
}

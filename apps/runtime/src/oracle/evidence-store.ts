import { isIP } from "node:net";
import type { MurmurDatabase, Prisma } from "@murmur/database";
import {
  assertPublicEvidenceSafe,
  hashChallengeEvidenceDocument,
  hashOracleEvidenceDocument,
  hashReviewEvidenceDocument,
  verifyCanonicalEvidenceHash,
  type ChallengeEvidenceDocumentV1,
  type OracleEvidenceDocumentV1,
  type ReviewEvidenceDocumentV1,
} from "@murmur/oracle";

export type EvidenceDocumentKind =
  | "ORACLE_EVIDENCE"
  | "CHALLENGE_EVIDENCE"
  | "REVIEW_EVIDENCE";

export interface StoredEvidenceEnvelope {
  readonly kind: EvidenceDocumentKind;
  readonly schemaVersion: string;
  readonly canonicalText: string;
  readonly evidenceHash: string;
  readonly rawResponseHash: string | null;
  readonly agentId: string | null;
  readonly wallet: string | null;
  readonly document:
    | OracleEvidenceDocumentV1
    | ChallengeEvidenceDocumentV1
    | ReviewEvidenceDocumentV1;
  readonly sanitizedSnapshot?: Readonly<Record<string, unknown>> | null;
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^127\./,
  /^10\./,
  /^0\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^::1$/,
  /^fc/i,
  /^fd/i,
  /^fe80/i,
];

/**
 * SSRF-hardened validator for user-submitted public challenge reference URLs.
 * Never fetches arbitrary unvalidated URLs; accepts only clean HTTPS public URLs.
 */
export function validatePublicEvidenceUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length < 12 || trimmed.length > 400) {
    throw new Error("INVALID_EVIDENCE_URL_LENGTH");
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("INVALID_EVIDENCE_URL");
  }
  if (url.protocol !== "https:") {
    throw new Error("EVIDENCE_URL_MUST_BE_HTTPS");
  }
  if (url.username || url.password) {
    throw new Error("EVIDENCE_URL_CREDENTIALS_FORBIDDEN");
  }
  const host = url.hostname.toLowerCase();
  if (!host || !host.includes(".") || isIP(host) !== 0) {
    throw new Error("EVIDENCE_URL_HOST_NOT_ALLOWED");
  }
  if (PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(host))) {
    throw new Error("EVIDENCE_URL_PRIVATE_HOST_FORBIDDEN");
  }
  assertPublicEvidenceSafe(url.href);
  return url.href;
}

function parseEnvelope(raw: unknown): StoredEvidenceEnvelope | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.kind !== "string" ||
    typeof obj.canonicalText !== "string" ||
    typeof obj.evidenceHash !== "string" ||
    !obj.document ||
    typeof obj.document !== "object"
  ) {
    return null;
  }
  return obj as unknown as StoredEvidenceEnvelope;
}

async function persistImmutableEvidence(params: {
  readonly db: MurmurDatabase;
  readonly marketId: string;
  readonly providerId: string;
  readonly sourceUrl: string;
  readonly observedAtUtc: Date;
  readonly normalizedDecimalValue: string | null;
  readonly confidenceDecimal: string | null;
  readonly envelope: StoredEvidenceEnvelope;
}) {
  const { db, envelope } = params;
  assertPublicEvidenceSafe(envelope.canonicalText);
  const check = await verifyCanonicalEvidenceHash(
    envelope.canonicalText,
    envelope.evidenceHash,
  );
  if (!check.verified) {
    throw new Error("EVIDENCE_HASH_SELF_CHECK_FAILED");
  }

  const existing = await db.prisma.evidence.findFirst({
    where: {
      marketId: params.marketId,
      rawBytesSha256: envelope.evidenceHash,
    },
  });
  if (existing) {
    const stored = parseEnvelope(existing.rawPayloadJson);
    if (!stored) {
      throw new Error("EXISTING_EVIDENCE_RECORD_CORRUPTED");
    }
    const recheck = await verifyCanonicalEvidenceHash(
      stored.canonicalText,
      envelope.evidenceHash,
    );
    if (!recheck.verified) {
      throw new Error("PERSISTED_EVIDENCE_HASH_MISMATCH");
    }
    return {
      id: existing.id,
      evidenceHash: existing.rawBytesSha256,
      canonicalText: stored.canonicalText,
      created: false,
    };
  }

  const created = await db.prisma.evidence.create({
    data: {
      marketId: params.marketId,
      providerId: params.providerId,
      sourceUrl: params.sourceUrl,
      observedAtUtc: params.observedAtUtc,
      rawBytesSha256: envelope.evidenceHash,
      rawPayloadJson: envelope as unknown as Prisma.InputJsonValue,
      normalizedDecimalValue: params.normalizedDecimalValue,
      confidenceDecimal: params.confidenceDecimal,
    },
  });

  // Immediately verify persisted representation reproduces the exact same hash
  const reloaded = parseEnvelope(created.rawPayloadJson);
  const verified = reloaded
    ? await verifyCanonicalEvidenceHash(reloaded.canonicalText, created.rawBytesSha256)
    : { verified: false, computedSha256: "" };
  if (!verified.verified) {
    throw new Error("PERSISTED_EVIDENCE_HASH_VERIFICATION_FAILED");
  }

  return {
    id: created.id,
    evidenceHash: created.rawBytesSha256,
    canonicalText: envelope.canonicalText,
    created: true,
  };
}

export async function persistOracleEvidence(params: {
  readonly db: MurmurDatabase;
  readonly document: OracleEvidenceDocumentV1;
  readonly sanitizedSnapshot?: Readonly<Record<string, unknown>> | null;
}) {
  const hashed = await hashOracleEvidenceDocument(params.document);
  const envelope: StoredEvidenceEnvelope = {
    kind: "ORACLE_EVIDENCE",
    schemaVersion: params.document.schemaVersion,
    canonicalText: hashed.canonical,
    evidenceHash: hashed.sha256,
    rawResponseHash: params.document.rawResponseHash,
    agentId: params.document.oracleAgentId,
    wallet: null,
    document: params.document,
    sanitizedSnapshot: params.sanitizedSnapshot ?? null,
  };
  return persistImmutableEvidence({
    db: params.db,
    marketId: params.document.marketId,
    providerId: params.document.providerId,
    sourceUrl: params.document.sourceReference,
    observedAtUtc: new Date(
      (params.document.actualObservationTimestamp ??
        params.document.requiredObservationTimestamp) * 1000,
    ),
    normalizedDecimalValue: params.document.observationValue,
    confidenceDecimal: params.document.confidence,
    envelope,
  });
}

export async function persistChallengeEvidence(params: {
  readonly db: MurmurDatabase;
  readonly document: ChallengeEvidenceDocumentV1;
}) {
  const cleanRefs = params.document.sourceReferences.map(validatePublicEvidenceUrl);
  const cleanDoc: ChallengeEvidenceDocumentV1 = {
    ...params.document,
    sourceReferences: cleanRefs,
  };
  const hashed = await hashChallengeEvidenceDocument(cleanDoc);
  const envelope: StoredEvidenceEnvelope = {
    kind: "CHALLENGE_EVIDENCE",
    schemaVersion: cleanDoc.schemaVersion,
    canonicalText: hashed.canonical,
    evidenceHash: hashed.sha256,
    rawResponseHash: null,
    agentId: null,
    wallet: cleanDoc.challengerWallet,
    document: cleanDoc,
  };
  return persistImmutableEvidence({
    db: params.db,
    marketId: cleanDoc.marketId,
    providerId: "challenger-submission",
    sourceUrl: cleanRefs[0] ?? "urn:murmur:challenge-evidence",
    observedAtUtc: new Date(cleanDoc.createdAtTimestamp * 1000),
    normalizedDecimalValue: cleanDoc.supportingObservationValue,
    confidenceDecimal: null,
    envelope,
  });
}

export async function persistReviewEvidence(params: {
  readonly db: MurmurDatabase;
  readonly document: ReviewEvidenceDocumentV1;
}) {
  const hashed = await hashReviewEvidenceDocument(params.document);
  const envelope: StoredEvidenceEnvelope = {
    kind: "REVIEW_EVIDENCE",
    schemaVersion: params.document.schemaVersion,
    canonicalText: hashed.canonical,
    evidenceHash: hashed.sha256,
    rawResponseHash: null,
    agentId: null,
    wallet: params.document.reviewerWallet,
    document: params.document,
  };
  return persistImmutableEvidence({
    db: params.db,
    marketId: params.document.marketId,
    providerId: "appeal-reviewer",
    sourceUrl: "urn:murmur:appeal-review",
    observedAtUtc: new Date(params.document.createdAtTimestamp * 1000),
    normalizedDecimalValue: null,
    confidenceDecimal: null,
    envelope,
  });
}

export async function getPublicEvidenceByHash(
  db: MurmurDatabase,
  hashHex: string,
  stage?: "qa" | "public",
) {
  if (!/^[a-f0-9]{64}$/.test(hashHex)) return null;
  const row = await db.prisma.evidence.findFirst({
    where: { rawBytesSha256: hashHex, ...(stage ? { market: { stage, isSmokeTest: false, publishedAt: { not: null } } } : {}) },
    orderBy: { createdAt: "asc" },
  });
  if (!row) return null;
  const envelope = parseEnvelope(row.rawPayloadJson);
  if (!envelope) {
    return {
      id: row.id,
      marketId: row.marketId,
      kind: "RAW_PROVIDER_EVIDENCE" as const,
      evidenceHash: row.rawBytesSha256,
      verified: false,
      providerId: row.providerId,
      sourceUrl: row.sourceUrl,
      observedAtUtc: row.observedAtUtc.toISOString(),
      normalizedDecimalValue: row.normalizedDecimalValue,
      confidenceDecimal: row.confidenceDecimal,
      canonicalText: null,
      document: null,
      createdAt: row.createdAt.toISOString(),
    };
  }
  const check = await verifyCanonicalEvidenceHash(
    envelope.canonicalText,
    row.rawBytesSha256,
  );
  return {
    id: row.id,
    marketId: row.marketId,
    kind: envelope.kind,
    schemaVersion: envelope.schemaVersion,
    evidenceHash: row.rawBytesSha256,
    verified: check.verified,
    computedSha256: check.computedSha256,
    providerId: row.providerId,
    sourceUrl: row.sourceUrl,
    observedAtUtc: row.observedAtUtc.toISOString(),
    normalizedDecimalValue: row.normalizedDecimalValue,
    confidenceDecimal: row.confidenceDecimal,
    agentId: envelope.agentId,
    wallet: envelope.wallet,
    rawResponseHash: envelope.rawResponseHash,
    canonicalText: envelope.canonicalText,
    document: envelope.document,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listMarketEvidence(
  db: MurmurDatabase,
  marketId: string,
  limit = 50,
) {
  const rows = await db.prisma.evidence.findMany({
    where: { marketId },
    orderBy: { createdAt: "asc" },
    take: Math.max(1, Math.min(100, limit)),
  });
  return Promise.all(
    rows.map(async (row) => {
      const envelope = parseEnvelope(row.rawPayloadJson);
      const verified = envelope
        ? (
            await verifyCanonicalEvidenceHash(
              envelope.canonicalText,
              row.rawBytesSha256,
            )
          ).verified
        : false;
      return {
        id: row.id,
        marketId: row.marketId,
        kind: envelope?.kind ?? "RAW_PROVIDER_EVIDENCE",
        evidenceHash: row.rawBytesSha256,
        verified,
        providerId: row.providerId,
        sourceUrl: row.sourceUrl,
        observedAtUtc: row.observedAtUtc.toISOString(),
        normalizedDecimalValue: row.normalizedDecimalValue,
        confidenceDecimal: row.confidenceDecimal,
        agentId: envelope?.agentId ?? null,
        wallet: envelope?.wallet ?? null,
        document: envelope?.document ?? null,
        createdAt: row.createdAt.toISOString(),
      };
    }),
  );
}

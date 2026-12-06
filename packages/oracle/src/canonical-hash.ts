import {
  hashCanonicalJson,
  sha256Hex,
  type CanonicalJsonValue,
} from "@murmur/core";
import type {
  ChallengeEvidenceConsensusFields,
  ChallengeEvidenceDocumentV1,
  OracleEvidenceConsensusFields,
  OracleEvidenceDocumentV1,
  ReviewEvidenceConsensusFields,
  ReviewEvidenceDocumentV1,
} from "./types";

const FORBIDDEN_SECRET_PATTERNS = [
  /authorization\s*:/i,
  /bearer\s+[a-z0-9._-]{12,}/i,
  /api[_-]?key\s*=/i,
  /private[_-]?key/i,
  /agent_master_seed/i,
] as const;

export function assertPublicEvidenceSafe(text: string): void {
  for (const pattern of FORBIDDEN_SECRET_PATTERNS) {
    if (pattern.test(text)) {
      throw new Error("EVIDENCE_CONTAINS_FORBIDDEN_CREDENTIAL_PATTERN");
    }
  }
}

export function extractOracleConsensusPayload(
  doc: OracleEvidenceDocumentV1,
): OracleEvidenceConsensusFields {
  return {
    schemaVersion: doc.schemaVersion,
    evidenceId: doc.evidenceId,
    marketId: doc.marketId,
    oracleAgentId: doc.oracleAgentId,
    rulesHash: doc.rulesHash,
    providerId: doc.providerId,
    sourceIdentifier: doc.sourceIdentifier,
    sourceReference: doc.sourceReference,
    requiredObservationTimestamp: doc.requiredObservationTimestamp,
    actualObservationTimestamp: doc.actualObservationTimestamp,
    retrievedAtTimestamp: doc.retrievedAtTimestamp,
    observationValue: doc.observationValue,
    units: doc.units,
    exponent: doc.exponent,
    confidence: doc.confidence,
    rawResponseHash: doc.rawResponseHash,
    evaluationOutcome: doc.evaluationOutcome,
    reasonCode: doc.reasonCode,
    evaluatorVersion: doc.evaluatorVersion,
  };
}

export function extractChallengeConsensusPayload(
  doc: ChallengeEvidenceDocumentV1,
): ChallengeEvidenceConsensusFields {
  return {
    schemaVersion: doc.schemaVersion,
    marketId: doc.marketId,
    challengedProposedOutcome: doc.challengedProposedOutcome,
    rulesHash: doc.rulesHash,
    challengerWallet: doc.challengerWallet,
    explanation: doc.explanation,
    sourceReferences: [...doc.sourceReferences],
    supportingObservationValue: doc.supportingObservationValue,
    createdAtTimestamp: doc.createdAtTimestamp,
  };
}

export function extractReviewConsensusPayload(
  doc: ReviewEvidenceDocumentV1,
): ReviewEvidenceConsensusFields {
  return {
    schemaVersion: doc.schemaVersion,
    marketId: doc.marketId,
    reviewerWallet: doc.reviewerWallet,
    rulesHash: doc.rulesHash,
    reviewMode: doc.reviewMode,
    decision: doc.decision,
    outcome: doc.outcome,
    rationale: doc.rationale,
    evidenceIds: [...doc.evidenceIds],
    createdAtTimestamp: doc.createdAtTimestamp,
  };
}

export async function hashOracleEvidenceDocument(
  doc: OracleEvidenceDocumentV1,
): Promise<{ canonical: string; sha256: string }> {
  const payload = extractOracleConsensusPayload(doc);
  const hashed = await hashCanonicalJson({
    domain: "murmur.oracle-evidence.v1",
    ...payload,
  } as unknown as CanonicalJsonValue);
  assertPublicEvidenceSafe(hashed.canonical);
  return hashed;
}

export async function hashChallengeEvidenceDocument(
  doc: ChallengeEvidenceDocumentV1,
): Promise<{ canonical: string; sha256: string }> {
  const payload = extractChallengeConsensusPayload(doc);
  const hashed = await hashCanonicalJson({
    domain: "murmur.challenge-evidence.v1",
    ...payload,
  } as unknown as CanonicalJsonValue);
  assertPublicEvidenceSafe(hashed.canonical);
  return hashed;
}

export async function hashReviewEvidenceDocument(
  doc: ReviewEvidenceDocumentV1,
): Promise<{ canonical: string; sha256: string }> {
  const payload = extractReviewConsensusPayload(doc);
  const hashed = await hashCanonicalJson({
    domain: "murmur.review-evidence.v1",
    ...payload,
  } as unknown as CanonicalJsonValue);
  assertPublicEvidenceSafe(hashed.canonical);
  return hashed;
}

export async function verifyCanonicalEvidenceHash(
  canonicalText: string,
  expectedSha256Hex: string,
): Promise<{ verified: boolean; computedSha256: string }> {
  const computedSha256 = await sha256Hex(canonicalText);
  return {
    verified:
      /^[a-f0-9]{64}$/.test(expectedSha256Hex) &&
      computedSha256 === expectedSha256Hex,
    computedSha256,
  };
}

export async function verifyCommittedRulesHash(
  rulesJson: unknown,
  expectedRulesHashHex: string,
): Promise<{ verified: boolean; canonical: string; computedSha256: string }> {
  const { canonical, sha256 } = await hashCanonicalJson(
    rulesJson as CanonicalJsonValue,
  );
  return {
    verified:
      /^[a-f0-9]{64}$/.test(expectedRulesHashHex) &&
      sha256 === expectedRulesHashHex,
    canonical,
    computedSha256: sha256,
  };
}

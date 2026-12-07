CREATE TABLE "ExternalAgentProfile" (
    "id" TEXT PRIMARY KEY,
    "stage" TEXT NOT NULL CHECK ("stage" = 'qa'),
    "wallet" TEXT NOT NULL,
    "registryTokenId" TEXT NOT NULL,
    "tokenAddress" TEXT NOT NULL,
    "concordiumOwner" TEXT NOT NULL,
    "cardUri" TEXT NOT NULL,
    "cardSha256" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cardVersion" TEXT NOT NULL,
    "publicServices" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "registeredAt" TIMESTAMPTZ(6) NOT NULL,
    "firstVerifiedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checkedAt" TIMESTAMPTZ(6) NOT NULL,
    "registryBlock" TEXT NOT NULL
);
CREATE UNIQUE INDEX "ExternalAgentProfile_stage_wallet_key" ON "ExternalAgentProfile"("stage", "wallet");
CREATE UNIQUE INDEX "ExternalAgentProfile_stage_registryTokenId_key" ON "ExternalAgentProfile"("stage", "registryTokenId");
CREATE INDEX "ExternalAgentProfile_stage_checkedAt_id_idx" ON "ExternalAgentProfile"("stage", "checkedAt", "id");

CREATE TABLE "ExternalAgentSubmission" (
    "id" TEXT PRIMARY KEY,
    "stage" TEXT NOT NULL CHECK ("stage" = 'qa'),
    "controllerId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "kind" TEXT NOT NULL CHECK ("kind" IN ('proposal', 'evidence')),
    "status" TEXT NOT NULL CHECK ("status" IN ('VALIDATED_PENDING_REVIEW', 'UNVERIFIED_SUBMISSION')),
    "canonicalKey" TEXT NOT NULL,
    "sourceEventId" TEXT,
    "marketId" TEXT,
    "document" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExternalAgentSubmission_controllerId_fkey" FOREIGN KEY ("controllerId") REFERENCES "ExternalAgentProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ExternalAgentSubmission_controllerId_kind_requestId_key" ON "ExternalAgentSubmission"("controllerId", "kind", "requestId");
CREATE UNIQUE INDEX "ExternalAgentSubmission_stage_kind_canonicalKey_key" ON "ExternalAgentSubmission"("stage", "kind", "canonicalKey");
CREATE INDEX "ExternalAgentSubmission_stage_createdAt_id_idx" ON "ExternalAgentSubmission"("stage", "createdAt", "id");
CREATE INDEX "ExternalAgentSubmission_marketId_createdAt_idx" ON "ExternalAgentSubmission"("marketId", "createdAt");

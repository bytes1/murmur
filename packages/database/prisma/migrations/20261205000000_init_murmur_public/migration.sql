-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Agent" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "roleLabel" TEXT NOT NULL,
    "capability" TEXT,
    "capabilityMask" INTEGER NOT NULL DEFAULT 0,
    "derivationIndex" INTEGER,
    "derivationVersion" INTEGER,
    "solanaPublicKey" TEXT,
    "cardVersion" TEXT,
    "cardUrl" TEXT,
    "cardSha256" TEXT,
    "concordiumStatus" TEXT NOT NULL DEFAULT 'UNREGISTERED',
    "concordiumRegistry" TEXT,
    "concordiumTokenId" TEXT,
    "concordiumVerifiedAt" TIMESTAMPTZ(6),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "dailySpendCapMicro" TEXT NOT NULL DEFAULT '50000000',
    "maxTradeMicro" TEXT NOT NULL DEFAULT '5000000',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Agent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentTask" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "jobName" TEXT NOT NULL,
    "jobId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "payloadJson" JSONB NOT NULL,
    "resultJson" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "scheduledFor" TIMESTAMPTZ(6),
    "startedAt" TIMESTAMPTZ(6),
    "completedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "AgentTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentDecision" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "marketId" TEXT,
    "decisionType" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "estimatedProbBps" INTEGER,
    "policyApproved" BOOLEAN NOT NULL,
    "policyReason" TEXT,
    "txSignature" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourceEvent" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "externalEventId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "sourceIdentifier" TEXT NOT NULL,
    "observationAtUtc" TIMESTAMPTZ(6) NOT NULL,
    "tradingEndAtUtc" TIMESTAMPTZ(6) NOT NULL,
    "rawPayloadJson" JSONB NOT NULL,
    "rawPayloadSha256" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourceEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketProposal" (
    "id" TEXT NOT NULL,
    "canonicalKey" TEXT NOT NULL,
    "sourceEventId" TEXT,
    "proposerAgentId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "upstreamShortName" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "tradingEndAtUtc" TIMESTAMPTZ(6) NOT NULL,
    "observationAtUtc" TIMESTAMPTZ(6) NOT NULL,
    "resolutionRulesJson" JSONB NOT NULL,
    "canonicalRulesText" TEXT NOT NULL,
    "rulesHash" TEXT NOT NULL,
    "initialProbabilityBps" INTEGER NOT NULL,
    "liquidityMicro" TEXT NOT NULL,
    "preferredMechanism" TEXT NOT NULL,
    "selectedMechanism" TEXT NOT NULL DEFAULT 'AMM',
    "mechanismRationale" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "MarketProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Market" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "upstreamMarketId" TEXT NOT NULL,
    "chainAddress" TEXT NOT NULL,
    "marketRecordPda" TEXT,
    "marketSeedHex" TEXT NOT NULL,
    "authorityMode" TEXT NOT NULL,
    "authorityAddress" TEXT NOT NULL,
    "authorityBump" INTEGER,
    "collateralMint" TEXT NOT NULL,
    "yesMint" TEXT NOT NULL,
    "noMint" TEXT NOT NULL,
    "vaultAddress" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "upstreamShortName" TEXT NOT NULL,
    "rulesHash" TEXT NOT NULL,
    "tradingEndAtUtc" TIMESTAMPTZ(6) NOT NULL,
    "observationAtUtc" TIMESTAMPTZ(6) NOT NULL,
    "stage" TEXT NOT NULL DEFAULT 'qa',
    "isSmokeTest" BOOLEAN NOT NULL DEFAULT false,
    "onchainStatus" TEXT NOT NULL DEFAULT 'OPEN',
    "winningSide" INTEGER NOT NULL DEFAULT 0,
    "liquidityMicro" TEXT NOT NULL DEFAULT '0',
    "publishedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Market_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trade" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "instructionIndex" INTEGER NOT NULL,
    "slot" BIGINT NOT NULL,
    "traderWallet" TEXT NOT NULL,
    "actorClass" TEXT NOT NULL,
    "agentId" TEXT,
    "direction" TEXT NOT NULL,
    "amountInMicro" TEXT NOT NULL,
    "amountOutMicro" TEXT NOT NULL,
    "feeMicro" TEXT NOT NULL,
    "executedAtUtc" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Trade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceSnapshot" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "slot" BIGINT NOT NULL,
    "yesPriceBps" INTEGER NOT NULL,
    "noPriceBps" INTEGER NOT NULL,
    "liquidityMicro" TEXT NOT NULL,
    "capturedAtUtc" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "PriceSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Evidence" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "observedAtUtc" TIMESTAMPTZ(6) NOT NULL,
    "rawBytesSha256" TEXT NOT NULL,
    "rawPayloadJson" JSONB NOT NULL,
    "normalizedDecimalValue" TEXT,
    "confidenceDecimal" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Resolution" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "proposedOutcome" TEXT,
    "proposedAtUtc" TIMESTAMPTZ(6),
    "finalOutcome" TEXT,
    "challengeDeadlineUtc" TIMESTAMPTZ(6),
    "initialVoteDeadlineUtc" TIMESTAMPTZ(6),
    "appealDeadlineUtc" TIMESTAMPTZ(6),
    "finalizeTxSignature" TEXT,
    "settleTxSignature" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Resolution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OracleVote" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "voterAgentId" TEXT NOT NULL,
    "voterWallet" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "evidenceHash" TEXT NOT NULL,
    "rulesHash" TEXT NOT NULL,
    "txSignature" TEXT,
    "submittedAtUtc" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OracleVote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Challenge" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "challengerWallet" TEXT NOT NULL,
    "bondAmountMicro" TEXT NOT NULL,
    "evidenceHash" TEXT NOT NULL,
    "evidenceUri" TEXT,
    "challengeTxSignature" TEXT,
    "appealDeadlineUtc" TIMESTAMPTZ(6) NOT NULL,
    "reviewOutcome" TEXT,
    "reviewEvidenceHash" TEXT,
    "reviewedAtUtc" TIMESTAMPTZ(6),
    "reviewTxSignature" TEXT,
    "bondClaimed" BOOLEAN NOT NULL DEFAULT false,
    "bondClaimTxSignature" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Challenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrustVerification" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "concordiumNetwork" TEXT NOT NULL,
    "registryContract" TEXT NOT NULL,
    "tokenId" TEXT,
    "solanaWallet" TEXT NOT NULL,
    "cardSha256" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL,
    "attestationRevision" INTEGER,
    "attestationExpiresAtUtc" TIMESTAMPTZ(6),
    "attestationTxSignature" TEXT,
    "checkedAtUtc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "errorReason" TEXT,

    CONSTRAINT "TrustVerification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityEvent" (
    "sequence" BIGSERIAL NOT NULL,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "agentId" TEXT,
    "marketId" TEXT,
    "txSignature" TEXT,
    "stage" TEXT NOT NULL DEFAULT 'qa',
    "payloadJson" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityEvent_pkey" PRIMARY KEY ("sequence")
);

-- CreateTable
CREATE TABLE "TreasuryAllocation" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "marketId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "asset" TEXT NOT NULL,
    "amountMicro" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RESERVED',
    "txSignature" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "TreasuryAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransactionIntent" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "actorAgentId" TEXT,
    "actorWallet" TEXT NOT NULL,
    "actionType" TEXT NOT NULL,
    "marketId" TEXT,
    "signature" TEXT,
    "lastValidBlockHeight" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'PREPARED',
    "errorMessage" TEXT,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "TransactionIntent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentMemory" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentMemory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Agent_derivationIndex_key" ON "Agent"("derivationIndex");

-- CreateIndex
CREATE UNIQUE INDEX "Agent_solanaPublicKey_key" ON "Agent"("solanaPublicKey");

-- CreateIndex
CREATE UNIQUE INDEX "AgentTask_jobId_key" ON "AgentTask"("jobId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentTask_idempotencyKey_key" ON "AgentTask"("idempotencyKey");

-- CreateIndex
CREATE INDEX "AgentTask_agentId_status_idx" ON "AgentTask"("agentId", "status");

-- CreateIndex
CREATE INDEX "AgentTask_jobName_createdAt_idx" ON "AgentTask"("jobName", "createdAt");

-- CreateIndex
CREATE INDEX "AgentDecision_agentId_createdAt_idx" ON "AgentDecision"("agentId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentDecision_marketId_createdAt_idx" ON "AgentDecision"("marketId", "createdAt");

-- CreateIndex
CREATE INDEX "SourceEvent_category_observationAtUtc_idx" ON "SourceEvent"("category", "observationAtUtc");

-- CreateIndex
CREATE UNIQUE INDEX "SourceEvent_providerId_externalEventId_key" ON "SourceEvent"("providerId", "externalEventId");

-- CreateIndex
CREATE UNIQUE INDEX "MarketProposal_canonicalKey_key" ON "MarketProposal"("canonicalKey");

-- CreateIndex
CREATE INDEX "MarketProposal_status_createdAt_idx" ON "MarketProposal"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Market_proposalId_key" ON "Market"("proposalId");

-- CreateIndex
CREATE UNIQUE INDEX "Market_upstreamMarketId_key" ON "Market"("upstreamMarketId");

-- CreateIndex
CREATE UNIQUE INDEX "Market_chainAddress_key" ON "Market"("chainAddress");

-- CreateIndex
CREATE UNIQUE INDEX "Market_marketRecordPda_key" ON "Market"("marketRecordPda");

-- CreateIndex
CREATE UNIQUE INDEX "Market_marketSeedHex_key" ON "Market"("marketSeedHex");

-- CreateIndex
CREATE INDEX "Market_category_stage_onchainStatus_idx" ON "Market"("category", "stage", "onchainStatus");

-- CreateIndex
CREATE INDEX "Market_tradingEndAtUtc_idx" ON "Market"("tradingEndAtUtc");

-- CreateIndex
CREATE INDEX "Trade_marketId_executedAtUtc_idx" ON "Trade"("marketId", "executedAtUtc");

-- CreateIndex
CREATE INDEX "Trade_traderWallet_executedAtUtc_idx" ON "Trade"("traderWallet", "executedAtUtc");

-- CreateIndex
CREATE UNIQUE INDEX "Trade_signature_instructionIndex_key" ON "Trade"("signature", "instructionIndex");

-- CreateIndex
CREATE INDEX "PriceSnapshot_marketId_capturedAtUtc_idx" ON "PriceSnapshot"("marketId", "capturedAtUtc");

-- CreateIndex
CREATE INDEX "Evidence_marketId_observedAtUtc_idx" ON "Evidence"("marketId", "observedAtUtc");

-- CreateIndex
CREATE UNIQUE INDEX "Resolution_marketId_key" ON "Resolution"("marketId");

-- CreateIndex
CREATE INDEX "OracleVote_marketId_submittedAtUtc_idx" ON "OracleVote"("marketId", "submittedAtUtc");

-- CreateIndex
CREATE UNIQUE INDEX "OracleVote_marketId_voterAgentId_key" ON "OracleVote"("marketId", "voterAgentId");

-- CreateIndex
CREATE UNIQUE INDEX "Challenge_marketId_key" ON "Challenge"("marketId");

-- CreateIndex
CREATE INDEX "TrustVerification_agentId_checkedAtUtc_idx" ON "TrustVerification"("agentId", "checkedAtUtc");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityEvent_eventId_key" ON "ActivityEvent"("eventId");

-- CreateIndex
CREATE INDEX "ActivityEvent_createdAt_idx" ON "ActivityEvent"("createdAt");

-- CreateIndex
CREATE INDEX "ActivityEvent_type_sequence_idx" ON "ActivityEvent"("type", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "TreasuryAllocation_idempotencyKey_key" ON "TreasuryAllocation"("idempotencyKey");

-- CreateIndex
CREATE INDEX "TreasuryAllocation_agentId_status_idx" ON "TreasuryAllocation"("agentId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "TransactionIntent_idempotencyKey_key" ON "TransactionIntent"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "TransactionIntent_signature_key" ON "TransactionIntent"("signature");

-- CreateIndex
CREATE INDEX "TransactionIntent_status_createdAt_idx" ON "TransactionIntent"("status", "createdAt");

-- CreateIndex
CREATE INDEX "TransactionIntent_actorWallet_createdAt_idx" ON "TransactionIntent"("actorWallet", "createdAt");

-- CreateIndex
CREATE INDEX "AgentMemory_agentId_createdAt_idx" ON "AgentMemory"("agentId", "createdAt");

-- AddForeignKey
ALTER TABLE "AgentTask" ADD CONSTRAINT "AgentTask_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentDecision" ADD CONSTRAINT "AgentDecision_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketProposal" ADD CONSTRAINT "MarketProposal_sourceEventId_fkey" FOREIGN KEY ("sourceEventId") REFERENCES "SourceEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketProposal" ADD CONSTRAINT "MarketProposal_proposerAgentId_fkey" FOREIGN KEY ("proposerAgentId") REFERENCES "Agent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Market" ADD CONSTRAINT "Market_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "MarketProposal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trade" ADD CONSTRAINT "Trade_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "Market"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceSnapshot" ADD CONSTRAINT "PriceSnapshot_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "Market"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "Market"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Resolution" ADD CONSTRAINT "Resolution_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "Market"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OracleVote" ADD CONSTRAINT "OracleVote_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "Market"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OracleVote" ADD CONSTRAINT "OracleVote_voterAgentId_fkey" FOREIGN KEY ("voterAgentId") REFERENCES "Agent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Challenge" ADD CONSTRAINT "Challenge_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "Market"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrustVerification" ADD CONSTRAINT "TrustVerification_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreasuryAllocation" ADD CONSTRAINT "TreasuryAllocation_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentMemory" ADD CONSTRAINT "AgentMemory_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

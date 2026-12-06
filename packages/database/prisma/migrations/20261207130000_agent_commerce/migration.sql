CREATE TABLE "CommerceRequest" (
    "id" TEXT PRIMARY KEY,
    "sourceEventId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "serviceVersion" TEXT NOT NULL,
    "buyerAgentId" TEXT NOT NULL,
    "providerAgentId" TEXT NOT NULL,
    "stage" TEXT NOT NULL CHECK ("stage" = 'qa'),
    "requestHash" TEXT NOT NULL,
    "eventHash" TEXT NOT NULL,
    "network" TEXT NOT NULL CHECK ("network" = 'ccd:4221332d34e1694168c2a0c0b3fd0f27'),
    "scheme" TEXT NOT NULL CHECK ("scheme" = 'exact'),
    "asset" TEXT NOT NULL,
    "decimals" INTEGER NOT NULL CHECK ("decimals" BETWEEN 0 AND 18),
    "amountAtomic" BIGINT NOT NULL CHECK ("amountAtomic" > 0),
    "payerAccount" TEXT NOT NULL,
    "recipientAccount" TEXT NOT NULL,
    "sponsorAccount" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "fundingAuthorizedUntil" TIMESTAMPTZ(6),
    "quoteExpiresAt" TIMESTAMPTZ(6),
    "reservedAt" TIMESTAMPTZ(6),
    "signedPayment" JSONB,
    "signedPaymentHash" TEXT,
    "transactionHash" TEXT,
    "transactionExpiresAt" TIMESTAMPTZ(6),
    "senderNonce" TEXT,
    "finalizedAt" TIMESTAMPTZ(6),
    "sponsorFeeAtomic" BIGINT,
    "reportJson" JSONB,
    "reportHash" TEXT,
    "deliveredAt" TIMESTAMPTZ(6),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(6),
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "CommerceRequest_distinct_accounts" CHECK (
        "payerAccount" <> "recipientAccount" AND "payerAccount" <> "sponsorAccount" AND "recipientAccount" <> "sponsorAccount"
    ),
    CONSTRAINT "CommerceRequest_sourceEventId_fkey" FOREIGN KEY ("sourceEventId") REFERENCES "SourceEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CommerceRequest_event_purchase_key"
    ON "CommerceRequest"("buyerAgentId", "serviceId", "serviceVersion", "sourceEventId");
CREATE UNIQUE INDEX "CommerceRequest_signedPaymentHash_key" ON "CommerceRequest"("signedPaymentHash");
CREATE UNIQUE INDEX "CommerceRequest_transactionHash_key" ON "CommerceRequest"("transactionHash");
CREATE UNIQUE INDEX "CommerceRequest_reportHash_key" ON "CommerceRequest"("reportHash");
CREATE INDEX "CommerceRequest_payerAccount_network_asset_reservedAt_idx" ON "CommerceRequest"("payerAccount", "network", "asset", "reservedAt");
CREATE INDEX "CommerceRequest_status_nextAttemptAt_idx" ON "CommerceRequest"("status", "nextAttemptAt");
CREATE INDEX "CommerceRequest_stage_createdAt_id_idx" ON "CommerceRequest"("stage", "createdAt", "id");

CREATE TABLE "CommerceRequestNonce" (
    "hash" TEXT PRIMARY KEY,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL
);
CREATE INDEX "CommerceRequestNonce_expiresAt_idx" ON "CommerceRequestNonce"("expiresAt");

ALTER TABLE "MarketProposal" ADD COLUMN "paidResearchRequestId" TEXT;
CREATE UNIQUE INDEX "MarketProposal_paidResearchRequestId_key" ON "MarketProposal"("paidResearchRequestId");
ALTER TABLE "MarketProposal" ADD CONSTRAINT "MarketProposal_paidResearchRequestId_fkey"
    FOREIGN KEY ("paidResearchRequestId") REFERENCES "CommerceRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

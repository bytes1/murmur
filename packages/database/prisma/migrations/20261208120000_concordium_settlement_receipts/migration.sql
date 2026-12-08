CREATE TABLE "ConcordiumSettlementReceipt" (
    "marketId" TEXT NOT NULL,
    "contractIndex" TEXT NOT NULL,
    "moduleRef" TEXT NOT NULL,
    "bundleJson" JSONB NOT NULL,
    "bundleHash" TEXT NOT NULL,
    "txHash" TEXT,
    "expiresAt" TIMESTAMPTZ(6),
    "finalizedAt" TIMESTAMPTZ(6),
    "nextAttemptAt" TIMESTAMPTZ(6),
    CONSTRAINT "ConcordiumSettlementReceipt_pkey" PRIMARY KEY ("marketId")
);

CREATE UNIQUE INDEX "ConcordiumSettlementReceipt_txHash_key" ON "ConcordiumSettlementReceipt"("txHash");
ALTER TABLE "ConcordiumSettlementReceipt" ADD CONSTRAINT "ConcordiumSettlementReceipt_marketId_fkey"
    FOREIGN KEY ("marketId") REFERENCES "Market"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Trade"
  ADD COLUMN "innerInstructionIndex" INTEGER NOT NULL DEFAULT -1,
  ADD COLUMN "confirmation" TEXT NOT NULL DEFAULT 'UNVERIFIED';
DROP INDEX "Trade_signature_instructionIndex_key";
CREATE UNIQUE INDEX "Trade_signature_instructionIndex_innerInstructionIndex_key"
  ON "Trade"("signature", "instructionIndex", "innerInstructionIndex");
CREATE INDEX "Trade_marketId_confirmation_slot_idx" ON "Trade"("marketId", "confirmation", "slot");
ALTER TABLE "PriceSnapshot" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'OBSERVED_AMM';

CREATE TABLE "MarketIndexCheckpoint" (
  "marketId" TEXT PRIMARY KEY,
  "headSignature" TEXT,
  "scanHead" TEXT,
  "scanBefore" TEXT,
  "lastSlot" BIGINT,
  "status" TEXT NOT NULL DEFAULT 'BACKFILL',
  "checkedAtUtc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "IndexedMarketEvent" (
  "marketId" TEXT NOT NULL,
  "signature" TEXT NOT NULL,
  "instructionIndex" INTEGER NOT NULL,
  "innerInstructionIndex" INTEGER NOT NULL DEFAULT -1,
  "slot" BIGINT NOT NULL,
  "executedAtUtc" TIMESTAMPTZ(6),
  "kind" TEXT NOT NULL,
  "wallet" TEXT,
  "payloadJson" JSONB NOT NULL,
  PRIMARY KEY ("marketId", "signature", "instructionIndex", "innerInstructionIndex")
);
CREATE INDEX "IndexedMarketEvent_marketId_kind_slot_idx" ON "IndexedMarketEvent"("marketId", "kind", "slot");

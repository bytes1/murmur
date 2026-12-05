ALTER TABLE "Agent"
ADD COLUMN "concordiumTokenAddress" TEXT,
ADD COLUMN "concordiumRegTxHash" TEXT,
ADD COLUMN "cis8BindingTxHash" TEXT,
ADD COLUMN "revokedAtUtc" TIMESTAMPTZ(6),
ADD COLUMN "revocationReason" TEXT,
ADD COLUMN "revocationSource" TEXT;

ALTER TABLE "TrustVerification"
ADD COLUMN "detailsJson" JSONB;

CREATE TABLE "AgentVerificationChallenge" (
    "nonce" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "solanaNetwork" TEXT NOT NULL DEFAULT 'devnet',
    "deploymentId" TEXT NOT NULL,
    "canonicalMessage" TEXT NOT NULL,
    "issuedAt" TIMESTAMPTZ(6) NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "consumedAt" TIMESTAMPTZ(6),

    CONSTRAINT "AgentVerificationChallenge_pkey" PRIMARY KEY ("nonce")
);

CREATE INDEX "AgentVerificationChallenge_expiresAt_idx" ON "AgentVerificationChallenge"("expiresAt");
CREATE INDEX "AgentVerificationChallenge_wallet_issuedAt_idx" ON "AgentVerificationChallenge"("wallet", "issuedAt");
CREATE INDEX "AgentVerificationChallenge_wallet_expiresAt_idx" ON "AgentVerificationChallenge"("wallet", "expiresAt");

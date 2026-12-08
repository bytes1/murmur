import { createHash, randomBytes } from "node:crypto";
import { CONCORDIUM_TESTNET_CONFIG, TrustFault, verifyEd25519MessageSignature } from "@murmur/concordium";
import type { MurmurDatabase } from "@murmur/database";
import { z } from "zod";
import { trustDeployment } from "../agents/attestations";
import { decodeSignatureBytes, parseWalletPublicKey } from "../agents/challenges";

export const hash = (body: string | Uint8Array) => createHash("sha256").update(body).digest("hex");
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,88}$/);
const operations = {
  "external.proof.v1": /^\/api\/v1\/auth\/verify$/,
  "external.profile.v1": /^\/api\/v1\/agents\/verify$/,
  "external.proposal.v1": /^\/api\/v1\/proposals$/,
  "external.evidence.v1": /^\/api\/v1\/markets\/[A-Za-z0-9_-]{1,88}\/evidence$/,
  "village.conversation.v1": /^\/api\/v1\/village\/conversations$/,
} as const;
export type ExternalOperation = keyof typeof operations;
export const challengeBody = z.object({
  wallet: z.string().min(32).max(44),
  operation: z.enum(["external.proof.v1", "external.profile.v1", "external.proposal.v1", "external.evidence.v1", "village.conversation.v1"]),
  path: z.string().max(128),
  requestId: z.string().uuid(),
  bodySha256: digest,
}).strict();

type Binding = z.infer<typeof challengeBody>;
export const signedHeaders = ["Murmur-Wallet", "Murmur-Nonce", "Murmur-Signature", "Murmur-Request-Id"] as const;

function canonical(binding: Binding, domain: string, nonce: string, issuedAt: Date, expiresAt: Date) {
  // Fixed array order defines the bytes independently of object property serialization.
  return JSON.stringify(["murmur:external-request:v1", domain, trustDeployment, "solana:devnet",
    CONCORDIUM_TESTNET_CONFIG.caip2, binding.wallet, binding.operation, "POST", binding.path, binding.requestId,
    binding.bodySha256, nonce, issuedAt.toISOString(), expiresAt.toISOString()]);
}

export function createExternalAuthentication(db: MurmurDatabase["prisma"], origin: string, clock = () => new Date()) {
  const address = new URL(origin);
  if (address.username || address.password || address.pathname !== "/" || address.search || address.hash ||
      (address.protocol !== "https:" && !(address.protocol === "http:" && ["localhost", "127.0.0.1"].includes(address.hostname)))) {
    throw new TrustFault("EXTERNAL_API_ORIGIN_INVALID");
  }
  const domain = address.origin;
  const store = db.agentVerificationChallenge;
  return {
    async issue(binding: Binding) {
      const wallet = parseWalletPublicKey(binding.wallet).toBase58();
      if (!operations[binding.operation].test(binding.path)) throw new TrustFault("EXTERNAL_PATH_OPERATION_MISMATCH");
      const nonce = randomBytes(32).toString("hex");
      const issuedAt = clock();
      const expiresAt = new Date(issuedAt.getTime() + 120_000);
      const message = canonical({ ...binding, wallet }, domain, nonce, issuedAt, expiresAt);
      await db.$transaction(async (tx) => {
        const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtextextended(${"external:challenge:" + wallet}, 0)) AS locked
        `;
        if (!lock?.locked) throw new TrustFault("EXTERNAL_CHALLENGE_RATE_LIMIT");
        const recent = await tx.agentVerificationChallenge.count({ where: {
          wallet, domain, issuedAt: { gt: new Date(issuedAt.getTime() - 60_000) },
        } });
        if (recent >= 6) throw new TrustFault("EXTERNAL_CHALLENGE_RATE_LIMIT");
        await tx.agentVerificationChallenge.create({ data: { nonce, wallet, operation: binding.operation,
          domain, solanaNetwork: "devnet", deploymentId: trustDeployment, canonicalMessage: message, issuedAt, expiresAt } });
      });
      return { nonce, canonicalMessage: message, issuedAt: issuedAt.toISOString(), expiresAt: expiresAt.toISOString(),
        deployment: domain, solanaNetwork: "devnet", concordiumNetwork: CONCORDIUM_TESTNET_CONFIG.caip2 };
    },
    async consume(input: Binding & { nonce: string; signature: string }) {
      if (!digest.safeParse(input.nonce).success || !operations[input.operation].test(input.path)) {
        throw new TrustFault("EXTERNAL_REQUEST_PROOF_INVALID");
      }
      const publicKey = parseWalletPublicKey(input.wallet);
      const now = clock();
      const row = await store.findUnique({ where: { nonce: input.nonce } });
      if (!row || row.wallet !== input.wallet || row.domain !== domain || row.deploymentId !== trustDeployment ||
          row.solanaNetwork !== "devnet" || row.operation !== input.operation) throw new TrustFault("EXTERNAL_REQUEST_PROOF_INVALID");
      if (row.consumedAt) throw new TrustFault("EXTERNAL_REQUEST_REPLAYED");
      if (row.expiresAt <= now) throw new TrustFault("EXTERNAL_REQUEST_EXPIRED");
      const bytes = canonical(input, domain, row.nonce, row.issuedAt, row.expiresAt);
      if (bytes !== row.canonicalMessage || !verifyEd25519MessageSignature({ publicKeyBytes: publicKey.toBytes(),
        messageBytes: new TextEncoder().encode(bytes), signatureBytes: decodeSignatureBytes(input.signature) })) {
        throw new TrustFault("EXTERNAL_REQUEST_SIGNATURE_MISMATCH");
      }
      const result = await store.updateMany({ where: { nonce: row.nonce, domain, operation: row.operation,
        wallet: row.wallet, canonicalMessage: bytes, consumedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now } });
      if (!result.count) throw new TrustFault("EXTERNAL_REQUEST_REPLAYED");
      return { wallet: row.wallet, requestId: input.requestId, bodySha256: input.bodySha256 };
    },
  };
}

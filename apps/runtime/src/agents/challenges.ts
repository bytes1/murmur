import { randomBytes } from "node:crypto";
import { TrustFault, verifyEd25519MessageSignature } from "@murmur/concordium";
import type { MurmurDatabase } from "@murmur/database";
import { PublicKey } from "@murmur/solana/client";
import { trustDeployment } from "./attestations";

export const DEFAULT_CHALLENGE_TTL_SECONDS = 300;
export const ALLOWED_CHALLENGE_OPERATIONS = Object.freeze([
  "external.wallet_control.v1",
  "agent.wallet_control.v1",
] as const);

export type ChallengeOperation = (typeof ALLOWED_CHALLENGE_OPERATIONS)[number];

export interface IssuedVerificationChallenge {
  readonly nonce: string;
  readonly wallet: string;
  readonly domain: string;
  readonly operation: ChallengeOperation;
  readonly solanaNetwork: "devnet";
  readonly deploymentId: string;
  readonly issuedAtUtc: string;
  readonly expiresAtUtc: string;
  readonly canonicalMessage: string;
}

export interface VerifiedChallengeOutcome {
  readonly verifiedWalletControl: true;
  readonly nonce: string;
  readonly wallet: string;
  readonly domain: string;
  readonly operation: string;
  readonly solanaNetwork: "devnet";
  readonly deploymentId: string;
  readonly consumedAtUtc: string;
  readonly concordiumVerified: false;
  readonly capabilitiesGranted: readonly [];
  readonly authorizationNote: string;
}

export function buildCanonicalChallengeMessage(input: {
  readonly domain: string;
  readonly operation: string;
  readonly solanaNetwork: "devnet";
  readonly deploymentId: string;
  readonly wallet: string;
  readonly nonce: string;
  readonly issuedAtUtc: string;
  readonly expiresAtUtc: string;
}): string {
  return [
    "Murmur External Wallet Control Challenge (v1)",
    `Domain: ${input.domain}`,
    `Operation: ${input.operation}`,
    `Solana-Network: ${input.solanaNetwork}`,
    `Deployment-ID: ${input.deploymentId}`,
    `Wallet: ${input.wallet}`,
    `Nonce: ${input.nonce}`,
    `Issued-At: ${input.issuedAtUtc}`,
    `Expires-At: ${input.expiresAtUtc}`,
    "Notice: Signing proves Ed25519 wallet control only and grants zero autonomous execution capabilities.",
  ].join("\n");
}

function normalizeDomain(originOrHost: string): string {
  try {
    const url = new URL(originOrHost);
    return url.host.toLowerCase();
  } catch {
    const trimmed = originOrHost.trim().toLowerCase();
    if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(trimmed)) {
      throw new TrustFault("INVALID_CHALLENGE_DOMAIN");
    }
    return trimmed;
  }
}

export function parseWalletPublicKey(wallet: string): PublicKey {
  try {
    const pubkey = new PublicKey(wallet.trim());
    if (pubkey.toBase58() !== wallet.trim()) {
      throw new TrustFault("INVALID_CHALLENGE_WALLET");
    }
    return pubkey;
  } catch {
    throw new TrustFault("INVALID_CHALLENGE_WALLET");
  }
}

export function decodeSignatureBytes(raw: string): Uint8Array {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{128}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const buf = Buffer.from(trimmed, "base64");
  if (buf.byteLength === 64) {
    return buf;
  }
  throw new TrustFault("INVALID_CHALLENGE_SIGNATURE");
}

export function createVerificationChallengeService(deps: {
  readonly db: MurmurDatabase;
  readonly expectedOrigin: string;
  readonly ttlSeconds?: number;
  readonly now?: () => Date;
}) {
  const expectedDomain = normalizeDomain(deps.expectedOrigin);
  const ttlSeconds = deps.ttlSeconds ?? DEFAULT_CHALLENGE_TTL_SECONDS;
  const nowFn = deps.now ?? (() => new Date());

  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 30 || ttlSeconds > 600) {
    throw new TrustFault("INVALID_CHALLENGE_TTL");
  }

  async function issueChallenge(input: {
    readonly wallet: string;
    readonly operation?: string;
  }): Promise<IssuedVerificationChallenge> {
    const pubkey = parseWalletPublicKey(input.wallet);
    const wallet = pubkey.toBase58();
    const op = (input.operation?.trim() ||
      "external.wallet_control.v1") as ChallengeOperation;
    if (!(ALLOWED_CHALLENGE_OPERATIONS as readonly string[]).includes(op)) {
      throw new TrustFault("UNSUPPORTED_CHALLENGE_OPERATION");
    }

    const issuedAt = nowFn();
    const expiresAt = new Date(issuedAt.getTime() + ttlSeconds * 1000);
    const nonce = randomBytes(32).toString("hex");
    const issuedAtUtc = issuedAt.toISOString();
    const expiresAtUtc = expiresAt.toISOString();
    const canonicalMessage = buildCanonicalChallengeMessage({
      domain: expectedDomain,
      operation: op,
      solanaNetwork: "devnet",
      deploymentId: trustDeployment,
      wallet,
      nonce,
      issuedAtUtc,
      expiresAtUtc,
    });

    await deps.db.prisma.agentVerificationChallenge.create({
      data: {
        nonce,
        wallet,
        domain: expectedDomain,
        operation: op,
        solanaNetwork: "devnet",
        deploymentId: trustDeployment,
        canonicalMessage,
        issuedAt,
        expiresAt,
      },
    });

    return {
      nonce,
      wallet,
      domain: expectedDomain,
      operation: op,
      solanaNetwork: "devnet",
      deploymentId: trustDeployment,
      issuedAtUtc,
      expiresAtUtc,
      canonicalMessage,
    };
  }

  async function verifySignedChallenge(input: {
    readonly nonce: string;
    readonly wallet: string;
    readonly signature: string;
    readonly operation?: string;
    readonly domain?: string;
  }): Promise<VerifiedChallengeOutcome> {
    if (!/^[0-9a-f]{64}$/.test(input.nonce.trim())) {
      throw new TrustFault("INVALID_CHALLENGE_NONCE");
    }
    const pubkey = parseWalletPublicKey(input.wallet);
    const wallet = pubkey.toBase58();
    const signatureBytes = decodeSignatureBytes(input.signature);
    const current = nowFn();

    if (input.domain !== undefined && normalizeDomain(input.domain) !== expectedDomain) {
      throw new TrustFault("CHALLENGE_DOMAIN_MISMATCH");
    }

    const record = await deps.db.prisma.agentVerificationChallenge.findUnique({
      where: { nonce: input.nonce.trim() },
    });
    if (!record) {
      throw new TrustFault("CHALLENGE_NOT_FOUND");
    }
    if (!(ALLOWED_CHALLENGE_OPERATIONS as readonly string[]).includes(record.operation)) {
      throw new TrustFault("UNSUPPORTED_CHALLENGE_OPERATION");
    }
    if (record.consumedAt !== null) {
      throw new TrustFault("CHALLENGE_ALREADY_CONSUMED");
    }
    if (record.expiresAt.getTime() <= current.getTime()) {
      throw new TrustFault("CHALLENGE_EXPIRED");
    }
    if (record.wallet !== wallet) {
      throw new TrustFault("CHALLENGE_WALLET_MISMATCH");
    }
    if (record.domain !== expectedDomain) {
      throw new TrustFault("CHALLENGE_DOMAIN_MISMATCH");
    }
    if (
      input.operation !== undefined &&
      record.operation !== input.operation.trim()
    ) {
      throw new TrustFault("CHALLENGE_OPERATION_MISMATCH");
    }
    if (
      record.solanaNetwork !== "devnet" ||
      record.deploymentId !== trustDeployment
    ) {
      throw new TrustFault("CHALLENGE_DEPLOYMENT_MISMATCH");
    }

    const expectedCanonical = buildCanonicalChallengeMessage({
      domain: record.domain,
      operation: record.operation,
      solanaNetwork: "devnet",
      deploymentId: record.deploymentId,
      wallet: record.wallet,
      nonce: record.nonce,
      issuedAtUtc: record.issuedAt.toISOString(),
      expiresAtUtc: record.expiresAt.toISOString(),
    });
    if (record.canonicalMessage !== expectedCanonical) {
      throw new TrustFault("CHALLENGE_INTEGRITY_MISMATCH");
    }

    const validSig = verifyEd25519MessageSignature({
      publicKeyBytes: pubkey.toBytes(),
      messageBytes: new TextEncoder().encode(record.canonicalMessage),
      signatureBytes,
    });
    if (!validSig) {
      throw new TrustFault("CHALLENGE_SIGNATURE_INVALID");
    }

    // Atomic single-use consumption — rejects concurrent or replayed submissions
    const consumed = await deps.db.prisma.agentVerificationChallenge.updateMany({
      where: {
        nonce: record.nonce,
        wallet,
        consumedAt: null,
        expiresAt: { gt: current },
      },
      data: {
        consumedAt: current,
      },
    });
    if (consumed.count !== 1) {
      throw new TrustFault("CHALLENGE_ALREADY_CONSUMED");
    }

    return {
      verifiedWalletControl: true,
      nonce: record.nonce,
      wallet,
      domain: record.domain,
      operation: record.operation,
      solanaNetwork: "devnet",
      deploymentId: record.deploymentId,
      consumedAtUtc: current.toISOString(),
      concordiumVerified: false,
      capabilitiesGranted: [],
      authorizationNote:
        "Signed challenge proves Ed25519 wallet control only. Autonomous execution capabilities require Concordium TestNet CIS-8004/CIS-8 verification and an active Solana AgentAttestation.",
    };
  }

  return {
    expectedDomain,
    issueChallenge,
    verifySignedChallenge,
  };
}

export type VerificationChallengeService = ReturnType<
  typeof createVerificationChallengeService
>;

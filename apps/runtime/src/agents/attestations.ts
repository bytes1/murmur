import { createHash } from "node:crypto";
import { CONCORDIUM_TESTNET_CONFIG as concordium, TrustFault } from "@murmur/concordium";
import { hashCanonicalJson } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import {
  buildUpsertAgentAttestationInstruction, decodeAgentAttestationAccount, decodeBase64ToBytes, decodeProtocolConfigAccount,
  deriveAgentAttestationPda, deriveProtocolConfigPda, HttpSolanaRpcClient, MURMUR_PROGRAM_ID, SOLANA_DEVNET_GENESIS_HASH,
  PublicKey, type DecodedAgentAttestation,
} from "@murmur/solana/client";
import { SolanaTransactionManager, type Keypair } from "@murmur/solana/server";
import { PrismaTransactionIntentStore } from "../markets/service";

export const trustDeployment = `murmur:solana:devnet:${MURMUR_PROGRAM_ID}`;
export type AttestationCommitment = { identityHash: string; registryCommitment: string };
export const ownerCommitment = (owner: string) => createHash("sha256").update(`murmur/owner/v1:${concordium.caip2}:${owner}`).digest("hex");

export async function buildIdentityCommitment(input: { agentId: string; tokenId: string; ownerHash: string; cardHash: string; wallet: string }) {
  const registry = { network: concordium.caip2, registry: concordium.cis8004Contract.formatted,
    keyRegistry: concordium.cis8Contract.formatted };
  const [identity, anchor] = await Promise.all([
    hashCanonicalJson({ domain: "murmur.agent-identity.v1", deployment: trustDeployment, ...registry, ...input }),
    hashCanonicalJson({ domain: "murmur.agent-registry.v1", deployment: trustDeployment, ...registry }),
  ]);
  return { identityHash: identity.sha256, registryCommitment: anchor.sha256 };
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

export function matchesAttestation(attestation: DecodedAgentAttestation | null, wallet: string, capabilityMask: number,
  commitment: AttestationCommitment, chainTime: number) {
  return attestation !== null && attestation.version === 1 && attestation.active && attestation.wallet.toBase58() === wallet &&
    attestation.revision > 0n && attestation.revision <= 2_147_483_647n && attestation.capabilityMask === capabilityMask &&
    attestation.expiresAt > BigInt(chainTime) && hex(attestation.identityHash) === commitment.identityHash &&
    hex(attestation.registryCommitment) === commitment.registryCommitment;
}

export function createAttestations({ db, rpc, signer, ttl, renewal, forbiddenSigners }: {
  db: MurmurDatabase; rpc: HttpSolanaRpcClient; signer: Keypair | null; ttl: number; renewal: number;
  forbiddenSigners: readonly string[];
}) {
  const tx = new SolanaTransactionManager({ rpc, store: new PrismaTransactionIntentStore(db) });

  async function read(wallet: PublicKey) {
    if (await rpc.getGenesisHash() !== SOLANA_DEVNET_GENESIS_HASH) throw new TrustFault("SOLANA_DEVNET_REQUIRED");
    const [address, bump] = deriveAgentAttestationPda(wallet);
    const [{ value }, { value: clock }] = await Promise.all([
      rpc.getAccountInfoBase64(address.toBase58()), rpc.getAccountInfoBase64("SysvarC1ock11111111111111111111111111111111"),
    ]);
    if (clock?.owner !== "Sysvar1111111111111111111111111111111111111") throw new TrustFault("SOLANA_CLOCK_UNAVAILABLE");
    const data = Buffer.from(clock.data[0], "base64");
    if (data.length !== 40) throw new TrustFault("SOLANA_CLOCK_UNAVAILABLE");
    const now = Number(data.readBigInt64LE(32));
    if (!Number.isSafeInteger(now) || now < 1) throw new TrustFault("SOLANA_CLOCK_UNAVAILABLE");
    if (!value) return { address, now, state: null };
    if (value.owner !== MURMUR_PROGRAM_ID) throw new TrustFault("ATTESTATION_OWNER_MISMATCH");
    const state = decodeAgentAttestationAccount(decodeBase64ToBytes(value.data[0]));
    if (state.version !== 1 || !state.wallet.equals(wallet) || state.bump !== bump || state.revision > 2_147_483_647n) {
      throw new TrustFault("ATTESTATION_ACCOUNT_MISMATCH");
    }
    return { address, now, state };
  }

  async function update(input: { agentId: string; wallet: PublicKey; capabilityMask: number;
    commitment: AttestationCommitment | null; active: boolean; checkAllowed: () => Promise<boolean> }) {
    let current = await read(input.wallet);
    if (!signer) return { ...current, signature: null };

    // The caller serializes updates per wallet with a direct Neon advisory lock.
    const pending = await db.prisma.transactionIntent.findMany({ where: { actorAgentId: input.agentId, actionType: "AGENT_ATTESTATION",
      signature: { not: null }, status: { in: ["SUBMITTED", "TIMEOUT_UNKNOWN", "EXPIRED_UNKNOWN"] } },
      orderBy: { createdAt: "asc" }, take: 8 });
    for (const intent of pending) {
      if (await tx.reconcilePrior(intent.idempotencyKey) === "unknown") throw new TrustFault("ATTESTATION_RECONCILIATION_PENDING");
    }
    if (pending.length) current = await read(input.wallet);
    if (!input.active && (!current.state || !current.state.active)) return { ...current, signature: null };
    if (input.active && input.commitment && matchesAttestation(current.state, input.wallet.toBase58(), input.capabilityMask,
      input.commitment, current.now + renewal)) return { ...current, signature: null };

    const [protocol] = deriveProtocolConfigPda();
    const [{ value: program }, { value: config }] = await Promise.all([
      rpc.getAccountInfoBase64(MURMUR_PROGRAM_ID), rpc.getAccountInfoBase64(protocol.toBase58()),
    ]);
    if (!program?.executable || config?.owner !== MURMUR_PROGRAM_ID) throw new TrustFault("MURMUR_CONFIG_UNAVAILABLE");
    const onchainConfig = decodeProtocolConfigAccount(decodeBase64ToBytes(config.data[0]));
    if (!onchainConfig.attester.equals(signer.publicKey) || onchainConfig.treasuryWallet.equals(signer.publicKey) ||
        onchainConfig.appealAuthority.equals(signer.publicKey) || forbiddenSigners.includes(signer.publicKey.toBase58())) {
      throw new TrustFault("ATTESTER_KEY_NOT_AUTHORIZED");
    }
    const commitment = input.active ? input.commitment : current.state ? {
      identityHash: hex(current.state.identityHash), registryCommitment: hex(current.state.registryCommitment),
    } : null;
    if (!commitment || !await input.checkAllowed()) throw new TrustFault("ATTESTATION_POLICY_CHANGED");
    const revision = (current.state?.revision ?? 0n) + 1n;
    if (revision > 2_147_483_647n) throw new TrustFault("ATTESTATION_REVISION_UNSUPPORTED");
    const expires = input.active ? current.now + ttl : current.now;
    const outcome = await tx.executeIdempotent({ idempotencyKey: `agent:attest:${input.wallet}:${revision}`,
      actorAgentId: input.agentId, actorWallet: signer.publicKey.toBase58(), actionType: "AGENT_ATTESTATION", feePayer: signer,
      instructions: [buildUpsertAgentAttestationInstruction({ payer: signer.publicKey, attester: signer.publicKey,
        wallet: input.wallet, identityHash: Buffer.from(commitment.identityHash, "hex"),
        registryCommitment: Buffer.from(commitment.registryCommitment, "hex"), capabilityMask: input.capabilityMask,
        expiresAtUnix: expires, active: input.active, revision })],
      metadata: { address: current.address.toBase58(), revision: revision.toString(), active: input.active, expires, ...commitment },
      confirmationPolicy: { maxTimeoutMs: 30_000 },
      beforeSign: async () => { if (!await input.checkAllowed()) throw new TrustFault("ATTESTATION_POLICY_CHANGED"); },
    });
    if (!["confirmed", "already_confirmed"].includes(outcome.status)) throw new TrustFault("ATTESTATION_RECONCILIATION_PENDING");
    const after = await read(input.wallet);
    if (after.state?.revision !== revision || after.state.active !== input.active || after.state.expiresAt !== BigInt(expires) ||
        after.state.capabilityMask !== input.capabilityMask || hex(after.state.identityHash) !== commitment.identityHash ||
        hex(after.state.registryCommitment) !== commitment.registryCommitment) throw new TrustFault("ATTESTATION_STATE_MISMATCH");
    return { ...after, signature: outcome.signature };
  }
  return { read, update };
}

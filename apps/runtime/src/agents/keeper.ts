import {
  CONCORDIUM_TESTNET_CONFIG as concordium,
  ConcordiumRegistry,
  readConcordiumConfig,
  solanaExternalKey,
  TrustFault,
  verifyDeployedCard,
  type ExpectedCard,
} from "@murmur/concordium";
import {
  AGENT_CAPABILITY_BITS,
  ALL_MURMUR_CITIZENS,
  EXECUTION_AGENTS,
  buildConcordiumContractExplorerUrl,
  buildConcordiumTxExplorerUrl,
  buildSolanaExplorerAddressUrl,
  buildSolanaExplorerTxUrl,
  decodeCapabilityNames,
  deriveAgentBadgeStatus,
  normalizeTrustLifecycleState,
  parseBooleanSwitch,
  type AgentCapabilityName,
  type AgentTrustDimensions,
  type AgentTrustLifecycleState,
  type CitizenKind,
  type PublicAgentTrustSummary,
} from "@murmur/core";
import type { MurmurDatabase, Prisma } from "@murmur/database";
import {
  deriveAgentAttestationPda,
  HttpSolanaRpcClient,
  PublicKey,
} from "@murmur/solana/client";
import { parseServerSecretKeypair } from "@murmur/solana/server";
import type { RuntimeConfig } from "../config";
import type { BootAssertionResult } from "./boot-assertions";
import {
  buildIdentityCommitment,
  createAttestations,
  matchesAttestation,
  ownerCommitment,
  type AttestationCommitment,
} from "./attestations";

type RegistryLookup = Awaited<ReturnType<ConcordiumRegistry["lookup"]>>;

type Observation = {
  state: AgentTrustLifecycleState;
  code: string | null;
  registration: "unregistered" | "active" | "revoked" | "unknown";
  ownerMatched: boolean | null;
  card: "local_only" | "valid" | "hash_mismatch" | "unreachable" | "invalid" | "pending";
  binding: "pending" | "valid" | "invalid" | "unavailable";
  observed: RegistryLookup | null;
  commitment: AttestationCommitment | null;
};

export interface WalletBindingCheckResult {
  readonly agentId: string;
  readonly wallet: string;
  readonly bound: boolean;
  readonly ownerAccountMatched: boolean;
  readonly tokenId: string | null;
  readonly registryContract: string;
  readonly cis8Contract: string;
}

export interface TrustProvider {
  verifyAgent(agentId: string): Promise<PublicAgentTrustSummary>;
  verifyWalletBinding(
    agentId: string,
    solanaWallet: string,
  ): Promise<WalletBindingCheckResult>;
  verifyCapability(
    agentId: string,
    capability: AgentCapabilityName,
  ): Promise<PublicKey>;
  getVerificationStatus(agentId: string): Promise<PublicAgentTrustSummary>;
}

const initialObservation = (): Observation => ({
  state: "UNREGISTERED",
  code: null,
  registration: "unknown",
  ownerMatched: null,
  card: "pending",
  binding: "pending",
  observed: null,
  commitment: null,
});

function seconds(
  env: Record<string, string | undefined>,
  key: string,
  fallback: number,
  min: number,
  max: number,
) {
  const value = Number(env[key]?.trim() || fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new TrustFault(`INVALID_${key}`);
  }
  return value;
}

export function parseTrustConfig(env: Record<string, string | undefined>) {
  const { owner } = readConcordiumConfig(env);
  const scheduledMaxAgeSeconds = 25_200;
  const ttl = seconds(env, "AGENT_ATTESTATION_TTL_SECONDS", 57_600, 120, 172_800);
  const defaultRenewal = Math.max(30, Math.min(32_400, Math.floor(ttl / 2)));
  const renewal = seconds(
    env,
    "AGENT_ATTESTATION_REFRESH_SECONDS",
    defaultRenewal,
    30,
    ttl - 30,
  );
  const configuredMaxAge = seconds(
    env,
    "AGENT_VERIFICATION_MAX_AGE_SECONDS",
    scheduledMaxAgeSeconds,
    60,
    86_400,
  );
  // Prevent a stale legacy 300s/900s env override from marking badges EXPIRED between
  // six-hour trust refresh runs when using the multi-hour attestation TTL.
  const maxAge = ttl >= 32_400 ? Math.max(configuredMaxAge, scheduledMaxAgeSeconds) : configuredMaxAge;
  return {
    owner,
    ttl,
    renewal,
    maxAge,
    writesEnabled: parseBooleanSwitch(
      env.ENABLE_AGENT_ATTESTATION_WRITES,
      false,
    ),
    adminSecret: env.ADMIN_API_SECRET?.trim() || null,
  };
}

interface StoredVerificationDetails {
  state?: string;
  registration?: string;
  ownerMatched?: boolean | null;
  card?: string;
  binding?: string;
  attestation?: string;
  attestationPda?: string;
  attestationReason?: string | null;
  tokenAddress?: string | null;
}

function parseDetails(raw: unknown): StoredVerificationDetails {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  return raw as StoredVerificationDetails;
}

export function buildPublicAgentTrustSummary(input: {
  readonly agentRow: {
    readonly id: string;
    readonly kind: string;
    readonly capabilityMask: number;
    readonly solanaPublicKey: string | null;
    readonly cardVersion: string | null;
    readonly cardUrl: string | null;
    readonly cardSha256: string | null;
    readonly concordiumStatus: string;
    readonly concordiumRegistry: string | null;
    readonly concordiumTokenId: string | null;
    readonly concordiumTokenAddress?: string | null;
    readonly concordiumRegTxHash?: string | null;
    readonly cis8BindingTxHash?: string | null;
    readonly concordiumVerifiedAt: Date | null;
    readonly revokedAtUtc?: Date | null;
    readonly revocationReason?: string | null;
    readonly revocationSource?: string | null;
    readonly active: boolean;
  };
  readonly latestVerification: {
    readonly tokenId: string | null;
    readonly verified: boolean;
    readonly attestationRevision: number | null;
    readonly attestationExpiresAtUtc: Date | null;
    readonly attestationTxSignature: string | null;
    readonly checkedAtUtc: Date;
    readonly errorReason: string | null;
    readonly detailsJson: unknown;
  } | null;
  readonly maxAgeSeconds: number;
  readonly ownerConfigured: boolean;
  readonly appOrigin: string;
  readonly nowMs?: number;
}): PublicAgentTrustSummary {
  const nowMs = input.nowMs ?? Date.now();
  const kind: CitizenKind =
    input.agentRow.kind === "supporting_service"
      ? "supporting_service"
      : "execution_agent";

  if (kind === "supporting_service") {
    const dimensions: AgentTrustDimensions = {
      registryStatus: "NOT_APPLICABLE",
      ownerStatus: "NOT_APPLICABLE",
      cardStatus: "NOT_APPLICABLE",
      keyBindingStatus: "NOT_APPLICABLE",
      capabilityStatus: "NOT_APPLICABLE",
      attestationStatus: "NOT_APPLICABLE",
      revocationSource: "NONE",
      revocationPropagation: "NONE",
      executionEligible: false,
      blockingReason: "SUPPORTING_SERVICE_NO_SIGNING_AUTHORITY",
    };
    return {
      lifecycleState: "NOT_APPLICABLE_SERVICE",
      badgeStatus: "service",
      concordiumNetwork: "testnet",
      registryContract: concordium.cis8004Contract.formatted,
      cis8Contract: concordium.cis8Contract.formatted,
      tokenId: null,
      tokenAddress: null,
      concordiumRegTxHash: null,
      cis8BindingTxHash: null,
      externalKeyType: null,
      cardUrl: null,
      cardSha256: null,
      cardVersion: null,
      attestationPda: null,
      attestationRevision: null,
      attestationExpiresAtUtc: null,
      attestationTxSignature: null,
      lastVerifiedAtUtc: null,
      checkedAtUtc: null,
      revokedAtUtc: null,
      revocationReason: null,
      capabilities: [],
      dimensions,
      explorer: {
        solanaWalletUrl: null,
        solanaAttestationUrl: null,
        solanaAttestationTxUrl: null,
        concordiumContractUrl: buildConcordiumContractExplorerUrl(
          concordium.cis8004Contract.index,
          concordium.cis8004Contract.subindex,
        ),
        concordiumRegistrationTxUrl: null,
        concordiumBindingTxUrl: null,
      },
    };
  }

  const details = parseDetails(input.latestVerification?.detailsJson);
  const wallet = input.agentRow.solanaPublicKey;
  const computedPda = wallet
    ? deriveAgentAttestationPda(new PublicKey(wallet))[0].toBase58()
    : null;
  const attestationPda = details.attestationPda ?? computedPda;
  const attestationExpiresIso =
    input.latestVerification?.attestationExpiresAtUtc?.toISOString() ?? null;
  const attestationExpired =
    attestationExpiresIso !== null && Date.parse(attestationExpiresIso) <= nowMs;
  const checkStale =
    input.latestVerification !== null &&
    nowMs - input.latestVerification.checkedAtUtc.getTime() >
      input.maxAgeSeconds * 1000;

  let lifecycleState = normalizeTrustLifecycleState(
    !input.agentRow.active
      ? "OPERATOR_DISABLED"
      : input.agentRow.concordiumStatus,
    kind,
  );
  if (lifecycleState === "VERIFIED_ACTIVE" && attestationExpired) {
    lifecycleState = "EXPIRED";
  } else if (lifecycleState === "VERIFIED_ACTIVE" && checkStale) {
    lifecycleState = "STALE";
  }

  const localHttpsReady = input.appOrigin.startsWith("https://");
  const cardStatus: AgentTrustDimensions["cardStatus"] =
    details.card === "valid"
      ? "VERIFIED_DEPLOYED"
      : details.card === "hash_mismatch"
        ? "HASH_MISMATCH"
        : details.card === "unreachable"
          ? "UNREACHABLE"
          : details.card === "invalid"
            ? "INVALID"
            : !localHttpsReady
              ? "LOCAL_ONLY"
              : "UNREACHABLE";

  const registryStatus: AgentTrustDimensions["registryStatus"] =
    details.registration === "active"
      ? "ACTIVE"
      : details.registration === "revoked" || lifecycleState === "REVOKED"
        ? "REVOKED"
        : lifecycleState === "UNAVAILABLE"
          ? "UNAVAILABLE"
          : lifecycleState === "REGISTRATION_PENDING"
            ? "PENDING"
            : "UNREGISTERED";

  const ownerStatus: AgentTrustDimensions["ownerStatus"] =
    !input.ownerConfigured
      ? "UNCONFIGURED"
      : details.ownerMatched === false
        ? "MISMATCH"
        : details.ownerMatched === true
          ? "MATCHED"
          : "UNCONFIGURED";

  const keyBindingStatus: AgentTrustDimensions["keyBindingStatus"] =
    details.binding === "valid"
      ? "BOUND_VERIFIED"
      : details.binding === "invalid"
        ? "MISMATCH"
        : details.binding === "unavailable"
          ? "UNAVAILABLE"
          : "UNBOUND";

  const attestationStatus: AgentTrustDimensions["attestationStatus"] =
    details.attestation === "active"
      ? attestationExpired
        ? "EXPIRED"
        : "ACTIVE"
      : details.attestation === "inactive"
        ? "REVOKED_ONCHAIN"
        : details.attestation === "expired"
          ? "EXPIRED"
          : details.attestation === "unmatched"
            ? "MISMATCH"
            : details.attestation === "unavailable"
              ? "UNAVAILABLE"
              : "MISSING";

  const isRegistryRevoked =
    registryStatus === "REVOKED" ||
    input.agentRow.revocationSource === "CONCORDIUM_REGISTRY";
  const isLocalDisabled =
    !input.agentRow.active ||
    lifecycleState === "OPERATOR_DISABLED" ||
    input.agentRow.revocationSource === "LOCAL_OPERATOR";

  const revocationSource: AgentTrustDimensions["revocationSource"] =
    isRegistryRevoked && isLocalDisabled
      ? "BOTH"
      : isRegistryRevoked
        ? "CONCORDIUM_REGISTRY"
        : isLocalDisabled
          ? "LOCAL_OPERATOR"
          : "NONE";

  const revocationPropagation: AgentTrustDimensions["revocationPropagation"] =
    revocationSource === "NONE"
      ? "NONE"
      : attestationStatus === "REVOKED_ONCHAIN" ||
          attestationStatus === "MISSING"
        ? "PROPAGATED"
        : "PROPAGATION_PENDING";

  const capabilityStatus: AgentTrustDimensions["capabilityStatus"] =
    input.agentRow.active && input.agentRow.capabilityMask > 0
      ? "ASSIGNED"
      : "DISABLED";

  const executionEligible =
    lifecycleState === "VERIFIED_ACTIVE" &&
    registryStatus === "ACTIVE" &&
    ownerStatus === "MATCHED" &&
    cardStatus === "VERIFIED_DEPLOYED" &&
    keyBindingStatus === "BOUND_VERIFIED" &&
    capabilityStatus === "ASSIGNED" &&
    attestationStatus === "ACTIVE" &&
    !checkStale &&
    !attestationExpired;

  let blockingReason: string | null = null;
  if (!executionEligible) {
    blockingReason =
      input.latestVerification?.errorReason ??
      details.attestationReason ??
      (!localHttpsReady
        ? "CARD_DEPLOY_PENDING"
        : !input.ownerConfigured
          ? "OWNER_ACCOUNT_REQUIRED"
          : attestationStatus !== "ACTIVE"
            ? `ATTESTATION_${attestationStatus}`
            : lifecycleState);
  }

  const tokenId =
    input.agentRow.concordiumTokenId ?? input.latestVerification?.tokenId ?? null;
  const tokenAddress =
    input.agentRow.concordiumTokenAddress ?? details.tokenAddress ?? null;
  const attestationTxSignature =
    input.latestVerification?.attestationTxSignature ?? null;
  const concordiumRegTxHash = input.agentRow.concordiumRegTxHash ?? null;
  const cis8BindingTxHash = input.agentRow.cis8BindingTxHash ?? null;

  return {
    lifecycleState,
    badgeStatus: deriveAgentBadgeStatus({
      state: lifecycleState,
      kind,
      active: input.agentRow.active,
      attestationExpiresAtUtc: attestationExpiresIso,
      nowMs,
    }),
    concordiumNetwork: "testnet",
    registryContract:
      input.agentRow.concordiumRegistry ?? concordium.cis8004Contract.formatted,
    cis8Contract: concordium.cis8Contract.formatted,
    tokenId,
    tokenAddress,
    concordiumRegTxHash,
    cis8BindingTxHash,
    externalKeyType: concordium.solanaBinding.proofScheme,
    cardUrl: input.agentRow.cardUrl,
    cardSha256: input.agentRow.cardSha256,
    cardVersion: input.agentRow.cardVersion,
    attestationPda,
    attestationRevision: input.latestVerification?.attestationRevision ?? null,
    attestationExpiresAtUtc: attestationExpiresIso,
    attestationTxSignature,
    lastVerifiedAtUtc:
      input.agentRow.concordiumVerifiedAt?.toISOString() ?? null,
    checkedAtUtc: input.latestVerification?.checkedAtUtc.toISOString() ?? null,
    revokedAtUtc: input.agentRow.revokedAtUtc?.toISOString() ?? null,
    revocationReason: input.agentRow.revocationReason ?? null,
    capabilities: decodeCapabilityNames(input.agentRow.capabilityMask),
    dimensions: {
      registryStatus,
      ownerStatus,
      cardStatus,
      keyBindingStatus,
      capabilityStatus,
      attestationStatus,
      revocationSource,
      revocationPropagation,
      executionEligible,
      blockingReason,
    },
    explorer: {
      solanaWalletUrl: wallet ? buildSolanaExplorerAddressUrl(wallet) : null,
      solanaAttestationUrl: attestationPda
        ? buildSolanaExplorerAddressUrl(attestationPda)
        : null,
      solanaAttestationTxUrl: attestationTxSignature
        ? buildSolanaExplorerTxUrl(attestationTxSignature)
        : null,
      concordiumContractUrl: buildConcordiumContractExplorerUrl(
        concordium.cis8004Contract.index,
        concordium.cis8004Contract.subindex,
      ),
      concordiumRegistrationTxUrl: concordiumRegTxHash
        ? buildConcordiumTxExplorerUrl(concordiumRegTxHash)
        : null,
      concordiumBindingTxUrl: cis8BindingTxHash
        ? buildConcordiumTxExplorerUrl(cis8BindingTxHash)
        : null,
    },
  };
}

export function createKeeper(deps: {
  db: MurmurDatabase;
  runtime: RuntimeConfig;
  boot: BootAssertionResult;
  env: Record<string, string | undefined>;
  registry?: ConcordiumRegistry;
  rpc?: HttpSolanaRpcClient;
}) {
  const { db, runtime, env, boot } = deps;
  const config = parseTrustConfig(env);
  const registry = deps.registry ?? new ConcordiumRegistry();
  const signer =
    config.writesEnabled && env.ATTESTER_PRIVATE_KEY?.trim()
      ? parseServerSecretKeypair(
          env.ATTESTER_PRIVATE_KEY,
          "ATTESTER_PRIVATE_KEY",
        )
      : null;
  const forbiddenSigners = boot.agents.map(
    ({ derivedPublicKey }) => derivedPublicKey,
  );
  for (const name of [
    "SETTLEMENT_PRIVATE_KEY",
    "TREASURY_PRIVATE_KEY",
  ] as const) {
    if (signer && env[name]?.trim()) {
      forbiddenSigners.push(
        parseServerSecretKeypair(env[name], name).publicKey.toBase58(),
      );
    }
  }
  const attestation = createAttestations({
    db,
    rpc: deps.rpc ?? new HttpSolanaRpcClient({ endpoint: runtime.orbitflareRpcUrl }),
    signer,
    forbiddenSigners,
    ttl: config.ttl,
    renewal: config.renewal,
  });
  const roles = new Map(EXECUTION_AGENTS.map((role) => [role.id, role]));
  const citizensById = new Map(ALL_MURMUR_CITIZENS.map((c) => [c.id, c]));

  async function identity(agentId: string) {
    const role = roles.get(agentId);
    if (!role || !role.capability) {
      throw new TrustFault("EXECUTION_AGENT_REQUIRED");
    }
    const row = await db.prisma.agent.findUnique({ where: { id: agentId } });
    const check = boot.agents.find((agent) => agent.agentId === agentId);
    if (
      !row ||
      boot.mode !== "verified_ready" ||
      !boot.signingEnabled ||
      check?.status !== "ok" ||
      row.kind !== role.kind ||
      row.capability !== role.capability ||
      row.capabilityMask !== role.capabilityMask ||
      row.derivationIndex !== role.derivationIndex ||
      row.derivationIndex !== check.derivationIndex ||
      row.derivationVersion !== check.derivationVersion ||
      !row.solanaPublicKey ||
      row.solanaPublicKey !== check.derivedPublicKey ||
      !row.cardSha256 ||
      row.cardSha256 !== check.cardSha256 ||
      !row.cardUrl ||
      row.cardVersion !== "v1"
    ) {
      throw new TrustFault("BOOT_IDENTITY_MISMATCH");
    }
    const card = {
      id: agentId,
      wallet: row.solanaPublicKey,
      sha256: row.cardSha256,
      url: row.cardUrl,
      derivationIndex: check.derivationIndex,
      derivationVersion: check.derivationVersion,
      capabilityMask: row.capabilityMask,
    } satisfies ExpectedCard;
    return { row, role, card, wallet: new PublicKey(card.wallet) };
  }

  async function observe(
    current: Awaited<ReturnType<typeof identity>>,
    observedAt: Date,
  ): Promise<Observation> {
    const state = initialObservation();
    try {
      if (!config.owner) {
        throw new TrustFault("OWNER_ACCOUNT_REQUIRED");
      }
      const data = await registry.lookup(
        solanaExternalKey(current.wallet.toBytes()),
        current.row.concordiumTokenId,
      );
      state.observed = data;
      state.registration = data.registered
        ? data.registered.status === "Active"
          ? "active"
          : "revoked"
        : "unregistered";
      if (state.registration === "revoked") {
        return {
          ...state,
          state: "REVOKED",
          code: "REGISTRY_REVOKED",
          ownerMatched: data.registered
            ? data.registered.owner === config.owner
            : null,
        };
      }
      if (data.bindingOwner !== null && data.bindingOwner !== config.owner) {
        return {
          ...state,
          state: "KEY_BINDING_INVALID",
          binding: "invalid",
          ownerMatched: false,
          code: "CIS8_OWNER_MISMATCH",
        };
      }
      if (
        data.registered &&
        (data.registered.owner !== config.owner ||
          (current.row.concordiumTokenId &&
            data.registered.tokenId !== current.row.concordiumTokenId))
      ) {
        return {
          ...state,
          state: "KEY_BINDING_INVALID",
          binding: "invalid",
          ownerMatched: false,
          code: "REGISTRY_OWNER_MISMATCH",
        };
      }
      state.ownerMatched = data.registered
        ? data.registered.owner === config.owner
        : true;
      if (
        data.registered &&
        (data.registered.uri !== current.card.url ||
          data.registered.cardHash !== current.card.sha256)
      ) {
        return {
          ...state,
          state: "CARD_INVALID",
          card: "hash_mismatch",
          code: "REGISTRY_CARD_MISMATCH",
        };
      }
      if (
        data.registered &&
        (!data.bindingOwner || data.linked?.tokenId !== data.registered.tokenId)
      ) {
        return {
          ...state,
          state: "KEY_BINDING_INVALID",
          binding: data.bindingOwner ? "invalid" : "pending",
          code: "CIS8_REFERENCE_MISMATCH",
        };
      }
      state.binding = data.bindingOwner ? "valid" : "pending";
      await verifyDeployedCard(runtime.appOrigin, current.card);
      state.card = "valid";
      if (!data.registered) {
        return {
          ...state,
          state: data.bindingOwner ? "KEY_BINDING_PENDING" : "UNREGISTERED",
          code: data.bindingOwner ? "CIS8_BOUND_AGENT_UNREGISTERED" : "UNREGISTERED",
        };
      }
      if (Date.now() - observedAt.getTime() > config.maxAge * 1000) {
        throw new TrustFault("OBSERVATION_STALE");
      }
      state.commitment = await buildIdentityCommitment({
        agentId: current.row.id,
        tokenId: data.registered.tokenId,
        ownerHash: ownerCommitment(config.owner),
        cardHash: current.card.sha256,
        wallet: current.card.wallet,
      });
      return { ...state, state: "VERIFIED_ACTIVE" };
    } catch (error) {
      const code =
        error instanceof TrustFault
          ? error.code
          : "TRUST_DEPENDENCY_UNAVAILABLE";
      if (code === "OWNER_ACCOUNT_REQUIRED") {
        return {
          ...state,
          state: current.row.concordiumTokenId
            ? "VERIFICATION_PENDING"
            : "UNREGISTERED",
          card: runtime.appOrigin.startsWith("https://")
            ? state.card
            : "local_only",
          code,
        };
      }
      if (code === "CARD_DEPLOY_PENDING") {
        return {
          ...state,
          state: state.registration === "active" ? "REGISTERED" : "UNREGISTERED",
          card: "local_only",
          code,
        };
      }
      if (code === "CARD_UNREACHABLE") {
        return {
          ...state,
          state: state.registration === "active" ? "CARD_INVALID" : "UNAVAILABLE",
          card: "unreachable",
          code,
        };
      }
      if (code === "CARD_HASH_MISMATCH") {
        return {
          ...state,
          state: "CARD_INVALID",
          card: "hash_mismatch",
          code,
        };
      }
      if (code === "REGISTRY_TOKEN_MISSING") {
        return {
          ...state,
          state: "KEY_BINDING_INVALID",
          binding: "invalid",
          code,
        };
      }
      if (
        [
          "CARD_IDENTITY_MISMATCH",
          "CARD_SCHEMA_INVALID",
          "CARD_OFFICIAL_SCHEMA_REQUIRED",
          "CARD_URL_MISMATCH",
          "UNSAFE_CARD_URL",
          "CARD_TOO_LARGE",
          "CARD_INVALID_UTF8",
        ].includes(code)
      ) {
        return { ...state, state: "CARD_INVALID", card: "invalid", code };
      }
      return {
        ...state,
        state: "UNAVAILABLE",
        binding: "unavailable",
        code,
      };
    }
  }

  async function lock<T>(agentId: string, work: () => Promise<T>): Promise<T> {
    const index = roles.get(agentId)?.derivationIndex;
    if (index === null || index === undefined) {
      throw new TrustFault("EXECUTION_AGENT_REQUIRED");
    }
    const client = await db.directPool.connect();
    let locked = false;
    let broken = false;
    try {
      locked = !!(
        await client.query<{ locked: boolean }>(
          "SELECT pg_try_advisory_lock(8004, $1::integer) AS locked",
          [index],
        )
      ).rows[0]?.locked;
      if (!locked) throw new TrustFault("TRUST_WORKER_BUSY");
      return await work();
    } finally {
      if (locked) {
        try {
          await client.query(
            "SELECT pg_advisory_unlock(8004, $1::integer)",
            [index],
          );
        } catch {
          broken = true;
        }
      }
      client.release(broken);
    }
  }

  async function refresh(agentId: string, write = true, expectedWallet?: string) {
    return lock(agentId, async () => {
      const current = await identity(agentId);
      if (expectedWallet !== undefined && current.card.wallet !== expectedWallet) {
        throw new TrustFault("WALLET_IDENTITY_MISMATCH");
      }
      const checked = new Date();
      const observed = await observe(current, checked);
      const effective: Observation = current.row.active
        ? observed
        : {
            ...observed,
            state:
              observed.state === "REVOKED" ? "REVOKED" : "OPERATOR_DISABLED",
            code:
              observed.state === "REVOKED"
                ? "REGISTRY_REVOKED"
                : "OPERATOR_DISABLED",
          };
      const record = observed.observed?.registered ?? null;
      const tokenId =
        current.row.concordiumTokenId ??
        (record && record.owner === config.owner ? record.tokenId : null);
      const tokenAddress =
        record?.tokenAddress ?? current.row.concordiumTokenAddress ?? null;

      const revocationSource =
        effective.state === "REVOKED" && !current.row.active
          ? "BOTH"
          : effective.state === "REVOKED"
            ? "CONCORDIUM_REGISTRY"
            : !current.row.active
              ? "LOCAL_OPERATOR"
              : null;

      const verification = await db.prisma.$transaction(async (tx) => {
        const agent = await tx.agent.updateMany({
          where: {
            id: agentId,
            active: current.row.active,
            cardSha256: current.card.sha256,
          },
          data: {
            concordiumStatus: effective.state,
            concordiumRegistry: concordium.cis8004Contract.formatted,
            concordiumTokenId: tokenId,
            concordiumTokenAddress: tokenAddress,
            concordiumVerifiedAt:
              effective.state === "VERIFIED_ACTIVE" ? checked : null,
            revokedAtUtc:
              effective.state === "REVOKED" || !current.row.active
                ? (current.row.revokedAtUtc ?? checked)
                : null,
            revocationReason:
              effective.state === "REVOKED"
                ? "REGISTRY_REVOKED"
                : !current.row.active
                  ? (current.row.revocationReason ?? "OPERATOR_DISABLED")
                  : null,
            revocationSource,
          },
        });
        if (!agent.count) throw new TrustFault("AGENT_CHANGED_DURING_CHECK");
        const entry = await tx.trustVerification.create({
          data: {
            agentId,
            tokenId,
            checkedAtUtc: checked,
            concordiumNetwork: "testnet",
            registryContract: concordium.cis8004Contract.formatted,
            cardSha256: current.card.sha256,
            solanaWallet: current.card.wallet,
            verified: effective.state === "VERIFIED_ACTIVE",
            errorReason: effective.code,
            detailsJson: {
              state: effective.state,
              registration: effective.registration,
              ownerMatched: effective.ownerMatched,
              card: effective.card,
              binding: effective.binding,
              tokenAddress,
              registeredAt: record?.registeredAt ?? null,
              ownerCommitment: record?.owner
                ? ownerCommitment(record.owner)
                : null,
              blockHash: observed.observed?.blockHash ?? null,
              blockHeight: observed.observed?.blockHeight ?? null,
              commitment: effective.commitment,
            },
          },
        });

        if (
          current.row.concordiumStatus !== effective.state ||
          current.row.concordiumTokenId !== tokenId
        ) {
          const eventType =
            effective.state === "VERIFIED_ACTIVE"
              ? "AGENT_VERIFIED"
              : effective.state === "REVOKED"
                ? "AGENT_REVOKED"
                : effective.state === "REGISTERED"
                  ? "AGENT_REGISTERED"
                  : [
                        "CARD_INVALID",
                        "KEY_BINDING_INVALID",
                        "UNAVAILABLE",
                      ].includes(effective.state)
                    ? "AGENT_VERIFICATION_FAILED"
                    : "agent.verification_changed";
          await tx.activityEvent.create({
            data: {
              agentId,
              stage: runtime.appStage,
              type: eventType,
              payloadJson: {
                state: effective.state,
                reason: effective.code,
                tokenId,
                registryContract: concordium.cis8004Contract.formatted,
              },
            },
          });
        }
        return entry;
      });

      const positive = effective.state === "VERIFIED_ACTIVE";
      const invalidated = [
        "REVOKED",
        "KEY_BINDING_INVALID",
        "CARD_INVALID",
        "OPERATOR_DISABLED",
      ].includes(effective.state);

      try {
        const previousChain = await attestation.read(current.wallet);
        const chain =
          write && (positive || invalidated)
            ? await attestation.update({
                agentId,
                wallet: current.wallet,
                capabilityMask: current.card.capabilityMask,
                commitment: effective.commitment,
                active: positive,
                checkAllowed: async () => {
                  const agent = await db.prisma.agent.findUniqueOrThrow({
                    where: { id: agentId },
                  });
                  return positive
                    ? agent.active &&
                        agent.concordiumStatus === "VERIFIED_ACTIVE" &&
                        agent.cardSha256 === current.card.sha256 &&
                        agent.concordiumTokenId === tokenId &&
                        Date.now() - checked.getTime() <= config.maxAge * 1000
                    : agent.concordiumStatus === effective.state ||
                        !agent.active;
                },
              })
            : { ...previousChain, signature: null };

        const attestationState = chain.state
          ? !chain.state.active
            ? "inactive"
            : chain.state.expiresAt <= BigInt(chain.now)
              ? "expired"
              : positive &&
                  effective.commitment &&
                  matchesAttestation(
                    chain.state,
                    current.card.wallet,
                    current.card.capabilityMask,
                    effective.commitment,
                    chain.now,
                  )
                ? "active"
                : "unmatched"
          : "missing";

        const details = verification.detailsJson as Prisma.InputJsonObject;
        const prior =
          !chain.signature && chain.state
            ? await db.prisma.transactionIntent.findUnique({
                where: {
                  idempotencyKey: `agent:attest:${current.card.wallet}:${chain.state.revision}`,
                },
              })
            : null;
        const signature =
          chain.signature ??
          (prior?.status === "CONFIRMED" ? prior.signature : null);
        const txData = {
          attestationRevision: chain.state ? Number(chain.state.revision) : null,
          attestationExpiresAtUtc: chain.state
            ? new Date(Number(chain.state.expiresAt) * 1000)
            : null,
          attestationTxSignature: signature,
          detailsJson: {
            ...details,
            attestation: attestationState,
            attestationPda: chain.address.toBase58(),
          },
        };
        await db.prisma.$transaction(async (tx) => {
          await tx.trustVerification.update({
            where: { id: verification.id },
            data: txData,
          });
          if (chain.signature && chain.state) {
            const eventId = `agent:attestation:${chain.signature}`;
            const eventType = !chain.state.active
              ? "REVOCATION_PROPAGATED"
              : previousChain.state
                ? "AGENT_ATTESTATION_REFRESHED"
                : "AGENT_ATTESTATION_ISSUED";
            await tx.activityEvent.upsert({
              where: { eventId },
              update: {},
              create: {
                eventId,
                agentId,
                txSignature: chain.signature,
                stage: runtime.appStage,
                type: eventType,
                payloadJson: {
                  revision: Number(chain.state.revision),
                  address: chain.address.toBase58(),
                  status: attestationState,
                },
              },
            });
          } else if (
            invalidated &&
            chain.state?.active &&
            attestationState !== "inactive"
          ) {
            await tx.activityEvent.create({
              data: {
                agentId,
                stage: runtime.appStage,
                type: "REVOCATION_PROPAGATION_PENDING",
                payloadJson: {
                  address: chain.address.toBase58(),
                  reason: signer
                    ? "ATTESTATION_UPDATE_SKIPPED"
                    : "ATTESTER_SIGNER_NOT_CONFIGURED",
                },
              },
            });
          }
        });
      } catch (error) {
        const details = verification.detailsJson as Prisma.InputJsonObject;
        const reason =
          error instanceof TrustFault ? error.code : "ATTESTATION_UNAVAILABLE";
        await db.prisma.trustVerification.update({
          where: { id: verification.id },
          data: {
            detailsJson: {
              ...details,
              attestation: "unavailable",
              attestationReason: reason,
            },
          },
        });
      }
      return { agentId, status: effective.state, reason: effective.code };
    });
  }

  async function getVerificationStatus(
    agentId: string,
  ): Promise<PublicAgentTrustSummary> {
    const citizen = citizensById.get(agentId);
    const agentRow = await db.prisma.agent.findUnique({
      where: { id: agentId },
      include: {
        trustVerifications: {
          orderBy: [{ checkedAtUtc: "desc" }, { id: "desc" }],
          take: 1,
        },
      },
    });
    if (!agentRow) {
      if (!citizen) {
        throw new TrustFault("AGENT_NOT_FOUND");
      }
      return buildPublicAgentTrustSummary({
        agentRow: {
          id: citizen.id,
          kind: citizen.kind,
          capabilityMask: citizen.capabilityMask,
          solanaPublicKey: null,
          cardVersion: citizen.kind === "execution_agent" ? "v1" : null,
          cardUrl: null,
          cardSha256: null,
          concordiumStatus:
            citizen.kind === "supporting_service"
              ? "NOT_APPLICABLE_SERVICE"
              : "UNREGISTERED",
          concordiumRegistry: concordium.cis8004Contract.formatted,
          concordiumTokenId: null,
          concordiumVerifiedAt: null,
          active: true,
        },
        latestVerification: null,
        maxAgeSeconds: config.maxAge,
        ownerConfigured: Boolean(config.owner),
        appOrigin: runtime.appOrigin,
      });
    }

    return buildPublicAgentTrustSummary({
      agentRow,
      latestVerification: agentRow.trustVerifications?.[0] ?? null,
      maxAgeSeconds: config.maxAge,
      ownerConfigured: Boolean(config.owner),
      appOrigin: runtime.appOrigin,
    });
  }

  async function verifyAgent(agentId: string, expectedWallet?: string): Promise<PublicAgentTrustSummary> {
    await refresh(agentId, false, expectedWallet);
    return getVerificationStatus(agentId);
  }

  async function verifyWalletBinding(
    agentId: string,
    solanaWallet: string,
  ): Promise<WalletBindingCheckResult> {
    const current = await identity(agentId);
    if (current.card.wallet !== solanaWallet) {
      throw new TrustFault("WALLET_IDENTITY_MISMATCH");
    }
    if (!config.owner) {
      throw new TrustFault("OWNER_ACCOUNT_REQUIRED");
    }
    const lookup = await registry.lookup(
      solanaExternalKey(current.wallet.toBytes()),
      current.row.concordiumTokenId,
    );
    const ownerAccountMatched =
      lookup.bindingOwner === config.owner &&
      (!lookup.registered || lookup.registered.owner === config.owner);
    const bound =
      ownerAccountMatched &&
      lookup.registered !== null &&
      lookup.registered.status === "Active" &&
      lookup.linked?.tokenId === lookup.registered.tokenId;
    return {
      agentId,
      wallet: current.card.wallet,
      bound,
      ownerAccountMatched,
      tokenId: lookup.registered?.tokenId ?? null,
      registryContract: concordium.cis8004Contract.formatted,
      cis8Contract: concordium.cis8Contract.formatted,
    };
  }

  async function verifyCapability(
    agentId: string,
    capability: AgentCapabilityName,
  ): Promise<PublicKey> {
    const current = await identity(agentId);
    if (
      !current.row.active ||
      current.role.capability !== capability ||
      current.row.capabilityMask !== AGENT_CAPABILITY_BITS[capability]
    ) {
      await db.prisma.activityEvent
        .create({
          data: {
            agentId,
            stage: runtime.appStage,
            type: "AGENT_CAPABILITY_DENIED",
            payloadJson: {
              requestedCapability: capability,
              assignedCapability: current.role.capability,
              active: current.row.active,
            },
          },
        })
        .catch(() => undefined);
      throw new TrustFault("AGENT_CAPABILITY_DENIED");
    }
    const checked = new Date();
    const evidence = await observe(current, checked);
    if (evidence.state !== "VERIFIED_ACTIVE" || !evidence.commitment) {
      throw new TrustFault(evidence.code ?? "AGENT_TRUST_REQUIRED");
    }
    const chain = await attestation.read(current.wallet);
    const latest = await db.prisma.agent.findUniqueOrThrow({
      where: { id: agentId },
    });
    if (
      !latest.active ||
      latest.concordiumStatus !== "VERIFIED_ACTIVE" ||
      latest.concordiumTokenId !== evidence.observed?.registered?.tokenId ||
      latest.cardSha256 !== current.card.sha256 ||
      Date.now() - checked.getTime() > config.maxAge * 1000 ||
      !matchesAttestation(
        chain.state,
        current.card.wallet,
        current.card.capabilityMask,
        evidence.commitment,
        chain.now + 30,
      )
    ) {
      throw new TrustFault("AGENT_ATTESTATION_REQUIRED");
    }
    return current.wallet;
  }

  async function disable(agentId: string, reason = "OPERATOR_DISABLED") {
    if (!roles.has(agentId)) throw new TrustFault("EXECUTION_AGENT_REQUIRED");
    const now = new Date();
    await db.prisma.$transaction(async (tx) => {
      const changed = await tx.agent.updateMany({
        where: { id: agentId },
        data: {
          active: false,
          concordiumStatus: "OPERATOR_DISABLED",
          concordiumVerifiedAt: null,
          revokedAtUtc: now,
          revocationReason: reason.slice(0, 160),
          revocationSource: "LOCAL_OPERATOR",
        },
      });
      if (changed.count) {
        await tx.activityEvent.create({
          data: {
            agentId,
            stage: runtime.appStage,
            type: "AGENT_REVOKED",
            payloadJson: {
              status: "OPERATOR_DISABLED",
              source: "LOCAL_OPERATOR",
              reason: reason.slice(0, 160),
            },
          },
        });
      }
    });
    // Attempt immediate on-chain attestation deactivation if attester writes are enabled
    if (config.writesEnabled && signer) {
      await refresh(agentId, true);
    }
    return getVerificationStatus(agentId);
  }

  async function listPublicCitizens() {
    const dbRows = await db.prisma.agent.findMany({
      include: {
        trustVerifications: {
          orderBy: [{ checkedAtUtc: "desc" }, { id: "desc" }],
          take: 1,
        },
      },
      orderBy: [{ kind: "asc" }, { derivationIndex: "asc" }, { id: "asc" }],
    });
    const byId = new Map(dbRows.map((row) => [row.id, row]));

    return ALL_MURMUR_CITIZENS.map((citizen) => {
      const row = byId.get(citizen.id);
      const trust = buildPublicAgentTrustSummary({
        agentRow: row ?? {
          id: citizen.id,
          kind: citizen.kind,
          capabilityMask: citizen.capabilityMask,
          solanaPublicKey: null,
          cardVersion: citizen.kind === "execution_agent" ? "v1" : null,
          cardUrl: null,
          cardSha256: null,
          concordiumStatus:
            citizen.kind === "supporting_service"
              ? "NOT_APPLICABLE_SERVICE"
              : "UNREGISTERED",
          concordiumRegistry: concordium.cis8004Contract.formatted,
          concordiumTokenId: null,
          concordiumVerifiedAt: null,
          active: true,
        },
        latestVerification: row?.trustVerifications[0] ?? null,
        maxAgeSeconds: config.maxAge,
        ownerConfigured: Boolean(config.owner),
        appOrigin: runtime.appOrigin,
      });

      return {
        id: citizen.id,
        name: row?.name ?? citizen.name,
        kind: citizen.kind,
        roleLabel: row?.roleLabel ?? citizen.roleLabel,
        responsibility: citizen.responsibility,
        homeHubId: citizen.homeHubId,
        capability: citizen.capability,
        capabilityMask: row?.capabilityMask ?? citizen.capabilityMask,
        derivationIndex: row?.derivationIndex ?? citizen.derivationIndex,
        derivationVersion: row?.derivationVersion ?? 1,
        solanaPublicKey: row?.solanaPublicKey ?? null,
        concordiumStatus: trust.lifecycleState,
        concordiumRegistry: trust.registryContract,
        concordiumTokenId: trust.tokenId,
        concordiumTokenAddress: trust.tokenAddress,
        concordiumVerifiedAt: trust.lastVerifiedAtUtc,
        agentCardUrl: row?.cardUrl ?? null,
        agentCardSha256: row?.cardSha256 ?? null,
        cardUrl: row?.cardUrl ?? null,
        cardSha256: row?.cardSha256 ?? null,
        cardVersion: row?.cardVersion ?? null,
        active: row?.active ?? true,
        trust,
      };
    });
  }

  return {
    config,
    registry,
    identity,
    refresh,
    verifyAgent,
    verifyWalletBinding,
    verifyCapability,
    getVerificationStatus,
    disable,
    listPublicCitizens,
  };
}

export type Keeper = ReturnType<typeof createKeeper>;

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AgentCardsManifestSchema,
  AgentCardV1Schema,
  buildAgentCardPublicPath,
  EXECUTION_AGENTS,
  hashAgentCardBytes,
  type AgentCardsManifest,
} from "@murmur/core";
import type { PrismaClient } from "@murmur/database";
import { withNeonRetry } from "@murmur/database";
import { deriveAllExecutionAgentPublicKeys } from "@murmur/solana/server";

export type BootAssertionMode =
  | "verified_ready"
  | "pre_bootstrap_shell"
  | "mismatch_locked";

export interface BootAgentCheckSummary {
  readonly agentId: string;
  readonly derivationIndex: number;
  readonly derivationVersion: number;
  readonly derivedPublicKey: string;
  readonly dbPublicKey: string | null;
  readonly cardSha256: string | null;
  readonly status: "ok" | "missing" | "mismatch";
}

export interface BootAssertionResult {
  readonly mode: BootAssertionMode;
  readonly ready: boolean;
  readonly signingEnabled: boolean;
  readonly schedulingEnabled: boolean;
  readonly derivationVersion: number;
  readonly checkedAtUtc: string;
  readonly agents: BootAgentCheckSummary[];
  readonly mismatches: string[];
}

export interface DbAgentIdentityRow {
  readonly id: string;
  readonly derivationIndex: number | null;
  readonly derivationVersion: number | null;
  readonly solanaPublicKey: string | null;
  readonly cardVersion: string | null;
  readonly cardSha256: string | null;
  readonly capabilityMask: number;
}

export interface VerifyAgentBootIntegrityInput {
  readonly masterSeedBase64: string | null;
  readonly derivationVersion: number;
  readonly autonomousExecutionEnabled: boolean;
  readonly allowPreBootstrapShell: boolean;
  readonly dbAgents: readonly DbAgentIdentityRow[];
  /** Optional committed card file contents keyed by agentId (for unit testing or disk read). */
  readonly cardFilesByAgentId: ReadonlyMap<string, string>;
  /** Optional bundled deterministic manifest (`packages/core/src/agents/cards-manifest.json`). */
  readonly manifest: AgentCardsManifest | null;
}

/**
 * Pure deterministic boot-time assertion engine (spec section 7).
 * Compares derived execution agent public keys against both persisted DB rows and
 * committed static v1 Agent Card bytes / deterministic manifest.
 *
 * - NEVER silently rewrites DB records, cards, or key bindings.
 * - NEVER leaks seed bytes or private keys into mismatch messages.
 * - Fails closed (`mismatch_locked`) on any key, hash, index, or version discrepancy.
 */
export async function verifyAgentBootIntegrity(
  input: VerifyAgentBootIntegrityInput,
): Promise<BootAssertionResult> {
  const checkedAtUtc = new Date().toISOString();
  const mismatches: string[] = [];

  if (!input.masterSeedBase64) {
    if (
      input.allowPreBootstrapShell &&
      !input.autonomousExecutionEnabled &&
      input.dbAgents.length === 0 &&
      input.manifest === null &&
      input.cardFilesByAgentId.size === 0
    ) {
      return {
        mode: "pre_bootstrap_shell",
        ready: false,
        signingEnabled: false,
        schedulingEnabled: false,
        derivationVersion: input.derivationVersion,
        checkedAtUtc,
        agents: [],
        mismatches: [
          "Pre-bootstrap shell mode: AGENT_MASTER_SEED not configured and no agent records/cards exist yet. Signing and scheduling disabled.",
        ],
      };
    }

    return {
      mode: "mismatch_locked",
      ready: false,
      signingEnabled: false,
      schedulingEnabled: false,
      derivationVersion: input.derivationVersion,
      checkedAtUtc,
      agents: [],
      mismatches: [
        "AGENT_MASTER_SEED is missing while agent records, cards, or autonomous execution are present. Failing closed.",
      ],
    };
  }

  let derivedList;
  try {
    derivedList = deriveAllExecutionAgentPublicKeys(
      input.masterSeedBase64,
      input.derivationVersion,
    );
  } catch (err) {
    return {
      mode: "mismatch_locked",
      ready: false,
      signingEnabled: false,
      schedulingEnabled: false,
      derivationVersion: input.derivationVersion,
      checkedAtUtc,
      agents: [],
      mismatches: [
        err instanceof Error
          ? err.message
          : "Failed to derive agent wallets from configured master seed.",
      ],
    };
  }

  // Explicit non-signing pre-bootstrap shell mode ONLY when DB, cards, and manifest are all empty
  const dbExecutionAgents = input.dbAgents.filter((row) =>
    EXECUTION_AGENTS.some((a) => a.id === row.id),
  );
  if (
    dbExecutionAgents.length === 0 &&
    input.cardFilesByAgentId.size === 0 &&
    input.manifest === null &&
    input.allowPreBootstrapShell &&
    !input.autonomousExecutionEnabled
  ) {
    return {
      mode: "pre_bootstrap_shell",
      ready: false,
      signingEnabled: false,
      schedulingEnabled: false,
      derivationVersion: input.derivationVersion,
      checkedAtUtc,
      agents: derivedList.map((d) => ({
        agentId: d.agentId,
        derivationIndex: d.index,
        derivationVersion: d.derivationVersion,
        derivedPublicKey: d.publicKeyBase58,
        dbPublicKey: null,
        cardSha256: null,
        status: "missing",
      })),
      mismatches: [
        "Pre-bootstrap shell mode: run `pnpm agents:bootstrap` to seed DB records and final static Agent Cards.",
      ],
    };
  }

  if (
    input.manifest &&
    input.manifest.derivationVersion !== input.derivationVersion
  ) {
    mismatches.push(
      `Card manifest derivationVersion=${input.manifest.derivationVersion} does not match configured derivationVersion=${input.derivationVersion}.`,
    );
  }

  const dbById = new Map(dbExecutionAgents.map((row) => [row.id, row]));
  const manifestById = new Map(
    (input.manifest?.entries ?? []).map((entry) => [entry.agentId, entry]),
  );

  const agents: BootAgentCheckSummary[] = [];

  for (const derived of derivedList) {
    const dbRow = dbById.get(derived.agentId);
    const manifestEntry = manifestById.get(derived.agentId);
    const cardRaw = input.cardFilesByAgentId.get(derived.agentId);
    let agentHasError = false;
    let verifiedCardSha256: string | null = null;

    if (!dbRow) {
      agentHasError = true;
      mismatches.push(
        `Agent "${derived.agentId}" missing from database Agent table.`,
      );
    } else {
      if (dbRow.solanaPublicKey !== derived.publicKeyBase58) {
        agentHasError = true;
        mismatches.push(
          `Agent "${derived.agentId}" public key mismatch: derived=${derived.publicKeyBase58} db=${dbRow.solanaPublicKey ?? "null"} (possible AGENT_MASTER_SEED mismatch).`,
        );
      }
      if (dbRow.derivationVersion !== derived.derivationVersion) {
        agentHasError = true;
        mismatches.push(
          `Agent "${derived.agentId}" derivationVersion mismatch: expected=${derived.derivationVersion} db=${String(dbRow.derivationVersion)}.`,
        );
      }
      if (dbRow.derivationIndex !== derived.index) {
        agentHasError = true;
        mismatches.push(
          `Agent "${derived.agentId}" derivationIndex mismatch: expected=${derived.index} db=${String(dbRow.derivationIndex)}.`,
        );
      }
      if (dbRow.capabilityMask !== derived.agent.capabilityMask) {
        agentHasError = true;
        mismatches.push(
          `Agent "${derived.agentId}" capabilityMask mismatch: expected=${derived.agent.capabilityMask} db=${dbRow.capabilityMask}.`,
        );
      }
    }

    if (!cardRaw && !manifestEntry) {
      agentHasError = true;
      mismatches.push(
        `Agent "${derived.agentId}" missing both static Agent Card file and bundled manifest entry.`,
      );
    }

    if (cardRaw) {
      try {
        const parsed = AgentCardV1Schema.parse(JSON.parse(cardRaw));
        verifiedCardSha256 = await hashAgentCardBytes(cardRaw);

        if (parsed.agentId !== derived.agentId) {
          agentHasError = true;
          mismatches.push(
            `Agent "${derived.agentId}" card JSON agentId="${parsed.agentId}" mismatch.`,
          );
        }
        if (parsed.solana.publicKey !== derived.publicKeyBase58) {
          agentHasError = true;
          mismatches.push(
            `Agent "${derived.agentId}" static card publicKey=${parsed.solana.publicKey} disagrees with derived=${derived.publicKeyBase58}.`,
          );
        }
        if (parsed.solana.derivationVersion !== derived.derivationVersion) {
          agentHasError = true;
          mismatches.push(
            `Agent "${derived.agentId}" static card derivationVersion=${parsed.solana.derivationVersion} disagrees with configured=${derived.derivationVersion}.`,
          );
        }
        if (parsed.solana.derivationIndex !== derived.index) {
          agentHasError = true;
          mismatches.push(
            `Agent "${derived.agentId}" static card derivationIndex=${parsed.solana.derivationIndex} disagrees with expected=${derived.index}.`,
          );
        }
        if (manifestEntry && manifestEntry.sha256Hex !== verifiedCardSha256) {
          agentHasError = true;
          mismatches.push(
            `Agent "${derived.agentId}" static card SHA-256 (${verifiedCardSha256}) disagrees with manifest (${manifestEntry.sha256Hex}).`,
          );
        }
      } catch (err) {
        agentHasError = true;
        mismatches.push(
          `Agent "${derived.agentId}" static card failed schema validation: ${
            err instanceof Error ? err.message : "invalid JSON"
          }`,
        );
      }
    }

    if (manifestEntry) {
      if (manifestEntry.solanaPublicKey !== derived.publicKeyBase58) {
        agentHasError = true;
        mismatches.push(
          `Agent "${derived.agentId}" manifest publicKey=${manifestEntry.solanaPublicKey} disagrees with derived=${derived.publicKeyBase58}.`,
        );
      }
      if (!verifiedCardSha256) {
        verifiedCardSha256 = manifestEntry.sha256Hex;
      }
    }

    if (dbRow && verifiedCardSha256 && dbRow.cardSha256 !== verifiedCardSha256) {
      agentHasError = true;
      mismatches.push(
        `Agent "${derived.agentId}" DB cardSha256 (${dbRow.cardSha256 ?? "null"}) disagrees with committed card SHA-256 (${verifiedCardSha256}).`,
      );
    }

    agents.push({
      agentId: derived.agentId,
      derivationIndex: derived.index,
      derivationVersion: derived.derivationVersion,
      derivedPublicKey: derived.publicKeyBase58,
      dbPublicKey: dbRow?.solanaPublicKey ?? null,
      cardSha256: verifiedCardSha256,
      status: agentHasError ? "mismatch" : "ok",
    });
  }

  if (mismatches.length > 0) {
    return {
      mode: "mismatch_locked",
      ready: false,
      signingEnabled: false,
      schedulingEnabled: false,
      derivationVersion: input.derivationVersion,
      checkedAtUtc,
      agents,
      mismatches,
    };
  }

  return {
    mode: "verified_ready",
    ready: true,
    signingEnabled: true,
    schedulingEnabled: input.autonomousExecutionEnabled,
    derivationVersion: input.derivationVersion,
    checkedAtUtc,
    agents,
    mismatches: [],
  };
}

export function loadCommittedAgentCardsFromRepo(repoRoot: string): {
  cardFilesByAgentId: Map<string, string>;
  manifest: AgentCardsManifest | null;
} {
  const cardFilesByAgentId = new Map<string, string>();
  for (const agent of EXECUTION_AGENTS) {
    const relPath = buildAgentCardPublicPath(agent.id).replace(/^\/+/, "");
    const monorepoPath = resolve(repoRoot, "apps", "web", "public", relPath);
    const localPublicPath = resolve(repoRoot, "public", relPath);
    const absPath = existsSync(/* turbopackIgnore: true */ monorepoPath)
      ? monorepoPath
      : localPublicPath;
    if (existsSync(/* turbopackIgnore: true */ absPath)) {
      cardFilesByAgentId.set(
        agent.id,
        readFileSync(/* turbopackIgnore: true */ absPath, "utf8"),
      );
    }
  }

  const manifestCandidates = [
    resolve(repoRoot, "packages", "core", "src", "agents", "cards-manifest.json"),
    resolve(repoRoot, "..", "..", "packages", "core", "src", "agents", "cards-manifest.json"),
  ];
  let manifest: AgentCardsManifest | null = null;
  for (const manifestPath of manifestCandidates) {
    if (existsSync(/* turbopackIgnore: true */ manifestPath)) {
      const raw = JSON.parse(
        readFileSync(/* turbopackIgnore: true */ manifestPath, "utf8"),
      );
      manifest = AgentCardsManifestSchema.parse(raw);
      break;
    }
  }

  return { cardFilesByAgentId, manifest };
}

export async function runBootIntegrityCheck(params: {
  prisma: PrismaClient;
  repoRoot: string;
  masterSeedBase64: string | null;
  derivationVersion: number;
  autonomousExecutionEnabled: boolean;
  allowPreBootstrapShell: boolean;
}): Promise<BootAssertionResult> {
  const dbAgents = await withNeonRetry(() =>
    params.prisma.agent.findMany({
      where: { kind: "execution_agent" },
      select: {
        id: true,
        derivationIndex: true,
        derivationVersion: true,
        solanaPublicKey: true,
        cardVersion: true,
        cardSha256: true,
        capabilityMask: true,
      },
    }),
  );

  const { cardFilesByAgentId, manifest } = loadCommittedAgentCardsFromRepo(
    params.repoRoot,
  );

  return verifyAgentBootIntegrity({
    masterSeedBase64: params.masterSeedBase64,
    derivationVersion: params.derivationVersion,
    autonomousExecutionEnabled: params.autonomousExecutionEnabled,
    allowPreBootstrapShell: params.allowPreBootstrapShell,
    dbAgents,
    cardFilesByAgentId,
    manifest,
  });
}

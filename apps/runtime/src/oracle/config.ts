import { parseBooleanSwitch } from "@murmur/core";
import { PublicKey } from "@murmur/solana/client";
import { parseServerSecretKeypair, type Keypair } from "@murmur/solana/server";

export interface OracleRuntimeConfig {
  readonly discoveryEnabled: boolean;
  readonly evaluationEnabled: boolean;
  readonly discoveryIntervalSeconds: number;
  readonly settlementPollIntervalSeconds: number;
  readonly reconciliationIntervalSeconds: number;
  readonly maxConcurrentJobs: number;
  readonly evidenceMaxRetries: number;
  readonly appealAuthorityPubkey: string | null;
  readonly keeperFeePayer: Keypair | null;
  readonly adminSecret: string | null;
  readonly pythApiUrl: string;
  readonly pythApiKey: string;
  readonly aiSummariesEnabled: boolean;
}

function boundedInt(
  env: Record<string, string | undefined>,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid ${key}="${raw}". Expected integer in [${min}, ${max}].`);
  }
  return parsed;
}

export function parseOracleRuntimeConfig(
  env: Record<string, string | undefined>,
): OracleRuntimeConfig {
  const appealRaw = env.APPEAL_AUTHORITY_PUBKEY?.trim() || null;
  let appealAuthorityPubkey: string | null = null;
  if (appealRaw) {
    appealAuthorityPubkey = new PublicKey(appealRaw).toBase58();
  }

  const keeperRaw = env.KEEPER_PRIVATE_KEY?.trim() || null;
  const keeperFeePayer = keeperRaw
    ? parseServerSecretKeypair(keeperRaw, "KEEPER_PRIVATE_KEY")
    : null;

  return {
    discoveryEnabled: parseBooleanSwitch(env.ENABLE_ORACLE_DISCOVERY, false),
    evaluationEnabled: parseBooleanSwitch(env.ENABLE_ORACLE_EVALUATION, false),
    discoveryIntervalSeconds: boundedInt(
      env,
      "ORACLE_DISCOVERY_INTERVAL_SECONDS",
      30,
      10,
      3600,
    ),
    settlementPollIntervalSeconds: boundedInt(
      env,
      "SETTLEMENT_POLL_INTERVAL_SECONDS",
      20,
      10,
      3600,
    ),
    reconciliationIntervalSeconds: boundedInt(
      env,
      "ORACLE_RECONCILIATION_INTERVAL_SECONDS",
      30,
      10,
      3600,
    ),
    maxConcurrentJobs: boundedInt(env, "ORACLE_MAX_CONCURRENT_JOBS", 3, 1, 10),
    evidenceMaxRetries: boundedInt(env, "ORACLE_EVIDENCE_MAX_RETRIES", 5, 0, 10),
    appealAuthorityPubkey,
    keeperFeePayer,
    adminSecret: env.ADMIN_API_SECRET?.trim() || null,
    pythApiUrl: env.PYTH_API_URL?.trim() || "https://pyth.dourolabs.app/hermes",
    pythApiKey: env.PYTH_API_KEY?.trim() || "",
    aiSummariesEnabled: parseBooleanSwitch(env.ENABLE_ORACLE_AI_SUMMARIES, false),
  };
}

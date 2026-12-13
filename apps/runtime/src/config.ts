import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  parseAppStage,
  parseBooleanSwitch,
  type AppStage,
} from "@murmur/core";
import {
  validateNeonDatabaseConfig,
  type NeonDatabaseConfig,
} from "@murmur/database";
import { SOLANA_DEVNET_GENESIS_HASH } from "@murmur/solana/client";
import { readReputationLocation, type ReputationLocation } from "./reputation/location";
import {
  decodeAndValidateMasterSeed,
  validateDerivationVersion,
} from "@murmur/solana/server";

export interface RuntimeConfig {
  readonly port: number;
  readonly host: string;
  readonly appStage: AppStage;
  readonly appOrigin: string;
  readonly allowedOrigin: string;
  readonly radarEnabled?: boolean;
  readonly radarMarketCreation?: boolean;
  readonly autonomousExecutionEnabled: boolean;
  readonly allowPreBootstrapShell: boolean;
  readonly qaAllowlist: readonly string[];
  readonly openQaTrading?: boolean;
  readonly database: NeonDatabaseConfig;
  readonly orbitflareRpcUrl: string;
  readonly orbitflareWsUrl: string | null;
  readonly expectedDevnetGenesisHash: string;
  readonly agentMasterSeedBase64: string | null;
  readonly agentDerivationVersion: number;
  readonly reputation?: ReputationLocation | null;
}

export function loadLocalEnvFallback(repoRoot: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (process.env.VERCEL === "1") {
    return result;
  }
  for (const filename of [".env", ".env.local"]) {
    const filePath = resolve(repoRoot, filename);
    if (!existsSync(/* turbopackIgnore: true */ filePath)) continue;
    for (const rawLine of readFileSync(/* turbopackIgnore: true */ filePath, "utf8").split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      result[key] = val;
    }
  }
  return result;
}

export function parseRuntimeConfig(
  env: Record<string, string | undefined>,
): RuntimeConfig {
  const portRaw = env.PORT?.trim() || "4000";
  const port = Number.parseInt(portRaw, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT "${portRaw}".`);
  }

  const appStage = parseAppStage(env.NEXT_PUBLIC_APP_STAGE);
  const autonomousExecutionEnabled = parseBooleanSwitch(
    env.ENABLE_AUTONOMOUS_EXECUTION,
    false,
  );
  const allowPreBootstrapShell = parseBooleanSwitch(
    env.ALLOW_PRE_BOOTSTRAP_SHELL,
    true,
  );

  const database = validateNeonDatabaseConfig(env);

  const orbitflareRpcUrl = env.ORBITFLARE_RPC_URL?.trim();
  if (!orbitflareRpcUrl) {
    throw new Error("ORBITFLARE_RPC_URL is required for @murmur/runtime.");
  }
  // Validate URL shape without echoing raw query string in errors
  try {
    new URL(orbitflareRpcUrl);
  } catch {
    throw new Error("ORBITFLARE_RPC_URL is not a valid URL.");
  }

  const orbitflareWsUrl = env.ORBITFLARE_WS_URL?.trim() || null;
  const expectedDevnetGenesisHash =
    env.SOLANA_DEVNET_GENESIS_HASH?.trim() || SOLANA_DEVNET_GENESIS_HASH;
  if (expectedDevnetGenesisHash !== SOLANA_DEVNET_GENESIS_HASH) {
    throw new Error(
      "SOLANA_DEVNET_GENESIS_HASH does not match Solana devnet genesis. Mainnet is forbidden.",
    );
  }

  const agentDerivationVersion = validateDerivationVersion(
    env.AGENT_WALLET_DERIVATION_VERSION,
  );

  const rawMasterSeed = env.AGENT_MASTER_SEED?.trim() || null;
  if (rawMasterSeed) {
    decodeAndValidateMasterSeed(rawMasterSeed);
  } else if (autonomousExecutionEnabled) {
    throw new Error(
      "AGENT_MASTER_SEED is required when ENABLE_AUTONOMOUS_EXECUTION=true.",
    );
  }

  const vercelHost =
    env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || env.VERCEL_URL?.trim();
  const isVercel = env.VERCEL === "1" || Boolean(vercelHost);
  const isLocalOrigin = (raw: string | undefined) =>
    Boolean(raw && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(raw));
  const inferredOrigin = vercelHost
    ? vercelHost.startsWith("http")
      ? vercelHost
      : `https://${vercelHost}`
    : "http://localhost:3000";
  const rawAppOrigin = env.NEXT_PUBLIC_APP_URL?.trim();
  const appOrigin = (
    (isVercel && isLocalOrigin(rawAppOrigin) ? undefined : rawAppOrigin) ||
    inferredOrigin
  ).replace(/\/+$/, "");
  const rawAllowedOrigin = env.RUNTIME_ALLOWED_ORIGIN?.trim();
  const allowedOrigin = (
    (isVercel && isLocalOrigin(rawAllowedOrigin) ? undefined : rawAllowedOrigin) ||
    appOrigin
  ).replace(/\/+$/, "");

  const qaAllowlist = (env.QA_ALLOWLISTED_WALLETS ?? "")
    .split(",")
    .map((w) => w.trim())
    .filter((w) => w.length > 0);
  const openQaTrading = parseBooleanSwitch(env.ALLOW_OPEN_QA_TRADING, false);

  return {
    port,
    host: "0.0.0.0",
    appStage,
    appOrigin,
    allowedOrigin,
    radarEnabled: env.RADAR_ENABLED === "true",
    radarMarketCreation: env.RADAR_ENABLED === "true" && env.RADAR_MARKET_CREATION === "true",
    autonomousExecutionEnabled,
    allowPreBootstrapShell,
    qaAllowlist,
    openQaTrading,
    database,
    orbitflareRpcUrl,
    orbitflareWsUrl,
    expectedDevnetGenesisHash,
    agentMasterSeedBase64: rawMasterSeed,
    agentDerivationVersion,
    reputation: readReputationLocation(env),
  };
}

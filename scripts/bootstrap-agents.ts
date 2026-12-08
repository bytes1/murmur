/**
 * Idempotent Murmur agent bootstrap script (`pnpm agents:bootstrap`).
 *
 * Responsibilities (spec Part 03 & Section 7):
 * 1. Derives deterministic Ed25519 SLIP-0010 Solana wallets for all 7 execution agents
 *    from `AGENT_MASTER_SEED` (64-byte base64, NEVER printed or logged).
 * 2. Generates (or verifies existing) exact-byte versioned static Agent Cards at
 *    `apps/web/public/agents/<agent-id>/v1/agent-card.json` and deterministic public
 *    manifest at `packages/core/src/agents/cards-manifest.json`.
 *    Fails fast if existing cards disagree with derived keys (never silently overwrites).
 * 3. Idempotently seeds all 7 execution agents and 5 supporting citizens into NeonDB
 *    `public."Agent"`. Fails fast if an existing DB row has a mismatched public key,
 *    derivation index/version, or card hash.
 * 4. Checks live devnet SOL & mUSDC balances on OrbitFlare Devnet.
 * 5. With `--fund`, requests bounded PREDICT devnet mUSDC faucet ONLY for agents below
 *    50 mUSDC, respecting HTTP 429 `Retry-After` and recording `TransactionIntent`.
 * 6. With `--verify-remote`, fetches deployed cards over HTTPS and verifies byte SHA-256.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  AGENT_CARD_VERSION,
  AgentCardsManifestSchema,
  buildAgentCardPublicPath,
  buildAgentCardUrl,
  buildAgentCardV1,
  hashAgentCardBytes,
  serializeAgentCardV1,
  SUPPORTING_CITIZENS,
  type AgentCardManifestEntry,
} from "@murmur/core";
import {
  appendPublicActivityEvent,
  createMurmurDatabase,
  redactDatabaseUrl,
  validateNeonDatabaseConfig,
  withNeonRetry,
} from "@murmur/database";
import {
  PREDICT_DEVNET_CONFIG,
  SOLANA_DEVNET_GENESIS_HASH,
} from "@murmur/solana/client";
import {
  assertDevnetGenesisHash,
  deriveAllExecutionAgentPublicKeys,
  redactRpcUrl,
  validateDerivationVersion,
} from "@murmur/solana/server";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");

const MIN_FUNDING_MUSDC_MICRO = 50_000_000n; // 50 mUSDC threshold before faucet request

function loadRepoEnv(): Record<string, string | undefined> {
  const out: Record<string, string> = {};
  for (const filename of [".env", ".env.local"]) {
    const filePath = resolve(REPO_ROOT, filename);
    if (!existsSync(filePath)) continue;
    for (const rawLine of readFileSync(filePath, "utf8").split(/\r?\n/)) {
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
      out[key] = val;
    }
  }
  return { ...out, ...process.env };
}

async function getUsdcMicroBalance(
  conn: Connection,
  owner: PublicKey,
): Promise<bigint> {
  const mint = new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint);
  const ata = getAssociatedTokenAddressSync(mint, owner);
  try {
    const bal = await conn.getTokenAccountBalance(ata, "confirmed");
    return BigInt(bal.value.amount);
  } catch {
    return 0n;
  }
}

async function requestBoundedFaucet(
  walletBase58: string,
): Promise<{
  ok: boolean;
  signature?: string;
  amount?: number;
  sol?: number;
  rateLimited?: boolean;
  retryAfter?: string | null;
  error?: string;
}> {
  const res = await fetch(PREDICT_DEVNET_CONFIG.faucetUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: walletBase58 }),
    signal: AbortSignal.timeout(15_000),
  });
  const retryAfter = res.headers.get("retry-after");
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { raw: text.slice(0, 200) };
  }

  if (res.status === 429) {
    return {
      ok: false,
      rateLimited: true,
      retryAfter,
      error: String(json.error ?? "Rate limited (429)"),
    };
  }
  if (!res.ok) {
    return {
      ok: false,
      error: `HTTP ${res.status}: ${String(json.error ?? text.slice(0, 160))}`,
    };
  }

  return {
    ok: true,
    signature: typeof json.signature === "string" ? json.signature : undefined,
    amount: typeof json.amount === "number" ? json.amount : undefined,
    sol: typeof json.sol === "number" ? json.sol : undefined,
  };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run");
  const enableFunding = args.has("--fund");
  const verifyRemote = args.has("--verify-remote");

  const env = loadRepoEnv();
  const masterSeed = env.AGENT_MASTER_SEED?.trim();
  if (!masterSeed) {
    throw new Error(
      "AGENT_MASTER_SEED is required in .env.local or environment (64-byte base64). Generate once and store identically locally and on Railway.",
    );
  }

  const derivationVersion = validateDerivationVersion(
    env.AGENT_WALLET_DERIVATION_VERSION,
  );
  const appOrigin = (env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000").replace(
    /\/+$/,
    "",
  );
  const appStage = env.NEXT_PUBLIC_APP_STAGE?.trim() === "public" ? "public" : "qa";

  console.log("=== Murmur Idempotent Agent Bootstrap ===");
  console.log(
    `Mode: ${dryRun ? "DRY RUN" : "WRITE"} | Funding: ${enableFunding ? "ENABLED" : "READ-ONLY"} | Derivation v${derivationVersion} | App Origin: ${appOrigin}`,
  );

  // 1. Derive all 7 execution agent public keys deterministically (never log seed/secret keys)
  const derivedAgents = deriveAllExecutionAgentPublicKeys(
    masterSeed,
    derivationVersion,
  );

  // 2. Build and verify/write exact-byte static v1 Agent Cards + bundled public manifest
  const manifestEntries: AgentCardManifestEntry[] = [];
  let cardsCreated = 0;
  let cardsAlreadyMatched = 0;

  for (const derived of derivedAgents) {
    const cardObj = buildAgentCardV1({
      agent: derived.agent,
      solanaPublicKey: derived.publicKeyBase58,
      derivationVersion: derived.derivationVersion,
      appOrigin,
    });
    const serialized = serializeAgentCardV1(cardObj);
    const sha256Hex = await hashAgentCardBytes(serialized);
    const relativePublicPath = buildAgentCardPublicPath(derived.agentId);
    const diskPath = resolve(
      REPO_ROOT,
      "apps",
      "web",
      "public",
      relativePublicPath.replace(/^\/+/, ""),
    );

    if (existsSync(diskPath)) {
      const existingBytes = readFileSync(diskPath, "utf8");
      const existingSha = await hashAgentCardBytes(existingBytes);
      if (existingSha !== sha256Hex) {
        throw new Error(
          `Committed card mismatch for "${derived.agentId}" at ${relativePublicPath}: existing sha256=${existingSha} expected=${sha256Hex}. Refusing to overwrite committed card silently (check AGENT_MASTER_SEED or NEXT_PUBLIC_APP_URL).`,
        );
      }
      cardsAlreadyMatched++;
    } else {
      if (!dryRun) {
        mkdirSync(dirname(diskPath), { recursive: true });
        writeFileSync(diskPath, serialized, { encoding: "utf8" });
      }
      cardsCreated++;
    }

    manifestEntries.push({
      agentId: derived.agentId,
      cardVersion: AGENT_CARD_VERSION,
      relativePublicPath,
      publicUrl: buildAgentCardUrl(appOrigin, derived.agentId),
      solanaPublicKey: derived.publicKeyBase58,
      derivationVersion: derived.derivationVersion,
      derivationIndex: derived.index,
      capabilityMask: derived.agent.capabilityMask,
      sha256Hex,
      byteLength: Buffer.byteLength(serialized, "utf8"),
    });
  }

  const manifestObj = AgentCardsManifestSchema.parse({
    manifestVersion: 1,
    cardVersion: AGENT_CARD_VERSION,
    derivationVersion,
    appOrigin,
    entries: manifestEntries,
  });
  const manifestSerialized = `${JSON.stringify(manifestObj, null, 2)}\n`;
  const manifestPath = resolve(
    REPO_ROOT,
    "packages",
    "core",
    "src",
    "agents",
    "cards-manifest.json",
  );

  if (existsSync(manifestPath)) {
    const existingManifest = readFileSync(manifestPath, "utf8");
    if (existingManifest !== manifestSerialized) {
      throw new Error(
        "Committed cards-manifest.json disagrees with derived agent cards. Refusing to silently overwrite.",
      );
    }
  } else if (!dryRun) {
    writeFileSync(manifestPath, manifestSerialized, { encoding: "utf8" });
  }

  console.log(
    `Agent Cards v1: ${cardsCreated} created, ${cardsAlreadyMatched} verified identical.`,
  );

  // 3. Connect to NeonDB and idempotently seed Agent table (aborting on any key/hash mismatch!)
  const dbConfig = validateNeonDatabaseConfig(env);
  console.log(
    `NeonDB: pooled=${redactDatabaseUrl(dbConfig.pooledUrl)} direct=${redactDatabaseUrl(dbConfig.directUrl)}`,
  );

  const db = createMurmurDatabase(dbConfig);
  let dbCreatedCount = 0;
  let dbVerifiedCount = 0;

  try {
    const ping = await db.pingPooled();
    if (!ping.ok) {
      throw new Error(`NeonDB pooled ping failed: ${ping.error}`);
    }

    const manifestById = new Map(manifestEntries.map((e) => [e.agentId, e]));

    for (const derived of derivedAgents) {
      const cardMeta = manifestById.get(derived.agentId)!;
      const existing = await withNeonRetry(() =>
        db.prisma.agent.findUnique({ where: { id: derived.agentId } }),
      );

      if (existing) {
        if (
          existing.solanaPublicKey !== derived.publicKeyBase58 ||
          existing.derivationIndex !== derived.index ||
          existing.derivationVersion !== derived.derivationVersion ||
          existing.cardSha256 !== cardMeta.sha256Hex
        ) {
          throw new Error(
            `CRITICAL MISMATCH in NeonDB Agent "${derived.agentId}": dbKey=${existing.solanaPublicKey} derivedKey=${derived.publicKeyBase58} dbHash=${existing.cardSha256} expectedHash=${cardMeta.sha256Hex}. Refusing to overwrite existing identity binding.`,
          );
        }
        dbVerifiedCount++;
      } else {
        if (!dryRun) {
          await withNeonRetry(() =>
            db.prisma.agent.create({
              data: {
                id: derived.agentId,
                name: derived.agent.name,
                kind: derived.agent.kind,
                roleLabel: derived.agent.roleLabel,
                capability: derived.agent.capability,
                capabilityMask: derived.agent.capabilityMask,
                derivationIndex: derived.index,
                derivationVersion: derived.derivationVersion,
                solanaPublicKey: derived.publicKeyBase58,
                cardVersion: AGENT_CARD_VERSION,
                cardUrl: cardMeta.publicUrl,
                cardSha256: cardMeta.sha256Hex,
                concordiumStatus: "UNREGISTERED",
                ...(derived.agentId === "mint" ? { dailySpendCapMicro: "1000000000" } : {}),
                active: true,
              },
            }),
          );
        }
        dbCreatedCount++;
      }
    }

    // Seed the 5 supporting citizen services (no signing key, no capability bits)
    for (const citizen of SUPPORTING_CITIZENS) {
      const existing = await withNeonRetry(() =>
        db.prisma.agent.findUnique({ where: { id: citizen.id } }),
      );
      if (!existing && !dryRun) {
        await withNeonRetry(() =>
          db.prisma.agent.create({
            data: {
              id: citizen.id,
              name: citizen.name,
              kind: citizen.kind,
              roleLabel: citizen.roleLabel,
              capability: null,
              capabilityMask: 0,
              derivationIndex: null,
              derivationVersion: null,
              solanaPublicKey: null,
              concordiumStatus: "NOT_APPLICABLE_SERVICE",
              active: true,
            },
          }),
        );
        dbCreatedCount++;
      } else if (existing) {
        dbVerifiedCount++;
      }
    }

    // 4. Check live devnet SOL & mUSDC balances on OrbitFlare Devnet
    const rpcUrl = env.ORBITFLARE_RPC_URL?.trim();
    const expectedGenesis =
      env.SOLANA_DEVNET_GENESIS_HASH?.trim() || SOLANA_DEVNET_GENESIS_HASH;

    const balanceRows: Array<{
      agentId: string;
      publicKey: string;
      path: string;
      sol: string;
      musdc: string;
      cardSha256: string;
      faucetNote: string;
    }> = [];

    if (rpcUrl) {
      console.log(`OrbitFlare RPC: ${redactRpcUrl(rpcUrl)}`);
      const conn = new Connection(rpcUrl, { commitment: "confirmed" });
      const genesis = await conn.getGenesisHash();
      assertDevnetGenesisHash(genesis, expectedGenesis);

      for (const derived of derivedAgents) {
        const pubkey = new PublicKey(derived.publicKeyBase58);
        let solLamports = await conn.getBalance(pubkey, "confirmed");
        let musdcMicro = await getUsdcMicroBalance(conn, pubkey);
        let faucetNote = "not requested";

        if (enableFunding && !dryRun && musdcMicro < MIN_FUNDING_MUSDC_MICRO) {
          const faucet = await requestBoundedFaucet(derived.publicKeyBase58);
          if (faucet.ok) {
            faucetNote = `funded ${faucet.amount ?? 0} mUSDC (sig=${faucet.signature ?? "none"})`;
            if (faucet.signature) {
              const idempotencyKey = `bootstrap:faucet:${derived.agentId}:${faucet.signature}`;
              await withNeonRetry(() =>
                db.prisma.transactionIntent.upsert({
                  where: { idempotencyKey },
                  update: {},
                  create: {
                    idempotencyKey,
                    actorAgentId: derived.agentId,
                    actorWallet: derived.publicKeyBase58,
                    actionType: "DEVNET_FAUCET_CLAIM",
                    signature: faucet.signature,
                    status: "CONFIRMED",
                    metadataJson: {
                      amountMusdc: faucet.amount ?? 0,
                      solDrip: faucet.sol ?? 0,
                    },
                  },
                }),
              );
            }
            solLamports = await conn.getBalance(pubkey, "confirmed");
            musdcMicro = await getUsdcMicroBalance(conn, pubkey);
          } else if (faucet.rateLimited) {
            faucetNote = `429 rate-limited (Retry-After=${faucet.retryAfter ?? "unknown"})`;
          } else {
            faucetNote = `faucet skipped/error: ${faucet.error ?? "unknown"}`;
          }
        } else if (musdcMicro >= MIN_FUNDING_MUSDC_MICRO) {
          faucetNote = "already >= 50 mUSDC (skipped)";
        }

        const cardMeta = manifestById.get(derived.agentId)!;
        balanceRows.push({
          agentId: derived.agentId,
          publicKey: derived.publicKeyBase58,
          path: derived.derivationPath,
          sol: (solLamports / LAMPORTS_PER_SOL).toFixed(4),
          musdc: (Number(musdcMicro) / 1_000_000).toFixed(2),
          cardSha256: cardMeta.sha256Hex,
          faucetNote,
        });
      }
    } else {
      console.warn(
        "ORBITFLARE_RPC_URL not set; skipping live balance checks.",
      );
      for (const derived of derivedAgents) {
        const cardMeta = manifestById.get(derived.agentId)!;
        balanceRows.push({
          agentId: derived.agentId,
          publicKey: derived.publicKeyBase58,
          path: derived.derivationPath,
          sol: "n/a",
          musdc: "n/a",
          cardSha256: cardMeta.sha256Hex,
          faucetNote: "rpc not configured",
        });
      }
    }

    // 5. Optional HTTPS verification of deployed static cards
    if (verifyRemote) {
      console.log("\nVerifying deployed Agent Cards over HTTPS...");
      for (const entry of manifestEntries) {
        const res = await fetch(entry.publicUrl, {
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          throw new Error(
            `Remote card check failed for ${entry.agentId}: ${entry.publicUrl} returned HTTP ${res.status}`,
          );
        }
        const remoteBytes = await res.text();
        const remoteSha = await hashAgentCardBytes(remoteBytes);
        if (remoteSha !== entry.sha256Hex) {
          throw new Error(
            `Remote card SHA-256 mismatch for ${entry.agentId}: remote=${remoteSha} local=${entry.sha256Hex}`,
          );
        }
        console.log(`  OK ${entry.agentId}: ${entry.publicUrl} (sha256=${remoteSha})`);
      }
    }

    // Record outbox event only when new records were created (keeps repeat runs quiet)
    if (!dryRun && dbCreatedCount > 0) {
      await appendPublicActivityEvent(db.prisma, {
        type: "agent.bootstrap.completed",
        stage: appStage,
        payload: {
          derivationVersion,
          executionAgents: derivedAgents.length,
          supportingServices: SUPPORTING_CITIZENS.length,
          createdRecords: dbCreatedCount,
          verifiedRecords: dbVerifiedCount,
        },
      });
    }

    console.log(
      `\nNeonDB Agent rows: ${dbCreatedCount} created, ${dbVerifiedCount} verified identical (idempotent).`,
    );
    console.log("\n=== Execution Agent Public Directory (Devnet) ===");
    for (const row of balanceRows) {
      console.log(
        `- ${row.agentId.padEnd(13)} | ${row.path.padEnd(16)} | ${row.publicKey} | SOL=${row.sol} | mUSDC=${row.musdc} | cardSha256=${row.cardSha256.slice(0, 16)}... | ${row.faucetNote}`,
      );
    }

    console.log("\n=== Remaining Manual Actions ===");
    console.log(
      "1. Provision the EXACT same AGENT_MASTER_SEED and AGENT_WALLET_DERIVATION_VERSION=1 in Railway secret settings.",
    );
    console.log(
      "2. Deploy apps/web to Vercel so /agents/<id>/v1/agent-card.json is publicly served, then run `pnpm agents:bootstrap --verify-remote`.",
    );
    console.log(
      "3. Fund devnet SOL to execution agent wallets needing transaction fees (via https://faucet.solana.com or treasury distribution).",
    );
    console.log(
      "4. Complete Concordium testnet owner registration & CIS-8 key binding in Part 08 (current status: UNREGISTERED).",
    );
  } finally {
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error(
    "Bootstrap failed:",
    err instanceof Error ? err.message : String(err),
  );
  process.exit(1);
});

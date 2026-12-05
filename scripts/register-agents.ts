/**
 * Idempotent Concordium TestNet CIS-8 + CIS-8004 Agent Registration Script (`pnpm agents:register`).
 *
 * Priority order (Part 08 Section 13):
 *   atlas -> mint -> oracle-alpha -> oracle-beta -> oracle-gamma -> bull -> bear
 *
 * Flags:
 *   --agent <id>       Process a single execution agent
 *   --status           Read-only status check without preparing/submitting transactions
 *   --dry-run          Validate deployed cards and prepare CIS-8/CIS-8004 payloads without submitting
 *   --export-dir <dir> Write unsigned binary parameter files + manual owner signing bundle
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { localMcpTransport } from "./concordium-mcp-transport";
import type { PreparedConcordiumContractUpdate } from "../packages/concordium/src/index";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");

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

function readArgValue(argv: readonly string[], flag: string): string | null {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < argv.length) {
    return argv[idx + 1]!.trim();
  }
  return null;
}

async function main() {
  const argv = process.argv.slice(2);
  const statusOnly = argv.includes("--status");
  const dryRun = argv.includes("--dry-run");
  const singleAgent = readArgValue(argv, "--agent");
  const exportDirArg = readArgValue(argv, "--export-dir");

  const [
    coreMod,
    dbMod,
    concordiumMod,
    solanaServerMod,
    bootMod,
    configMod,
  ] = await Promise.all([
    import("../packages/core/src/index"),
    import("../packages/database/src/index"),
    import("../packages/concordium/src/index"),
    import("../packages/solana/src/server/index"),
    import("../apps/runtime/src/agents/boot-assertions"),
    import("../apps/runtime/src/config"),
  ]);

  const { AGENT_REGISTRATION_PRIORITY, EXECUTION_AGENTS } = coreMod;
  const { createMurmurDatabase, validateNeonDatabaseConfig } = dbMod;
  const {
    CONCORDIUM_TESTNET_CONFIG,
    ConcordiumRegistry,
    TrustFault,
    buildManualConcordiumApprovalBundle,
    loadConcordiumWalletExport,
    readConcordiumConfig,
    reconcileConcordiumUpdate,
    signCis8CanonicalBytes,
    solanaExternalKey,
    submitPreparedConcordiumUpdate,
    verifyConcordiumGrpcTestnet,
    verifyDeployedCard,
  } = concordiumMod;
  const { deriveSolanaKeypairFromMasterSeed } = solanaServerMod;
  const { runBootIntegrityCheck } = bootMod;
  const { parseRuntimeConfig } = configMod;

  const env = loadRepoEnv();
  const runtimeConfig = parseRuntimeConfig(env);
  const concordiumConfig = readConcordiumConfig(env);
  const dbConfig = validateNeonDatabaseConfig(env);

  const targetIds = singleAgent
    ? [singleAgent]
    : [...AGENT_REGISTRATION_PRIORITY];
  for (const id of targetIds) {
    if (!EXECUTION_AGENTS.some((a) => a.id === id)) {
      throw new Error(
        `Unknown or non-execution agent "${id}". Supporting services (${id}) are not registered on Concordium.`,
      );
    }
  }

  console.log("=== Murmur Concordium TestNet Agent Registration ===");
  console.log(
    `Mode: ${statusOnly ? "STATUS" : dryRun ? "DRY-RUN" : "EXECUTE"} | App Origin: ${runtimeConfig.appOrigin} | Concordium: ${CONCORDIUM_TESTNET_CONFIG.cis8004Contract.formatted} / CIS-8 ${CONCORDIUM_TESTNET_CONFIG.cis8Contract.formatted}`,
  );

  const db = createMurmurDatabase(dbConfig);
  const ownerLock = !statusOnly && !dryRun && (concordiumConfig.walletExportJson || concordiumConfig.walletExportPath)
    ? await db.directPool.connect() : null;
  let locked = false;
  try {
    if (ownerLock) {
      locked = !!(await ownerLock.query<{ acquired: boolean }>("SELECT pg_try_advisory_lock(8004, 99) AS acquired")).rows[0]?.acquired;
      if (!locked) throw new TrustFault("CONCORDIUM_REGISTRATION_BUSY");
    }
    const boot = await runBootIntegrityCheck({
      prisma: db.prisma,
      repoRoot: REPO_ROOT,
      masterSeedBase64: runtimeConfig.agentMasterSeedBase64,
      derivationVersion: runtimeConfig.agentDerivationVersion,
      autonomousExecutionEnabled: false,
      allowPreBootstrapShell: false,
    });
    if (boot.mode !== "verified_ready" || !runtimeConfig.agentMasterSeedBase64) {
      throw new Error(
        `Boot integrity check failed (${boot.mode}): ${boot.mismatches.join("; ")}`,
      );
    }

    const registry = new ConcordiumRegistry(localMcpTransport(argv));
    const [mcpNet, grpcNet] = await Promise.all([
      registry.assertTestnet(),
      statusOnly || dryRun ? Promise.resolve(null) : verifyConcordiumGrpcTestnet(concordiumConfig.grpcEndpoint),
    ]);
    console.log(
      `Concordium TestNet verified: MCP block=${mcpNet.blockHeight}${grpcNet ? ` | gRPC finalized=${grpcNet.lastFinalizedBlockHeight}` : ""}`,
    );

    const walletExportRaw = statusOnly || dryRun ? null : loadConcordiumWalletExport(concordiumConfig);
    const blockers: string[] = [];

    if (!concordiumConfig.owner) {
      blockers.push(
        "CONCORDIUM_OWNER_ACCOUNT is not configured in .env.local (expected Concordium TestNet Base58 account address).",
      );
    }
    if (!runtimeConfig.appOrigin.startsWith("https://")) {
      blockers.push(
        `NEXT_PUBLIC_APP_URL (${runtimeConfig.appOrigin}) is not an HTTPS deployment origin. Deploy apps/web to Vercel first so /agents/<id>/v1/agent-card.json is publicly reachable.`,
      );
    }

    for (const agentId of targetIds) {
      const row = await db.prisma.agent.findUniqueOrThrow({
        where: { id: agentId },
      });
      const check = boot.agents.find((a) => a.agentId === agentId)!;
      const derived = deriveSolanaKeypairFromMasterSeed(
        runtimeConfig.agentMasterSeedBase64,
        check.derivationIndex,
        runtimeConfig.agentDerivationVersion,
      );
      const pubkeyBytes = derived.keypair.publicKey.toBytes();
      const extKey = solanaExternalKey(pubkeyBytes);

      const lookup = await registry.lookup(extKey, row.concordiumTokenId);
      const registered = lookup.registered;
      const bindingOwner = lookup.bindingOwner;

      console.log(
        `\n[${agentId}] wallet=${row.solanaPublicKey} | cis8Owner=${bindingOwner ? "BOUND" : "UNBOUND"} | tokenId=${registered?.tokenId ?? "none"} | status=${registered?.status ?? "UNREGISTERED"}`,
      );

      if (statusOnly) {
        continue;
      }

      // Revalidate deployed bytes for both new and previously registered agents.
      await verifyDeployedCard(runtimeConfig.appOrigin, {
        id: agentId, wallet: row.solanaPublicKey!, sha256: row.cardSha256!, url: row.cardUrl!,
        derivationIndex: check.derivationIndex, derivationVersion: check.derivationVersion, capabilityMask: row.capabilityMask,
      });

      // Reconcile DB if already active + bound on Concordium TestNet
      if (
        concordiumConfig.owner &&
        registered &&
        registered.status === "Active" &&
        registered.owner === concordiumConfig.owner &&
        bindingOwner === concordiumConfig.owner &&
        lookup.linked?.tokenId === registered.tokenId &&
        registered.uri === row.cardUrl &&
        registered.cardHash === row.cardSha256
      ) {
        if (!dryRun) {
          await db.prisma.agent.update({
            where: { id: agentId },
            data: {
              concordiumTokenId: registered.tokenId,
              concordiumTokenAddress: registered.tokenAddress,
              concordiumRegistry:
                CONCORDIUM_TESTNET_CONFIG.cis8004Contract.formatted,
            },
          });
        }
        console.log(
          `  -> Already registered & CIS-8 bound (tokenId=${registered.tokenId}, tokenAddress=${registered.tokenAddress}). Skipping duplicate submission.`,
        );
        continue;
      }
      if (registered) throw new TrustFault("EXISTING_REGISTRATION_MISMATCH");

      if (!concordiumConfig.owner) continue;

      const needsBinding = bindingOwner === null;
      if (bindingOwner !== null && bindingOwner !== concordiumConfig.owner) {
        throw new Error(
          `CIS-8 external key for ${agentId} is already bound to a different Concordium account! Failing closed.`,
        );
      }

      let preparedBinding: PreparedConcordiumContractUpdate | null = null;
      if (needsBinding) {
        const canonicalBytes = await registry.bindingBytes(
          concordiumConfig.owner,
          extKey,
        );
        const signatureHex = signCis8CanonicalBytes({
          secretKey: derived.keypair.secretKey,
          expectedPublicKey: pubkeyBytes,
          canonicalBytes,
        });
        preparedBinding = await registry.prepareBinding(
          concordiumConfig.owner,
          extKey,
          signatureHex,
        );
      }

      const preparedRegister = !needsBinding
        ? await registry.prepareRegistration(concordiumConfig.owner, extKey, {
            url: row.cardUrl!,
            sha256: row.cardSha256!,
          })
        : null;

      if (dryRun || !walletExportRaw) {
        const bundle = buildManualConcordiumApprovalBundle({
          agentId,
          solanaPublicKey: row.solanaPublicKey!,
          cardUrl: row.cardUrl!,
          cardSha256: row.cardSha256!,
          ownerAccount: concordiumConfig.owner,
          bindingUpdate: preparedBinding,
          registerUpdate: preparedRegister,
        });
        if (exportDirArg) {
          const outDir = resolve(REPO_ROOT, exportDirArg);
          mkdirSync(outDir, { recursive: true });
          if (preparedBinding) {
            writeFileSync(
              resolve(outDir, `cis8-${agentId}.bin`),
              Buffer.from(preparedBinding.parameterHex, "hex"),
            );
          }
          if (preparedRegister) {
            writeFileSync(
              resolve(outDir, `cis8004-${agentId}.bin`),
              Buffer.from(preparedRegister.parameterHex, "hex"),
            );
          }
          writeFileSync(
            resolve(outDir, `${agentId}-approval.json`),
            `${JSON.stringify(bundle, null, 2)}\n`,
            "utf8",
          );
          console.log(
            `  -> Prepared unsigned Concordium transactions written to ${outDir}/${agentId}-approval.json`,
          );
        } else {
          console.log(
            `  -> Prepared unsigned transactions (${bundle.steps.map((s) => s.receiveName).join(" + ")}). Supply CONCORDIUM_OWNER_WALLET_FILE or --export-dir to sign.`,
          );
        }
        continue;
      }

      async function submitOnce(prepared: PreparedConcordiumContractUpdate, action: "BIND" | "REGISTER") {
        const idempotencyKey = `concordium:testnet:${prepared.sender}:${agentId}:${action}`;
        const prior = await db.prisma.transactionIntent.findUnique({ where: { idempotencyKey } });
        if (prior?.signature && prior.status !== "FAILED") {
          const result = prior.status === "CONFIRMED" ? "confirmed"
            : await reconcileConcordiumUpdate(prior.signature, concordiumConfig.grpcEndpoint);
          if (result === "confirmed") {
            await db.prisma.transactionIntent.update({ where: { idempotencyKey }, data: { status: "CONFIRMED" } });
            return { txHash: prior.signature, blockHash: null };
          }
          if (result === "unknown") throw new TrustFault("CONCORDIUM_TX_PENDING_RECONCILIATION");
          await db.prisma.transactionIntent.update({ where: { idempotencyKey }, data: { status: "FAILED" } });
        }
        const submitted = await submitPreparedConcordiumUpdate(prepared, walletExportRaw!, {
          grpcEndpoint: concordiumConfig.grpcEndpoint,
          beforeSubmit: async (signature) => {
            const values = { status: "SUBMITTED", signature,
              metadataJson: { cardHash: row.cardSha256, contract: prepared.contract, receiveName: prepared.receiveName } };
            await db.prisma.transactionIntent.upsert({ where: { idempotencyKey }, update: values,
              create: { idempotencyKey, actorAgentId: agentId, actorWallet: prepared.sender,
                actionType: `CONCORDIUM_${action}`, ...values } });
          },
        });
        await db.prisma.transactionIntent.update({ where: { idempotencyKey }, data: { status: "CONFIRMED" } });
        return submitted;
      }

      let bindingTxHash = row.cis8BindingTxHash;
      if (preparedBinding) {
        const submitted = await submitOnce(preparedBinding, "BIND");
        const postBinding = await registry.lookup(extKey);
        if (postBinding.bindingOwner !== concordiumConfig.owner || postBinding.registered) {
          throw new TrustFault("CONCORDIUM_BINDING_AWAITING_CHAIN_RECONCILIATION");
        }
        bindingTxHash = submitted.txHash;
        await db.prisma.$transaction([
          db.prisma.agent.update({
            where: { id: agentId },
            data: { cis8BindingTxHash: bindingTxHash },
          }),
          db.prisma.activityEvent.create({
            data: {
              agentId,
              stage: runtimeConfig.appStage,
              type: "AGENT_KEY_BOUND",
              payloadJson: {
                cis8Contract: CONCORDIUM_TESTNET_CONFIG.cis8Contract.formatted,
                txHash: bindingTxHash,
                blockHash: submitted.blockHash,
              },
            },
          }),
        ]);
        console.log(`  -> CIS-8 external key finalized: tx=${bindingTxHash}`);
      }

      const afterBinding = preparedRegister ?? await registry.prepareRegistration(concordiumConfig.owner, extKey, {
        url: row.cardUrl!, sha256: row.cardSha256!,
      });
      {
        const submitted = await submitOnce(afterBinding, "REGISTER");
        const postLookup = await registry.lookup(extKey, null);
        const minted = postLookup.registered;
        if (!minted || minted.status !== "Active" || minted.owner !== concordiumConfig.owner ||
            postLookup.bindingOwner !== concordiumConfig.owner || postLookup.linked?.tokenId !== minted.tokenId ||
            minted.uri !== row.cardUrl || minted.cardHash !== row.cardSha256) {
          throw new TrustFault("CONCORDIUM_REGISTRATION_AWAITING_CHAIN_RECONCILIATION");
        }
        await db.prisma.$transaction([
          db.prisma.agent.update({
            where: { id: agentId },
            data: {
              concordiumRegistry:
                CONCORDIUM_TESTNET_CONFIG.cis8004Contract.formatted,
              concordiumRegTxHash: submitted.txHash,
              concordiumTokenId: minted.tokenId,
              concordiumTokenAddress: minted.tokenAddress,
              concordiumStatus: "REGISTERED",
            },
          }),
          db.prisma.activityEvent.create({
            data: {
              agentId,
              stage: runtimeConfig.appStage,
              type: "AGENT_REGISTERED",
              payloadJson: {
                registryContract:
                  CONCORDIUM_TESTNET_CONFIG.cis8004Contract.formatted,
                tokenId: minted?.tokenId ?? null,
                tokenAddress: minted?.tokenAddress ?? null,
                txHash: submitted.txHash,
                blockHash: submitted.blockHash,
              },
            },
          }),
        ]);
        console.log(
          `  -> CIS-8004 registration finalized: tokenId=${minted?.tokenId ?? "indexing"} tx=${submitted.txHash}`,
        );
      }
    }

    if (blockers.length > 0 && !statusOnly) {
      console.log("\n=== Registration Gate Blockers ===");
      for (const b of blockers) {
        console.log(`- ${b}`);
      }
      process.exitCode = 2;
    }
  } finally {
    if (ownerLock) {
      if (locked) {
        try { await ownerLock.query("SELECT pg_advisory_unlock(8004, 99)"); }
        catch { ownerLock.release(true); await db.disconnect(); throw new TrustFault("CONCORDIUM_REGISTRATION_LOCK_LOST"); }
      }
      ownerLock.release();
    }
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error(
    "agents:register failed:",
    err instanceof Error && /^[A-Z0-9_]+$/.test(err.message) ? err.message : err instanceof Error ? err.name : "UNKNOWN",
  );
  process.exit(1);
});

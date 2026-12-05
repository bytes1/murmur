import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { AgentCardsManifestSchema, buildAgentCardPublicPath, buildAgentCardUrl, buildAgentCardV1,
  hashAgentCardBytes, serializeAgentCardV1, type AgentCardManifestEntry } from "../packages/core/src/index";
import { allowedCardUrl, ConcordiumRegistry, readConcordiumConfig, solanaExternalKey, TrustFault,
  verifyDeployedCard } from "../packages/concordium/src/index";
import { createMurmurDatabaseFromEnv } from "../packages/database/src/index";
import { deriveAllExecutionAgentPublicKeys, validateDerivationVersion } from "../packages/solana/src/server/index";
import { PublicKey } from "../packages/solana/src/client/index";
import { loadLocalEnvFallback } from "../apps/runtime/src/config";
import { localMcpTransport } from "./concordium-mcp-transport";

const root = resolve(import.meta.dirname, "..");

async function main() {
  const [operation, ...extra] = process.argv.slice(2);
  if (extra.some((arg) => arg !== "--curl-compat") || (operation !== "--prepare" && operation !== "--sync")) {
    throw new TrustFault("USE_PREPARE_OR_SYNC");
  }
  const env = { ...loadLocalEnvFallback(root), ...process.env };
  readConcordiumConfig(env);
  const origin = env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "") ?? "";
  allowedCardUrl(origin, { id: "atlas", url: buildAgentCardUrl(origin, "atlas") });
  const version = validateDerivationVersion(env.AGENT_WALLET_DERIVATION_VERSION);
  if (!env.AGENT_MASTER_SEED) throw new TrustFault("AGENT_MASTER_SEED_REQUIRED");
  const keys = deriveAllExecutionAgentPublicKeys(env.AGENT_MASTER_SEED, version);
  const db = createMurmurDatabaseFromEnv(env);
  try {
    const registry = new ConcordiumRegistry(localMcpTransport(extra));
    const files: { disk: string; next: string; existing: string; entry: AgentCardManifestEntry; oldHash: string;
      row: { cardSha256: string | null } }[] = [];
    for (const { agent, agentId, publicKeyBase58, index } of keys) {
      const row = await db.prisma.agent.findUniqueOrThrow({ where: { id: agentId } });
      const options = { agent, solanaPublicKey: publicKeyBase58, derivationVersion: version };
      const original = serializeAgentCardV1(buildAgentCardV1({ ...options, appOrigin: "http://localhost:3000" }));
      const next = serializeAgentCardV1(buildAgentCardV1({ ...options, appOrigin: origin }));
      const oldHash = await hashAgentCardBytes(original);
      const hash = await hashAgentCardBytes(next);
      const relativePublicPath = buildAgentCardPublicPath(agentId);
      const url = buildAgentCardUrl(origin, agentId);
      const disk = resolve(root, "apps/web/public", relativePublicPath.slice(1));
      const existing = await hashAgentCardBytes(readFileSync(disk));
      if (row.solanaPublicKey !== publicKeyBase58 || row.derivationIndex !== index || row.derivationVersion !== version ||
          row.capabilityMask !== agent.capabilityMask || row.cardVersion !== "v1" || ![oldHash, hash].includes(existing) ||
          !((row.cardSha256 === oldHash && row.cardUrl === buildAgentCardUrl("http://localhost:3000", agentId)) ||
            (row.cardSha256 === hash && row.cardUrl === url))) throw new TrustFault(`CARD_BASELINE_MISMATCH:${agentId}`);
      if (existing !== hash || row.cardSha256 !== hash) {
        if (row.concordiumTokenId || row.concordiumTokenAddress || row.concordiumRegTxHash) {
          throw new TrustFault(`REGISTERED_CARD_IMMUTABLE:${agentId}`);
        }
        const result = await registry.lookup(solanaExternalKey(new PublicKey(publicKeyBase58).toBytes()));
        if (result.registered || result.bindingOwner) throw new TrustFault(`REGISTRATION_ALREADY_STARTED:${agentId}`);
      }
      const entry = { agentId, cardVersion: "v1", relativePublicPath, publicUrl: url, solanaPublicKey: publicKeyBase58,
        derivationVersion: version, derivationIndex: index, capabilityMask: agent.capabilityMask,
        sha256Hex: hash, byteLength: Buffer.byteLength(next) } satisfies AgentCardManifestEntry;
      files.push({ disk, next, existing, entry, oldHash, row });
    }
    const manifest = AgentCardsManifestSchema.parse({ manifestVersion: 1, cardVersion: "v1", derivationVersion: version,
      appOrigin: origin, entries: files.map(({ entry }) => entry) });
    const manifestPath = resolve(root, "packages/core/src/agents/cards-manifest.json");
    const manifestBytes = `${JSON.stringify(manifest, null, 2)}\n`;
    if (operation === "--prepare") {
      for (const { disk, next, existing, entry } of files) if (existing !== entry.sha256Hex) writeFileSync(disk, next, "utf8");
      writeFileSync(manifestPath, manifestBytes, "utf8");
      console.log("Prepared seven cards and the manifest. Deploy the exact bytes before syncing Neon.");
      return;
    }
    if (readFileSync(manifestPath, "utf8") !== manifestBytes || files.some(({ existing, entry }) => existing !== entry.sha256Hex)) {
      throw new TrustFault("PREPARED_CARD_BYTES_REQUIRED");
    }
    for (const { entry } of files) await verifyDeployedCard(origin, { id: entry.agentId, wallet: entry.solanaPublicKey,
      sha256: entry.sha256Hex, url: entry.publicUrl, derivationIndex: entry.derivationIndex, derivationVersion: entry.derivationVersion,
      capabilityMask: entry.capabilityMask });
    await db.prisma.$transaction(async (tx) => {
      for (const { entry, row, oldHash } of files) {
        if (row.cardSha256 === entry.sha256Hex) continue;
        const result = await tx.agent.updateMany({ where: { id: entry.agentId, solanaPublicKey: entry.solanaPublicKey, cardSha256: oldHash,
          concordiumTokenId: null, concordiumTokenAddress: null, concordiumRegTxHash: null, cis8BindingTxHash: null },
          data: { cardUrl: entry.publicUrl, cardSha256: entry.sha256Hex, concordiumVerifiedAt: null } });
        if (result.count !== 1) throw new TrustFault(`CARD_CHANGED_DURING_SYNC:${entry.agentId}`);
      }
    });
    console.log("All seven deployed cards match the local SHA-256 commitments. Neon card records synced.");
  } finally { await db.disconnect(); }
}

main().catch((error: unknown) => {
  console.error("Agent Card finalization blocked", error instanceof TrustFault ? error.code : error instanceof Error ? error.name : "unknown");
  process.exitCode = 1;
});

import { resolve } from "node:path";
import { ConcordiumRegistry, solanaExternalKey,
  verifyCardBytes, verifyConcordiumGrpcTestnet } from "../packages/concordium/src/index";
import { createMurmurDatabaseFromEnv } from "../packages/database/src/index";
import { PublicKey } from "../packages/solana/src/client/index";
import { runBootIntegrityCheck } from "../apps/runtime/src/agents/boot-assertions";
import { loadLocalEnvFallback, parseRuntimeConfig } from "../apps/runtime/src/config";
import { readFileSync } from "node:fs";
import { localMcpTransport } from "./concordium-mcp-transport";

async function main() {
  const root = resolve(import.meta.dirname, "..");
  const env = { ...loadLocalEnvFallback(root), ...process.env };
  const config = parseRuntimeConfig(env);
  const db = createMurmurDatabaseFromEnv(env);
  const registry = new ConcordiumRegistry(localMcpTransport(process.argv));
  try {
    const [boot, network, grpc] = await Promise.allSettled([
      runBootIntegrityCheck({ prisma: db.prisma, repoRoot: root, masterSeedBase64: config.agentMasterSeedBase64,
        derivationVersion: config.agentDerivationVersion, autonomousExecutionEnabled: false, allowPreBootstrapShell: false }),
      registry.assertTestnet(),
      verifyConcordiumGrpcTestnet(),
    ]);
    console.log(JSON.stringify({ registry: network.status === "fulfilled" ? network.value : "UNAVAILABLE",
      grpc: grpc.status === "fulfilled" ? { genesisHash: grpc.value.genesisHash, finalizedHeight: grpc.value.lastFinalizedBlockHeight.toString() } : "UNAVAILABLE" }));
    if (boot.status !== "fulfilled" || boot.value.mode !== "verified_ready") throw new Error("BOOT_IDENTITY_NOT_VERIFIED");
    for (const check of boot.value.agents) {
      const { agentId: id, derivedPublicKey: wallet, derivationIndex, derivationVersion } = check;
      const row = await db.prisma.agent.findUniqueOrThrow({ where: { id }, select: {
        cardUrl: true, cardSha256: true, capabilityMask: true, capability: true, concordiumTokenId: true,
      } });
      const bytes = readFileSync(resolve(root, "apps/web/public/agents", id, "v1/agent-card.json"));
      await verifyCardBytes(bytes, { id, wallet, derivationIndex, derivationVersion, capabilityMask: row.capabilityMask,
        url: row.cardUrl!, sha256: row.cardSha256! }, false);
      const lookup = network.status === "fulfilled" ? await registry.lookup(solanaExternalKey(new PublicKey(wallet).toBytes()),
        row.concordiumTokenId).catch(() => null) : null;
      console.log(JSON.stringify({ id, wallet, capability: row.capability, localCard: "MATCH",
        deployment: row.cardUrl?.startsWith("https:") ? "UNCHECKED" : "LOCAL_ONLY",
        registry: lookup ? lookup.registered?.status ?? "UNREGISTERED" : "UNAVAILABLE",
        token: lookup?.registered?.tokenId ?? null, binding: lookup ? lookup.bindingOwner ? "BOUND" : "ABSENT" : "UNAVAILABLE" }));
    }
  } finally { await db.disconnect(); }
}

main().catch((error: unknown) => {
  console.error("Part 08 read-only verification failed.", error instanceof Error ? error.name : "UNKNOWN");
  process.exitCode = 1;
});

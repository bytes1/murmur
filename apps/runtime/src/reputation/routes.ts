import { buildConcordiumTxExplorerUrl, hashCanonicalJson } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import { Hono } from "hono";
import type { RuntimeConfig } from "../config";
import { connectReputation } from "./concordium";
import { oracleAgents, receiptBundle, registry, tokenId } from "./receipt";

export function reputationRoutes(db: MurmurDatabase, config: RuntimeConfig) {
  const routes = new Hono();
  routes.get("/api/markets/:id/concordium-receipt", async (c) => {
    const id = c.req.param("id");
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return c.json({ error: "Invalid market." }, 400);
    if (config.appStage !== "qa" || !config.reputation) return c.json({ receipt: null });
    const row = await db.prisma.concordiumSettlementReceipt.findFirst({
      where: { marketId: id, finalizedAt: { not: null }, market: { stage: config.appStage, isSmokeTest: false, publishedAt: { not: null } } },
    });
    if (!row?.txHash || !row.finalizedAt) return c.json({ receipt: null });
    const bundle = receiptBundle.safeParse(row.bundleJson);
    if (!bundle.success || (await hashCanonicalJson(bundle.data)).sha256 !== row.bundleHash) {
      return c.json({ error: "Receipt integrity check failed." }, 503);
    }
    return c.json({ receipt: { network: "testnet", contract: `<${row.contractIndex},0>`, moduleRef: row.moduleRef,
      transactionHash: row.txHash, explorerUrl: buildConcordiumTxExplorerUrl(row.txHash), finalizedAt: row.finalizedAt.toISOString(),
      bundleHash: row.bundleHash, bundle: bundle.data } }, 200, { "Cache-Control": "public, max-age=30" });
  });
  routes.get("/api/oracle/concordium-records", async (c) => {
    if (config.appStage !== "qa" || !config.reputation) return c.json({ records: [], available: false });
    const location = config.reputation;
    try {
      const chain = await connectReputation(location);
      const agents = await db.prisma.agent.findMany({
        where: { id: { in: [...oracleAgents] }, concordiumRegistry: registry },
        select: { id: true, concordiumTokenId: true },
      });
      const records = await Promise.all(agents.flatMap((agent) => {
        const token = tokenId.safeParse(agent.concordiumTokenId);
        return token.success ? [chain.record(token.data).then((counts) => ({ agentId: agent.id, tokenId: token.data, counts }))] : [];
      }));
      return c.json({ records, available: true, registry, contract: `<${location.index},0>`,
        explorerUrl: `https://testnet.ccdscan.io/?dcount=1&dentity=contract&dcontractAddressIndex=${location.index}&dcontractAddressSubIndex=0`
      }, 200, { "Cache-Control": "public, max-age=30" });
    } catch {
      return c.json({ error: "Concordium records unavailable." }, 503);
    }
  });
  return routes;
}

import { createHash } from "node:crypto";
import { z } from "zod";
import { type AppStage } from "@murmur/core";
import type { MurmurDatabase, Prisma } from "@murmur/database";
import { createDefaultMarketEngineRegistry } from "@murmur/market-engine";
import { HttpSolanaRpcClient, SOLANA_DEVNET_GENESIS_HASH, SolanaHttpRpcError } from "@murmur/solana/client";
import { publicMarketWhere, readMarketState } from "../api/human-trading";
import type { RuntimeConfig } from "../config";
import { type MurmurDurableScheduler, MURMUR_QUEUES } from "../scheduler/boss";
import type { TradingConfig } from "../trading/config";
import { verifyGovernedMarket } from "../trading/market";
import { decodeMarketTransaction, type IndexedMarket } from "./decode";

const signaturesSchema = z.array(z.object({ signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
  slot: z.number().int().safe().nonnegative(), err: z.unknown() }));
type Signature = z.infer<typeof signaturesSchema>[number];
const limit = 20;
const oracleActivity: Record<string, string> = {
  ORACLE_VOTE_SUBMITTED: "oracle.vote_submitted",
  ORACLE_QUORUM_REACHED: "oracle.quorum_reached",
  RESOLUTION_PROPOSED: "oracle.resolution_proposed",
  CHALLENGE_SUBMITTED: "oracle.challenge_submitted",
  CHALLENGE_BOND_DEPOSITED: "oracle.challenge_bond_deposited",
  CHALLENGE_REVIEWED: "oracle.challenge_reviewed",
  APPEAL_TIMEOUT: "oracle.appeal_timeout",
  RESOLUTION_ESCALATED: "oracle.resolution_escalated",
  RESOLUTION_FINALIZED: "oracle.resolution_finalized",
  MARKET_SETTLED: "oracle.market_settled",
  CHALLENGE_BOND_WITHDRAWN: "oracle.challenge_bond_withdrawn",
  CHALLENGE_BOND_REFUNDED: "oracle.challenge_bond_refunded",
  CHALLENGE_BOND_FORFEITED: "oracle.challenge_bond_forfeited",
  REDEMPTION: "oracle.redemption_confirmed",
};
export const indexedMarketWhere = (stage: AppStage) => ({
  ...publicMarketWhere(stage), marketRecordPda: { not: null }, proposal: { selectedMechanism: "AMM" },
});

export function nextIndexPage(cursor: { headSignature: string | null; scanHead: string | null; scanBefore: string | null },
  page: Signature[], hasCreation: boolean) {
  const headAt = cursor.headSignature ? page.findIndex(({ signature }) => signature === cursor.headSignature) : -1;
  const items = headAt >= 0 ? page.slice(0, headAt) : page;
  const top = cursor.scanHead ?? items[0]?.signature ?? cursor.headSignature;
  const done = headAt >= 0 || page.length < limit;
  if (!done) return { items, headSignature: cursor.headSignature, scanHead: top, scanBefore: page.at(-1)!.signature, status: "BACKFILL" };
  if (cursor.headSignature && headAt < 0) {
    return { items, headSignature: cursor.headSignature, scanHead: null, scanBefore: null, status: "HISTORY_GAP" };
  }
  return { items, headSignature: top, scanHead: null, scanBefore: null, status: hasCreation ? "COMPLETE" : "PARTIAL" };
}

export function createMarketIndexer(db: MurmurDatabase, runtime: RuntimeConfig, config: TradingConfig,
  rpc = new HttpSolanaRpcClient({ endpoint: runtime.orbitflareRpcUrl, maxRateLimitRetries: 2 })) {
  const engine = createDefaultMarketEngineRegistry({ rpc }).resolveOrReject("AMM");
  const marketInclude = { proposal: { select: { canonicalRulesText: true, resolutionRulesJson: true, selectedMechanism: true } } } as const;

  async function inspect(signature: Signature, market: IndexedMarket) {
    if (signature.err !== null && signature.err !== undefined) return { signature, decoded: null, marker: "FAILED" };
    try {
      const raw = await rpc.call<unknown>("getTransaction", [signature.signature,
        { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 0 }]);
      if (!raw) return { signature, decoded: null, marker: "PENDING_METADATA" };
      const decoded = decodeMarketTransaction(raw, signature.signature, market);
      if (decoded.slot !== BigInt(signature.slot)) return { signature, decoded: null, marker: "PENDING_METADATA" };
      return { signature, decoded, marker: decoded.events.length ? null : "NO_TARGET_INSTRUCTION" };
    } catch {
      return { signature, decoded: null, marker: "PENDING_METADATA" };
    }
  }

  async function persist(tx: Prisma.TransactionClient, market: IndexedMarket, checked: Awaited<ReturnType<typeof inspect>>,
    agents: Map<string, string>) {
    const { signature, decoded, marker } = checked;
    const slot = BigInt(signature.slot);
    const id = { marketId: market.id, signature: signature.signature, instructionIndex: -1, innerInstructionIndex: -1 };
    if (marker) {
      await tx.indexedMarketEvent.upsert({ where: { marketId_signature_instructionIndex_innerInstructionIndex: id },
        update: { kind: marker }, create: { ...id, slot, kind: marker, payloadJson: {} } });
    } else {
      await tx.indexedMarketEvent.deleteMany({ where: { ...id, kind: "PENDING_METADATA" } });
    }
    for (const event of decoded?.events ?? []) {
      const coordinates = { instructionIndex: event.instructionIndex, innerInstructionIndex: event.innerInstructionIndex };
      const reference = { ...id, ...coordinates };
      await tx.indexedMarketEvent.upsert({ where: { marketId_signature_instructionIndex_innerInstructionIndex: reference }, update: {},
        create: { ...reference, slot, executedAtUtc: decoded?.at, wallet: event.wallet, kind: event.kind, payloadJson: event.payload } });
      const oracleType = oracleActivity[event.kind];
      if (oracleType && decoded?.at) {
        const eventId = `oracle:indexed:${signature.signature}:${coordinates.instructionIndex}:${coordinates.innerInstructionIndex}`;
        await tx.activityEvent.upsert({ where: { eventId }, update: {}, create: { eventId, marketId: market.id,
          agentId: event.wallet ? agents.get(event.wallet) : undefined, stage: runtime.appStage, type: oracleType, txSignature: signature.signature,
          payloadJson: { ...event.payload, wallet: event.wallet, occurredAtUtc: decoded.at.toISOString(), status: "FINALIZED" } } });
      }
      if (!event.fill || !event.wallet || !decoded?.at) continue;
      const agentId = agents.get(event.wallet);
      const actorClass = agentId ? "FIRST_PARTY_AGENT" : runtime.qaAllowlist.includes(event.wallet) ? "KNOWN_QA_WALLET" : "UNCLASSIFIED";
      const tradeKey = { signature: signature.signature, ...coordinates };
      const values = { ...event.fill, marketId: market.id, traderWallet: event.wallet, actorClass, agentId,
        slot, executedAtUtc: decoded.at, confirmation: "FINALIZED" };
      await tx.trade.upsert({ where: { signature_instructionIndex_innerInstructionIndex: tradeKey },
        update: values, create: { ...tradeKey, ...values } });
      const eventId = `trade:indexed:${signature.signature}:${coordinates.instructionIndex}:${coordinates.innerInstructionIndex}`;
      await tx.activityEvent.upsert({ where: { eventId }, update: {}, create: { eventId, marketId: market.id, agentId,
        type: "trade.indexed", txSignature: signature.signature, stage: runtime.appStage,
        payloadJson: { direction: event.fill.direction, actorClass, status: "FINALIZED", ...coordinates } } });
    }
  }

  async function reconcile(marketId: string) {
    if (await rpc.getGenesisHash() !== SOLANA_DEVNET_GENESIS_HASH) throw new Error("DEVNET_REQUIRED");
    const marketRow = await db.prisma.market.findFirst({ where: { id: marketId, ...indexedMarketWhere(runtime.appStage) }, include: marketInclude });
    if (!marketRow?.marketRecordPda) return;
    const market = marketRow;
    const [record, state, walletRows] = await Promise.all([
      verifyGovernedMarket(rpc, market), readMarketState(engine, market),
      db.prisma.agent.findMany({ where: { kind: "execution_agent", solanaPublicKey: { not: null } }, select: { id: true, solanaPublicKey: true } }),
    ]);
    const agents = new Map(walletRows.map((row) => [row.solanaPublicKey!, row.id]));
    await scan(market.chainAddress, marketId, "MARKET_CREATED", true);
    await scan(marketRow.marketRecordPda, `${marketId}:oracle`, "MARKET_REGISTERED", false);

    async function scan(address: string, checkpointId: string, creationKind: string, snapshotEnabled: boolean) {
      const cursor = await db.prisma.marketIndexCheckpoint.findUnique({ where: { marketId: checkpointId } });
      const prior = cursor ?? { headSignature: null, scanHead: null, scanBefore: null, lastSlot: null };
      const [page, pending, created] = await Promise.all([
        rpc.call<unknown>("getSignaturesForAddress", [address,
          { limit, commitment: "finalized", ...(prior.scanBefore ? { before: prior.scanBefore } : {}) }]).then((raw) => signaturesSchema.parse(raw))
          .catch((error: unknown) => {
            if (error instanceof SolanaHttpRpcError && error.code === -32011) return null;
            throw error;
          }),
        db.prisma.indexedMarketEvent.findMany({ where: { marketId, kind: "PENDING_METADATA" }, take: 3,
          orderBy: [{ slot: "asc" }, { signature: "asc" }], select: { signature: true, slot: true } }),
        db.prisma.indexedMarketEvent.count({ where: { marketId, kind: creationKind } }),
      ]);
      const selection = page && nextIndexPage(prior, page, !!created);
      const references = [...new Map([...(page ? pending.map(({ signature, slot }) => ({ signature, slot: Number(slot), err: null })) : []), ...(selection?.items ?? [])]
        .map((item) => [item.signature, item])).values()];
      const inspected: Awaited<ReturnType<typeof inspect>>[] = [];
      for (let start = 0; start < references.length; start += config.indexConcurrency) {
        inspected.push(...await Promise.all(references.slice(start, start + config.indexConcurrency).map((item) => inspect(item, market))));
      }
      const foundCreation = !!created || inspected.some(({ decoded }) => decoded?.events.some(({ kind }) => kind === creationKind));
      const { status, items: _items, ...positions } = page ? nextIndexPage(prior, page, foundCreation)
        : { headSignature: prior.headSignature, scanHead: prior.scanHead, scanBefore: prior.scanBefore, status: "RPC_HISTORY_UNAVAILABLE", items: [] };
      const now = new Date();
      await db.prisma.$transaction(async (tx) => {
        const lockKey = createHash("sha256").update(checkpointId).digest().readInt32BE(0);
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(9009, ${lockKey}::integer)::text AS locked`;
        const current = await tx.marketIndexCheckpoint.findUnique({ where: { marketId: checkpointId } });
        if (current?.checkedAtUtc.getTime() !== cursor?.checkedAtUtc.getTime()) return;
        for (const checked of inspected) await persist(tx, market, checked, agents);
        const value = { ...positions, status, checkedAtUtc: now,
          lastSlot: page?.length ? BigInt(Math.max(...page.map(({ slot }) => slot), Number(prior.lastSlot ?? 0))) : prior.lastSlot };
        await tx.marketIndexCheckpoint.upsert({ where: { marketId: checkpointId }, create: { marketId: checkpointId, ...value }, update: value });
        const snapshotId = `index:${marketId}:${Math.floor(now.getTime() / (config.snapshotSeconds * 1000))}`;
        if (snapshotEnabled && !state.resolvedOutcome && record.status === "OPEN" && market.tradingEndAtUtc > now) {
          const snapshot = { id: snapshotId, marketId, slot: BigInt(state.slot), yesPriceBps: state.yesPriceBps,
            noPriceBps: state.noPriceBps, liquidityMicro: state.liquidityMicro, capturedAtUtc: now, source: "OBSERVED_AMM" };
          const result = await tx.priceSnapshot.createMany({ data: [snapshot], skipDuplicates: true });
          if (result.count) await tx.activityEvent.create({ data: { eventId: snapshotId, type: "market.price_updated",
            marketId, stage: runtime.appStage, payloadJson: { yesPriceBps: state.yesPriceBps, slot: state.slot } } });
        }
      }, { timeout: 45_000 });
    }
  }

  async function enqueue(scheduler: MurmurDurableScheduler) {
    const markets = await db.prisma.market.findMany({ where: indexedMarketWhere(runtime.appStage), take: 100,
      orderBy: [{ publishedAt: "asc" }, { id: "asc" }], select: { id: true } });
    if (!markets.length) return;
    const offset = (Math.floor(Date.now() / (config.indexSeconds * 1000)) * 3) % markets.length;
    for (let index = 0; index < Math.min(3, markets.length); index++) {
      const { id } = markets[(offset + index) % markets.length]!;
      await scheduler.enqueueDeduplicated(MURMUR_QUEUES.INDEX_MARKET, id, { id });
    }
  }
  return { reconcile, enqueue };
}

export async function registerMarketIndexer(db: MurmurDatabase, runtime: RuntimeConfig, config: TradingConfig, scheduler: MurmurDurableScheduler) {
  const sweep = MURMUR_QUEUES.INDEX_SWEEP;
  if (!config.indexing) { await scheduler.boss.unschedule(sweep); return; }
  const indexer = createMarketIndexer(db, runtime, config);
  await scheduler.registerWorker<{ id: string }>(MURMUR_QUEUES.INDEX_MARKET, async (jobs) => {
    for (const job of jobs) await indexer.reconcile(job.data.id);
  });
  await scheduler.registerWorker(sweep, async () => { await indexer.enqueue(scheduler); });
  await scheduler.boss.schedule(sweep, `*/${config.indexSeconds / 60} * * * *`);
  await scheduler.enqueueDeduplicated(sweep, "index:startup", {});
}

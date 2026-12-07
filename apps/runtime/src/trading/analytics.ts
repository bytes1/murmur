import { Prisma, type MurmurDatabase } from "@murmur/database";
import { createDefaultMarketEngineRegistry } from "@murmur/market-engine";
import { derivePredictAta, HttpSolanaRpcClient, PublicKey, SOLANA_DEVNET_GENESIS_HASH } from "@murmur/solana/client";
import { Hono } from "hono";
import { z } from "zod";
import { marketReference, publicMarketWhere } from "../api/human-trading";
import type { RuntimeConfig } from "../config";
import type { TradingConfig } from "./config";
import { strategies, traderSchema } from "./strategy";
import { readTradingWallet } from "./wallet";

type Fill = { direction: string; amountInMicro: string; amountOutMicro: string; feeMicro: string };
type Totals = { marketId: string; trades: number; distinctWallets: number; volumeMicro: string; feeMicro: string;
  buyCount: number; sellCount: number; yesCount: number; noCount: number; firstPartyCount: number; qaCount: number; unclassifiedCount: number;
  recentVolumeMicro: string };

const finalized = "FINALIZED";
const missingHistory = ["UNSUPPORTED_SWAP", "PENDING_METADATA", "UNSUPPORTED_INSTRUCTION"];
const tradesSelect = {
  signature: true, instructionIndex: true, innerInstructionIndex: true, direction: true, traderWallet: true,
  actorClass: true, agentId: true, amountInMicro: true, amountOutMicro: true, feeMicro: true, executedAtUtc: true,
} as const;

export async function marketTradeTotals(db: MurmurDatabase, ids: string[]) {
  if (!ids.length) return new Map<string, Totals>();
  const rows = await db.prisma.$queryRaw<Totals[]>`
    SELECT "marketId", COUNT(*)::int AS trades, COUNT(DISTINCT "traderWallet")::int AS "distinctWallets",
      SUM(CASE WHEN direction LIKE 'BUY_%' THEN "amountInMicro"::numeric ELSE "amountOutMicro"::numeric END)::text AS "volumeMicro",
      SUM("feeMicro"::numeric)::text AS "feeMicro",
      COUNT(*) FILTER (WHERE direction LIKE 'BUY_%')::int AS "buyCount",
      COUNT(*) FILTER (WHERE direction LIKE 'SELL_%')::int AS "sellCount",
      COUNT(*) FILTER (WHERE direction LIKE '%_YES')::int AS "yesCount",
      COUNT(*) FILTER (WHERE direction LIKE '%_NO')::int AS "noCount",
      COUNT(*) FILTER (WHERE "actorClass" = 'FIRST_PARTY_AGENT')::int AS "firstPartyCount",
      COUNT(*) FILTER (WHERE "actorClass" = 'KNOWN_QA_WALLET')::int AS "qaCount",
      COUNT(*) FILTER (WHERE "actorClass" = 'UNCLASSIFIED')::int AS "unclassifiedCount",
      COALESCE(SUM(CASE WHEN direction LIKE 'BUY_%' THEN "amountInMicro"::numeric ELSE "amountOutMicro"::numeric END)
        FILTER (WHERE "executedAtUtc" >= NOW() - INTERVAL '24 hours'), 0)::text AS "recentVolumeMicro"
    FROM "Trade" WHERE confirmation = ${finalized} AND "marketId" IN (${Prisma.join(ids)})
    GROUP BY "marketId"`;
  return new Map(rows.map((row) => [row.marketId, row]));
}

export function weightedAverageLedger(fills: readonly Fill[], balance: bigint, markBps: number | null) {
  let shares = 0n;
  let basis = 0n;
  let realized = 0n;
  let fees = 0n;
  for (const fill of fills) {
    const input = BigInt(fill.amountInMicro);
    const output = BigInt(fill.amountOutMicro);
    fees += BigInt(fill.feeMicro);
    if (fill.direction.startsWith("BUY")) {
      shares += output;
      basis += input;
    } else {
      if (shares < input || input <= 0n) return null;
      const consumed = basis * input / shares;
      basis -= consumed;
      shares -= input;
      realized += output - consumed;
    }
  }
  if (shares !== balance || !fills.length) return null;
  const mark = markBps === null ? null : shares * BigInt(markBps) / 10_000n;
  return { remainingBasisMicro: basis.toString(), realizedMicro: realized.toString(), feeMicro: fees.toString(),
    unrealizedMicro: mark === null ? null : (mark - basis).toString(), markValueMicro: mark?.toString() ?? null };
}

async function coverage(db: MurmurDatabase, marketId: string) {
  const [checkpoint, gaps, first] = await Promise.all([
    db.prisma.marketIndexCheckpoint.findUnique({ where: { marketId } }),
    db.prisma.indexedMarketEvent.count({ where: { marketId, kind: { in: missingHistory } } }),
    db.prisma.trade.findFirst({ where: { marketId, confirmation: finalized }, orderBy: { executedAtUtc: "asc" }, select: { executedAtUtc: true } }),
  ]);
  return { status: gaps ? "INCOMPLETE" : checkpoint?.status ?? "UNAVAILABLE", gaps,
    checkedAtUtc: checkpoint?.checkedAtUtc.toISOString() ?? null, firstTradeAtUtc: first?.executedAtUtc.toISOString() ?? null };
}

const address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const signatureList = z.array(z.object({ signature: z.string(), err: z.unknown() })).max(101);
const marketId = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const positionSelect = {
  id: true, upstreamMarketId: true, chainAddress: true, marketRecordPda: true, authorityAddress: true,
  yesMint: true, noMint: true, collateralMint: true, vaultAddress: true,
  observationAtUtc: true, tradingEndAtUtc: true, onchainStatus: true,
  priceSnapshots: { take: 1, orderBy: { capturedAtUtc: "desc" }, select: { yesPriceBps: true, noPriceBps: true, capturedAtUtc: true } },
} as const;

export function createTradingAnalyticsApp(db: MurmurDatabase, runtime: RuntimeConfig, rpc: HttpSolanaRpcClient, config?: TradingConfig) {
  const app = new Hono();
  const engine = createDefaultMarketEngineRegistry({ rpc }).resolveOrReject("AMM");
  const base = publicMarketWhere(runtime.appStage);
  let minute = 0;
  let requests = 0;
  app.use("*", async (c, next) => {
    const now = Math.floor(Date.now() / 60_000);
    if (now !== minute) { minute = now; requests = 0; }
    if (++requests > 150) return c.json({ error: "Trading analytics rate limit reached." }, 429, { "Retry-After": "30" });
    await next();
  });

  app.get("/markets/:id/trades", async (c) => {
    const id = marketId.safeParse(c.req.param("id"));
    const after = c.req.query("cursor");
    if (!id.success || (after && !marketId.safeParse(after).success)) return c.json({ error: "Invalid market or cursor." }, 400);
    if (!await db.prisma.market.count({ where: { id: id.data, ...base } })) return c.json({ error: "Market not found." }, 404);
    if (after && !await db.prisma.trade.count({ where: { id: after, marketId: id.data, confirmation: finalized } })) {
      return c.json({ error: "Invalid market cursor." }, 400);
    }
    const rows = await db.prisma.trade.findMany({ where: { marketId: id.data, confirmation: finalized },
      select: { id: true, ...tradesSelect }, orderBy: [{ slot: "desc" }, { id: "desc" }],
      ...(after ? { cursor: { id: after }, skip: 1 } : {}), take: 26 });
    return c.json({ trades: rows.slice(0, 25), nextCursor: rows.length > 25 ? rows[24]!.id : null, coverage: await coverage(db, id.data) });
  });

  app.get("/markets/:id/statistics", async (c) => {
    const id = c.req.param("id");
    const market = await db.prisma.market.findFirst({ where: { id, ...base }, select: { id: true, liquidityMicro: true } });
    if (!market) return c.json({ error: "Market not found." }, 404);
    const totals = await marketTradeTotals(db, [id]);
    return c.json({ totals: totals.get(id) ?? null, coverage: await coverage(db, id) }, 200, { "Cache-Control": "public, max-age=15" });
  });

  app.get("/portfolio/:wallet/:marketId", async (c) => {
    const walletString = address.safeParse(c.req.param("wallet"));
    const market = await db.prisma.market.findFirst({ where: { id: c.req.param("marketId"), ...base }, select: positionSelect });
    if (!walletString.success || !market) return c.json({ error: "Wallet or market unavailable." }, 404);
    let wallet: PublicKey;
    try { wallet = new PublicKey(walletString.data); if (!PublicKey.isOnCurve(wallet.toBytes())) throw new Error(); }
    catch { return c.json({ error: "Invalid wallet." }, 400); }
    if (await rpc.getGenesisHash() !== SOLANA_DEVNET_GENESIS_HASH) return c.json({ error: "Devnet data unavailable." }, 503);
    const [observed] = await engine.getPositions(wallet.toBase58(), [marketReference(engine, market)]);
    if (!observed) return c.json({ error: "Position unavailable." }, 503);
    const indexCoverage = await coverage(db, market.id);
    const rows = await db.prisma.trade.findMany({ where: { marketId: market.id, traderWallet: wallet.toBase58(), confirmation: finalized },
      select: tradesSelect, orderBy: [{ slot: "asc" }, { instructionIndex: "asc" }, { innerInstructionIndex: "asc" }], take: 101 });
    const onchain = await Promise.all((["YES", "NO"] as const).map(async (side) => {
      const qty = side === "YES" ? observed.yesSharesMicro : observed.noSharesMicro;
      const mint = side === "YES" ? market.yesMint : market.noMint;
      const fills = rows.filter(({ direction }) => direction.endsWith(side));
      const known = new Set(rows.map(({ signature }) => signature));
      const balanceKey = derivePredictAta(new PublicKey(mint), wallet, false).toBase58();
      const list = indexCoverage.status === "COMPLETE" && rows.length <= 100 && fills.length
        ? await rpc.call<unknown>("getSignaturesForAddress", [balanceKey, { commitment: "finalized", limit: 101 }])
          .then((data) => signatureList.parse(data)).catch(() => null)
        : null;
      // Every successful ATA transaction must be accounted for. Multiple distinct fills in
      // the same slot need transaction ordering, which the address endpoint does not return.
      const chronological = fills.every((entry, i) => i === 0 || entry.signature === fills[i - 1]!.signature ||
        entry.executedAtUtc.getTime() > fills[i - 1]!.executedAtUtc.getTime());
      const proofComplete = list && chronological && list.length < 101 && list.some(({ signature }) => signature === fills[0]?.signature) &&
        list.every(({ signature, err }) => err != null || known.has(signature));
      const snap = market.priceSnapshots[0];
      const fresh = snap && Date.now() - snap.capturedAtUtc.getTime() <= 180_000 && market.onchainStatus === "OPEN" && market.tradingEndAtUtc > new Date();
      const mark = fresh ? side === "YES" ? snap.yesPriceBps : snap.noPriceBps : null;
      const costBasis = proofComplete ? weightedAverageLedger(fills, qty, mark) : null;
      const exit = qty > 0n && fresh ? await engine.getQuote({ reference: marketReference(engine, market), side, action: "SELL",
        amountInMicro: qty, maxSlippageBps: 100 }).then((quote) => ({ expectedMicro: quote.expectedOutMicro.toString(),
          minMicro: quote.minOutMicro.toString(), quotedAtUnix: quote.quotedAtUnix })).catch(() => null) : null;
      return { side, sharesRaw: qty.toString(), costBasis, markValueMicro: mark === null ? null : (qty * BigInt(mark) / 10_000n).toString(), exit };
    }));
    const lifecycleEvents = await db.prisma.indexedMarketEvent.findMany({
      where: {
        marketId: market.id,
        kind: {
          in: [
            "REDEMPTION",
            "CHALLENGE_BOND_DEPOSITED",
            "CHALLENGE_BOND_REFUNDED",
            "CHALLENGE_BOND_FORFEITED",
          ],
        },
      },
      select: { kind: true, wallet: true, payloadJson: true },
      take: 50,
    });
    const walletStr = wallet.toBase58();
    const sumPayload = (kind: string, field: string, matchBeneficiary = false) =>
      lifecycleEvents
        .filter((ev) => {
          if (ev.kind !== kind) return false;
          const p = (ev.payloadJson ?? {}) as Record<string, unknown>;
          return matchBeneficiary
            ? p.beneficiary === walletStr || ev.wallet === walletStr
            : ev.wallet === walletStr;
        })
        .reduce((acc, ev) => {
          const val = ((ev.payloadJson ?? {}) as Record<string, unknown>)[field];
          return typeof val === "string" && /^\d+$/.test(val) ? acc + BigInt(val) : acc;
        }, 0n);

    return c.json({ marketId: market.id, coverage: indexCoverage, positions: onchain,
      claimableMicro: observed.claimableMicro.toString(),
      settlementAccounting: {
        settlementPayoutMicro: sumPayload("REDEMPTION", "payoutMicro").toString(),
        bondDepositedMicro: sumPayload("CHALLENGE_BOND_DEPOSITED", "amountMicro").toString(),
        bondRefundedMicro: sumPayload("CHALLENGE_BOND_REFUNDED", "amountMicro", true).toString(),
        bondForfeitedMicro: sumPayload("CHALLENGE_BOND_FORFEITED", "amountMicro").toString(),
      },
      trades: rows.slice(-12).reverse() }, 200, { "Cache-Control": "private, max-age=10" });
  });

  app.get("/agents/:id/performance", async (c) => {
    const id = traderSchema.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Trading agent not found." }, 404);
    const [agent, tasks, counts, tradeGroups, trades] = await Promise.all([
      db.prisma.agent.findUnique({ where: { id: id.data }, select: { solanaPublicKey: true } }),
      db.prisma.agentTask.findMany({ where: { agentId: id.data, jobName: "murmur.trade.execute",
        payloadJson: { path: ["stage"], equals: runtime.appStage } }, take: 12, orderBy: { createdAt: "desc" } }),
      db.prisma.agentTask.groupBy({ where: { agentId: id.data, jobName: "murmur.trade.execute",
        payloadJson: { path: ["stage"], equals: runtime.appStage } }, by: ["status"], _count: { _all: true } }),
      db.prisma.$queryRaw<{ volume: string; fees: string; count: number }[]>`
        SELECT COALESCE(SUM(CASE WHEN direction LIKE 'BUY_%' THEN "amountInMicro"::numeric ELSE "amountOutMicro"::numeric END),0)::text volume,
          COALESCE(SUM("feeMicro"::numeric),0)::text fees, COUNT(*)::int count FROM "Trade" t JOIN "Market" m ON t."marketId" = m.id
        WHERE t."agentId" = ${id.data} AND t.confirmation = ${finalized} AND m.stage = ${runtime.appStage}
          AND NOT m."isSmokeTest" AND m."publishedAt" IS NOT NULL`,
      db.prisma.trade.findMany({ where: { agentId: id.data, confirmation: finalized, market: base },
        take: 8, select: { marketId: true, ...tradesSelect }, orderBy: [{ slot: "desc" }, { id: "desc" }] }),
    ]);
    let balance: { solLamports: string; collateralMicro: string } | null = null;
    let positions: { marketId: string; title: string; yesSharesRaw: string; noSharesRaw: string }[] | null = null;
    if (agent?.solanaPublicKey) try {
      if (await rpc.getGenesisHash() === SOLANA_DEVNET_GENESIS_HASH) {
        const open = await db.prisma.market.findMany({ where: { ...base, onchainStatus: "OPEN", tradingEndAtUtc: { gt: new Date() } },
          select: { id: true, title: true, yesMint: true, noMint: true }, orderBy: { tradingEndAtUtc: "asc" }, take: 45 });
        const wallet = await readTradingWallet(rpc, agent.solanaPublicKey, open.flatMap((m) => [m.yesMint, m.noMint]));
        balance = { solLamports: wallet.sol.toString(), collateralMicro: wallet.collateral.toString() };
        positions = open
          .filter(({ yesMint, noMint }) => (wallet.holdings.get(yesMint) ?? 0n) > 0n || (wallet.holdings.get(noMint) ?? 0n) > 0n)
          .map(({ id, title, yesMint, noMint }) => ({ marketId: id, title,
            yesSharesRaw: (wallet.holdings.get(yesMint) ?? 0n).toString(), noSharesRaw: (wallet.holdings.get(noMint) ?? 0n).toString() }));
      }
    } catch { /* report an unavailable live balance */ }
    const keys = tasks.flatMap((task) => {
      const data = task.resultJson as { decisionId?: string } | null;
      return data?.decisionId ? [`trade:${id.data}:${data.decisionId}`] : [];
    });
    const receipts = keys.length ? await db.prisma.transactionIntent.findMany({ where: {
      actionType: "AGENT_TRADE", actorAgentId: id.data, idempotencyKey: { in: keys }, status: "CONFIRMED", signature: { not: null },
    }, select: { signature: true, idempotencyKey: true } }) : [];
    const decisions = tasks.map((task) => {
      const saved = task.resultJson as { decisionId?: string; marketYesPriceBps?: number; previewEdgeBps?: number | null;
        recommendation?: { action: string; estimatedYesProbabilityBps: number; publicRationale: string; evidenceIds: string[] } } | null;
      const target = task.payloadJson as { marketId?: string };
      return { id: task.id, marketId: target.marketId, status: task.status, reason: task.lastError, createdAt: task.createdAt,
        recommendation: saved?.recommendation ?? null,
        marketYesPriceBps: saved?.marketYesPriceBps ?? null, previewEdgeBps: saved?.previewEdgeBps ?? null,
        confirmedSignature: receipts.find((receipt) => receipt.idempotencyKey === `trade:${id.data}:${saved?.decisionId}`)?.signature ?? null };
    });
    const interval = (id.data === "bull" ? config?.bullSeconds : config?.bearSeconds) ?? 0;
    const nextEvaluationAt = config?.analysis && interval ? new Date((Math.floor(Date.now() / (interval * 1000)) + 1) * interval * 1000).toISOString() : null;
    return c.json({ agentId: id.data, strategy: strategies[id.data].version, balance, positions, counts, decisions, trades, nextEvaluationAt,
      activity: tradeGroups[0] ?? null, realizedMicro: null, unrealizedMicro: null, pnlAvailability: "MARKET_LEVEL_ONLY" },
      200, { "Cache-Control": "public, max-age=10" });
  });

  app.get("/indexer/health", async (c) => {
    const markets = await db.prisma.market.findMany({ where: base, take: 200, select: { id: true } });
    const ids = markets.map(({ id }) => id);
    const [stages, trades] = await Promise.all([
      db.prisma.marketIndexCheckpoint.groupBy({ where: { marketId: { in: ids } }, by: ["status"], _count: { _all: true } }),
      db.prisma.trade.count({ where: { market: base, confirmation: finalized } }),
    ]);
    return c.json({ eligibleMarkets: markets.length, countCapped: markets.length === 200,
      indexedMarkets: stages.reduce((total, state) => total + state._count._all, 0), indexedTrades: trades, checkpoints: stages });
  });

  app.onError((_error, c) => c.json({ error: "Trading analytics are temporarily unavailable." }, 503));
  return app;
}

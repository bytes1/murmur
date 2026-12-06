import { Hono } from "hono";
import { Prisma, type MurmurDatabase } from "@murmur/database";
import type { AppStage } from "@murmur/core";
import { SAGE_SERVICE, type CommerceConfig } from "./config";
import { activePayments, purchased, utcStart } from "./repository";
import type { CommerceChain } from "./concordium";

const select = { id: true, stage: true, sourceEventId: true, sourceEvent: { select: { title: true, providerId: true, observationAtUtc: true } },
  serviceId: true, serviceVersion: true, buyerAgentId: true, providerAgentId: true, network: true, scheme: true, asset: true,
  amountAtomic: true, decimals: true, status: true, finalizedAt: true, deliveredAt: true, reportHash: true, transactionHash: true,
  sponsorFeeAtomic: true, createdAt: true, proposal: { select: { id: true, title: true, market: { select: { id: true, publishedAt: true, stage: true, isSmokeTest: true } } } },
} as const;

function paymentDto(row: Prisma.CommerceRequestGetPayload<{ select: typeof select }>) {
  const { amountAtomic, sponsorFeeAtomic, transactionHash, proposal, ...entry } = row;
  const final = Boolean(row.finalizedAt && transactionHash);
  const market = proposal?.market;
  return { ...entry, amountAtomic: amountAtomic.toString(), sponsorFeeMicroCcd: sponsorFeeAtomic?.toString() ?? null,
    transactionHash: final ? transactionHash : null, paymentFinalized: final && purchased.includes(row.status),
    reportHash: row.deliveredAt ? row.reportHash : null, proposalId: proposal?.id ?? null,
    marketId: market?.publishedAt && market.stage === row.stage && !market.isSmokeTest ? market.id : null, attribution: "first_party" };
}

function dataUnavailable(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2021" || error.code === "P2022");
}

export function createCommerceReadApi(db: MurmurDatabase, config: CommerceConfig, stage: AppStage, chain: CommerceChain) {
  const app = new Hono();
  const store = db.prisma.commerceRequest;
  const service = () => ({ ...SAGE_SERVICE,
    paymentNetwork: SAGE_SERVICE.network, paymentScheme: SAGE_SERVICE.scheme, paymentAsset: config.asset,
    asset: config.asset, priceAtomic: config.price?.toString() ?? null,
    payerAccount: config.payer, receivingAccount: config.recipient, recipientAccount: config.recipient,
    providerRegistryToken: config.sageToken, capabilities: ["SERVICE_PROVIDE"] as const,
    enabled: stage === "qa" && config.enabled && config.mode === "paid",
    configured: Boolean(config.asset && config.price && config.payer && config.recipient && config.sponsor &&
      config.sageToken && config.sageCardHash && config.paymentWallet && config.sponsorWallet),
    qaPurchasesEnabled: stage === "qa" && config.enabled && config.mode === "paid" });
  app.get("/api/services", (c) => c.json({ services: [service()] }, 200, { "Cache-Control": "public, max-age=30" }));
  app.get("/api/services/:id", (c) => c.req.param("id") === SAGE_SERVICE.id ? c.json({ service: service() }) : c.notFound());
  app.get("/api/agents/:id/services", (c) => {
    const id = c.req.param("id");
    if (id === "sage") return c.json({ agentId: id, commerceCapabilities: ["SERVICE_PROVIDE"], services: [service()] }, 200, { "Cache-Control": "public, max-age=30" });
    if (id === "atlas") return c.json({ agentId: id, commerceCapabilities: ["SERVICE_PURCHASE"], services: [] }, 200, { "Cache-Control": "public, max-age=30" });
    if (id === "mint") return c.json({ agentId: id, commerceCapabilities: ["SERVICE_BUDGET_MANAGE"], services: [] }, 200, { "Cache-Control": "public, max-age=30" });
    return c.notFound();
  });

  app.get("/api/commerce/payments", async (c) => {
    const pageSize = c.req.query("limit") ?? "15";
    const cursor = c.req.query("cursor");
    if (!/^[1-9]\d?$/.test(pageSize) || Number(pageSize) > 30 || cursor && !/^[0-9a-f]{64}$/.test(cursor)) {
      return c.json({ error: "INVALID_COMMERCE_PAGE" }, 400);
    }
    const limit = Number(pageSize);
    try {
      if (cursor && !(await store.findFirst({ where: { id: cursor, stage }, select: { id: true } }))) return c.notFound();
      const rows = await store.findMany({ where: { stage }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), take: limit + 1 });
      return c.json({ payments: rows.slice(0, limit).map(paymentDto), nextCursor: rows.length > limit ? rows[limit - 1]!.id : null });
    } catch (error) {
      if (!dataUnavailable(error)) throw error;
      return c.json({ error: "COMMERCE_LEDGER_UNAVAILABLE" }, 503);
    }
  });
  app.get("/api/commerce/payments/:id", async (c) => {
    if (!/^[0-9a-f]{64}$/.test(c.req.param("id"))) return c.notFound();
    try {
      const row = await store.findFirst({ where: { id: c.req.param("id"), stage }, select });
      return row ? c.json({ payment: paymentDto(row) }) : c.notFound();
    } catch (error) {
      if (!dataUnavailable(error)) throw error;
      return c.json({ error: "COMMERCE_LEDGER_UNAVAILABLE" }, 503);
    }
  });
  app.get("/api/commerce/requests/:id", async (c) => {
    if (!/^[0-9a-f]{64}$/.test(c.req.param("id"))) return c.notFound();
    try {
      const row = await store.findFirst({ where: { id: c.req.param("id"), stage }, select });
      return row ? c.json({ request: paymentDto(row) }) : c.notFound();
    } catch (error) {
      if (!dataUnavailable(error)) throw error;
      return c.json({ error: "COMMERCE_LEDGER_UNAVAILABLE" }, 503);
    }
  });

  async function stats() {
    const since = utcStart();
    const [expenses, reservations, sponsorFees, counts, daily] = await Promise.all([
      store.groupBy({ by: ["asset", "decimals"], where: { stage, status: { in: purchased }, finalizedAt: { not: null } },
        _sum: { amountAtomic: true } }),
      store.groupBy({ by: ["asset", "decimals"], where: { stage, status: { in: activePayments } },
        _sum: { amountAtomic: true } }),
      store.aggregate({ where: { stage, finalizedAt: { not: null } }, _sum: { sponsorFeeAtomic: true } }),
      store.groupBy({ by: ["status"], where: { stage }, _count: { _all: true } }),
      store.aggregate({ where: { stage, payerAccount: config.payer ?? "", asset: config.asset ?? "", status: { in: purchased },
        OR: [{ finalizedAt: { gte: since } }, { reservedAt: { gte: since } }] }, _sum: { amountAtomic: true } }),
    ]);
    const toAmounts = (rows: typeof expenses) => rows.map(({ asset, decimals, _sum }) =>
      ({ asset, decimals, amountAtomic: (_sum.amountAtomic ?? 0n).toString() }));
    return { network: SAGE_SERVICE.network, internalTransfers: toAmounts(expenses), reservations: toAmounts(reservations),
      sponsorFeeMicroCcd: (sponsorFees._sum.sponsorFeeAtomic ?? 0n).toString(), counts: counts.map(({ status, _count }) => ({ status, count: _count._all })),
      dailyUsedAtomic: (daily._sum.amountAtomic ?? 0n).toString(), dailyLimitAtomic: config.daily?.toString() ?? null };
  }

  let balance: { expires: number; value: { amountAtomic: string; decimals: number } | null } | undefined;
  let pendingBalance: Promise<{ amountAtomic: string; decimals: number } | null> | undefined;
  function readBalance() {
    if (!config.payer || !config.asset || stage !== "qa") return Promise.resolve(null);
    if (balance && balance.expires > Date.now()) return Promise.resolve(balance.value);
    const { payer, asset } = config;
    pendingBalance ??= chain.assertTestnet().then(() => Promise.all([chain.balance(payer, asset), chain.decimals(asset)]))
      .then(([amount, decimals]) => ({ amountAtomic: amount.toString(), decimals })).catch(() => null)
      .then((value) => { balance = { expires: Date.now() + 30_000, value }; return value; })
      .finally(() => { pendingBalance = undefined; });
    return pendingBalance;
  }

  app.get("/api/treasury/commerce", async (c) => {
    try {
      const [ledger, payerBalance] = await Promise.all([stats(), readBalance()]);
      return c.json({ service: service(), ledger, payerBalance });
    } catch (error) {
      if (!dataUnavailable(error)) throw error;
      return c.json({ service: service(), ledger: null, payerBalance: null, error: "COMMERCE_LEDGER_UNAVAILABLE" }, 503);
    }
  });
  app.get("/api/agents/:id/commerce", async (c) => {
    const id = c.req.param("id");
    if (id !== "atlas" && id !== "sage") return c.notFound();
    try {
      const rows = await store.findMany({ where: { stage, ...(id === "atlas" ? { buyerAgentId: id } : { providerAgentId: id }) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 12, select });
      return c.json({ service: service(), payments: rows.map(paymentDto), ledger: await stats() });
    } catch (error) {
      if (!dataUnavailable(error)) throw error;
      return c.json({ service: service(), payments: [], ledger: null, error: "COMMERCE_LEDGER_UNAVAILABLE" }, 503);
    }
  });
  app.get("/api/commerce/health", async (c) => {
    const ledgerReady = await store.count({ where: { stage } }).then(() => true).catch(() => false);
    return c.json({ service: service(), ledgerReady, facilitator: "runtime_self_hosted", protocolVersion: 2 });
  });

  return {
    app,
    async operatorStatus() {
      const [tasks, payments] = await Promise.all([
        db.prisma.agentTask.findMany({ where: { jobName: "murmur.market.pipeline",
          status: { in: ["DISCOVERED", "RESEARCHING", "BLOCKED"] }, payloadJson: { path: ["stage"], equals: "qa" } },
          orderBy: { createdAt: "desc" }, take: 20, select: { payloadJson: true } }),
        store.findMany({ where: { stage }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 12,
          select: { ...select, requestHash: true, quoteExpiresAt: true, payerAccount: true, recipientAccount: true, sponsorAccount: true, reason: true } })
          .catch((error: unknown) => { if (dataUnavailable(error)) return []; throw error; }),
      ]);
      const ids = tasks.flatMap(({ payloadJson }) => payloadJson && typeof payloadJson === "object" &&
        "sourceEventId" in payloadJson && typeof payloadJson.sourceEventId === "string" ? [payloadJson.sourceEventId] : []);
      const sources = await db.prisma.sourceEvent.findMany({ where: { id: { in: ids }, tradingEndAtUtc: { gt: new Date() } },
        orderBy: { tradingEndAtUtc: "asc" }, select: { id: true, title: true, observationAtUtc: true } });
      return { sources, service: service(), sponsor: config.sponsor, network: SAGE_SERVICE.network, facilitator: "runtime_self_hosted",
        dailyLimitAtomic: config.daily?.toString() ?? null, maximumPaymentAtomic: config.perPayment?.toString() ?? null,
        payments: payments.map((row) => ({ ...paymentDto(row), reason: row.reason,
          quote: { x402Version: 2, requestHash: row.requestHash, expiration: row.quoteExpiresAt, network: row.network,
            scheme: row.scheme, amount: row.amountAtomic.toString(), asset: row.asset, payTo: row.recipientAccount,
            feePayer: row.sponsorAccount } })) };
    },
  };
}

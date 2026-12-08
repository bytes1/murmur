import { Prisma, type MurmurDatabase } from "@murmur/database";
import { CommerceError, purchaseConfig, SAGE_SERVICE, type CommerceConfig } from "./config";
import { WorkflowBlocked } from "../workflows/proposals";

type Db = MurmurDatabase["prisma"];
export type CommerceRow = NonNullable<Awaited<ReturnType<Db["commerceRequest"]["findUnique"]>>>;
export const activePayments = ["BUDGET_RESERVED", "PAYMENT_SIGNED", "PAYMENT_VERIFYING", "SETTLEMENT_PENDING", "RECONCILIATION_REQUIRED"];
export const purchased = ["PAYMENT_FINALIZED", "PAID_AWAITING_DELIVERY", "SERVICE_DELIVERED", "SERVICE_CONSUMED"];
export const utcStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

export async function linkPaidResearch(tx: Prisma.TransactionClient, sourceEventId: string, proposalId: string,
  paid: { requestId: string; reportHash: string; transactionHash: string }) {
  const claim = await tx.commerceRequest.updateMany({ where: { id: paid.requestId, sourceEventId,
    stage: "qa", status: "SERVICE_DELIVERED", finalizedAt: { not: null }, reportHash: paid.reportHash,
    transactionHash: paid.transactionHash }, data: { status: "SERVICE_CONSUMED" } });
  if (!claim.count) throw new WorkflowBlocked("PAID_RESEARCH_LINK_INVALID");
  const receipt = await tx.commerceRequest.findUniqueOrThrow({ where: { id: paid.requestId } });
  await commerceActivity(tx, receipt, "report_consumed", "atlas", proposalId);
}

export function assertBudget(amount: bigint, balance: bigint, spent: bigint, maximum: bigint, daily: bigint) {
  if (amount <= 0n || amount > maximum) throw new CommerceError("SERVICE_PAYMENT_LIMIT");
  if (spent + amount > daily) throw new CommerceError("SERVICE_DAILY_LIMIT");
  if (balance < amount) throw new CommerceError("INSUFFICIENT_SERVICE_BALANCE");
}

export async function commerceActivity(tx: Prisma.TransactionClient, row: CommerceRow, type: string,
  agentId = "atlas", proposalId?: string) {
  const receiptPublic = Boolean(row.finalizedAt && row.transactionHash);
  const payload = { status: row.status, serviceRequestId: row.id, serviceId: row.serviceId, sourceEventId: row.sourceEventId,
    buyerAgentId: row.buyerAgentId, serviceProviderId: row.providerAgentId, asset: row.asset, decimals: row.decimals,
    amountAtomic: row.amountAtomic.toString(), ...(receiptPublic ? { concordiumTxHash: row.transactionHash! } : {}),
    ...(row.deliveredAt && row.reportHash ? { reportHash: row.reportHash } : {}), ...(proposalId ? { proposalId } : {}) };
  await tx.activityEvent.upsert({ where: { eventId: `commerce:${row.id}:${type}` }, update: {},
    create: { eventId: `commerce:${row.id}:${type}`, type: `commerce.${type}`, stage: row.stage, agentId, payloadJson: payload } });
}

export function createCommerceRepository(db: Db, config: CommerceConfig) {
  const store = db.commerceRequest;
  async function change(row: CommerceRow, status: string, data: Prisma.CommerceRequestUpdateManyMutationInput = {}, event?: string) {
    return db.$transaction(async (tx) => {
      const claim = await tx.commerceRequest.updateMany({ where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
        data: { ...data, status } });
      if (!claim.count) throw new CommerceError("SERVICE_REQUEST_CHANGED");
      const updated = await tx.commerceRequest.findUniqueOrThrow({ where: { id: row.id } });
      if (event) await commerceActivity(tx, updated, event, event === "service_delivered" ? "sage" : "atlas");
      return updated;
    });
  }

  async function lock(tx: Prisma.TransactionClient) {
    const [acquired] = await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${"murmur:commerce:" + SAGE_SERVICE.network}, 0)) AS locked
    `;
    if (!acquired?.locked) throw new CommerceError("COMMERCE_RESERVATION_BUSY");
  }

  return {
    change,
    async reserve(row: CommerceRow, balance: bigint, now = new Date()) {
      const selected = purchaseConfig(config);
      return db.$transaction(async (tx) => {
        await lock(tx);
        const pending = await tx.commerceRequest.count({ where: { network: row.network, id: { not: row.id },
          status: { in: activePayments }, OR: [{ payerAccount: row.payerAccount }, { sponsorAccount: row.sponsorAccount }] } });
        if (pending) throw new CommerceError("COMMERCE_ACCOUNT_ALREADY_RESERVED");
        const spent = await tx.commerceRequest.aggregate({ _sum: { amountAtomic: true },
          where: { network: row.network, payerAccount: row.payerAccount, asset: row.asset, status: { in: purchased },
            OR: [{ finalizedAt: { gte: utcStart(now) } }, { reservedAt: { gte: utcStart(now) } }] } });
        assertBudget(row.amountAtomic, balance, spent._sum.amountAtomic ?? 0n, selected.perPayment, selected.daily);
        const claimed = await tx.commerceRequest.updateMany({
          where: { id: row.id, status: "PAYMENT_REQUIRED", updatedAt: row.updatedAt,
            quoteExpiresAt: { gt: now }, fundingAuthorizedUntil: { gt: now } },
          data: { status: "BUDGET_RESERVED", reservedAt: now, reason: null },
        });
        if (!claimed.count) throw new CommerceError("PAYMENT_REQUIREMENT_EXPIRED_OR_CHANGED");
        await commerceActivity(tx, { ...row, status: "BUDGET_RESERVED" }, "payment_approved");
        return tx.commerceRequest.findUniqueOrThrow({ where: { id: row.id } });
      });
    },
    async beforeSubmit(row: CommerceRow, txHash: string, feeMaximum: bigint, now = new Date()) {
      const { sponsorDailyFee } = purchaseConfig(config);
      return db.$transaction(async (tx) => {
        await lock(tx);
        const fees = await tx.commerceRequest.aggregate({ _sum: { sponsorFeeAtomic: true },
          where: { network: row.network, sponsorAccount: row.sponsorAccount,
            OR: [{ finalizedAt: { gte: utcStart(now) } }, { reservedAt: { gte: utcStart(now) } }] } });
        if ((fees._sum.sponsorFeeAtomic ?? 0n) + feeMaximum > sponsorDailyFee) throw new CommerceError("SPONSOR_DAILY_FEE_LIMIT");
        const claimed = await tx.commerceRequest.updateMany({ where: { id: row.id, status: "PAYMENT_VERIFYING",
          updatedAt: row.updatedAt, transactionHash: null, transactionExpiresAt: { gt: now }, fundingAuthorizedUntil: { gt: now } },
          data: { status: "SETTLEMENT_PENDING", transactionHash: txHash, nextAttemptAt: now, reason: null } });
        if (!claimed.count) throw new CommerceError("PAYMENT_SUBMISSION_NOT_AUTHORIZED");
        await commerceActivity(tx, { ...row, status: "SETTLEMENT_PENDING" }, "payment_pending");
      });
    },
    find: (id: string) => store.findUnique({ where: { id } }),
  };
}

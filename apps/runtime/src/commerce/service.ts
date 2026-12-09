import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  decodePaymentRequiredHeader, decodePaymentSignatureHeader, encodePaymentRequiredHeader,
  encodePaymentResponseHeader, encodePaymentSignatureHeader,
} from "@x402/core/http";
import type { PaymentPayload, PaymentRequired } from "@x402/core/types";
import { TrustFault } from "@murmur/concordium";
import { hashCanonicalJson } from "@murmur/core";
import { Prisma, type MurmurDatabase } from "@murmur/database";
import { z } from "zod";
import type { RuntimeConfig } from "../config";
import type { MurmurDurableScheduler } from "../scheduler/boss";
import { MURMUR_QUEUES as queues } from "../scheduler/boss";
import { INNGEST_JOB_NAMES } from "../inngest/client";
import type { WorkflowConfig } from "../workflows/config";
import { eventSchema, POLICY_VERSION, PolicyRejection, researchSchema, validateEvent, WorkflowBlocked } from "../workflows/proposals";
import { runAttributedResearch, type ResearchModel } from "../workflows/research";
import { CommerceError, purchaseConfig, SAGE_SERVICE, type CommerceConfig } from "./config";
import type { CommerceChain } from "./concordium";
import { AUTH_HEADER, digestSchema, resourceBody, sha256, type createCommerceIdentity } from "./identity";
import { commerceActivity, createCommerceRepository, purchased, type CommerceRow } from "./repository";

const signedHeader = "PAYMENT-SIGNATURE";
const quoteHeader = "PAYMENT-REQUIRED";
const receiptHeader = "PAYMENT-RESPONSE";
const reportDraft = z.object({
  model: z.string(), promptVersion: z.literal(POLICY_VERSION), researchedAtUtc: z.string().datetime(),
  sourceReferences: z.array(z.string()).length(2), evidenceHashes: z.array(digestSchema).length(2),
  freshness: z.literal("verified"), assessment: researchSchema,
  event: z.object({ category: z.string(), subject: z.string(), observationTimestampUtc: z.string(),
    reference: z.object({ value: z.string(), unit: z.string(), observedAtUtc: z.string() }),
    historical: z.object({ value: z.string(), unit: z.string(), observedAtUtc: z.string() }) }),
}).strict();

export function paidResearchIsFresh(report: unknown, now = Date.now()) {
  if (!report || typeof report !== "object" || !("researchedAtUtc" in report) || typeof report.researchedAtUtc !== "string") {
    return false;
  }
  const ageMs = now - Date.parse(report.researchedAtUtc);
  return ageMs >= 0 && ageMs <= 30 * 60_000;
}

function safeReason(error: unknown, fallback = "COMMERCE_DEPENDENCY_UNAVAILABLE") {
  return error instanceof CommerceError || error instanceof TrustFault ||
    error instanceof PolicyRejection || error instanceof WorkflowBlocked ? error.code : fallback;
}

async function checkoutRejection(response: Response, fallback: string) {
  const data: unknown = await response.json().catch(() => null);
  const code = data && typeof data === "object" && "error" in data ? data.error : null;
  return new CommerceError(typeof code === "string" && /^[A-Z][A-Z0-9_]{0,79}$/.test(code) ? code : fallback);
}

async function verifyIdentity(read: () => Promise<unknown>) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await read();
      return;
    } catch (error) {
      lastError = error;
      if (!(error instanceof TrustFault) ||
          (error.code !== "REGISTRY_UNAVAILABLE" && error.code !== "REGISTRY_REQUEST_FAILED")) {
        throw new CommerceError(safeReason(error, "PAYMENT_IDENTITY_CHECK_UNAVAILABLE"));
      }
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
  }
  throw new CommerceError(safeReason(lastError, "PAYMENT_IDENTITY_CHECK_UNAVAILABLE"));
}

function resource(config: CommerceConfig) {
  return { url: config.resourceUrl, description: SAGE_SERVICE.name, mimeType: "application/json" };
}

async function comparePayload(payload: PaymentPayload, expected: Awaited<ReturnType<CommerceChain["requirements"]>>,
  resourceUrl: string) {
  if (payload.x402Version !== 2 || payload.resource?.url !== resourceUrl ||
      (await hashCanonicalJson(payload.accepted as never)).sha256 !== (await hashCanonicalJson(expected as never)).sha256) {
    throw new CommerceError("PAYMENT_REQUIREMENT_MISMATCH");
  }
}

export function createCommerceService(deps: {
  db: MurmurDatabase; runtime: RuntimeConfig; config: CommerceConfig; chain: CommerceChain;
  identity: ReturnType<typeof createCommerceIdentity>; workflow: WorkflowConfig; model: ResearchModel | null;
  scheduler?: MurmurDurableScheduler;
}) {
  const { db, runtime, config, chain, identity, model, scheduler } = deps;
  const repo = createCommerceRepository(db.prisma, config);
  const store = db.prisma.commerceRequest;
  const routes = new Hono();
  const enabled = () => runtime.appStage === "qa" && config.enabled && config.mode === "paid";
  const load = (id: string) => store.findUniqueOrThrow({ where: { id } });
  const enqueue = (id: string) => scheduler?.enqueueDeduplicated(queues.COMMERCE_PAYMENT, id, { id }, { retryLimit: 0 });

  async function eventFor(id: string, expectedHash?: string) {
    const row = await db.prisma.sourceEvent.findUnique({ where: { id } });
    if (!row) throw new CommerceError("DISCOVERED_EVENT_REQUIRED");
    const event = eventSchema.parse(row.rawPayloadJson);
    const hash = (await hashCanonicalJson(event)).sha256;
    if (hash !== row.rawPayloadSha256 || expectedHash && hash !== expectedHash) throw new CommerceError("SERVICE_EVENT_INTEGRITY_MISMATCH");
    validateEvent(event, deps.workflow, new Date());
    return { event, hash };
  }

  async function eligibleTask(eventId: string, workflowTaskId?: string) {
    if (workflowTaskId) {
      const task = await db.prisma.agentTask.findUnique({ where: { id: workflowTaskId } });
      const progress = z.object({ stage: z.literal("qa"), sourceEventId: z.literal(eventId), research: z.undefined() }).safeParse(task?.resultJson);
      if (!task || task.jobName !== INNGEST_JOB_NAMES.MARKET_CYCLE || task.status !== "DISCOVERED" || !progress.success) {
        throw new CommerceError("PAID_RESEARCH_WORKFLOW_NOT_ELIGIBLE");
      }
      return task;
    }
    const task = await db.prisma.agentTask.findUnique({ where: { idempotencyKey: `market:workflow:${eventId}` } });
    const value = z.object({ stage: z.literal("qa"), sourceEventId: z.literal(eventId) }).safeParse(task?.payloadJson);
    const result = z.object({ research: z.unknown().optional(), resume: z.string().optional() }).safeParse(task?.resultJson ?? {});
    if (!task || task.jobName !== queues.MARKET_PIPELINE || !value.success || !result.success || result.data.research ||
        !["DISCOVERED", "RESEARCHING", "BLOCKED"].includes(task.status) ||
        task.status === "BLOCKED" && result.data.resume !== "RESEARCHING") {
      throw new CommerceError("PAID_RESEARCH_WORKFLOW_NOT_ELIGIBLE");
    }
    return task;
  }

  async function authorize(sourceEventId: string, workflowTaskId?: string) {
    if (!enabled() || !model || !deps.workflow.enabled) throw new CommerceError("QA_SERVICE_PAYMENTS_DISABLED_OR_UNCONFIGURED");
    if (workflowTaskId) await eligibleTask(sourceEventId, workflowTaskId);
    const selected = purchaseConfig(config);
    const id = sha256(JSON.stringify([SAGE_SERVICE.buyerAgentId, SAGE_SERVICE.id, SAGE_SERVICE.version, sourceEventId]));
    const previous = await repo.find(id);
    if (previous && (previous.transactionHash || purchased.includes(previous.status))) {
      return { requestId: id, status: previous.status, jobId: null };
    }
    const { hash } = await eventFor(sourceEventId);
    if (!workflowTaskId) await eligibleTask(sourceEventId);
    const [network] = await Promise.all([chain.checkParticipants(), verifyIdentity(() => identity.verifyParticipants())]);
    const requestHash = sha256(JSON.stringify({ requestId: id, sourceEventId, eventHash: hash, network: SAGE_SERVICE.network,
      scheme: SAGE_SERVICE.scheme, asset: selected.asset, amount: selected.price.toString(), payTo: selected.recipient,
      sponsor: selected.sponsor, origin: config.origin }));
    const data = { id, stage: "qa", sourceEventId, serviceId: SAGE_SERVICE.id, serviceVersion: SAGE_SERVICE.version,
      buyerAgentId: SAGE_SERVICE.buyerAgentId, providerAgentId: SAGE_SERVICE.providerAgentId, requestHash, eventHash: hash,
      network: SAGE_SERVICE.network, scheme: SAGE_SERVICE.scheme, asset: selected.asset,
      decimals: network.precision, amountAtomic: selected.price, payerAccount: selected.payer,
      recipientAccount: selected.recipient, sponsorAccount: selected.sponsor };
    const row = await db.prisma.$transaction(async (tx) => {
      const created = await tx.commerceRequest.upsert({ where: { id }, update: {}, create: { ...data,
        fundingAuthorizedUntil: new Date(Date.now() + 5 * 60_000) } });
      if (created.requestHash !== requestHash || created.decimals !== network.precision) {
        throw new CommerceError("SERVICE_REQUEST_TERMS_CHANGED");
      }
      if (["BLOCKED", "EXPIRED"].includes(created.status) && !created.transactionHash) {
        await tx.commerceRequest.updateMany({ where: { id, status: created.status, updatedAt: created.updatedAt, transactionHash: null },
          data: { status: "REQUESTED", fundingAuthorizedUntil: new Date(Date.now() + 5 * 60_000), nextAttemptAt: null,
            attempts: 0, reason: null, quoteExpiresAt: null, reservedAt: null, senderNonce: null,
            transactionExpiresAt: null, signedPayment: Prisma.DbNull, signedPaymentHash: null, reportJson: Prisma.DbNull } });
      }
      await commerceActivity(tx, created, "service_requested");
      return tx.commerceRequest.findUniqueOrThrow({ where: { id } });
    });
    const jobId = workflowTaskId ? null : await enqueue(row.id) ?? null;
    return { requestId: row.id, status: row.status, jobId };
  }

  function checkAuthorization(row: CommerceRow) {
    const current = purchaseConfig(config);
    if (!enabled() || !row.fundingAuthorizedUntil || row.fundingAuthorizedUntil <= new Date() ||
        row.stage !== "qa" || row.network !== SAGE_SERVICE.network || row.scheme !== SAGE_SERVICE.scheme ||
        row.amountAtomic !== current.price || row.asset !== current.asset || row.payerAccount !== current.payer ||
        row.recipientAccount !== current.recipient || row.sponsorAccount !== current.sponsor) {
      throw new CommerceError("PAYMENT_AUTHORIZATION_EXPIRED_OR_CHANGED");
    }
  }

  async function prepare(row: CommerceRow, workflowTaskId?: string) {
    checkAuthorization(row);
    if (!model) throw new CommerceError("SAGE_RESEARCH_PROVIDER_UNCONFIGURED");
    const { event } = await eventFor(row.sourceEventId, row.eventHash);
    await eligibleTask(row.sourceEventId, workflowTaskId);
    const claim = await repo.change(row, "PREPARING", { nextAttemptAt: new Date(Date.now() + 60_000) });
    const research = await runAttributedResearch(model, event, deps.workflow);
    // A locally prepared report remains private until the associated chain receipt is verified.
    const observation = (value: typeof event.reference) => ({ value: value.value, unit: value.unit, observedAtUtc: value.observedAtUtc });
    const draft = reportDraft.parse({ model: research.model, promptVersion: POLICY_VERSION, researchedAtUtc: new Date().toISOString(),
      sourceReferences: [event.reference.sourceUrl, event.historicalCheck.sourceUrl],
      evidenceHashes: [event.reference.rawBytesSha256, event.historicalCheck.rawBytesSha256],
      freshness: "verified", assessment: research.assessment, event: { category: event.category, subject: event.subject,
        observationTimestampUtc: event.observationTimestampUtc, reference: observation(event.reference), historical: observation(event.historicalCheck) } });
    // The quote may be retried during the already authorized window. Each signed transaction keeps its own shorter expiry.
    return repo.change(claim, "PAYMENT_REQUIRED", { reportJson: draft as Prisma.InputJsonValue,
      quoteExpiresAt: claim.fundingAuthorizedUntil, nextAttemptAt: null, reason: null }, "payment_required");
  }

  async function reportFor(row: CommerceRow) {
    if (!row.finalizedAt || !row.transactionHash || !row.deliveredAt || !row.reportHash) throw new CommerceError("PAID_REPORT_UNAVAILABLE");
    const draft = reportDraft.parse(row.reportJson);
    const report = { ...draft, id: row.id, sourceEventId: row.sourceEventId, serviceId: row.serviceId, serviceVersion: row.serviceVersion,
      providerAgentId: row.providerAgentId, consumerAgentId: row.buyerAgentId, eventHash: row.eventHash, network: row.network,
      transactionHash: row.transactionHash, deliveredAt: row.deliveredAt.toISOString() };
    const hash = (await hashCanonicalJson(report as never)).sha256;
    if (hash !== row.reportHash) throw new CommerceError("PAID_REPORT_INTEGRITY_MISMATCH");
    return { report, reportHash: hash };
  }

  async function finishDelivery(row: CommerceRow) {
    if (!["PAYMENT_FINALIZED", "PAID_AWAITING_DELIVERY"].includes(row.status) || !row.finalizedAt || !row.transactionHash) return row;
    const draft = reportDraft.parse(row.reportJson);
    const deliveredAt = new Date();
    const hash = (await hashCanonicalJson({ ...draft, id: row.id, sourceEventId: row.sourceEventId, serviceId: row.serviceId,
      serviceVersion: row.serviceVersion, providerAgentId: row.providerAgentId, consumerAgentId: row.buyerAgentId,
      eventHash: row.eventHash, network: row.network, transactionHash: row.transactionHash,
      deliveredAt: deliveredAt.toISOString() } as never)).sha256;
    const delivered = await repo.change(row, "SERVICE_DELIVERED", { deliveredAt, reportHash: hash, reason: null,
      nextAttemptAt: null }, "service_delivered");
    if (scheduler) {
      const task = await db.prisma.agentTask.findUnique({ where: { idempotencyKey: `market:workflow:${row.sourceEventId}` } });
      if (task) await scheduler.enqueueDeduplicated(queues.MARKET_PIPELINE, task.id, { id: task.id }).catch(() => null);
    }
    return delivered;
  }

  async function reconcile(row: CommerceRow) {
    if (!row.transactionHash) throw new CommerceError("PAYMENT_TRANSACTION_REFERENCE_MISSING");
    const receipt = await chain.receipt({ ...row, transactionHash: row.transactionHash, transactionExpiresAt: row.transactionExpiresAt });
    if (receipt.status === "pending") {
      await repo.change(row, "RECONCILIATION_REQUIRED", { nextAttemptAt: new Date(Date.now() + 45_000),
        reason: "CONCORDIUM_FINALIZATION_PENDING" }, "reconciliation_required");
      return;
    }
    if (receipt.status === "expired") {
      await repo.change(row, "EXPIRED", { signedPayment: Prisma.DbNull, nextAttemptAt: null,
        reason: "CONCORDIUM_TRANSACTION_EXPIRED" }, "payment_failed");
      return;
    }
    const confirmed = await repo.change(row, receipt.success ? "PAYMENT_FINALIZED" : "PAYMENT_FAILED", {
      finalizedAt: receipt.finalizedAt, sponsorFeeAtomic: receipt.sponsorFee, signedPayment: Prisma.DbNull,
      reason: receipt.success ? null : "CONCORDIUM_TRANSACTION_REJECTED",
    }, receipt.success ? "payment_finalized" : "payment_failed");
    if (receipt.success) await finishDelivery(confirmed);
  }

  const rateLimitWindow = new Map<string, { window: number; count: number }>();
  routes.use(SAGE_SERVICE.endpoint, async (c, next) => {
    const windowKey = Math.floor(Date.now() / 60_000);
    for (const [key, value] of rateLimitWindow) if (value.window !== windowKey) rateLimitWindow.delete(key);
    const clientIp = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "internal";
    const entry = rateLimitWindow.get(clientIp) ?? { window: windowKey, count: 0 };
    if (++entry.count > 30) return c.json({ error: "RATE_LIMITED" }, 429);
    rateLimitWindow.set(clientIp, entry);
    await next();
  });
  routes.use(SAGE_SERVICE.endpoint, bodyLimit({ maxSize: 1024 }));
  routes.post(SAGE_SERVICE.endpoint, async (c) => {
    try {
      c.header("Cache-Control", "no-store");
      if (c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return c.json({ error: "JSON_REQUIRED" }, 415);
      const raw = await c.req.text();
      const request = resourceBody.safeParse(JSON.parse(raw));
      if (!request.success) return c.json({ error: "INVALID_SERVICE_REQUEST" }, 400);
      const header = c.req.header(signedHeader) ?? null;
      if (header && header.length > 12_288) return c.json({ error: "PAYMENT_HEADER_TOO_LARGE" }, 413);
      const nonce = identity.verify(c.req.header(AUTH_HEADER), request.data, raw, header);
      const used = await db.prisma.commerceRequestNonce.createMany({ data: [nonce], skipDuplicates: true });
      if (!used.count) return c.json({ error: "SERVICE_PROOF_REPLAYED" }, 409);
      const row = await repo.find(request.data.requestId);
      if (!row || row.sourceEventId !== request.data.sourceEventId || row.stage !== "qa" ||
          row.buyerAgentId !== SAGE_SERVICE.buyerAgentId || row.serviceId !== SAGE_SERVICE.id) return c.json({ error: "SERVICE_REQUEST_UNAVAILABLE" }, 404);
      if (row.deliveredAt && row.transactionHash) {
        if (header && sha256(header) !== row.signedPaymentHash) return c.json({ error: "PAYMENT_REQUEST_BINDING_MISMATCH" }, 409);
        c.header(receiptHeader, encodePaymentResponseHeader({
          success: true, network: SAGE_SERVICE.network, transaction: row.transactionHash, payer: row.payerAccount,
        }));
        return c.json(await reportFor(row));
      }
      if (purchased.includes(row.status) || row.transactionHash) return c.json({ requestId: row.id, status: row.status }, 202);
      checkAuthorization(row);
      if (!row.quoteExpiresAt || row.quoteExpiresAt <= new Date()) return c.json({ error: "PAYMENT_QUOTE_UNAVAILABLE" }, 409);
      const accepted = await chain.requirements(row);
      if (!header) {
        const required: PaymentRequired = { x402Version: 2, accepts: [accepted], resource: resource(config) };
        c.header(quoteHeader, encodePaymentRequiredHeader(required));
        return c.json({ requestId: row.id, error: "PAYMENT_REQUIRED" }, 402);
      }
      if (row.status !== "PAYMENT_SIGNED" || sha256(header) !== row.signedPaymentHash ||
          !row.transactionExpiresAt || row.transactionExpiresAt <= new Date()) {
        return c.json({ error: "PAYMENT_REQUEST_BINDING_MISMATCH" }, 409);
      }
      const payload = decodePaymentSignatureHeader(header);
      await comparePayload(payload, accepted, config.resourceUrl);
      const attempt = await repo.change(row, "PAYMENT_VERIFYING", { nextAttemptAt: new Date(Date.now() + 60_000) }, "payment_verifying");
      try {
        await Promise.all([
          verifyIdentity(() => identity.verifyParticipants()),
          eventFor(row.sourceEventId, row.eventHash).catch((error: unknown) => {
            throw new CommerceError(safeReason(error, "PAYMENT_SOURCE_CHECK_UNAVAILABLE"));
          }),
        ]);
        const settled = await chain.settle(payload, accepted, async (hash, fee) => {
          checkAuthorization(await load(row.id));
          await repo.beforeSubmit(attempt, hash, fee);
        }).catch((error: unknown) => {
          throw new CommerceError(safeReason(error, "CONCORDIUM_PAYMENT_SETTLEMENT_UNAVAILABLE"));
        });
        const pending = await load(row.id);
        if (!pending.transactionHash) throw new CommerceError("PAYMENT_VERIFICATION_OR_SUBMISSION_DENIED");
        if (settled.transaction && settled.transaction !== pending.transactionHash) {
          throw new CommerceError("CONCORDIUM_SETTLEMENT_REFERENCE_MISMATCH");
        }
        await reconcile(pending);
      } catch (error) {
        const current = await load(row.id);
        if (current.transactionHash && !purchased.includes(current.status) && current.status !== "PAYMENT_FAILED") {
          await repo.change(current, "RECONCILIATION_REQUIRED", { reason: safeReason(error),
            nextAttemptAt: new Date(Date.now() + 45_000) }, "reconciliation_required").catch(() => null);
        } else if (current.status === "PAYMENT_VERIFYING") {
          await repo.change(current, "PAYMENT_FAILED", { reason: safeReason(error), signedPayment: Prisma.DbNull }, "payment_failed").catch(() => null);
        }
      }
      const final = await load(row.id);
      if (final.status === "PAYMENT_FAILED") return c.json({ error: "PAYMENT_FAILED", requestId: row.id }, 409);
      if (final.deliveredAt && final.transactionHash) {
        c.header(receiptHeader, encodePaymentResponseHeader({
          success: true, network: SAGE_SERVICE.network, transaction: final.transactionHash, payer: final.payerAccount,
        }));
        return c.json(await reportFor(final));
      }
      return c.json({ requestId: row.id, status: final.status }, 202);
    } catch (error) {
      return c.json({ error: safeReason(error) }, error instanceof SyntaxError ? 400 :
        error instanceof CommerceError && error.code === "SERVICE_PROOF_INVALID" ? 401 : 503);
    }
  });

  async function exchange(row: CommerceRow) {
    checkAuthorization(row);
    const body = { requestId: row.id, sourceEventId: row.sourceEventId };
    const raw = JSON.stringify(body);
    const request = (payment: string | null) => routes.request(config.resourceUrl, { method: "POST",
      body: raw, headers: { "Content-Type": "application/json", [AUTH_HEADER]: identity.sign(body, raw, payment),
        ...(payment ? { [signedHeader]: payment } : {}) } });
    if (row.status !== "PAYMENT_SIGNED") {
      const response = await request(null);
      // An overlapping run may already have submitted or delivered this request.
      if (response.ok) return;
      if (response.status !== 402) throw await checkoutRejection(response, "X402_QUOTE_REQUEST_FAILED");
      const encodedRequirements = response.headers.get(quoteHeader);
      if (!encodedRequirements) throw new CommerceError("X402_REQUIREMENT_MISSING");
      const required = decodePaymentRequiredHeader(encodedRequirements);
      const expected = await chain.requirements(row);
      if (required.x402Version !== 2 || required.accepts.length !== 1 || !required.resource) {
        throw new CommerceError("X402_REQUIREMENT_MISMATCH");
      }
      await comparePayload({ x402Version: 2, resource: required.resource, accepted: required.accepts[0]!, payload: {} },
        expected, config.resourceUrl);
      const [network] = await Promise.all([chain.checkParticipants(), verifyIdentity(() => identity.verifyParticipants())]);
      if (network.precision !== row.decimals) throw new CommerceError("CONCORDIUM_ASSET_PRECISION_CHANGED");
      if (row.status === "PAYMENT_REQUIRED") row = await repo.reserve(row, network.payerBalance);
      const signed = await chain.sign(expected);
      if (!row.quoteExpiresAt || signed.expiry > row.quoteExpiresAt || signed.expiry <= new Date()) {
        throw new CommerceError("SIGNED_PAYMENT_EXPIRY_MISMATCH");
      }
      const payload: PaymentPayload = { ...signed.payload, resource: resource(config), accepted: expected };
      const encoded = encodePaymentSignatureHeader(payload);
      row = await repo.change(row, "PAYMENT_SIGNED", { signedPayment: encoded,
        signedPaymentHash: sha256(encoded), senderNonce: signed.nonce, transactionExpiresAt: signed.expiry,
        nextAttemptAt: null, reason: null }, "payment_signed");
    }
    if (typeof row.signedPayment !== "string") throw new CommerceError("SIGNED_PAYMENT_UNAVAILABLE");
    const posted = await request(row.signedPayment);
    if (!posted.ok) throw await checkoutRejection(posted, "SAGE_PAYMENT_REQUEST_FAILED");
    if (posted.status === 200) {
      const original = await reportFor(await load(row.id));
      const delivered = await posted.json() as { reportHash?: string };
      if (delivered.reportHash !== original.reportHash) throw new CommerceError("SAGE_DELIVERY_INTEGRITY_MISMATCH");
    }
  }

  async function run(id: string, workflowTaskId?: string) {
    let row = await repo.find(id);
    if (!row || row.nextAttemptAt && row.nextAttemptAt > new Date()) return;
    try {
      if (["PAYMENT_FINALIZED", "PAID_AWAITING_DELIVERY"].includes(row.status)) { await finishDelivery(row); return; }
      if (["SETTLEMENT_PENDING", "RECONCILIATION_REQUIRED"].includes(row.status)) { await reconcile(row); return; }
      if (!["REQUESTED", "PREPARING", "PAYMENT_REQUIRED", "BUDGET_RESERVED", "PAYMENT_SIGNED", "PAYMENT_VERIFYING"].includes(row.status)) return;
      checkAuthorization(row);
      if (row.status === "PREPARING") row = await repo.change(row, "REQUESTED");
      if (row.status === "PAYMENT_VERIFYING") row = await repo.change(row, "PAYMENT_SIGNED");
      if (workflowTaskId) await eligibleTask(row.sourceEventId, workflowTaskId);
      if (row.status === "REQUESTED") row = await prepare(row, workflowTaskId);
      await exchange(row);
    } catch (error) {
      if (error instanceof CommerceError && error.code === "SERVICE_REQUEST_CHANGED") return;
      const current = await load(id);
      const expired = !current.fundingAuthorizedUntil || current.fundingAuthorizedUntil <= new Date() ||
        Boolean(current.quoteExpiresAt && current.quoteExpiresAt <= new Date()) || !enabled();
      if (current.status === "SERVICE_DELIVERED" || current.status === "SERVICE_CONSUMED" || current.status === "PAYMENT_FAILED") return;
      const reason = safeReason(error);
      if (current.transactionHash || ["PAYMENT_FINALIZED", "PAID_AWAITING_DELIVERY"].includes(current.status)) {
        const isPaid = ["PAYMENT_FINALIZED", "PAID_AWAITING_DELIVERY"].includes(current.status);
        await repo.change(current, isPaid ? "PAID_AWAITING_DELIVERY" : "RECONCILIATION_REQUIRED",
          { reason, nextAttemptAt: new Date(Date.now() + 45_000) }, isPaid ?
            "service_delivery_failed" : "reconciliation_required").catch(() => null);
      } else if (expired || current.attempts >= 3) {
        await repo.change(current, expired ? "EXPIRED" : "BLOCKED",
          { reason, signedPayment: Prisma.DbNull, nextAttemptAt: null }, "payment_rejected").catch(() => null);
      } else {
        await repo.change(current, current.status, { reason, attempts: { increment: 1 },
          nextAttemptAt: new Date(Date.now() + 25_000) }).catch(() => null);
      }
    }
  }

  return {
    routes, authorize, enabled, run,
    async purchaseStatus(id: string) {
      const row = await load(id);
      return { status: row.status, reason: row.reason, retryAt: row.nextAttemptAt?.toISOString() ?? null };
    },
    async recoverSubmitted() {
      if (runtime.appStage !== "qa") return 0;
      const now = new Date();
      const due = await store.findMany({
        where: { stage: "qa", transactionHash: { not: null },
          status: { in: ["SETTLEMENT_PENDING", "RECONCILIATION_REQUIRED", "PAYMENT_FINALIZED", "PAID_AWAITING_DELIVERY"] },
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        orderBy: { updatedAt: "asc" }, take: 5, select: { id: true },
      });
      if (due.length) await db.prisma.commerceRequestNonce.deleteMany({ where: { expiresAt: { lte: now } } });
      for (const row of due) await run(row.id);
      return due.length;
    },
    async consume(sourceEventId: string) {
      const row = await repo.find(sha256(JSON.stringify([SAGE_SERVICE.buyerAgentId, SAGE_SERVICE.id, SAGE_SERVICE.version, sourceEventId])));
      if (!row || !["SERVICE_DELIVERED", "SERVICE_CONSUMED"].includes(row.status) || !row.transactionHash) {
        throw new WorkflowBlocked("PAID_RESEARCH_AWAITING_DELIVERY");
      }
      const { report, reportHash } = await reportFor(row);
      await eventFor(sourceEventId, row.eventHash);
      if (!paidResearchIsFresh(report)) throw new WorkflowBlocked("PAID_RESEARCH_STALE");
      const parsed = reportDraft.parse(row.reportJson);
      return {
        id: report.id,
        model: parsed.model,
        promptVersion: parsed.promptVersion,
        researchedAtUtc: parsed.researchedAtUtc,
        sourceReferences: parsed.sourceReferences,
        evidenceHashes: parsed.evidenceHashes,
        freshness: parsed.freshness,
        assessment: parsed.assessment,
        commerce: { requestId: row.id, reportHash, transactionHash: row.transactionHash },
      };
    },
    async register() {
      if (!scheduler) throw new CommerceError("COMMERCE_SCHEDULER_REQUIRED");
      await scheduler.registerWorker<{ id: string }>(queues.COMMERCE_PAYMENT, async (jobs) => {
        for (const job of jobs) await run(job.data.id);
      });
      await scheduler.registerWorker(queues.COMMERCE_RECOVER, async () => {
        const now = new Date();
        const due = await store.findMany({ where: { status: { in: ["REQUESTED", "PREPARING", "PAYMENT_REQUIRED", "BUDGET_RESERVED",
          "PAYMENT_SIGNED", "PAYMENT_VERIFYING", "SETTLEMENT_PENDING", "RECONCILIATION_REQUIRED", "PAYMENT_FINALIZED", "PAID_AWAITING_DELIVERY"] },
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
          orderBy: { updatedAt: "asc" }, take: 10, select: { id: true } }).catch((error: unknown) => {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021") return [];
            throw error;
          });
        if (due.length) await db.prisma.commerceRequestNonce.deleteMany({ where: { expiresAt: { lte: now } } });
        for (const row of due) await enqueue(row.id);
      });
      await scheduler.boss.schedule(queues.COMMERCE_RECOVER, "* * * * *");
    },
  };
}

export type CommerceService = ReturnType<typeof createCommerceService>;

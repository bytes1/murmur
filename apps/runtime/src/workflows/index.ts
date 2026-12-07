import { hashCanonicalJson } from "@murmur/core";
import type { AppStage } from "@murmur/core";
import type { MurmurDatabase, Prisma } from "@murmur/database";
import {
  createCoinbaseProvider,
  createEspnSportsProvider,
  createFederalRegisterProvider,
  createPythProvider,
  createWeatherProvider,
  type DiscoveredEvent,
  type EventProvider,
} from "@murmur/data-providers";
import { z } from "zod";
import type { MurmurDurableScheduler } from "../scheduler/boss";
import { MURMUR_QUEUES } from "../scheduler/boss";
import type { WorkflowConfig } from "./config";
import { createResearchModel, type ResearchModel } from "./research";
import { commerceActivity } from "../commerce/repository";
import {
  atlasSchema, eventSchema, POLICY_VERSION, PolicyRejection, researchSchema, WorkflowBlocked,
  validateEvent, validateProposal,
} from "./proposals";

const queue = MURMUR_QUEUES.MARKET_PIPELINE;
const stages = [
  "DISCOVERED", "RESEARCHING", "RESEARCHED", "PROPOSED", "VALIDATING", "APPROVED", "AWAITING_AUTHORIZATION",
  "BUDGET_RESERVED", "CREATING", "REGISTERED", "FUNDING", "FUNDED", "RECONCILIATION_REQUIRED", "BLOCKED",
] as const;
const payloadSchema = z.object({ sourceEventId: z.string(), stage: z.enum(["qa", "public"]) }).strict();
const progressSchema = z.object({
  research: z.object({ id: z.string(), model: z.string(), promptVersion: z.string(), researchedAtUtc: z.string(),
    sourceReferences: z.array(z.string()), evidenceHashes: z.array(z.string()), freshness: z.literal("verified"),
    assessment: researchSchema, commerce: z.object({ requestId: z.string(), reportHash: z.string(), transactionHash: z.string() }).optional() }),
  draft: atlasSchema,
  proposalId: z.string(),
  marketId: z.string(),
  resume: z.enum(stages),
  financialAttempts: z.number().int().min(0).max(3),
}).partial().strict();
type Progress = z.infer<typeof progressSchema>;
type Task = NonNullable<Awaited<ReturnType<MurmurDatabase["prisma"]["agentTask"]["findUnique"]>>>;

export interface FinancialWorkflow {
  authorize(stage: AppStage): Promise<void>;
  reserve(proposalId: string, stage: AppStage): Promise<void>;
  create(proposalId: string, stage: AppStage): Promise<string>;
  fund(proposalId: string, marketId: string, stage: AppStage): Promise<void>;
  publish(proposalId: string, marketId: string, stage: AppStage): Promise<void>;
  reconcile(proposalId: string, stage: AppStage): Promise<"clear" | "failed" | "unknown">;
  releaseUnspent(proposalId: string): Promise<void>;
}

function inputJson(value: unknown) { return value as Prisma.InputJsonValue; }

async function eventId(prefix: string, key: string) {
  return `${prefix}:${(await hashCanonicalJson(key)).sha256}`;
}

async function saveEvent(db: MurmurDatabase, raw: DiscoveredEvent, stage: AppStage) {
  const event = eventSchema.parse(raw);
  // The window ID is stable across the crypto evidence fallback.
  const id = await eventId("source", event.eventId);
  const payloadHash = (await hashCanonicalJson(event)).sha256;
  return db.prisma.$transaction(async (tx) => {
    const existing = await tx.sourceEvent.findUnique({ where: { providerId_externalEventId: {
      providerId: event.providerId, externalEventId: event.eventId,
    } } });
    const stored = existing ?? await tx.sourceEvent.upsert({ where: { id }, update: {}, create: {
      id, providerId: event.providerId, externalEventId: event.eventId, category: event.category, title: event.title,
      sourceIdentifier: event.sourceIdentifier, tradingEndAtUtc: new Date(event.tradingEndAtUtc),
      observationAtUtc: new Date(event.observationTimestampUtc), rawPayloadJson: inputJson(event), rawPayloadSha256: payloadHash,
    } });
    await tx.activityEvent.upsert({ where: { eventId: `discovered:${stored.id}` }, update: {}, create: {
      eventId: `discovered:${stored.id}`, type: "event.discovered", agentId: "echo", stage,
      payloadJson: { sourceEventId: stored.id, category: stored.category, providerId: stored.providerId, observationAtUtc: stored.observationAtUtc.toISOString() },
    } });
    const taskKey = `market:workflow:${stored.id}`;
    return tx.agentTask.upsert({ where: { idempotencyKey: taskKey }, update: {}, create: {
      agentId: "echo", jobName: queue, idempotencyKey: taskKey, status: "DISCOVERED", payloadJson: { sourceEventId: stored.id, stage },
    } });
  });
}

export function createWorkflowProviders(config: WorkflowConfig, request: typeof fetch = fetch) {
  return {
    pyth: config.pythKey ? createPythProvider(config.pythUrl, config.pythKey, config.assets, request) : null,
    exchange: createCoinbaseProvider(config.assets, request),
    weather: config.weatherEnabled ? createWeatherProvider(request) : null,
    sports: config.sportsEnabled ? createEspnSportsProvider(config.sportsLeagues, request) : null,
    politics: config.politicsEnabled ? createFederalRegisterProvider(config.politicsDocTypes, request) : null,
  };
}

export async function discoverFutureEvents(
  providers: {
    readonly pyth: EventProvider | null;
    readonly exchange: EventProvider | null;
    readonly weather: EventProvider | null;
    readonly sports?: EventProvider | null;
    readonly politics?: EventProvider | null;
  },
  now: Date,
) {
  const faults: string[] = [];
  const discover = async (provider: EventProvider | null) => {
    if (!provider) return [];
    try { return await provider.discoverEvents(now); }
    catch (error) {
      faults.push(error instanceof Error && /^(coinbase-exchange|pyth-hermes|nws-station|espn-scoreboard|federal-register): [A-Z_]+$/.test(error.message)
        ? error.message : `${provider.id}: UNAVAILABLE`);
      return [];
    }
  };
  const [primary, weather, sports, politics] = await Promise.all([
    discover(providers.pyth),
    discover(providers.weather),
    discover(providers.sports ?? null),
    discover(providers.politics ?? null),
  ]);
  const fallback = !primary.length || primary.length < 3 ? await discover(providers.exchange) : [];
  const covered = new Set(primary.map((event) => event.eventId));
  return {
    events: [...primary, ...fallback.filter((event) => !covered.has(event.eventId)), ...sports, ...weather, ...politics],
    faults,
  };
}

interface WorkflowDependencies {
  db: MurmurDatabase;
  config: WorkflowConfig;
  stage: AppStage;
  finance: FinancialWorkflow;
  model: ResearchModel | null;
  paidResearch?: (sourceEventId: string) => Promise<NonNullable<Progress["research"]>>;
  now?: () => Date;
}

function sanitizeFailure(error: unknown) {
  if (error instanceof PolicyRejection || error instanceof WorkflowBlocked) return error.code;
  if (error instanceof z.ZodError) return "INVALID_STRUCTURED_OUTPUT";
  if (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)) return "DEPENDENCY_TIMEOUT";
  return "DEPENDENCY_UNAVAILABLE";
}

export function createMarketWorkflow(deps: WorkflowDependencies) {
  const { db, config, finance, model, stage } = deps;
  const now = deps.now ?? (() => new Date());

  async function advance(task: Task, next: string, agentId: string, eventType: string, result: Progress,
    options: { reason?: string; retryAt?: Date; attempts?: number;
      persist?: (tx: Prisma.TransactionClient, updated: Progress) => Promise<void> } = {}) {
    const payload = payloadSchema.parse(task.payloadJson);
    return db.prisma.$transaction(async (tx) => {
      // The update locks the task row and acts as a compare-and-swap across workers.
      const claimed = await tx.agentTask.updateMany({
        where: { id: task.id, status: task.status, updatedAt: task.updatedAt },
        data: { status: next, lastError: options.reason ?? null, attempts: options.attempts ?? 0,
          agentId, scheduledFor: options.retryAt ?? null, startedAt: task.startedAt ?? now(),
          completedAt: ["PUBLISHED", "REJECTED", "FAILED"].includes(next) ? now() : null },
      });
      if (!claimed.count) return false;
      await options.persist?.(tx, result);
      await tx.agentTask.update({ where: { id: task.id }, data: { resultJson: inputJson(result) } });
      const activityKey = options.attempts ? `${next}:${task.status}:${options.attempts}` : `${next}:${options.reason ?? "ok"}`;
      await tx.activityEvent.upsert({ where: { eventId: `workflow:${task.id}:${activityKey}` }, update: {}, create: {
        eventId: `workflow:${task.id}:${activityKey}`, type: eventType, agentId, stage: payload.stage,
        marketId: result.marketId, payloadJson: { workflowId: task.id, sourceEventId: payload.sourceEventId,
          status: next, proposalId: result.proposalId ?? null, reasonCode: options.reason ?? null },
      } });
      return true;
    });
  }

  async function storeDiscovery(events: readonly DiscoveredEvent[]) {
    const tasks: string[] = [];
    for (const candidate of events) {
      const event = eventSchema.parse(candidate);
      validateEvent(event, config, now());
      const task = await saveEvent(db, event, stage);
      if (task.status === "DISCOVERED") tasks.push(task.id);
    }
    return tasks;
  }

  async function run(taskId: string) {
    for (let step = 0; step < 16; step++) {
      const task = await db.prisma.agentTask.findUnique({ where: { id: taskId } });
      if (!task || task.jobName !== queue || !stages.some((value) => value === task.status) ||
        (task.scheduledFor && task.scheduledFor > now())) return;
      const { sourceEventId, stage: taskStage } = payloadSchema.parse(task.payloadJson);
      const source = await db.prisma.sourceEvent.findUniqueOrThrow({ where: { id: sourceEventId } });
      const event = eventSchema.parse(source.rawPayloadJson);
      const progress = progressSchema.parse(task.resultJson ?? {});
      try {
        if (taskStage !== stage) throw new WorkflowBlocked("STAGE_MISMATCH");
        if (task.status === "RECONCILIATION_REQUIRED") {
          const reconciliation = await finance.reconcile(progress.proposalId!, taskStage);
          if (reconciliation === "unknown") {
            await advance(task, task.status, "mint", "workflow.reconciliation_required", progress, {
              reason: "TRANSACTION_UNKNOWN", retryAt: new Date(now().getTime() + 60_000),
            });
            return;
          }
          if (reconciliation === "failed") {
            await finance.releaseUnspent(progress.proposalId!);
            await advance(task, "FAILED", "mint", "workflow.failed", progress, { reason: "SIGNED_TRANSACTION_FAILED" });
            return;
          }
          if (source.tradingEndAtUtc.getTime() <= now().getTime()) {
            await finance.releaseUnspent(progress.proposalId!);
            await advance(task, "FAILED", "mint", "workflow.failed", progress, { reason: "FINANCIAL_WINDOW_CLOSED" });
            return;
          }
          if ((progress.financialAttempts ?? 0) >= 3) {
            await finance.releaseUnspent(progress.proposalId!);
            await advance(task, "FAILED", "mint", "workflow.failed", progress, { reason: "FINANCIAL_RETRY_LIMIT" });
            return;
          }
          if (!await advance(task, progress.resume!, "mint", "workflow.reconciled", progress)) return;
          continue;
        }
        const financial = ["BUDGET_RESERVED", "CREATING", "REGISTERED", "FUNDING", "FUNDED"].includes(task.status);
        if (!financial) validateEvent(event, config, now());
        switch (task.status) {
          case "DISCOVERED":
            if (!await advance(task, "RESEARCHING", "sage", "research.started", progress)) return;
            break;
          case "RESEARCHING": {
            if (!model) throw new WorkflowBlocked("AI_CREDENTIALS_REQUIRED");
            const research = deps.paidResearch ? await deps.paidResearch(sourceEventId) : {
              id: `research:${sourceEventId}:1`, model: model.id, promptVersion: POLICY_VERSION,
              researchedAtUtc: now().toISOString(), sourceReferences: [event.reference.sourceUrl, event.historicalCheck.sourceUrl],
              evidenceHashes: [event.reference.rawBytesSha256, event.historicalCheck.rawBytesSha256], freshness: "verified" as const,
              assessment: researchSchema.parse(await model.research(event)) };
            if (!await advance(task, "RESEARCHED", "sage", "research.completed", { ...progress, research })) return;
            break;
          }
          case "RESEARCHED": {
            if (!progress.research?.assessment.suitable) throw new PolicyRejection("RESEARCH_UNSUITABLE");
            if (!model) throw new WorkflowBlocked("AI_CREDENTIALS_REQUIRED");
            const draft = atlasSchema.parse(await model.propose(event, progress.research.assessment, config.liquidityMicro));
            if (!await advance(task, "PROPOSED", "atlas", "market.proposed", { ...progress, draft })) return;
            break;
          }
          case "PROPOSED":
            if (!await advance(task, "VALIDATING", "sentinel", "market.validation_started", progress)) return;
            break;
          case "VALIDATING": {
            const proposal = await validateProposal(event, progress.draft, config, now());
            if (!await advance(task, "APPROVED", "sentinel", "market.approved", progress, { persist: async (tx, result) => {
              const prior = await tx.marketProposal.findFirst({ where: { OR: [{ sourceEventId }, { canonicalKey: proposal.canonicalKey }] } });
              if (prior) throw new PolicyRejection("DUPLICATE_MARKET");
              const created = await tx.marketProposal.create({ data: {
                canonicalKey: proposal.canonicalKey, sourceEventId, proposerAgentId: "atlas", category: event.category,
                title: proposal.draft.question, upstreamShortName: proposal.draft.question, description: proposal.description,
                tradingEndAtUtc: source.tradingEndAtUtc, observationAtUtc: source.observationAtUtc,
                resolutionRulesJson: inputJson(proposal.rules), canonicalRulesText: proposal.canonical, rulesHash: proposal.rulesHash,
                initialProbabilityBps: proposal.draft.initialProbabilityBps, liquidityMicro: proposal.draft.liquidityMicro,
                preferredMechanism: proposal.draft.preferredMechanism, selectedMechanism: "AMM",
                mechanismRationale: proposal.mechanismRationale, policyVersion: POLICY_VERSION, status: "APPROVED",
                ...(progress.research?.commerce ? { paidResearchRequestId: progress.research.commerce.requestId } : {}),
              } });
              result.proposalId = created.id;
              if (progress.research?.commerce) {
                const paid = progress.research.commerce;
                const claim = await tx.commerceRequest.updateMany({ where: { id: paid.requestId, sourceEventId,
                  status: "SERVICE_DELIVERED", finalizedAt: { not: null }, reportHash: paid.reportHash,
                  transactionHash: paid.transactionHash }, data: { status: "SERVICE_CONSUMED" } });
                if (!claim.count) throw new WorkflowBlocked("PAID_RESEARCH_LINK_INVALID");
                const receipt = await tx.commerceRequest.findUniqueOrThrow({ where: { id: paid.requestId } });
                await commerceActivity(tx, receipt, "report_consumed", "atlas", created.id);
              }
              await tx.agentDecision.create({ data: { agentId: "sentinel", decisionType: "market.validation", action: "APPROVE",
                rationale: proposal.mechanismRationale, estimatedProbBps: proposal.draft.initialProbabilityBps, policyApproved: true } });
            } })) return;
            break;
          }
          case "APPROVED":
            if (!await advance(task, "AWAITING_AUTHORIZATION", "keeper", "trust.verification_pending", progress)) return;
            break;
          case "AWAITING_AUTHORIZATION":
            await finance.authorize(taskStage);
            await finance.reserve(progress.proposalId!, taskStage);
            if (!await advance(task, "BUDGET_RESERVED", "mint", "treasury.budget_reserved", progress)) return;
            break;
          case "BUDGET_RESERVED":
            if (!await advance(task, "CREATING", "atlas", "market.creation_started", progress)) return;
            break;
          case "CREATING": {
            const marketId = await finance.create(progress.proposalId!, taskStage);
            if (!await advance(task, "REGISTERED", "atlas", "market.registered", { ...progress, marketId, financialAttempts: 0 })) return;
            break;
          }
          case "REGISTERED":
            if (!await advance(task, "FUNDING", "mint", "market.funding_started", progress)) return;
            break;
          case "FUNDING":
            await finance.fund(progress.proposalId!, progress.marketId!, taskStage);
            if (!await advance(task, "FUNDED", "mint", "market.liquidity_confirmed", { ...progress, financialAttempts: 0 })) return;
            break;
          case "FUNDED":
            await finance.publish(progress.proposalId!, progress.marketId!, taskStage);
            await advance(task, "PUBLISHED", "mint", "workflow.published", progress);
            return;
          case "BLOCKED":
            if (!progress.resume) return;
            if (!await advance(task, progress.resume, task.agentId, "workflow.resumed", progress)) return;
            break;
        }
      } catch (error) {
        const code = sanitizeFailure(error);
        // Prepared financial phases retain allocations until the original intent is reconciled.
        if (task.status === "RECONCILIATION_REQUIRED") {
          await advance(task, task.status, "mint", "workflow.reconciliation_required", progress,
            { reason: code, retryAt: new Date(now().getTime() + 60_000) });
        } else if (progress.proposalId && ["CREATING", "REGISTERED", "FUNDING", "FUNDED"].includes(task.status)) {
          await advance(task, "RECONCILIATION_REQUIRED", "mint", "workflow.reconciliation_required",
            { ...progress, resume: task.status as Progress["resume"], financialAttempts: error instanceof WorkflowBlocked
              ? progress.financialAttempts : Math.min(3, (progress.financialAttempts ?? 0) + 1) },
            { reason: code, retryAt: new Date(now().getTime() + 60_000) });
        } else if (error instanceof WorkflowBlocked) {
          const resume = task.status === "BLOCKED" ? progress.resume : task.status as Progress["resume"];
          await advance(task, "BLOCKED", task.agentId, "workflow.blocked", { ...progress, resume },
            { reason: code, retryAt: new Date(now().getTime() + 60_000) });
        } else if (error instanceof PolicyRejection || (error instanceof Error && "code" in error && error.code === "P2002" && task.status === "VALIDATING")) {
          const reason = error instanceof PolicyRejection ? code : "DUPLICATE_MARKET";
          if (progress.proposalId) await finance.releaseUnspent(progress.proposalId);
          await advance(task, "REJECTED", "sentinel", "market.rejected", progress, { reason, persist: async (tx) => {
            if (progress.proposalId) await tx.marketProposal.updateMany({ where: { id: progress.proposalId, status: "APPROVED" },
              data: { status: "REJECTED", rejectionReason: reason } });
            await tx.agentDecision.create({ data: { agentId: "sentinel", decisionType: "market.validation", action: "REJECT",
              rationale: reason, policyApproved: false, policyReason: reason } });
          } });
        } else {
          const attempts = task.attempts + 1;
          await advance(task, attempts >= 3 ? "FAILED" : task.status, task.agentId,
            attempts >= 3 ? "workflow.failed" : "workflow.retry_pending", progress,
            { reason: code, attempts, retryAt: attempts >= 3 ? undefined : new Date(now().getTime() + 15_000 * 2 ** (attempts - 1)) });
        }
        return;
      }
    }
  }

  return { run, storeDiscovery };
}

export async function registerMarketWorkflow(deps: Omit<WorkflowDependencies, "model"> & {
  scheduler: MurmurDurableScheduler; locked: boolean;
}) {
  const { scheduler, locked, config } = deps;
  if (locked) return;
  const enabled = config.enabled;
  const recoveryQueue = MURMUR_QUEUES.MARKET_RECOVER;
  const wake = (id: string) => scheduler.enqueueDeduplicated(queue, id, { id });
  const workflow = createMarketWorkflow({ ...deps, model: createResearchModel(config) });
  const providers = createWorkflowProviders(config);

  await scheduler.registerWorker<{ id: string }>(queue, async (jobs) => {
    for (const job of jobs) {
      if (!enabled) {
        const task = await deps.db.prisma.agentTask.findUnique({ where: { id: job.data.id }, select: { status: true } });
        if (!task || !["CREATING", "REGISTERED", "FUNDING", "FUNDED", "RECONCILIATION_REQUIRED"].includes(task.status)) continue;
      }
      await workflow.run(job.data.id);
    }
  });
  await scheduler.registerWorker(recoveryQueue, async () => {
    const due = await deps.db.prisma.agentTask.findMany({
      where: { jobName: queue, status: { in: enabled ? [...stages] : ["CREATING", "REGISTERED", "FUNDING", "FUNDED", "RECONCILIATION_REQUIRED"] },
        OR: [{ scheduledFor: null }, { scheduledFor: { lte: new Date() } }] },
      orderBy: [{ updatedAt: "asc" }], take: 24, select: { id: true },
    });
    for (const task of due) await wake(task.id);
  });
  await scheduler.boss.schedule(recoveryQueue, "* * * * *");
  if (!enabled) {
    await scheduler.boss.unschedule(MURMUR_QUEUES.ECHO_DISCOVER);
    return;
  }
  await scheduler.registerWorker(MURMUR_QUEUES.ECHO_DISCOVER, async () => {
    const { events, faults } = await discoverFutureEvents(providers, new Date());
    for (const fault of faults) console.warn("[@murmur/runtime:discovery]", fault);
    for (const id of await workflow.storeDiscovery(events)) await wake(id);
  });
  const minutes = config.discoveryIntervalSeconds / 60;
  await scheduler.boss.schedule(MURMUR_QUEUES.ECHO_DISCOVER, `*/${minutes} * * * *`);
  await scheduler.enqueueDeduplicated(MURMUR_QUEUES.ECHO_DISCOVER,
    `discovery:${Math.floor(Date.now() / (config.discoveryIntervalSeconds * 1000))}`, {});
}

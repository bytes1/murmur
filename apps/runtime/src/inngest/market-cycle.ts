import { cron, NonRetriableError } from "inngest";
import { z } from "zod";
import { runAttributedResearch } from "../workflows/research";
import {
  evaluateStagePolicy,
  hashCanonicalJson,
  type AppStage,
} from "@murmur/core";
import { Prisma } from "@murmur/database";
import {
  atlasSchema,
  eventSchema,
  POLICY_VERSION,
  PolicyRejection,
  researchSchema,
  validateEvent,
  validateProposal,
  WorkflowBlocked,
} from "../workflows/proposals";
import { discoverFutureEvents } from "../workflows/index";
import {
  buildSlotIdempotencyKey,
  computeIntervalSlot,
  computeSixHourSlot,
  DEFAULT_SLOT_EXPIRY_MINUTES,
  INNGEST_JOB_NAMES,
  isSlotExpired,
  MARKET_CATEGORY_EVENTS,
  MARKET_CATEGORY_SCHEDULES,
  marketCycleRequestedEvent,
  murmurInngest,
  oracleMarketScheduledEvent,
  selectCategoryOrderForSlot,
  SIX_HOUR_MARKET_CRON,
  type MarketCycleCategory,
  type MarketCycleEventData,
} from "./client";
import { withInngestContext, type InngestRuntimeContext } from "./context";

export interface MarketCycleStepTools {
  run<T>(id: string, fn: () => Promise<T> | T): Promise<T>;
  sendEvent(id: string, payload: unknown): Promise<unknown>;
}

const slotProgressSchema = z
  .object({
    slotIso: z.string(),
    stage: z.enum(["qa", "public"]),
    triggerSource: z.enum(["cron", "operator", "api"]).default("cron"),
    operatorAuthorized: z.boolean().default(false),
    requestedCategory: z.enum(["crypto", "sports", "weather", "politics"]).optional(),
    selectedCategory: z.enum(["crypto", "sports", "weather", "politics"]).optional(),
    sourceEventId: z.string().optional(),
    research: z
      .object({
        id: z.string(),
        model: z.string(),
        promptVersion: z.string(),
        researchedAtUtc: z.string(),
        sourceReferences: z.array(z.string()),
        evidenceHashes: z.array(z.string()),
        freshness: z.literal("verified"),
        assessment: researchSchema,
      })
      .optional(),
    draft: atlasSchema.optional(),
    proposalId: z.string().optional(),
    reserved: z.boolean().optional(),
    marketId: z.string().optional(),
    funded: z.boolean().optional(),
    published: z.boolean().optional(),
    oracleScheduled: z.boolean().optional(),
    observationAtUtc: z.string().optional(),
    tradingEndAtUtc: z.string().optional(),
    reason: z.string().optional(),
  })
  .passthrough();

type SlotProgress = z.infer<typeof slotProgressSchema>;

const TERMINAL_SLOT_STATUSES = new Set([
  "PUBLISHED",
  "PROPOSAL_READY",
  "NO_ELIGIBLE_EVENT",
  "RESEARCH_UNSUITABLE",
  "REJECTED",
  "EXPIRED_SKIPPED",
  "FAILED",
]);

function asInputJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

async function recordPhaseActivity(ctx: InngestRuntimeContext, taskId: string, progress: SlotProgress,
  type: string, agentId: string, fromAgentId?: string) {
  const eventId = `inngest:${taskId}:${type}`;
  await ctx.db.prisma.$transaction(async (tx) => {
    await tx.activityEvent.upsert({ where: { eventId }, update: {}, create: {
      eventId, type, agentId, stage: progress.stage, marketId: progress.marketId ?? null,
      payloadJson: { workflowId: taskId, sourceEventId: progress.sourceEventId ?? null,
        ...(fromAgentId ? { handoffFromAgentId: fromAgentId, handoffToAgentId: agentId } : {}),
        proposalId: progress.proposalId ?? null, status: type === "market.proposed" ? "PROPOSED" : "STARTED" },
    } });
  });
}

async function updateSlotRecord(
  ctx: InngestRuntimeContext,
  taskId: string,
  status: string,
  progress: SlotProgress,
  opts: {
    readonly agentId?: string;
    readonly reason?: string | null;
    readonly completed?: boolean;
    readonly activityType?: string;
    readonly marketId?: string | null;
  } = {},
) {
  await ctx.db.prisma.$transaction(async (tx) => {
    await tx.agentTask.update({
      where: { id: taskId },
      data: {
        status,
        agentId: opts.agentId ?? "atlas",
        lastError: opts.reason ?? null,
        resultJson: asInputJson(progress),
        completedAt: opts.completed ? new Date() : null,
      },
    });
    const activityType = opts.activityType ?? (opts.completed && opts.reason ? "workflow.blocked" : undefined);
    if (activityType) {
      await tx.activityEvent.upsert({
        where: { eventId: `inngest:${taskId}:${activityType}:${status}` },
        update: {},
        create: {
          eventId: `inngest:${taskId}:${activityType}:${status}`,
          type: activityType,
          agentId: opts.agentId ?? "atlas",
          stage: progress.stage,
          marketId: opts.marketId ?? progress.marketId ?? null,
          payloadJson: {
            workflowId: taskId,
            sourceEventId: progress.sourceEventId ?? null,
            proposalId: progress.proposalId ?? null,
            marketId: opts.marketId ?? progress.marketId ?? null,
            status,
            reason: opts.reason ?? null,
          },
        },
      });
    }
  });
}

export interface MarketCycleResult {
  readonly taskId: string;
  readonly slotKey: string;
  readonly slotIso: string;
  readonly stage: AppStage;
  readonly status: string;
  readonly duplicate: boolean;
  readonly sourceEventId?: string;
  readonly proposalId?: string;
  readonly marketId?: string;
  readonly oracleScheduled?: boolean;
  readonly reason?: string;
}

export async function executeMarketCycle(params: {
  readonly eventData: MarketCycleEventData;
  readonly step: MarketCycleStepTools;
  readonly withContext?: typeof withInngestContext;
  readonly now?: () => Date;
}): Promise<MarketCycleResult> {
  const runWithCtx = params.withContext ?? withInngestContext;
  const now = params.now ?? (() => new Date());
  const operatorAuthorized = Boolean(params.eventData.operatorAuthorized);
  const triggerSource = params.eventData.triggerSource ?? "cron";
  const ctxOpts = { operatorAuthorized, scheduledCron: triggerSource === "cron" } as const;
  const maxSlotAgeMinutes = params.eventData.maxSlotAgeMinutes ?? DEFAULT_SLOT_EXPIRY_MINUTES;

  // Step 1: Claim or resume the unique 6-hour UTC slot record in Neon.
  const claimed = await params.step.run("claim-slot", async () =>
    runWithCtx(ctxOpts, async (ctx) => {
      const stage: AppStage = params.eventData.stage ?? ctx.runtime.appStage;
      if (stage !== ctx.runtime.appStage) {
        throw new NonRetriableError("STAGE_MISMATCH");
      }
      const current = now();
      const slotCategory = params.eventData.category;
      const defaultSlot =
        triggerSource === "cron"
          ? computeIntervalSlot(
              current,
              slotCategory ? MARKET_CATEGORY_SCHEDULES[slotCategory].intervalHours : 6,
            )
          : computeSixHourSlot(current);
      const slotIso = params.eventData.slotIso ?? defaultSlot;
      const slotKey = buildSlotIdempotencyKey(stage, slotIso, slotCategory);
      const expired = isSlotExpired(slotIso, current, maxSlotAgeMinutes);

      const initialProgress: SlotProgress = {
        slotIso,
        stage,
        triggerSource,
        operatorAuthorized,
        requestedCategory: params.eventData.category,
      };

      const task = await ctx.db.prisma.agentTask.upsert({
        where: { idempotencyKey: slotKey },
        update: {},
        create: {
          agentId: "echo",
          jobName: INNGEST_JOB_NAMES.MARKET_CYCLE,
          idempotencyKey: slotKey,
          status: expired ? "EXPIRED_SKIPPED" : "SLOT_CLAIMED",
          payloadJson: asInputJson({ slotIso, stage, triggerSource, operatorAuthorized }),
          resultJson: asInputJson(
            expired ? { ...initialProgress, reason: "SLOT_EXPIRED" } : initialProgress,
          ),
          startedAt: current,
          completedAt: expired ? current : null,
          lastError: expired ? "SLOT_EXPIRED" : null,
        },
      });

      const parsed = slotProgressSchema.safeParse(task.resultJson ?? {});
      const progress: SlotProgress = parsed.success ? parsed.data : initialProgress;
      const alreadyDone = TERMINAL_SLOT_STATUSES.has(task.status);

      // Re-triggered slot that was created as expired OR already finished: do not execute again.
      if (alreadyDone) {
        return {
          taskId: task.id,
          slotKey,
          slotIso,
          stage,
          status: task.status,
          duplicate: task.status !== "EXPIRED_SKIPPED" || Boolean(task.completedAt && task.createdAt.getTime() < current.getTime() - 1000),
          progress,
          canExecuteFinancial: false,
        };
      }

      // If an in-progress slot has not started financial writes yet and expired before creation, skip it.
      if (expired && !progress.proposalId && !progress.marketId) {
        const nextProgress = { ...progress, reason: "SLOT_EXPIRED" };
        await updateSlotRecord(ctx, task.id, "EXPIRED_SKIPPED", nextProgress, {
          agentId: "echo",
          reason: "SLOT_EXPIRED",
          completed: true,
        });
        return {
          taskId: task.id,
          slotKey,
          slotIso,
          stage,
          status: "EXPIRED_SKIPPED",
          duplicate: false,
          progress: nextProgress,
          canExecuteFinancial: false,
        };
      }

      const stageDecision = evaluateStagePolicy({
        frontendStage: stage,
        runtimeStage: ctx.runtime.appStage,
        autonomousExecutionEnabled: ctx.runtime.autonomousExecutionEnabled,
        incidentRollbackActive: ctx.boot.mode === "mismatch_locked",
        releaseGates: ctx.releaseGates,
      });
      const canExecuteFinancial =
        stageDecision.canRunAutonomousExecution ||
        (stage === "qa" &&
          ((operatorAuthorized && ctx.qaOperatorExecutionAllowed) ||
            (triggerSource === "cron" && Boolean(ctx.qaScheduledPublishAllowed))));

      return {
        taskId: task.id,
        slotKey,
        slotIso,
        stage,
        status: task.status,
        duplicate: false,
        progress,
        canExecuteFinancial,
      };
    }),
  );

  if (TERMINAL_SLOT_STATUSES.has(claimed.status)) {
    return {
      taskId: claimed.taskId,
      slotKey: claimed.slotKey,
      slotIso: claimed.slotIso,
      stage: claimed.stage,
      status: claimed.status,
      duplicate: claimed.duplicate,
      sourceEventId: claimed.progress.sourceEventId,
      proposalId: claimed.progress.proposalId,
      marketId: claimed.progress.marketId,
      oracleScheduled: claimed.progress.oracleScheduled,
      reason: claimed.progress.reason,
    };
  }

  let progress: SlotProgress = { ...claimed.progress };

  // Step 2: Echo discovers fresh future events and selects at most ONE eligible event
  // honoring either an explicit category override or the 6-hour UTC slot rotation.
  if (!progress.sourceEventId) {
    const discovered = await params.step.run("echo-discover", async () =>
      runWithCtx(ctxOpts, async (ctx) => {
        const requestedCategory: MarketCycleCategory | undefined =
          params.eventData.category ?? progress.requestedCategory;
        const categoryOrder = selectCategoryOrderForSlot(claimed.slotIso, requestedCategory, {
          crypto: true,
          sports: ctx.workflowConfig.sportsEnabled,
          weather: ctx.workflowConfig.weatherEnabled,
          politics: ctx.workflowConfig.politicsEnabled,
        });
        const scopedProviders = requestedCategory
          ? {
              pyth: requestedCategory === "crypto" ? ctx.providers.pyth : null,
              exchange: requestedCategory === "crypto" ? ctx.providers.exchange : null,
              sports: requestedCategory === "sports" ? ctx.providers.sports : null,
              weather: requestedCategory === "weather" ? ctx.providers.weather : null,
              politics: requestedCategory === "politics" ? ctx.providers.politics : null,
            }
          : ctx.providers;
        const { events, faults } = await discoverFutureEvents(scopedProviders, now());
        const orderedCandidates = categoryOrder.flatMap((cat) =>
          events.filter((candidate) => candidate.category === cat),
        );
        for (const candidate of orderedCandidates) {
          const parsed = eventSchema.safeParse(candidate);
          if (!parsed.success) continue;
          try {
            validateEvent(parsed.data, ctx.workflowConfig, now());
          } catch {
            continue;
          }
          const event = parsed.data;
          const id = `source:${(await hashCanonicalJson(event.eventId)).sha256}`;
          const payloadHash = (await hashCanonicalJson(event)).sha256;

          const existingEvent = await ctx.db.prisma.sourceEvent.findUnique({
            where: {
              providerId_externalEventId: {
                providerId: event.providerId,
                externalEventId: event.eventId,
              },
            },
          });
          const stored =
            existingEvent ??
            (await ctx.db.prisma.sourceEvent.upsert({
              where: { id },
              update: {},
              create: {
                id,
                providerId: event.providerId,
                externalEventId: event.eventId,
                category: event.category,
                title: event.title,
                sourceIdentifier: event.sourceIdentifier,
                tradingEndAtUtc: new Date(event.tradingEndAtUtc),
                observationAtUtc: new Date(event.observationTimestampUtc),
                rawPayloadJson: asInputJson(event),
                rawPayloadSha256: payloadHash,
              },
            }));

          const priorProposal = await ctx.db.prisma.marketProposal.findFirst({
            where: { sourceEventId: stored.id },
            select: { id: true },
          });
          if (priorProposal) continue;

          const nextProgress: SlotProgress = {
            ...progress,
            selectedCategory: event.category,
            sourceEventId: stored.id,
            observationAtUtc: event.observationTimestampUtc,
            tradingEndAtUtc: event.tradingEndAtUtc,
          };
          await updateSlotRecord(ctx, claimed.taskId, "DISCOVERED", nextProgress, {
            agentId: "echo",
            activityType: "event.discovered",
          });
          return {
            selected: true as const,
            progress: nextProgress,
          };
        }

        const reason = faults[0] ?? "NO_ELIGIBLE_EVENT";
        const nextProgress: SlotProgress = { ...progress, reason };
        await updateSlotRecord(ctx, claimed.taskId, "NO_ELIGIBLE_EVENT", nextProgress, {
          agentId: "echo",
          reason,
          completed: true,
        });
        return {
          selected: false as const,
          reason,
          progress: nextProgress,
        };
      }),
    );

    progress = discovered.progress;
    if (!discovered.selected) {
      return {
        taskId: claimed.taskId,
        slotKey: claimed.slotKey,
        slotIso: claimed.slotIso,
        stage: claimed.stage,
        status: "NO_ELIGIBLE_EVENT",
        duplicate: false,
        reason: discovered.reason,
      };
    }
  }

  // Step 3: Sage researches the selected future event (existing internal research flow).
  if (!progress.research) {
    const researched = await params.step.run("sage-research", async () =>
      runWithCtx(ctxOpts, async (ctx) => {
        if (!ctx.model) {
          throw new NonRetriableError("AI_CREDENTIALS_REQUIRED");
        }
        const source = await ctx.db.prisma.sourceEvent.findUniqueOrThrow({
          where: { id: progress.sourceEventId! },
        });
        const event = eventSchema.parse(source.rawPayloadJson);
        validateEvent(event, ctx.workflowConfig, now());
        await recordPhaseActivity(ctx, claimed.taskId, progress, "research.started", "sage", "echo");
        const { assessment, model } = await runAttributedResearch(ctx.model, event);
        const research = {
          id: `research:${source.id}:1`,
          model,
          promptVersion: POLICY_VERSION,
          researchedAtUtc: now().toISOString(),
          sourceReferences: [event.reference.sourceUrl, event.historicalCheck.sourceUrl],
          evidenceHashes: [event.reference.rawBytesSha256, event.historicalCheck.rawBytesSha256],
          freshness: "verified" as const,
          assessment,
        };
        const nextProgress: SlotProgress = { ...progress, research };
        if (!assessment.suitable) {
          await updateSlotRecord(ctx, claimed.taskId, "RESEARCH_UNSUITABLE", {
            ...nextProgress,
            reason: "RESEARCH_UNSUITABLE",
          }, {
            agentId: "sage",
            reason: "RESEARCH_UNSUITABLE",
            completed: true,
            activityType: "research.completed",
          });
          return { suitable: false as const, progress: { ...nextProgress, reason: "RESEARCH_UNSUITABLE" } };
        }
        await updateSlotRecord(ctx, claimed.taskId, "RESEARCHED", nextProgress, {
          agentId: "sage",
          activityType: "research.completed",
        });
        return { suitable: true as const, progress: nextProgress };
      }),
    );

    progress = researched.progress;
    if (!researched.suitable) {
      return {
        taskId: claimed.taskId,
        slotKey: claimed.slotKey,
        slotIso: claimed.slotIso,
        stage: claimed.stage,
        status: "RESEARCH_UNSUITABLE",
        duplicate: false,
        sourceEventId: progress.sourceEventId,
        reason: "RESEARCH_UNSUITABLE",
      };
    }
  }

  // Step 4: Atlas drafts the market proposal and Sentinel deterministically validates & commits rules.
  if (!progress.proposalId) {
    const proposed = await params.step.run("atlas-propose-and-sentinel-validate", async () =>
      runWithCtx(ctxOpts, async (ctx) => {
        if (!ctx.model) throw new NonRetriableError("AI_CREDENTIALS_REQUIRED");
        const source = await ctx.db.prisma.sourceEvent.findUniqueOrThrow({
          where: { id: progress.sourceEventId! },
        });
        const event = eventSchema.parse(source.rawPayloadJson);
        try {
          await recordPhaseActivity(ctx, claimed.taskId, progress, "proposal.drafting_started", "atlas", "sage");
          const draft = atlasSchema.parse(
            await ctx.model.propose(
              event,
              progress.research!.assessment,
              ctx.workflowConfig.liquidityMicro,
            ),
          );
          await recordPhaseActivity(ctx, claimed.taskId, progress, "market.proposed", "atlas");
          await recordPhaseActivity(ctx, claimed.taskId, progress, "proposal.validation_started", "sentinel", "atlas");
          const validated = await validateProposal(event, draft, ctx.workflowConfig, now());

          const createdProposal = await ctx.db.prisma.$transaction(async (tx) => {
            const prior = await tx.marketProposal.findFirst({
              where: {
                OR: [{ sourceEventId: source.id }, { canonicalKey: validated.canonicalKey }],
              },
            });
            if (prior) throw new PolicyRejection("DUPLICATE_MARKET");
            const created = await tx.marketProposal.create({
              data: {
                canonicalKey: validated.canonicalKey,
                sourceEventId: source.id,
                proposerAgentId: "atlas",
                category: event.category,
                title: validated.draft.question,
                upstreamShortName: validated.draft.question,
                description: validated.description,
                tradingEndAtUtc: source.tradingEndAtUtc,
                observationAtUtc: source.observationAtUtc,
                resolutionRulesJson: asInputJson(validated.rules),
                canonicalRulesText: validated.canonical,
                rulesHash: validated.rulesHash,
                initialProbabilityBps: validated.draft.initialProbabilityBps,
                liquidityMicro: validated.draft.liquidityMicro,
                preferredMechanism: validated.draft.preferredMechanism,
                selectedMechanism: "AMM",
                mechanismRationale: validated.mechanismRationale,
                policyVersion: POLICY_VERSION,
                status: "APPROVED",
              },
            });
            await tx.agentDecision.create({
              data: {
                agentId: "sentinel",
                decisionType: "market.validation",
                action: "APPROVE",
                rationale: validated.mechanismRationale,
                estimatedProbBps: validated.draft.initialProbabilityBps,
                policyApproved: true,
              },
            });
            return created;
          });

          const nextProgress: SlotProgress = {
            ...progress,
            draft,
            proposalId: createdProposal.id,
            observationAtUtc: source.observationAtUtc.toISOString(),
            tradingEndAtUtc: source.tradingEndAtUtc.toISOString(),
          };
          await updateSlotRecord(ctx, claimed.taskId, "APPROVED", nextProgress, {
            agentId: "sentinel",
            activityType: "market.approved",
          });
          return { approved: true as const, progress: nextProgress };
        } catch (error) {
          if (error instanceof PolicyRejection) {
            const nextProgress = { ...progress, reason: error.code };
            await updateSlotRecord(ctx, claimed.taskId, "REJECTED", nextProgress, {
              agentId: "sentinel",
              reason: error.code,
              completed: true,
              activityType: "market.rejected",
            });
            return { approved: false as const, reason: error.code, progress: nextProgress };
          }
          throw error;
        }
      }),
    );

    progress = proposed.progress;
    if (!proposed.approved) {
      return {
        taskId: claimed.taskId,
        slotKey: claimed.slotKey,
        slotIso: claimed.slotIso,
        stage: claimed.stage,
        status: "REJECTED",
        duplicate: false,
        sourceEventId: progress.sourceEventId,
        reason: proposed.reason,
      };
    }
  }

  // Stop here in read-only QA discovery mode when financial execution is disabled.
  if (!claimed.canExecuteFinancial) {
    await params.step.run("mark-proposal-ready", async () =>
      runWithCtx(ctxOpts, async (ctx) => {
        const nextProgress = { ...progress, reason: "FINANCIAL_EXECUTION_DISABLED" };
        await updateSlotRecord(ctx, claimed.taskId, "PROPOSAL_READY", nextProgress, {
          agentId: "keeper",
          reason: "FINANCIAL_EXECUTION_DISABLED",
          completed: true,
        });
      }),
    );
    return {
      taskId: claimed.taskId,
      slotKey: claimed.slotKey,
      slotIso: claimed.slotIso,
      stage: claimed.stage,
      status: "PROPOSAL_READY",
      duplicate: false,
      sourceEventId: progress.sourceEventId,
      proposalId: progress.proposalId,
      reason: "FINANCIAL_EXECUTION_DISABLED",
    };
  }

  // Step 5: Keeper trust verification & Mint atomic budget reservation.
  if (!progress.reserved && !progress.marketId) {
    progress = await params.step.run("authorize-and-reserve", async () =>
      runWithCtx(ctxOpts, async (ctx) => {
        if (
          typeof ctx.keeper?.getVerificationStatus === "function" &&
          typeof ctx.keeper?.refresh === "function"
        ) {
          for (const roleAgent of ["atlas", "mint", "oracle-alpha", "oracle-beta", "oracle-gamma"] as const) {
            const current = await ctx.keeper.getVerificationStatus(roleAgent);
            if (!current.dimensions.executionEligible) {
              await ctx.keeper.refresh(roleAgent, ctx.keeper.config.writesEnabled);
            }
          }
        }
        try {
          await ctx.finance.authorize(claimed.stage);
          await ctx.finance.reserve(progress.proposalId!, claimed.stage);
          const nextProgress: SlotProgress = { ...progress, reserved: true };
          await updateSlotRecord(ctx, claimed.taskId, "BUDGET_RESERVED", nextProgress, {
            agentId: "mint",
            activityType: "treasury.budget_reserved",
          });
          return nextProgress;
        } catch (error) {
          if (error instanceof WorkflowBlocked) {
            await updateSlotRecord(ctx, claimed.taskId, "APPROVED", {
              ...progress,
              reason: error.code,
            }, {
              agentId: "mint",
              reason: error.code,
              activityType: "workflow.blocked",
            });
          }
          throw error;
        }
      }),
    );
  }

  // Step 6: Retry-safe on-chain market creation (always reconciles prior intent first).
  if (!progress.marketId) {
    progress = await params.step.run("create-market", async () =>
      runWithCtx(ctxOpts, async (ctx) => {
        const priorStatus = await ctx.finance.reconcile(progress.proposalId!, claimed.stage);
        if (priorStatus === "unknown") {
          throw new Error("CREATE_RECONCILIATION_PENDING");
        }
        if (priorStatus === "failed") {
          await ctx.finance.releaseUnspent(progress.proposalId!);
          const nextProgress = { ...progress, reason: "CREATE_TRANSACTION_FAILED" };
          await updateSlotRecord(ctx, claimed.taskId, "FAILED", nextProgress, {
            agentId: "atlas",
            reason: "CREATE_TRANSACTION_FAILED",
            completed: true,
          });
          throw new NonRetriableError("CREATE_TRANSACTION_FAILED");
        }
        try {
          await recordPhaseActivity(ctx, claimed.taskId, progress, "market.creation_started", "atlas");
          const marketId = await ctx.finance.create(progress.proposalId!, claimed.stage);
          const nextProgress: SlotProgress = { ...progress, marketId };
          await updateSlotRecord(ctx, claimed.taskId, "REGISTERED", nextProgress, {
            agentId: "atlas",
            marketId,
            activityType: "market.registered",
          });
          return nextProgress;
        } catch (error) {
          if (error instanceof WorkflowBlocked) {
            await updateSlotRecord(ctx, claimed.taskId, "RECONCILIATION_REQUIRED", {
              ...progress,
              reason: error.code,
            }, {
              agentId: "atlas",
              reason: error.code,
            });
          }
          throw error;
        }
      }),
    );
  }

  // Step 7: Retry-safe liquidity funding (reconciles prior funding signature before sending).
  if (!progress.funded) {
    progress = await params.step.run("fund-market", async () =>
      runWithCtx(ctxOpts, async (ctx) => {
        const priorStatus = await ctx.finance.reconcile(progress.proposalId!, claimed.stage);
        if (priorStatus === "unknown") {
          throw new Error("FUND_RECONCILIATION_PENDING");
        }
        if (priorStatus === "failed") {
          await ctx.finance.releaseUnspent(progress.proposalId!);
          const nextProgress = { ...progress, reason: "FUND_TRANSACTION_FAILED" };
          await updateSlotRecord(ctx, claimed.taskId, "FAILED", nextProgress, {
            agentId: "mint",
            reason: "FUND_TRANSACTION_FAILED",
            completed: true,
          });
          throw new NonRetriableError("FUND_TRANSACTION_FAILED");
        }
        await recordPhaseActivity(ctx, claimed.taskId, progress, "market.funding_started", "mint", "atlas");
        await ctx.finance.fund(progress.proposalId!, progress.marketId!, claimed.stage);
        const nextProgress: SlotProgress = { ...progress, funded: true };
        await updateSlotRecord(ctx, claimed.taskId, "FUNDED", nextProgress, {
          agentId: "mint",
          marketId: progress.marketId,
          activityType: "market.liquidity_confirmed",
        });
        return nextProgress;
      }),
    );
  }

  // Step 8: Publish market ONLY after funding is confirmed on-chain.
  if (!progress.published) {
    progress = await params.step.run("publish-market", async () =>
      runWithCtx(ctxOpts, async (ctx) => {
        await ctx.finance.publish(progress.proposalId!, progress.marketId!, claimed.stage);
        const nextProgress: SlotProgress = { ...progress, published: true };
        await updateSlotRecord(ctx, claimed.taskId, "PUBLISHED", nextProgress, {
          agentId: "mint",
          marketId: progress.marketId,
          completed: true,
          activityType: "workflow.published",
        });
        return nextProgress;
      }),
    );
  }

  // Step 9: Spawn independent per-market oracle lifecycle workflow.
  if (!progress.oracleScheduled && progress.marketId) {
    await params.step.sendEvent(
      "schedule-market-oracle",
      oracleMarketScheduledEvent.create({
        marketId: progress.marketId,
        stage: claimed.stage,
        observationAtUtc: progress.observationAtUtc,
        tradingEndAtUtc: progress.tradingEndAtUtc,
      }),
    );
    progress = await params.step.run("record-oracle-scheduled", async () =>
      runWithCtx(ctxOpts, async (ctx) => {
        const nextProgress: SlotProgress = { ...progress, oracleScheduled: true };
        await updateSlotRecord(ctx, claimed.taskId, "PUBLISHED", nextProgress, {
          agentId: "mint",
          marketId: progress.marketId,
          completed: true,
        });
        return nextProgress;
      }),
    );
  }

  return {
    taskId: claimed.taskId,
    slotKey: claimed.slotKey,
    slotIso: claimed.slotIso,
    stage: claimed.stage,
    status: "PUBLISHED",
    duplicate: false,
    sourceEventId: progress.sourceEventId,
    proposalId: progress.proposalId,
    marketId: progress.marketId,
    oracleScheduled: progress.oracleScheduled,
  };
}

export function createCategoryMarketCycleFunction(
  category: MarketCycleCategory,
  deps: { readonly withContext?: typeof withInngestContext } = {},
) {
  const spec = MARKET_CATEGORY_SCHEDULES[category];
  const categoryEvent = MARKET_CATEGORY_EVENTS[category];
  return murmurInngest.createFunction(
    {
      id: spec.id,
      name: spec.name,
      triggers: [cron(spec.cron), categoryEvent],
      concurrency: [{ limit: 1 }],
      retries: 3,
    },
    async ({ event, step }) => {
      const data = (event?.data ?? {}) as MarketCycleEventData;
      const isCron = event?.name === "inngest/scheduled.timer";
      const adaptedStep: MarketCycleStepTools = {
        run: <T>(id: string, fn: () => Promise<T> | T) =>
          step.run(id, fn) as unknown as Promise<T>,
        sendEvent: (id: string, payload: unknown) =>
          step.sendEvent(id, payload as never),
      };
      const eventNow = typeof event?.ts === "number" && Number.isFinite(event.ts)
        ? new Date(event.ts)
        : new Date();
      return executeMarketCycle({
        eventData: isCron
          ? {
              category,
              slotIso: computeIntervalSlot(eventNow, spec.intervalHours),
              triggerSource: "cron",
              operatorAuthorized: false,
            }
          : {
              ...data,
              category,
              slotIso: data.slotIso ?? eventNow.toISOString(),
              triggerSource: data.triggerSource ?? "operator",
            },
        step: adaptedStep,
        withContext: deps.withContext,
      });
    },
  );
}

export function createMarketCycleFunction(
  deps: { readonly withContext?: typeof withInngestContext } = {},
) {
  return murmurInngest.createFunction(
    {
      id: "murmur-market-cycle",
      name: "Murmur 6-Hour Market Creation Cycle",
      triggers: [cron(SIX_HOUR_MARKET_CRON), marketCycleRequestedEvent],
      concurrency: [{ limit: 1 }],
      retries: 3,
    },
    async ({ event, step }) => {
      const data = (event?.data ?? {}) as MarketCycleEventData;
      const isCron = event?.name === "inngest/scheduled.timer";
      const adaptedStep: MarketCycleStepTools = {
        run: <T>(id: string, fn: () => Promise<T> | T) =>
          step.run(id, fn) as unknown as Promise<T>,
        sendEvent: (id: string, payload: unknown) =>
          step.sendEvent(id, payload as never),
      };
      return executeMarketCycle({
        eventData: isCron
          ? { triggerSource: "cron", operatorAuthorized: false }
          : data,
        step: adaptedStep,
        withContext: deps.withContext,
      });
    },
  );
}

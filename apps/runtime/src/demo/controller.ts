import { EXECUTION_AGENTS } from "@murmur/core";
import { Prisma, readRecentPublicActivityEvents, type MurmurDatabase } from "@murmur/database";
import { decodeBase64ToBytes, decodeProtocolConfigAccount, deriveProtocolConfigPda, FROZEN_MARKET_AUTHORITY_MODE,
  HttpSolanaRpcClient, MURMUR_PROGRAM_ID, PREDICT_DEVNET_CONFIG } from "@murmur/solana/client";
import { z } from "zod";
import { enqueueAgentTrustJob } from "../agents/jobs";
import type { Keeper } from "../agents/keeper";
import { publicMarketWhere } from "../api/human-trading";
import type { OracleRuntimeService } from "../oracle";
import { MURMUR_QUEUES as queues, type MurmurDurableScheduler } from "../scheduler/boss";
import { createTradingWorkflow } from "../trading/workflow";
import { sourceEventIdSchema } from "../commerce/identity";
import { CommerceError } from "../commerce/config";

const targetId = z.string().regex(/^[a-zA-Z0-9_-]{1,88}$/);
const agentId = targetId.refine((id) => EXECUTION_AGENTS.some((agent) => agent.id === id));
const action = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("discover") }).strict(),
  z.object({ kind: z.literal("resume_market"), taskId: targetId }).strict(),
  z.object({ kind: z.literal("analyze"), agentId: z.enum(["bull", "bear"]) }).strict(),
  z.object({ kind: z.literal("execute_trade"), taskId: targetId }).strict(),
  z.object({ kind: z.literal("reconcile_trade"), taskId: targetId }).strict(),
  z.object({ kind: z.literal("verify_agent"), agentId }).strict(),
  z.object({ kind: z.literal("refresh_attestation"), agentId }).strict(),
  z.object({ kind: z.literal("oracle_discover") }).strict(),
  z.object({ kind: z.literal("oracle_vote"), marketId: targetId,
    agentId: z.enum(["oracle-alpha", "oracle-beta", "oracle-gamma"]) }).strict(),
  z.object({ kind: z.literal("process_market"), marketId: targetId }).strict(),
  z.object({ kind: z.literal("reconcile_market"), marketId: targetId }).strict(),
  z.object({ kind: z.literal("index_market"), marketId: targetId }).strict(),
  z.object({ kind: z.literal("commerce_purchase"), sourceEventId: sourceEventIdSchema }).strict(),
]);
const scenarioKind = z.enum(["market", "traders", "human", "oracle", "challenge", "identity", "commerce"]);
type ScenarioKind = z.infer<typeof scenarioKind>;
const scenarioActions: Record<ScenarioKind, readonly z.infer<typeof action>["kind"][]> = {
  market: ["discover", "resume_market"],
  traders: ["analyze", "execute_trade", "reconcile_trade", "index_market"],
  human: ["index_market"],
  oracle: ["oracle_discover", "oracle_vote", "process_market", "reconcile_market"],
  challenge: ["reconcile_market", "process_market"],
  identity: ["verify_agent", "refresh_attestation"],
  commerce: ["commerce_purchase"],
};
export const demoScenarioRequest = z.object({ requestId: z.string().uuid(), kind: scenarioKind,
  marketId: targetId.optional() }).strict();
const scenarioPayload = demoScenarioRequest.omit({ requestId: true }).extend({ stage: z.literal("qa") });
export const demoRequest = z.object({ requestId: z.string().uuid(), action, scenarioId: targetId.optional() }).strict();
const ticket = z.object({ action, scenarioId: targetId.optional(), authorizedUntil: z.number().int(), matchingKey: z.string(),
  stage: z.literal("qa") }).strict();
const scenarioJob = "murmur.demo.scenario";
const publicStatus = { id: true, status: true, jobId: true, payloadJson: true, resultJson: true,
  lastError: true, createdAt: true, scheduledFor: true, startedAt: true, completedAt: true } as const;
const tradeRecovery = ["BUDGET_RESERVED", "SIGNING", "SUBMITTED", "CONFIRMED", "RECONCILIATION_REQUIRED"];
const financialRecovery = ["CREATING", "REGISTERED", "FUNDING", "FUNDED", "RECONCILIATION_REQUIRED"];
const activePipeline = ["DISCOVERED", "RESEARCHING", "RESEARCHED", "PROPOSED", "VALIDATING", "APPROVED",
  "AWAITING_AUTHORIZATION", "BUDGET_RESERVED", "BLOCKED", ...financialRecovery];
const stageOf = z.object({ stage: z.literal("qa") });
type Action = z.infer<typeof action>;
class WorkflowUnavailable extends Error {}

export function createDemoController(deps: Parameters<typeof createTradingWorkflow>[0] & {
  oracle: OracleRuntimeService;
  scheduler: MurmurDurableScheduler;
  keeper: Keeper;
  commerce?: { authorize(sourceEventId: string): Promise<{ requestId: string; status: string; jobId: string | null }>;
    status(): Promise<object> };
}) {
  const { runtime, db, scheduler, boot, keeper, workflow, oracle } = deps;
  const store = db.prisma.agentTask;
  const trading = createTradingWorkflow(deps);
  const eligible = () => runtime.appStage === "qa" && boot.mode !== "mismatch_locked";
  async function send(id: string) {
    const jobId = await scheduler.enqueueDeduplicated(queues.DEMO_RUN, id, { id }, { retryLimit: 0 });
    if (jobId) await store.updateMany({ where: { id, jobId: null }, data: { jobId } });
    return jobId;
  }
  const windowKey = () => Math.floor(Date.now() / 60_000);
  const rpc = new HttpSolanaRpcClient({ endpoint: runtime.orbitflareRpcUrl });
  const protocolConfigAddress = deriveProtocolConfigPda()[0].toBase58();
  function qaMarket(marketId: string) {
    return db.prisma.market.findFirst({ where: { ...publicMarketWhere("qa"), id: marketId },
      select: { id: true, title: true, onchainStatus: true, observationAtUtc: true, marketRecordPda: true,
        resolution: { select: { challengeDeadlineUtc: true, appealDeadlineUtc: true, settleTxSignature: true } } } });
  }
  async function readScenario(id: string) {
    const record = await store.findFirst({ where: { id, jobName: scenarioJob }, select: publicStatus });
    const payload = scenarioPayload.safeParse(record?.payloadJson);
    return record && payload.success ? { ...record, payload: payload.data } : null;
  }

  async function dispatch(command: Action) {
    if (!eligible()) throw new WorkflowUnavailable("QA_EXECUTION_UNAVAILABLE");
    const queued = async (name: string, key: string, payload: object) => ({
      state: "DISPATCHED" as const,
      result: { workflow: name, childJobId: await scheduler.enqueueDeduplicated(name, key, payload) },
    });
    const handled = (workflow: string, targetId: string | null = null) => ({
      state: "HANDLED" as const, result: { workflow, targetId },
    });

    switch (command.kind) {
      case "commerce_purchase": {
        if (!deps.commerce) throw new WorkflowUnavailable("COMMERCE_DISABLED");
        try {
          const receipt = await deps.commerce.authorize(command.sourceEventId);
          return { state: "DISPATCHED" as const, result: { workflow: queues.COMMERCE_PAYMENT, ...receipt } };
        } catch (error) {
          if (error instanceof CommerceError) throw new WorkflowUnavailable(error.code);
          throw error;
        }
      }
      case "discover":
        if (!workflow.enabled) throw new WorkflowUnavailable("DISCOVERY_DISABLED");
        return queued(queues.ECHO_DISCOVER,
          `discovery:${Math.floor(Date.now() / (workflow.discoveryIntervalSeconds * 1000))}`, {});
      case "resume_market": {
        const task = await store.findUnique({ where: { id: command.taskId } });
        const states = workflow.enabled ? activePipeline : financialRecovery;
        if (task?.jobName !== queues.MARKET_PIPELINE || !stageOf.safeParse(task.payloadJson).success ||
            !states.includes(task.status) || (task.scheduledFor && task.scheduledFor > new Date())) {
          throw new WorkflowUnavailable("MARKET_WORKFLOW_NOT_DUE");
        }
        return queued(queues.MARKET_PIPELINE, task.id, { id: task.id });
      }
      case "analyze":
        if (!deps.config.analysis || !workflow.aiRoutes.trading.length) throw new WorkflowUnavailable("ANALYSIS_DISABLED");
        await trading.analyze(command.agentId);
        return handled(command.kind, command.agentId);
      case "execute_trade":
      case "reconcile_trade": {
        const task = await store.findUnique({ where: { id: command.taskId } });
        const execute = command.kind === "execute_trade";
        const states = execute ? ["DECISION_CREATED", "BLOCKED"] : tradeRecovery;
        if (task?.jobName !== queues.TRADE_EXECUTE || !stageOf.safeParse(task.payloadJson).success ||
            !states.includes(task.status)) throw new WorkflowUnavailable("TRADE_TASK_INELIGIBLE");
        if (execute && (boot.mode !== "verified_ready" || !boot.signingEnabled)) {
          throw new WorkflowUnavailable("SIGNING_LOCKED");
        }
        await trading.execute(task.id, execute);
        return handled(command.kind, task.id);
      }
      case "verify_agent":
      case "refresh_attestation": {
        if (command.kind === "refresh_attestation" && !keeper.config.writesEnabled) {
          throw new WorkflowUnavailable("ATTESTATION_WRITES_DISABLED");
        }
        const id = await enqueueAgentTrustJob(scheduler, { agentId: command.agentId,
          action: command.kind === "verify_agent" ? "verify" : "attest" });
        return { state: "DISPATCHED" as const, result: { workflow: queues.TRUST_VERIFY, childJobId: id } };
      }
      case "oracle_discover":
        if (!oracle.config.discoveryEnabled) throw new WorkflowUnavailable("ORACLE_DISCOVERY_DISABLED");
        return queued(queues.ORACLE_DISCOVER, `demo:oracle:${windowKey()}`, {});
      case "oracle_vote":
      case "process_market":
      case "reconcile_market":
      case "index_market": {
        const market = await qaMarket(command.marketId);
        if (!market) throw new WorkflowUnavailable("QA_MARKET_UNAVAILABLE");
        if (command.kind === "index_market") {
          if (!deps.config.indexing) throw new WorkflowUnavailable("INDEXER_DISABLED");
          return queued(queues.INDEX_MARKET, market.id, { id: market.id });
        }
        if (!market.marketRecordPda) throw new WorkflowUnavailable("GOVERNED_MARKET_REQUIRED");
        if (command.kind === "oracle_vote") {
          if (!oracle.config.evaluationEnabled || market.observationAtUtc > new Date()) {
            throw new WorkflowUnavailable("ORACLE_EVALUATION_NOT_DUE");
          }
          return queued(queues.ORACLE_VOTE, `vote:${market.id}:${command.agentId}:${Math.floor(Date.now() / 30_000)}`,
            { marketId: market.id, agentId: command.agentId });
        }
        if (command.kind === "process_market" && !oracle.config.keeperFeePayer) {
          throw new WorkflowUnavailable("KEEPER_FEE_PAYER_UNCONFIGURED");
        }
        const status = await oracle.settlementKeeper.processMarket(market.id, {
          executeWrites: command.kind === "process_market",
        });
        return { state: "HANDLED" as const, result: { workflow: command.kind, targetId: market.id,
          onchainStatus: status.onchainStatus, action: status.action, settlement: status.settlement, txSignature: status.txSignature } };
      }
    }
  }

  async function run(id: string) {
    const now = new Date();
    const claimed = await store.updateMany({ where: { id, jobName: queues.DEMO_RUN, status: "QUEUED" },
      data: { status: "RUNNING", startedAt: now } });
    if (!claimed.count) return;
    const row = await store.findUniqueOrThrow({ where: { id } });
    const parsed = ticket.safeParse(row.payloadJson);
    const update = (status: string, lastError: string | null, resultJson?: Prisma.InputJsonValue) =>
      store.updateMany({ where: { id, status: "RUNNING" },
        data: { status, lastError, resultJson, completedAt: new Date() } });
    if (!parsed.success || now.getTime() >= parsed.data.authorizedUntil) {
      await update("BLOCKED", "AUTHORIZATION_EXPIRED_OR_INVALID");
      return;
    }
    if (parsed.data.scenarioId && (await readScenario(parsed.data.scenarioId))?.status !== "READY") {
      await update("BLOCKED", "SCENARIO_CLOSED");
      return;
    }
    let result: Awaited<ReturnType<typeof dispatch>>;
    try {
      result = await dispatch(parsed.data.action);
    } catch (error) {
      const rejected = error instanceof WorkflowUnavailable;
      await update(rejected ? "BLOCKED" : "RECONCILIATION_REQUIRED", rejected ? error.message : "CHECK_WORKFLOW_STATE");
      return;
    }
    await update(result.state, null, result.result);
  }

  return {
    enabled: eligible,
    async register() {
      if (!eligible()) return;
      await scheduler.registerWorker<{ id: string }>(queues.DEMO_RUN, async (jobs) => {
        for (const job of jobs) await run(job.data.id);
      });
      await scheduler.registerWorker(queues.DEMO_RECOVER, async () => {
        const now = new Date();
        await store.updateMany({ where: { jobName: queues.DEMO_RUN, status: "RUNNING",
          startedAt: { lt: new Date(now.getTime() - 10 * 60_000) } },
          data: { status: "RECONCILIATION_REQUIRED", lastError: "CHECK_WORKFLOW_STATE", completedAt: now } });
        await store.updateMany({ where: { jobName: queues.DEMO_RUN, status: "QUEUED", scheduledFor: { lte: now } },
          data: { status: "BLOCKED", lastError: "AUTHORIZATION_EXPIRED_OR_INVALID", completedAt: now } });
        const due = await store.findMany({ where: { jobName: queues.DEMO_RUN, status: "QUEUED", scheduledFor: { gt: now } },
          take: 24, orderBy: { createdAt: "asc" }, select: { id: true } });
        for (const row of due) await send(row.id);
      });
      await scheduler.boss.schedule(queues.DEMO_RECOVER, "* * * * *");
    },
    async submit(request: z.infer<typeof demoRequest>, expiresAt: number) {
      if (request.scenarioId) {
        const scenario = await readScenario(request.scenarioId);
        if (!scenario || scenario.status !== "READY" || !scenarioActions[scenario.payload.kind].includes(request.action.kind) ||
            (scenario.payload.marketId && "marketId" in request.action && request.action.marketId !== scenario.payload.marketId)) return null;
      }
      const matchingKey = JSON.stringify({ action: request.action, scenarioId: request.scenarioId });
      const key = `demo:qa:${request.requestId}`;
      const authorizedUntil = Math.min(expiresAt, Date.now() + 120_000);
      const row = await store.upsert({ where: { idempotencyKey: key }, update: {},
        create: { agentId: "keeper", jobName: queues.DEMO_RUN, idempotencyKey: key, status: "QUEUED",
          payloadJson: { stage: "qa", action: request.action, matchingKey, authorizedUntil,
            ...(request.scenarioId ? { scenarioId: request.scenarioId } : {}) }, scheduledFor: new Date(authorizedUntil) },
        select: publicStatus }).catch((error: unknown) => {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
          return store.findUniqueOrThrow({ where: { idempotencyKey: key }, select: publicStatus });
        });
      if (ticket.safeParse(row.payloadJson).data?.matchingKey !== matchingKey) return null;
      if (row.status === "QUEUED" && (row.scheduledFor?.getTime() ?? 0) > Date.now()) {
        const jobId = await send(row.id);
        if (jobId) return { ...row, jobId };
      }
      return row;
    },
    async startScenario({ requestId, kind, marketId }: z.infer<typeof demoScenarioRequest>) {
      if (marketId && !(await qaMarket(marketId))) return null;
      const idempotencyKey = `demo:scenario:${requestId}`;
      const payload = { stage: "qa", kind, ...(marketId ? { marketId } : {}) } as const;
      const row = await store.upsert({ where: { idempotencyKey }, update: {},
        create: { idempotencyKey, agentId: "keeper", jobName: scenarioJob, status: "READY", payloadJson: payload },
        select: publicStatus });
      const saved = scenarioPayload.safeParse(row.payloadJson);
      return saved.success && saved.data.kind === kind && saved.data.marketId === marketId ?
        { id: row.id, status: row.status, kind, marketId, createdAt: row.createdAt } : null;
    },
    async scenarios() {
      const rows = await store.findMany({ where: { jobName: scenarioJob }, orderBy: { createdAt: "desc" }, take: 12, select: publicStatus });
      return (await Promise.all(rows.map(async (row) => {
        const saved = scenarioPayload.safeParse(row.payloadJson);
        if (!saved.success) return null;
        const { kind, marketId } = saved.data;
        const [market, step] = await Promise.all([
          marketId ? qaMarket(marketId) : null,
          store.findFirst({ where: { jobName: queues.DEMO_RUN, payloadJson: { path: ["scenarioId"], equals: row.id } },
            orderBy: { createdAt: "desc" }, select: { id: true, status: true } }),
        ]);
        const now = new Date();
        let state = row.status;
        let deadline: Date | null = null;
        if (state === "READY") {
          if (step && ["QUEUED", "RUNNING"].includes(step.status)) state = "WAITING_FOR_JOB";
          else if (step && ["RECONCILIATION_REQUIRED", "BLOCKED"].includes(step.status)) state = step.status;
          else if (market && (kind === "oracle" || kind === "challenge")) {
            if (market.onchainStatus === "SETTLED" && market.resolution?.settleTxSignature) state = "SETTLED";
            else if (market.onchainStatus === "DISPUTED") {
              state = "WAITING_FOR_REVIEW";
              deadline = market.resolution?.appealDeadlineUtc ?? null;
            } else if (market.onchainStatus === "PROPOSED" && market.resolution?.challengeDeadlineUtc &&
                market.resolution.challengeDeadlineUtc > now) {
              state = "WAITING_FOR_DEADLINE";
              deadline = market.resolution.challengeDeadlineUtc;
            } else if (market.observationAtUtc > now) {
              state = "WAITING_FOR_OBSERVATION";
              deadline = market.observationAtUtc;
            }
          }
          if (state === "READY" && step) state = step.status;
        }
        return { id: row.id, kind, marketId, state, deadline, step, createdAt: row.createdAt, closed: row.status !== "READY" };
      }))).filter((row) => row !== null);
    },
    async closeScenario(id: string) {
      const result = await store.updateMany({ where: { id, jobName: scenarioJob, status: "READY" },
        data: { status: "CANCELLED", completedAt: new Date() } });
      return result.count === 1;
    },
    history: () => store.findMany({ where: { jobName: queues.DEMO_RUN }, orderBy: { createdAt: "desc" },
      select: publicStatus, take: 30 }),
    async cancel(id: string) {
      const result = await store.updateMany({ where: { id, jobName: queues.DEMO_RUN, status: "QUEUED" },
        data: { status: "CANCELLED", completedAt: new Date() } });
      return result.count === 1;
    },
    async status() {
      const collect = async <T>(promise: Promise<T>) => promise.catch(() => null);
      const scopedTasks = { payloadJson: { path: ["stage"], equals: "qa" } };
      const [pooled, direct, schedulerStatus, agents, health, markets, tasks, chain, checkpoints, protocol] = await Promise.all([
        collect(db.pingPooled().then(({ ok, latencyMs }) => ({ ok, latencyMs }))),
        collect(db.pingDirect().then(({ ok, latencyMs }) => ({ ok, latencyMs }))),
        collect(scheduler.getStatus().then(({ started, schemaVersion, registeredQueues }) => ({ started, schemaVersion, registeredQueues }))),
        collect(keeper.listPublicCitizens()),
        collect(oracle.getHealth().then(({ releaseReadiness }) => releaseReadiness)),
        collect(db.prisma.market.findMany({ where: publicMarketWhere("qa"), orderBy: { createdAt: "desc" }, take: 30,
          select: { id: true, title: true, onchainStatus: true, observationAtUtc: true, tradingEndAtUtc: true } })),
        collect(store.findMany({ where: { ...scopedTasks, jobName: { in: [queues.TRADE_EXECUTE, queues.MARKET_PIPELINE] } },
          orderBy: { updatedAt: "desc" }, select: { id: true, status: true, agentId: true, jobName: true, scheduledFor: true,
            updatedAt: true, resultJson: true }, take: 25 })),
        collect(rpc.getGenesisHash().then((hash) => ({ ok: hash === runtime.expectedDevnetGenesisHash, network: "devnet" }))),
        collect(db.prisma.market.findMany({ where: publicMarketWhere("qa"), select: { id: true }, take: 100,
          orderBy: { createdAt: "desc" } }).then((rows) =>
          db.prisma.marketIndexCheckpoint.findMany({ where: { marketId: { in: rows.map(({ id }) => id) } },
            take: 12, orderBy: { checkedAtUtc: "desc" }, select: { marketId: true, status: true, checkedAtUtc: true } }))),
        collect(rpc.getAccountInfoBase64(protocolConfigAddress).then(({ value }) => {
          if (value?.owner !== MURMUR_PROGRAM_ID) return { initialized: false };
          const entry = decodeProtocolConfigAccount(decodeBase64ToBytes(value.data[0]));
          return { initialized: true, attester: entry.attester.toBase58(), treasury: entry.treasuryWallet.toBase58(),
            appealAuthority: entry.appealAuthority.toBase58(), collateralMint: entry.collateralMint.toBase58() };
        })),
      ]);
      return { stage: runtime.appStage, autonomousExecution: runtime.autonomousExecutionEnabled, boot: boot.mode,
        externalReview: await collect(db.prisma.externalAgentSubmission.findMany({ where: { stage: runtime.appStage },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20,
          select: { id: true, kind: true, status: true, document: true, marketId: true, sourceEventId: true,
            createdAt: true, controller: { select: { wallet: true, name: true, status: true } } } })),
        commerce: deps.commerce ? await collect(deps.commerce.status()) : null,
        infrastructure: { pooled, direct, queue: schedulerStatus, solana: chain, aiProviderConfigured: Boolean(workflow.aiRoutes.sage.length && workflow.aiRoutes.atlas.length),
          historicalPythConfigured: Boolean(workflow.pythKey) },
        blockchain: { murmurProgram: MURMUR_PROGRAM_ID, predict: PREDICT_DEVNET_CONFIG.programId,
          collateralMint: PREDICT_DEVNET_CONFIG.collateralMint, authorityMode: FROZEN_MARKET_AUTHORITY_MODE,
          protocolConfigAddress, protocol },
        agents, releaseReadiness: health, markets, checkpoints, tasks };
    },
    async replay(marketId: string) {
      const market = await qaMarket(marketId);
      if (!market) return null;
      const events = (await readRecentPublicActivityEvents(db.prisma, 100, "qa", { marketId })).reverse();
      const signatures = [...new Set(events.flatMap((event) => event.txSignature &&
        /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(event.txSignature) ? [event.txSignature] : []))];
      const confirmations = signatures.length ? await rpc.getSignatureStatuses(signatures, true).catch(() => null) : [];
      const confirmationBySignature = new Map(signatures.map((signature, index) => {
        const state = confirmations?.[index];
        return [signature, state && !state.err &&
          (state.confirmationStatus === "confirmed" || state.confirmationStatus === "finalized")
          ? state.confirmationStatus : "unverified"];
      }));
      return { mode: "historical_replay", market, events: events.map((event) => ({
        ...event, confirmation: event.txSignature ? confirmationBySignature.get(event.txSignature) ?? "unverified" : null,
      })) };
    },
  };
}

export type DemoController = ReturnType<typeof createDemoController>;

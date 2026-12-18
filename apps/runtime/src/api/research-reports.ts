import { ALL_MURMUR_CITIZENS, type AppStage } from "@murmur/core";
import { readRecentPublicActivityEvents, type MurmurDatabase } from "@murmur/database";
import { publicMarketWhere } from "./human-trading";
import { DEFAULT_SLOT_EXPIRY_MINUTES, INNGEST_JOB_NAMES } from "../inngest/client";

export type ResearchCommTone = "positive" | "negative" | "warning" | "info" | "neutral";

export interface ResearchCommunicationItem {
  readonly id: string;
  readonly fromAgentId: string;
  readonly fromName: string;
  readonly fromRole: string;
  readonly toLabel: string;
  readonly eventType: string;
  readonly badge: string;
  readonly tone: ResearchCommTone;
  readonly message: string;
  readonly model: string | null;
  readonly evidenceHash: string | null;
  readonly txSignature: string | null;
  readonly createdAtUtc: string;
}

export interface EnrichedResearchReport {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly providerId: string;
  readonly observationAtUtc: string;
  readonly rawPayloadSha256: string;
  readonly workflow: string | null;
  readonly workflowId: string | null;
  readonly workflowStatus: string | null;
  readonly workflowReason: string | null;
  readonly draftSummary: {
    readonly title: string;
    readonly status: string;
    readonly initialProbabilityBps: number;
    readonly liquidityMicro: string;
    readonly selectedMechanism: string;
    readonly mechanismRationale: string;
  } | null;
  readonly proposals: ReadonlyArray<{
    readonly title: string;
    readonly status: string;
    readonly market: { readonly id: string; readonly onchainStatus: string; readonly winningSide: number } | null;
  }>;
  readonly communications: readonly ResearchCommunicationItem[];
}

const CITIZEN_BY_ID = new Map(ALL_MURMUR_CITIZENS.map((c) => [c.id, c]));

function cleanPublicText(value: unknown, maxLen = 280): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  if (/https?:\/\/|(?:secret|apikey|api_key|password|bearer|privatekey)\s*[:=]/i.test(trimmed)) {
    return null;
  }
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

function cleanModelId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/.test(trimmed) ? trimmed : null;
}

function humanizeCode(code: string | null | undefined): string {
  if (!code) return "";
  return code
    .toLowerCase()
    .replaceAll("_", " ")
    .replaceAll(".", " ")
    .replace(/^\w/, (c) => c.toUpperCase());
}

function agentMeta(agentId: string | null): { id: string; name: string; role: string } {
  if (!agentId) return { id: "runtime", name: "Murmur Runtime", role: "Coordinator" };
  const citizen = CITIZEN_BY_ID.get(agentId);
  if (citizen) return { id: citizen.id, name: citizen.name, role: citizen.roleLabel };
  if (agentId === "keeper") return { id: "keeper", name: "Keeper", role: "Trust & Stage Gate" };
  return { id: agentId, name: humanizeCode(agentId), role: "Agent" };
}

function formatMicroMusdc(micro: unknown): string | null {
  if (typeof micro !== "string" || !/^\d+$/.test(micro)) return null;
  const value = Number(micro) / 1_000_000;
  return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(2)} mUSDC`;
}

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function inactiveGuildWorkflow(
  task: { status: string; jobName: string; updatedAt: Date } | undefined,
  published: boolean,
  now: number,
): boolean {
  if (published || !task) return false;
  if (["FAILED", "BLOCKED", "EXPIRED_SKIPPED"].includes(task.status)) return true;
  // A failed research authorization can leave a cycle at DISCOVERED without a terminal event.
  return task.jobName === INNGEST_JOB_NAMES.MARKET_CYCLE && task.status === "DISCOVERED" &&
    now - task.updatedAt.getTime() > DEFAULT_SLOT_EXPIRY_MINUTES * 60_000;
}

export async function buildResearchReportsPayload(params: {
  readonly db: MurmurDatabase;
  readonly stage: AppStage;
  readonly workflowId?: string;
}): Promise<{ readonly reports: readonly EnrichedResearchReport[]; readonly hiddenWorkflowIds?: string[] }> {
  const { db, stage, workflowId } = params;
  const history = await readRecentPublicActivityEvents(db.prisma, 150, stage, { workflowId });
  const ids = [
    ...new Set(
      history.flatMap((event) =>
        typeof event.payload.sourceEventId === "string" ? [event.payload.sourceEventId] : [],
      ),
    ),
  ].slice(0, 20);

  if (ids.length === 0) {
    return { reports: [] };
  }

  const workflowIds = [
    ...new Set(
      history.flatMap((event) =>
        typeof event.payload.workflowId === "string" ? [event.payload.workflowId] : [],
      ),
    ),
  ];

  const [sourceEvents, tasks] = await Promise.all([
    db.prisma.sourceEvent.findMany({
      where: { id: { in: ids } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        title: true,
        category: true,
        providerId: true,
        observationAtUtc: true,
        rawPayloadSha256: true,
        proposals: {
          orderBy: { createdAt: "desc" },
          take: 5,
          select: {
            id: true,
            title: true,
            description: true,
            status: true,
            rejectionReason: true,
            initialProbabilityBps: true,
            liquidityMicro: true,
            preferredMechanism: true,
            selectedMechanism: true,
            mechanismRationale: true,
            createdAt: true,
            market: {
              select: {
                id: true,
                stage: true,
                isSmokeTest: true,
                publishedAt: true,
                onchainStatus: true,
                winningSide: true,
              },
            },
          },
        },
      },
    }),
    workflowIds.length
      ? db.prisma.agentTask.findMany({
          where: { id: { in: workflowIds } },
          select: {
            id: true,
            jobName: true,
            status: true,
            lastError: true,
            payloadJson: true,
            resultJson: true,
            updatedAt: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const publishedMarketIds = sourceEvents.flatMap((se) =>
    se.proposals.flatMap((p) =>
      p.market && p.market.stage === stage && !p.market.isSmokeTest && p.market.publishedAt
        ? [p.market.id]
        : [],
    ),
  );

  // Pull market-scoped activity (e.g. create/fund/oracle votes/Vigil audit) for any published markets.
  const marketActivity = publishedMarketIds.length
    ? await db.prisma.activityEvent.findMany({
        where: { stage, marketId: { in: publishedMarketIds } },
        orderBy: { sequence: "asc" },
        take: 120,
        select: {
          eventId: true,
          type: true,
          agentId: true,
          marketId: true,
          txSignature: true,
          payloadJson: true,
          createdAt: true,
        },
      })
    : [];

  const publicMarketFilter = publicMarketWhere(stage);
  const reports: EnrichedResearchReport[] = sourceEvents.map((report) => {
    const eventHistory = history
      .filter((ev) => ev.payload.sourceEventId === report.id)
      .sort((a, b) => Date.parse(a.createdAtUtc) - Date.parse(b.createdAtUtc));

    const latestEvent = eventHistory.at(-1) ?? null;
    const matchedWorkflowIds = [
      ...new Set(
        eventHistory.flatMap((ev) =>
          typeof ev.payload.workflowId === "string" ? [ev.payload.workflowId] : [],
        ),
      ),
    ];
    const primaryWorkflowId = matchedWorkflowIds.at(-1) ?? null;
    const primaryTask = primaryWorkflowId ? taskById.get(primaryWorkflowId) ?? null : null;
    const taskResult = asObj(primaryTask?.resultJson);
    const researchObj = asObj(taskResult.research);
    const assessmentObj = asObj(researchObj.assessment);
    const draftObj = asObj(taskResult.draft);

    const latestProposal = report.proposals[0] ?? null;
    const publicProposals = report.proposals
      .filter(
        (p) =>
          p.market &&
          p.market.stage === publicMarketFilter.stage &&
          !p.market.isSmokeTest &&
          p.market.publishedAt !== null,
      )
      .map((p) => ({
        title: p.title,
        status: p.status,
        market: p.market
          ? {
              id: p.market.id,
              onchainStatus: p.market.onchainStatus,
              winningSide: p.market.winningSide,
            }
          : null,
      }));

    const publishedMarketId = publicProposals[0]?.market?.id ?? null;

    // Build chronological real inter-agent communication log for this source event.
    const comms: ResearchCommunicationItem[] = [];
    const seenIds = new Set<string>();
    const pushComm = (item: ResearchCommunicationItem) => {
      if (seenIds.has(item.id)) return;
      seenIds.add(item.id);
      comms.push(item);
    };

    const researchSummary =
      cleanPublicText(assessmentObj.summary, 280) ?? cleanPublicText(researchObj.summary, 280);
    const researchSuitable =
      typeof assessmentObj.suitable === "boolean"
        ? assessmentObj.suitable
        : primaryTask?.status !== "RESEARCH_UNSUITABLE";
    const rawConf =
      typeof assessmentObj.confidenceBps === "number"
        ? assessmentObj.confidenceBps
        : typeof researchObj.confidenceBps === "number"
          ? researchObj.confidenceBps
          : null;
    const researchConf = rawConf !== null ? `${Math.round(rawConf / 100)}% conf` : null;
    const researchModel = cleanModelId(researchObj.model);
    const rawUncertainties = Array.isArray(assessmentObj.uncertainties)
      ? assessmentObj.uncertainties
      : Array.isArray(researchObj.uncertainties)
        ? researchObj.uncertainties
        : [];
    const uncertainties = rawUncertainties
      .map((u) => cleanPublicText(u, 100))
      .filter((u): u is string => Boolean(u))
      .slice(0, 2);

    const draftQuestion =
      cleanPublicText(latestProposal?.title, 140) ?? cleanPublicText(draftObj.question, 140);
    const draftReason =
      cleanPublicText(draftObj.mechanismReason, 220) ??
      cleanPublicText(latestProposal?.mechanismRationale, 220);
    const draftProb =
      typeof latestProposal?.initialProbabilityBps === "number"
        ? `${(latestProposal.initialProbabilityBps / 100).toFixed(0)}% YES`
        : typeof draftObj.initialProbabilityBps === "number"
          ? `${(draftObj.initialProbabilityBps / 100).toFixed(0)}% YES`
          : null;
    const draftLiq =
      formatMicroMusdc(latestProposal?.liquidityMicro) ??
      formatMicroMusdc(draftObj.liquidityMicro);

    for (const ev of eventHistory) {
      const actor = agentMeta(ev.agentId);
      const reason = cleanPublicText(ev.payload.reason, 120);
      const status = cleanPublicText(ev.payload.status, 60);

      if (ev.type === "event.discovered") {
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Sage · Research",
          eventType: ev.type,
          badge: "DISCOVERED",
          tone: "info",
          message: `Discovered verifiable ${report.category} event from ${report.providerId}: "${report.title}".`,
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "research.started") {
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Atlas · Market Architect",
          eventType: ev.type,
          badge: "RESEARCHING",
          tone: "neutral",
          message: `Started evaluating source verifiability and resolution criteria for ${report.providerId}.`,
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "research.completed") {
        const extraUncert =
          uncertainties.length > 0 ? ` Uncertainties: ${uncertainties.join("; ")}.` : "";
        const unsuitable = !researchSuitable || reason === "RESEARCH_UNSUITABLE";
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: unsuitable ? "Market Pipeline" : "Atlas · Market Architect",
          eventType: ev.type,
          badge: unsuitable
            ? "UNSUITABLE"
            : researchConf
              ? `RESEARCH · ${researchConf.toUpperCase()}`
              : "RESEARCHED",
          tone: unsuitable ? "warning" : "positive",
          message: researchSummary
            ? `${researchSummary}${extraUncert}`
            : unsuitable
              ? `Marked ${report.providerId} event unsuitable for binary market creation.`
              : `Confirmed objective future observation source (${report.providerId}) for binary settlement.`,
          model: researchModel,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "proposal.drafting_started" || ev.type === "market.proposed") {
        const details = [draftProb, draftLiq].filter(Boolean).join(" · ");
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Sentinel · Gatekeeper",
          eventType: ev.type,
          badge: ev.type === "market.proposed" ? "PROPOSED" : "DRAFTING",
          tone: ev.type === "market.proposed" ? "info" : "neutral",
          message:
            ev.type === "market.proposed" && draftQuestion
              ? `Drafted "${draftQuestion}"${details ? ` (${details})` : ""}${draftReason ? ` — ${draftReason}` : ""}`
              : ev.type === "proposal.drafting_started"
                ? "Drafting binary market question, opening probability, and initial liquidity ceiling."
                : "Submitted binary market proposal for deterministic policy validation.",
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "proposal.validation_started") {
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Mint · Treasury",
          eventType: ev.type,
          badge: "VALIDATING",
          tone: "neutral",
          message: "Validating deterministic question template, trading deadline, and rules hash.",
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "market.approved") {
        const rationale =
          cleanPublicText(latestProposal?.mechanismRationale, 220) ??
          "Validated deterministic rules hash, trading cutoff, and PREDICT pm-AMM bounds.";
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Mint · Treasury",
          eventType: ev.type,
          badge: "APPROVED",
          tone: "positive",
          message: `${draftQuestion ? `Approved "${draftQuestion}". ` : ""}${rationale}`,
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "market.rejected" || ev.type === "workflow.rejected") {
        const rejReason =
          cleanPublicText(latestProposal?.rejectionReason, 220) ??
          humanizeCode(reason ?? primaryTask?.lastError);
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Atlas · Market Architect",
          eventType: ev.type,
          badge: "REJECTED",
          tone: "negative",
          message: rejReason || "Proposal rejected by deterministic policy gate.",
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "treasury.budget_reserved") {
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Atlas · Market Architect",
          eventType: ev.type,
          badge: "BUDGET RESERVED",
          tone: "info",
          message: `Reserved ${draftLiq ?? "initial liquidity"} and SOL rent from Mint treasury within daily budget cap.`,
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "market.creation_started") {
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Solana Devnet",
          eventType: ev.type,
          badge: "CREATING",
          tone: "info",
          message: "Submitting atomic Murmur MarketRecord PDA + PREDICT pm-AMM create_market transaction.",
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "market.registered") {
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Mint · Treasury",
          eventType: ev.type,
          badge: "REGISTERED",
          tone: "positive",
          message: "Confirmed on-chain MarketRecord PDA with frozen rules hash and assigned Oracle Council.",
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "market.funding_started") {
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "PREDICT pm-AMM",
          eventType: ev.type,
          badge: "FUNDING",
          tone: "info",
          message: `Depositing ${draftLiq ?? "initial mUSDC liquidity"} into the PREDICT pm-AMM vault.`,
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "market.liquidity_confirmed" || ev.type === "workflow.published") {
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Oracle Tribunal",
          eventType: ev.type,
          badge: ev.type === "workflow.published" ? "PUBLISHED" : "FUNDED",
          tone: "positive",
          message:
            ev.type === "workflow.published"
              ? "Published governed market live for trading and scheduled automatic Oracle Council lifecycle."
              : `Confirmed ${draftLiq ?? "mUSDC"} liquidity deposit on Solana devnet.`,
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else if (ev.type === "workflow.blocked") {
        const blockCode = reason ?? cleanPublicText(taskResult.reason, 100) ?? primaryTask?.lastError ?? status;
        const readable =
          blockCode === "FINANCIAL_EXECUTION_DISABLED"
            ? "Proposal approved and saved; paused before on-chain creation because scheduled QA publishing was disabled (FINANCIAL_EXECUTION_DISABLED)."
            : blockCode
              ? `Workflow paused at gate: ${humanizeCode(blockCode)}.`
              : "Workflow paused at safety gate.";
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Market Pipeline",
          eventType: ev.type,
          badge: blockCode === "FINANCIAL_EXECUTION_DISABLED" ? "PROPOSAL READY" : "BLOCKED",
          tone: "warning",
          message: readable,
          model: null,
          evidenceHash: null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      } else {
        pushComm({
          id: ev.eventId,
          fromAgentId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          toLabel: "Murmur Village",
          eventType: ev.type,
          badge: humanizeCode(ev.type.replace(/^[a-z]+\./, "")).toUpperCase().slice(0, 22),
          tone: /fail|error/.test(ev.type) ? "negative" : "neutral",
          message:
            cleanPublicText(ev.payload.publicSummary, 240) ??
            cleanPublicText(ev.payload.summary, 240) ??
            humanizeCode(reason ?? ev.type),
          model: null,
          evidenceHash:
            typeof ev.payload.evidenceHash === "string" && /^[a-f0-9]{64}$/.test(ev.payload.evidenceHash)
              ? ev.payload.evidenceHash
              : null,
          txSignature: ev.txSignature,
          createdAtUtc: ev.createdAtUtc,
        });
      }
    }

    // Append post-publication on-chain / oracle communications for published markets.
    if (publishedMarketId) {
      const mEvents = marketActivity.filter((e) => e.marketId === publishedMarketId);
      for (const mev of mEvents) {
        if (mev.type === "oracle.evidence_requested" || mev.type === "workflow.published") continue;
        const p = asObj(mev.payloadJson);
        const actor = agentMeta(mev.agentId);
        const outcome = cleanPublicText(p.outcome, 24) ?? cleanPublicText(p.finalOutcome, 24);
        const summary = cleanPublicText(p.publicSummary, 240) ?? cleanPublicText(p.summary, 240);

        if (mev.type === "market.created_unfunded") {
          pushComm({
            id: mev.eventId,
            fromAgentId: actor.id,
            fromName: actor.name,
            fromRole: actor.role,
            toLabel: "Solana Devnet",
            eventType: mev.type,
            badge: "ON-CHAIN CREATED",
            tone: "info",
            message: "Created governed MarketRecord PDA and initialized upstream PREDICT market.",
            model: null,
            evidenceHash: null,
            txSignature: mev.txSignature,
            createdAtUtc: mev.createdAt.toISOString(),
          });
        } else if (mev.type === "market.funded_published") {
          const liq = formatMicroMusdc(p.liquidityMicro) ?? formatMicroMusdc(p.collateralMicro);
          pushComm({
            id: mev.eventId,
            fromAgentId: actor.id,
            fromName: actor.name,
            fromRole: actor.role,
            toLabel: "PREDICT pm-AMM",
            eventType: mev.type,
            badge: "LIVE ON-CHAIN",
            tone: "positive",
            message: `Funded ${liq ?? "initial liquidity"} into vault and published live on Solana devnet.`,
            model: null,
            evidenceHash: null,
            txSignature: mev.txSignature,
            createdAtUtc: mev.createdAt.toISOString(),
          });
        } else if (mev.type === "oracle.decision_created" || mev.type === "oracle.vote_confirmed") {
          pushComm({
            id: mev.eventId,
            fromAgentId: actor.id,
            fromName: actor.name,
            fromRole: actor.role,
            toLabel: "Oracle Tribunal",
            eventType: mev.type,
            badge: mev.type === "oracle.vote_confirmed" ? `VOTED ${outcome ?? ""}`.trim() : `EVAL ${outcome ?? ""}`.trim(),
            tone: outcome === "YES" ? "positive" : outcome === "NO" ? "negative" : "info",
            message: summary ?? `Oracle recorded ${outcome ?? "evaluation"} for committed observation.`,
            model: null,
            evidenceHash:
              typeof p.evidenceHash === "string" && /^[a-f0-9]{64}$/.test(p.evidenceHash)
                ? p.evidenceHash
                : null,
            txSignature: mev.txSignature,
            createdAtUtc: mev.createdAt.toISOString(),
          });
        } else if (mev.type === "vigil.audit_completed") {
          const anomalies = typeof p.anomalyCount === "number" ? p.anomalyCount : 0;
          pushComm({
            id: mev.eventId,
            fromAgentId: actor.id,
            fromName: actor.name,
            fromRole: actor.role,
            toLabel: "Oracle Council",
            eventType: mev.type,
            badge: anomalies > 0 ? `${anomalies} ANOMALIES` : "AUDIT CLEAN",
            tone: anomalies > 0 ? "warning" : "positive",
            message: summary ?? `Vigil completed independent deterministic audit (${anomalies} anomalies).`,
            model: null,
            evidenceHash: null,
            txSignature: mev.txSignature,
            createdAtUtc: mev.createdAt.toISOString(),
          });
        } else if (mev.type === "oracle.market_settled") {
          pushComm({
            id: mev.eventId,
            fromAgentId: actor.id,
            fromName: actor.name,
            fromRole: actor.role,
            toLabel: "PREDICT pm-AMM",
            eventType: mev.type,
            badge: outcome ? `SETTLED ${outcome}` : "SETTLED",
            tone: "positive",
            message: `Finalized and settled market atomically on-chain${outcome ? ` (${outcome})` : ""}.`,
            model: null,
            evidenceHash: null,
            txSignature: mev.txSignature,
            createdAtUtc: mev.createdAt.toISOString(),
          });
        }
      }
    }

    comms.sort((a, b) => Date.parse(a.createdAtUtc) - Date.parse(b.createdAtUtc));

    const workflowReason =
      cleanPublicText(taskResult.reason, 120) ??
      cleanPublicText(primaryTask?.lastError, 120) ??
      cleanPublicText(latestEvent?.payload.reason, 120) ??
      null;

    return {
      id: report.id,
      title: report.title,
      category: report.category,
      providerId: report.providerId,
      observationAtUtc: report.observationAtUtc.toISOString(),
      rawPayloadSha256: report.rawPayloadSha256,
      workflow: latestEvent?.type ?? null,
      workflowId: primaryWorkflowId,
      workflowStatus: primaryTask?.status ?? null,
      workflowReason,
      draftSummary: latestProposal
        ? {
            title: latestProposal.title,
            status: latestProposal.status,
            initialProbabilityBps: latestProposal.initialProbabilityBps,
            liquidityMicro: latestProposal.liquidityMicro,
            selectedMechanism: latestProposal.selectedMechanism,
            mechanismRationale:
              cleanPublicText(latestProposal.mechanismRationale, 240) ?? "",
          }
        : null,
      proposals: publicProposals,
      communications: comms,
    };
  });

  // Direct source-evidence links retain the complete audit trail.
  if (workflowId) return { reports };
  const now = Date.now();
  const hiddenWorkflowIds: string[] = [];
  const visible = reports.filter((report) => {
    const id = report.workflowId;
    if (!id || !inactiveGuildWorkflow(taskById.get(id), report.proposals.length > 0, now)) return true;
    hiddenWorkflowIds.push(id);
    return false;
  });
  return { reports: visible, hiddenWorkflowIds };
}

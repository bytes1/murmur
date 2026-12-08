import { ALL_MURMUR_CITIZENS, type AppStage } from "@murmur/core";
import { readRecentPublicActivityEvents, type MurmurDatabase } from "@murmur/database";
import type { HttpSolanaRpcClient } from "@murmur/solana/client";
import { ORACLE_COUNCIL_IDS } from "../oracle/types";
import { formatMarketQuestion } from "../workflows/proposals";
import { publicMarketWhere } from "./human-trading";
import { readOracleState } from "./oracle-state";

export type TribunalCommChannel = "oracle" | "pipeline" | "trading" | "governance";
export type TribunalCommTone = "positive" | "negative" | "warning" | "info" | "neutral";

export interface TribunalCouncilSeatReport {
  readonly agentId: string;
  readonly agentName: string;
  readonly wallet: string | null;
  readonly evaluatedOutcome: string | null;
  readonly onchainOutcome: string | null;
  readonly onchainVoted: boolean;
  readonly rationale: string | null;
  readonly reasonCode: string | null;
  readonly taskStatus: string | null;
  readonly taskDetail: string | null;
  readonly providerId: string | null;
  readonly observedValue: string | null;
  readonly evidenceHash: string | null;
  readonly txSignature: string | null;
  readonly updatedAtUtc: string | null;
}

export interface TribunalVigilAudit {
  readonly summary: string;
  readonly anomalyCount: number;
  readonly expectedOutcome: string | null;
  readonly challengeRecommended: boolean;
  readonly settlementMismatch: boolean;
  readonly createdAtUtc: string;
}

export interface TribunalCommunicationItem {
  readonly id: string;
  readonly channel: TribunalCommChannel;
  readonly fromAgentId: string;
  readonly fromName: string;
  readonly fromRole: string;
  readonly toLabel: string;
  readonly eventType: string;
  readonly badge: string;
  readonly tone: TribunalCommTone;
  readonly message: string;
  readonly marketId: string | null;
  readonly marketTitle: string | null;
  readonly evidenceHash: string | null;
  readonly txSignature: string | null;
  readonly createdAtUtc: string;
}

export interface TribunalRosterMember {
  readonly agentId: string;
  readonly name: string;
  readonly roleLabel: string;
  readonly concordiumStatus: string;
  readonly active: boolean;
  readonly wallet: string | null;
  readonly latestAction: string | null;
  readonly latestMessage: string | null;
  readonly latestStatus: string | null;
  readonly lastActiveAtUtc: string | null;
  readonly evaluationsCount: number;
}

export interface EnrichedTribunalCase {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly status: string | null;
  readonly onchainStatus: string | null;
  readonly settlement: "PENDING" | "VERIFIED" | "MISMATCH" | null;
  readonly proposedOutcome: string | null;
  readonly finalOutcome: string | null;
  readonly tradingEndAtUtc: string;
  readonly observationAtUtc: string;
  readonly initialVoteDeadline: string | null;
  readonly challengeDeadline: string | null;
  readonly appealDeadline: string | null;
  readonly marketRecordPda: string | null;
  readonly quorum: number;
  readonly tallies: { readonly yes: number; readonly no: number; readonly unknown: number };
  readonly councilReports: readonly TribunalCouncilSeatReport[];
  readonly vigilAudit: TribunalVigilAudit | null;
  readonly communications: readonly TribunalCommunicationItem[];
}

const CITIZEN_BY_ID = new Map(ALL_MURMUR_CITIZENS.map((c) => [c.id, c]));
const TRIBUNAL_ROSTER_IDS = [
  "oracle-alpha",
  "oracle-beta",
  "oracle-gamma",
  "vigil",
  "keeper",
] as const;

const ORACLE_AGENTS = new Set(["oracle-alpha", "oracle-beta", "oracle-gamma", "vigil", "keeper"]);
const PIPELINE_AGENTS = new Set(["echo", "sage", "atlas", "sentinel", "mint"]);
const TRADING_AGENTS = new Set(["bull", "bear"]);

function cleanPublicText(value: unknown, maxLen = 240): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  if (/https?:\/\/|(?:secret|apikey|api_key|password|bearer|privatekey)\s*[:=]/i.test(trimmed)) {
    return null;
  }
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

function humanizeCode(code: string | null | undefined): string {
  if (!code) return "";
  return code
    .toLowerCase()
    .replaceAll("_", " ")
    .replaceAll(".", " ")
    .replace(/^\w/, (c) => c.toUpperCase());
}

function agentDisplay(agentId: string | null): { id: string; name: string; role: string } {
  if (!agentId) return { id: "runtime", name: "Murmur Runtime", role: "Coordinator" };
  const citizen = CITIZEN_BY_ID.get(agentId);
  if (citizen) return { id: citizen.id, name: citizen.name, role: citizen.roleLabel };
  if (agentId === "keeper") return { id: "keeper", name: "Keeper", role: "Settlement & Trust" };
  return { id: agentId, name: humanizeCode(agentId), role: "Agent" };
}

function inferChannel(agentId: string | null, eventType: string): TribunalCommChannel {
  if (
    eventType.startsWith("oracle.") ||
    eventType.startsWith("vigil.") ||
    (agentId && ORACLE_AGENTS.has(agentId))
  ) {
    return "oracle";
  }
  if (
    eventType.startsWith("agent.trade") ||
    eventType.startsWith("trade.") ||
    eventType.startsWith("market.trade") ||
    (agentId && TRADING_AGENTS.has(agentId))
  ) {
    return "trading";
  }
  if (
    eventType.startsWith("market.") ||
    eventType.startsWith("workflow.") ||
    eventType.startsWith("source.") ||
    eventType.startsWith("proposal.") ||
    eventType.startsWith("commerce.") ||
    (agentId && PIPELINE_AGENTS.has(agentId))
  ) {
    return "pipeline";
  }
  return "governance";
}

function inferRecipientLabel(agentId: string | null, eventType: string): string {
  if (eventType === "vigil.audit_completed" || agentId === "vigil") return "Oracle Council";
  if (eventType === "oracle.resolution_escalated") return "Appeal Authority";
  if (eventType === "oracle.appeal_review_prepared" || eventType === "oracle.appeal_review_required") {
    return "Appeal Authority";
  }
  if (eventType === "oracle.market_settled") return "PREDICT pm-AMM";
  if (eventType === "oracle.evidence_requested") return "Evidence Provider";
  if (eventType === "oracle.decision_created" || eventType === "oracle.vote_confirmed" || eventType === "oracle.abstained") {
    return "Oracle Tribunal";
  }
  if (eventType === "oracle.redemption_confirmed") return "Solana Devnet";
  if (agentId === "keeper") return "Solana Devnet";
  if (agentId === "echo") return "Sage · Research";
  if (agentId === "sage") return "Atlas · Creator";
  if (agentId === "atlas") return eventType.includes("created") ? "Mint · Treasury" : "Sentinel · Gatekeeper";
  if (agentId === "sentinel") return "Atlas · Creator";
  if (agentId === "mint") return "PREDICT pm-AMM";
  if (agentId === "bull" || agentId === "bear") return "PREDICT pm-AMM";
  return "Murmur Village";
}

function formatActivityMessage(
  type: string,
  payload: Record<string, unknown>,
  taskFallback?: { status: string; lastError: string | null } | null,
): { badge: string; tone: TribunalCommTone; message: string } {
  const outcome = cleanPublicText(payload.outcome, 32);
  const finalOutcome = cleanPublicText(payload.finalOutcome, 32);
  const publicSummary = cleanPublicText(payload.publicSummary, 240);
  const summary = cleanPublicText(payload.summary, 240);
  const reason = cleanPublicText(payload.reason, 160);
  const reasonCode = cleanPublicText(payload.reasonCode, 120);
  const providerId = cleanPublicText(payload.providerId, 60);
  const sourceIdentifier = cleanPublicText(payload.sourceIdentifier, 80);

  if (type === "oracle.decision_created") {
    const blockedSuffix =
      taskFallback && taskFallback.status === "VOTE_READY" && taskFallback.lastError
        ? ` (Vote staged: ${humanizeCode(taskFallback.lastError)})`
        : "";
    return {
      badge: outcome ? `EVALUATED ${outcome}` : "EVALUATED",
      tone: outcome === "YES" ? "positive" : outcome === "NO" ? "negative" : "info",
      message: `${publicSummary ?? `Evaluated market outcome: ${outcome ?? "recorded"}`}${blockedSuffix}`,
    };
  }
  if (type === "oracle.vote_confirmed") {
    return {
      badge: outcome ? `VOTED ${outcome}` : "VOTED",
      tone: outcome === "YES" ? "positive" : outcome === "NO" ? "negative" : "info",
      message: publicSummary ?? `Confirmed on-chain oracle vote (${outcome ?? "submitted"}).`,
    };
  }
  if (type === "oracle.abstained") {
    return {
      badge: "ABSTAINED",
      tone: "warning",
      message: publicSummary ?? `Abstained from binary vote (${humanizeCode(reasonCode)}).`,
    };
  }
  if (type === "oracle.evidence_requested") {
    return {
      badge: "FETCHING DATA",
      tone: "neutral",
      message:
        providerId && sourceIdentifier
          ? `Requested committed historical observation from ${providerId} (${sourceIdentifier}).`
          : "Requested committed historical evidence for observation timestamp.",
    };
  }
  if (type === "oracle.evidence_unavailable") {
    return {
      badge: "RETRY PENDING",
      tone: "warning",
      message: `Observation data not yet available (${humanizeCode(reasonCode ?? reason)}).`,
    };
  }
  if (type === "vigil.audit_completed") {
    const anomalyCount = typeof payload.anomalyCount === "number" ? payload.anomalyCount : 0;
    const challengeRec = payload.challengeRecommended === true;
    return {
      badge: challengeRec ? "CHALLENGE FLAGGED" : anomalyCount > 0 ? `${anomalyCount} ANOMALIES` : "AUDIT CLEAN",
      tone: challengeRec || anomalyCount > 0 ? "warning" : "positive",
      message: summary ?? `Vigil completed independent deterministic audit (${anomalyCount} anomalies).`,
    };
  }
  if (type === "oracle.resolution_escalated") {
    return {
      badge: "ESCALATED",
      tone: "warning",
      message:
        reason === "no_quorum"
          ? "Initial oracle voting window closed without on-chain quorum; escalated on-chain for independent Appeal Authority review."
          : `Market escalated on-chain (${humanizeCode(reason) || "independent review required"}).`,
    };
  }
  if (type === "oracle.appeal_review_prepared") {
    return {
      badge: "REVIEW PREPARED",
      tone: "info",
      message: `Prepared Appeal Authority review transaction${outcome ? ` (${outcome})` : ""}.`,
    };
  }
  if (type === "oracle.market_settled") {
    return {
      badge: finalOutcome ? `SETTLED ${finalOutcome}` : "SETTLED",
      tone: "positive",
      message: `Finalized and settled atomically on PREDICT pm-AMM${finalOutcome ? ` (${finalOutcome})` : ""}.`,
    };
  }
  if (type === "oracle.settlement_mismatch") {
    return {
      badge: "MISMATCH",
      tone: "negative",
      message: "Critical settlement mismatch detected between Murmur record and upstream PREDICT market.",
    };
  }
  if (type === "market.created_unfunded") {
    return {
      badge: "MARKET CREATED",
      tone: "info",
      message: "Registered governed MarketRecord PDA and initialized upstream PREDICT market.",
    };
  }
  if (type === "market.funded_published" || type === "workflow.published") {
    const micro = typeof payload.liquidityMicro === "string" ? payload.liquidityMicro : null;
    const musdc = micro && /^\d+$/.test(micro) ? `${Number(micro) / 1_000_000} mUSDC` : null;
    return {
      badge: "PUBLISHED",
      tone: "positive",
      message: musdc
        ? `Funded market liquidity vault (${musdc}) and published live for trading.`
        : "Published governed market live on Solana devnet.",
    };
  }
  if (type === "market.liquidity_confirmed") {
    return {
      badge: "FUNDED",
      tone: "positive",
      message: "Confirmed initial liquidity funding on Solana devnet.",
    };
  }
  if (type === "market.registered") {
    return {
      badge: "REGISTERED",
      tone: "info",
      message: "Committed canonical rules hash and oracle council assignment on-chain.",
    };
  }
  if (type === "oracle.redemption_confirmed") {
    return {
      badge: "REDEEMED",
      tone: "positive",
      message: "Redeemed winning outcome shares after verified upstream settlement.",
    };
  }

  const label = humanizeCode(type.replace(/^(agent|oracle|workflow|market|source|commerce|external)\./, ""));
  return {
    badge: label.toUpperCase().slice(0, 24) || "RECORDED",
    tone: /fail|mismatch|reject/.test(type)
      ? "negative"
      : /block|escalat|disput|warn|unavail/.test(type)
        ? "warning"
        : /confirm|settle|publish|approve|clean/.test(type)
          ? "positive"
          : "neutral",
    message: publicSummary ?? summary ?? (reason ? `${label}: ${humanizeCode(reason)}` : label),
  };
}

function extractEvidenceAgentId(rawPayloadJson: unknown): {
  agentId: string | null;
  evidenceHash: string | null;
  publicSummary: string | null;
  outcome: string | null;
} {
  if (!rawPayloadJson || typeof rawPayloadJson !== "object" || Array.isArray(rawPayloadJson)) {
    return { agentId: null, evidenceHash: null, publicSummary: null, outcome: null };
  }
  const obj = rawPayloadJson as Record<string, unknown>;
  const doc =
    obj.document && typeof obj.document === "object" && !Array.isArray(obj.document)
      ? (obj.document as Record<string, unknown>)
      : null;
  return {
    agentId: typeof obj.agentId === "string" ? obj.agentId : typeof doc?.oracleAgentId === "string" ? doc.oracleAgentId : null,
    evidenceHash: typeof obj.evidenceHash === "string" ? obj.evidenceHash : null,
    publicSummary: cleanPublicText(doc?.publicSummary, 240),
    outcome: cleanPublicText(doc?.evaluationOutcome, 24),
  };
}

export async function buildTribunalCasesPayload(params: {
  readonly db: MurmurDatabase;
  readonly rpc: HttpSolanaRpcClient;
  readonly stage: AppStage;
  readonly cursor?: string;
}): Promise<{ readonly cases: readonly EnrichedTribunalCase[]; readonly nextCursor: string | null }> {
  const { db, rpc, stage, cursor } = params;
  const rows = await db.prisma.market.findMany({
    where: {
      ...publicMarketWhere(stage),
      marketRecordPda: { not: null },
      ...(cursor ? { id: { lt: cursor } } : {}),
    },
    orderBy: { id: "desc" },
    take: 7,
    include: {
      proposal: {
        select: {
          canonicalRulesText: true,
          resolutionRulesJson: true,
          selectedMechanism: true,
        },
      },
    },
  });

  const pageRows = rows.slice(0, 6);
  const marketIds = pageRows.map((r) => r.id);
  const nextCursor = rows.length > 6 ? rows[5]!.id : null;

  if (marketIds.length === 0) {
    return { cases: [], nextCursor: null };
  }

  const [decisions, evidences, voteTasks, vigilMemories, marketEvents, councilAgents, dbVotes] =
    await Promise.all([
      db.prisma.agentDecision.findMany({
        where: { marketId: { in: marketIds } },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
          id: true,
          agentId: true,
          marketId: true,
          decisionType: true,
          action: true,
          rationale: true,
          policyReason: true,
          txSignature: true,
          createdAt: true,
        },
      }),
      db.prisma.evidence.findMany({
        where: { marketId: { in: marketIds } },
        orderBy: { createdAt: "desc" },
        take: 60,
        select: {
          marketId: true,
          providerId: true,
          normalizedDecimalValue: true,
          rawPayloadJson: true,
          createdAt: true,
        },
      }),
      db.prisma.agentTask.findMany({
        where: {
          agentId: { in: [...ORACLE_COUNCIL_IDS] },
          jobName: "murmur.oracle.vote",
        },
        orderBy: { updatedAt: "desc" },
        take: 120,
        select: {
          agentId: true,
          idempotencyKey: true,
          status: true,
          lastError: true,
          payloadJson: true,
          resultJson: true,
          updatedAt: true,
        },
      }),
      db.prisma.agentMemory.findMany({
        where: {
          agentId: "vigil",
          topic: { in: marketIds.map((id) => `oracle:audit:${id}`) },
        },
        orderBy: { createdAt: "desc" },
        take: 24,
        select: {
          topic: true,
          summary: true,
          metadataJson: true,
          createdAt: true,
        },
      }),
      db.prisma.activityEvent.findMany({
        where: {
          stage,
          marketId: { in: marketIds },
        },
        orderBy: { sequence: "desc" },
        take: 90,
        select: {
          sequence: true,
          eventId: true,
          type: true,
          agentId: true,
          marketId: true,
          txSignature: true,
          payloadJson: true,
          createdAt: true,
        },
      }),
      db.prisma.agent.findMany({
        where: { id: { in: [...ORACLE_COUNCIL_IDS] } },
        select: { id: true, name: true, solanaPublicKey: true },
      }),
      db.prisma.oracleVote.findMany({
        where: { marketId: { in: marketIds } },
        select: {
          marketId: true,
          voterAgentId: true,
          voterWallet: true,
          outcome: true,
          evidenceHash: true,
          txSignature: true,
          submittedAtUtc: true,
        },
      }),
    ]);

  const councilMeta = new Map(councilAgents.map((a) => [a.id, a]));
  const cases: EnrichedTribunalCase[] = [];

  for (let index = 0; index < pageRows.length; index += 3) {
    const batch = await Promise.all(
      pageRows.slice(index, index + 3).map(async (row): Promise<EnrichedTribunalCase> => {
        const oracle = await readOracleState(rpc, row).catch(() => null);
        const mDecisions = decisions.filter((d) => d.marketId === row.id);
        const mEvidences = evidences.filter((e) => e.marketId === row.id);
        const mEvents = marketEvents.filter((e) => e.marketId === row.id);
        const mVotes = dbVotes.filter((v) => v.marketId === row.id);
        const mTasks = voteTasks.filter((t) => {
          const payload =
            t.payloadJson && typeof t.payloadJson === "object" && !Array.isArray(t.payloadJson)
              ? (t.payloadJson as Record<string, unknown>)
              : null;
          return payload?.marketId === row.id || t.idempotencyKey.includes(`:${row.id}:`);
        });

        const councilReports: TribunalCouncilSeatReport[] = ORACLE_COUNCIL_IDS.map((agentId) => {
          const meta = councilMeta.get(agentId);
          const wallet = meta?.solanaPublicKey ?? null;
          const decision = mDecisions.find(
            (d) => d.agentId === agentId && d.decisionType === "ORACLE_EVALUATION",
          );
          const task = mTasks.find((t) => t.agentId === agentId);
          const taskResult =
            task?.resultJson && typeof task.resultJson === "object" && !Array.isArray(task.resultJson)
              ? (task.resultJson as Record<string, unknown>)
              : null;
          const dbVote = mVotes.find((v) => v.voterAgentId === agentId);
          const onchainVote = wallet
            ? oracle?.votes.find((v) => v.voter === wallet) ?? null
            : null;
          const evMatch = mEvidences.find((e) => {
            const parsed = extractEvidenceAgentId(e.rawPayloadJson);
            return parsed.agentId === agentId;
          });
          const evParsed = evMatch ? extractEvidenceAgentId(evMatch.rawPayloadJson) : null;

          const evidenceHash =
            onchainVote?.evidenceHash ??
            dbVote?.evidenceHash ??
            (typeof taskResult?.evidenceHash === "string" ? taskResult.evidenceHash : null) ??
            evParsed?.evidenceHash ??
            null;

          return {
            agentId,
            agentName: meta?.name ?? agentDisplay(agentId).name,
            wallet,
            evaluatedOutcome:
              decision?.action ??
              (typeof taskResult?.outcome === "string" ? taskResult.outcome : null) ??
              evParsed?.outcome ??
              onchainVote?.outcome ??
              null,
            onchainOutcome: onchainVote?.outcome ?? dbVote?.outcome ?? null,
            onchainVoted: Boolean(onchainVote || dbVote),
            rationale:
              cleanPublicText(decision?.rationale, 240) ??
              evParsed?.publicSummary ??
              null,
            reasonCode: decision?.policyReason ?? task?.lastError ?? null,
            taskStatus: onchainVote ? "CONFIRMED" : task?.status ?? null,
            taskDetail: onchainVote ? null : task?.lastError ?? null,
            providerId: evMatch?.providerId ?? null,
            observedValue: evMatch?.normalizedDecimalValue ?? null,
            evidenceHash,
            txSignature: dbVote?.txSignature ?? decision?.txSignature ?? null,
            updatedAtUtc:
              dbVote?.submittedAtUtc.toISOString() ??
              task?.updatedAt.toISOString() ??
              decision?.createdAt.toISOString() ??
              null,
          };
        });

        const vigilMem = vigilMemories.find((m) => m.topic === `oracle:audit:${row.id}`);
        const vigilMeta =
          vigilMem?.metadataJson &&
          typeof vigilMem.metadataJson === "object" &&
          !Array.isArray(vigilMem.metadataJson)
            ? (vigilMem.metadataJson as Record<string, unknown>)
            : null;
        const vigilAudit: TribunalVigilAudit | null = vigilMem
          ? {
              summary:
                cleanPublicText(vigilMeta?.summary, 240) ??
                cleanPublicText(vigilMem.summary, 240) ??
                "Vigil audit recorded.",
              anomalyCount:
                typeof vigilMeta?.anomalyCount === "number" ? vigilMeta.anomalyCount : 0,
              expectedOutcome: cleanPublicText(vigilMeta?.expectedOutcome, 24),
              challengeRecommended: vigilMeta?.challengeRecommended === true,
              settlementMismatch: vigilMeta?.settlementMismatch === true,
              createdAtUtc: vigilMem.createdAt.toISOString(),
            }
          : null;

        const taskByAgent = new Map(mTasks.map((t) => [t.agentId, t]));
        const communications: TribunalCommunicationItem[] = mEvents
          .filter((ev) => ev.type !== "oracle.evidence_requested")
          .slice(0, 12)
          .map((ev) => {
            const payload =
              ev.payloadJson && typeof ev.payloadJson === "object" && !Array.isArray(ev.payloadJson)
                ? (ev.payloadJson as Record<string, unknown>)
                : {};
            const actor = agentDisplay(ev.agentId);
            const taskFallback = ev.agentId ? taskByAgent.get(ev.agentId) ?? null : null;
            const formatted = formatActivityMessage(ev.type, payload, taskFallback);
            return {
              id: ev.eventId,
              channel: inferChannel(ev.agentId, ev.type),
              fromAgentId: actor.id,
              fromName: actor.name,
              fromRole: actor.role,
              toLabel: inferRecipientLabel(ev.agentId, ev.type),
              eventType: ev.type,
              badge: formatted.badge,
              tone: formatted.tone,
              message: formatted.message,
              marketId: row.id,
              marketTitle: formatMarketQuestion(row.title),
              evidenceHash:
                typeof payload.evidenceHash === "string" && /^[a-f0-9]{64}$/.test(payload.evidenceHash)
                  ? payload.evidenceHash
                  : null,
              txSignature: ev.txSignature,
              createdAtUtc: ev.createdAt.toISOString(),
            };
          });

        return {
          id: row.id,
          title: formatMarketQuestion(row.title),
          category: row.category,
          status: oracle?.status ?? null,
          onchainStatus: oracle?.onchainStatus ?? row.onchainStatus ?? null,
          settlement: oracle?.settlement ?? null,
          proposedOutcome: oracle?.proposedOutcome ?? null,
          finalOutcome: oracle?.settlement === "VERIFIED" ? oracle.finalOutcome : null,
          tradingEndAtUtc: row.tradingEndAtUtc.toISOString(),
          observationAtUtc: row.observationAtUtc.toISOString(),
          initialVoteDeadline: oracle?.initialVoteDeadline ?? null,
          challengeDeadline: oracle?.challengeDeadline ?? null,
          appealDeadline: oracle?.appealDeadline ?? null,
          marketRecordPda: row.marketRecordPda,
          quorum: oracle?.quorum ?? 2,
          tallies: oracle?.tallies ?? { yes: 0, no: 0, unknown: 0 },
          councilReports,
          vigilAudit,
          communications,
        };
      }),
    );
    cases.push(...batch);
  }

  return { cases, nextCursor };
}

export async function buildTribunalCommunicationsPayload(params: {
  readonly db: MurmurDatabase;
  readonly stage: AppStage;
  readonly limit?: number;
  readonly scope?: "all" | "oracle" | "pipeline" | "trading";
  readonly marketId?: string;
}): Promise<{
  readonly stage: AppStage;
  readonly roster: readonly TribunalRosterMember[];
  readonly communications: readonly TribunalCommunicationItem[];
}> {
  const { db, stage, marketId } = params;
  const limit = Math.max(5, Math.min(60, params.limit ?? 30));
  const scope = params.scope ?? "all";

  const [rawEvents, recentDecisions, rosterAgents, recentTasks, evalCounts] = await Promise.all([
    readRecentPublicActivityEvents(db.prisma, 100, stage, marketId ? { marketId } : undefined),
    db.prisma.agentDecision.findMany({
      where: marketId ? { marketId } : undefined,
      orderBy: { createdAt: "desc" },
      take: 40,
      select: {
        id: true,
        agentId: true,
        marketId: true,
        decisionType: true,
        action: true,
        rationale: true,
        policyApproved: true,
        policyReason: true,
        txSignature: true,
        createdAt: true,
      },
    }),
    db.prisma.agent.findMany({
      where: { id: { in: [...TRIBUNAL_ROSTER_IDS] } },
      select: {
        id: true,
        name: true,
        roleLabel: true,
        concordiumStatus: true,
        active: true,
        solanaPublicKey: true,
      },
    }),
    db.prisma.agentTask.findMany({
      where: { agentId: { in: [...TRIBUNAL_ROSTER_IDS] } },
      orderBy: { updatedAt: "desc" },
      take: 40,
      select: {
        agentId: true,
        jobName: true,
        status: true,
        lastError: true,
        payloadJson: true,
        resultJson: true,
        updatedAt: true,
      },
    }),
    db.prisma.agentDecision.groupBy({
      by: ["agentId"],
      where: { agentId: { in: [...TRIBUNAL_ROSTER_IDS] } },
      _count: { _all: true },
    }),
  ]);

  const referencedMarketIds = [
    ...new Set([
      ...rawEvents.flatMap((e) => (e.marketId ? [e.marketId] : [])),
      ...recentDecisions.flatMap((d) => (d.marketId ? [d.marketId] : [])),
    ]),
  ];
  const markets = referencedMarketIds.length
    ? await db.prisma.market.findMany({
        where: { id: { in: referencedMarketIds } },
        select: { id: true, title: true },
      })
    : [];
  const marketTitles = new Map(markets.map((m) => [m.id, formatMarketQuestion(m.title)]));

  // Map latest vote task by agent+market so oracle decision comms can include VOTE_READY status clearly.
  const voteTaskByKey = new Map<string, { status: string; lastError: string | null }>();
  for (const t of recentTasks) {
    const payload =
      t.payloadJson && typeof t.payloadJson === "object" && !Array.isArray(t.payloadJson)
        ? (t.payloadJson as Record<string, unknown>)
        : null;
    const mId = typeof payload?.marketId === "string" ? payload.marketId : null;
    if (mId && !voteTaskByKey.has(`${t.agentId}:${mId}`)) {
      voteTaskByKey.set(`${t.agentId}:${mId}`, { status: t.status, lastError: t.lastError });
    }
  }

  const items: TribunalCommunicationItem[] = [];
  const coveredDecisionKeys = new Set<string>();

  for (const ev of rawEvents) {
    // Skip routine 10-min attestation renewal heartbeats from cluttering agent conversation logs.
    if (ev.type === "AGENT_ATTESTATION_REFRESHED") continue;
    const actor = agentDisplay(ev.agentId);
    const channel = inferChannel(ev.agentId, ev.type);
    const taskFallback =
      ev.agentId && ev.marketId ? voteTaskByKey.get(`${ev.agentId}:${ev.marketId}`) ?? null : null;
    const formatted = formatActivityMessage(ev.type, ev.payload, taskFallback);

    if (
      (ev.type === "oracle.decision_created" || ev.type === "vigil.audit_completed") &&
      ev.agentId &&
      ev.marketId
    ) {
      coveredDecisionKeys.add(`${ev.agentId}:${ev.marketId}`);
    }

    items.push({
      id: ev.eventId,
      channel,
      fromAgentId: actor.id,
      fromName: actor.name,
      fromRole: actor.role,
      toLabel: inferRecipientLabel(ev.agentId, ev.type),
      eventType: ev.type,
      badge: formatted.badge,
      tone: formatted.tone,
      message: formatted.message,
      marketId: ev.marketId,
      marketTitle: ev.marketId ? marketTitles.get(ev.marketId) ?? null : null,
      evidenceHash:
        typeof ev.payload.evidenceHash === "string" && /^[a-f0-9]{64}$/.test(ev.payload.evidenceHash)
          ? ev.payload.evidenceHash
          : null,
      txSignature: ev.txSignature,
      createdAtUtc: ev.createdAtUtc,
    });
  }

  // Merge standalone agent decisions (e.g. Sentinel approvals, Bull/Bear rationales) not duplicated in activity events.
  for (const dec of recentDecisions) {
    if (dec.marketId && coveredDecisionKeys.has(`${dec.agentId}:${dec.marketId}`)) {
      continue;
    }
    const rationale = cleanPublicText(dec.rationale, 240);
    if (!rationale) continue;
    const actor = agentDisplay(dec.agentId);
    const channel = inferChannel(dec.agentId, dec.decisionType);
    const actionUpper = dec.action.toUpperCase();
    items.push({
      id: `decision:${dec.id}`,
      channel,
      fromAgentId: actor.id,
      fromName: actor.name,
      fromRole: actor.role,
      toLabel: inferRecipientLabel(dec.agentId, dec.decisionType),
      eventType: dec.decisionType,
      badge: actionUpper.slice(0, 22),
      tone: !dec.policyApproved
        ? "warning"
        : /APPROVE|YES|BUY|OK|REDEEM/.test(actionUpper)
          ? "positive"
          : /REJECT|NO|SELL|BLOCK/.test(actionUpper)
            ? "negative"
            : "info",
      message: rationale,
      marketId: dec.marketId,
      marketTitle: dec.marketId ? marketTitles.get(dec.marketId) ?? null : null,
      evidenceHash: null,
      txSignature: dec.txSignature,
      createdAtUtc: dec.createdAt.toISOString(),
    });
  }

  const filtered = items
    .filter((item) => scope === "all" || item.channel === scope)
    .sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc))
    .slice(0, limit);

  const agentRowMap = new Map(rosterAgents.map((a) => [a.id, a]));
  const evalCountMap = new Map(evalCounts.map((c) => [c.agentId, c._count._all]));

  const roster: TribunalRosterMember[] = TRIBUNAL_ROSTER_IDS.map((agentId) => {
    const dbRow = agentRowMap.get(agentId);
    const display = agentDisplay(agentId);
    const latestDec = recentDecisions.find((d) => d.agentId === agentId) ?? null;
    const latestTask = recentTasks.find((t) => t.agentId === agentId) ?? null;
    const latestEv = rawEvents.find(
      (e) => e.agentId === agentId && e.type !== "AGENT_ATTESTATION_REFRESHED",
    ) ?? null;
    const latestComm = items.find((i) => i.fromAgentId === agentId) ?? null;

    const latestTs = [
      latestDec?.createdAt.toISOString(),
      latestTask?.updatedAt.toISOString(),
      latestEv?.createdAtUtc,
    ]
      .filter((v): v is string => Boolean(v))
      .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;

    return {
      agentId,
      name: dbRow?.name ?? display.name,
      roleLabel: dbRow?.roleLabel ?? display.role,
      concordiumStatus: dbRow?.concordiumStatus ?? (agentId === "vigil" || agentId === "keeper" ? "RUNTIME_ROLE" : "UNREGISTERED"),
      active: dbRow?.active ?? true,
      wallet: dbRow?.solanaPublicKey ?? null,
      latestAction: latestComm?.badge ?? latestDec?.action ?? latestTask?.status ?? null,
      latestMessage:
        latestComm?.message ??
        cleanPublicText(latestDec?.rationale, 180) ??
        (latestTask?.lastError ? humanizeCode(latestTask.lastError) : null),
      latestStatus: latestTask?.status ?? (latestDec ? "RECORDED" : null),
      lastActiveAtUtc: latestTs,
      evaluationsCount: evalCountMap.get(agentId) ?? 0,
    };
  });

  return {
    stage,
    roster,
    communications: filtered,
  };
}

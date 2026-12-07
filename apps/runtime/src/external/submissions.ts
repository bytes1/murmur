import { hashCanonicalJson } from "@murmur/core";
import { TrustFault } from "@murmur/concordium";
import { Prisma, type MurmurDatabase } from "@murmur/database";
import { z } from "zod";
import { publicMarketWhere } from "../api/human-trading";
import { MURMUR_QUEUES } from "../scheduler/boss";
import type { WorkflowConfig } from "../workflows/config";
import { atlasSchema, eventSchema, questionTemplates, validateEvent, validateProposal } from "../workflows/proposals";
import { digest, hash } from "./auth";

const sourceId = z.string().regex(/^(source:[0-9a-f]{64}|[a-zA-Z0-9_-]{1,88})$/);
export const externalProposal = z.object({ sourceEventId: sourceId, draft: atlasSchema }).strict();
export const externalEvidence = z.object({
  type: z.enum(["OBSERVATION", "CORRECTION"]),
  rulesHash: digest, observedAtUtc: z.string().datetime(), sourceUrl: z.string().url().max(512),
  value: z.string().regex(/^-?\d{1,24}(\.\d{1,18})?$/), unit: z.enum(["USD", "C"]), rawDocumentSha256: digest,
}).strict();

type Agent = { id: string; wallet: string };
type Request = { requestId: string; bodySha256: string };

export function matchesObservationSource(value: string, reference: string, rule: string, target: number, observed: number) {
  const approved = new URL(reference);
  const url = new URL(value);
  if (url.protocol !== "https:" || url.origin !== approved.origin || url.username || url.password || url.hash) return false;
  const params = [...url.searchParams.keys()];
  const only = (names: string[]) => new Set(params).size === params.length && params.every((name) => names.includes(name));
  const date = (key: string) => Date.parse(url.searchParams.get(key) ?? "");
  if (rule === "FIRST_UPDATE_AT_OR_AFTER") {
    return /\/v2\/updates\/price\/\d+$/.test(approved.pathname) &&
      url.pathname === approved.pathname.replace(/\d+$/, String(target / 1000)) && only(["ids[]", "parsed"]) &&
      url.searchParams.get("ids[]") === approved.searchParams.get("ids[]") && url.searchParams.get("parsed") === "true";
  }
  if (url.pathname !== approved.pathname) return false;
  if (rule === "EXACT_CANDLE_CLOSE") {
    return only(["start", "end", "granularity"]) && date("start") === target - 300_000 &&
      date("end") === target && url.searchParams.get("granularity") === "300";
  }
  const limit = url.searchParams.get("limit");
  return only(["start", "end", "limit"]) && date("end") === target && date("start") <= observed &&
    date("start") >= target - 7_200_000 && (!limit || /^[1-9]\d{0,2}$/.test(limit));
}

export function createExternalSubmissions(db: MurmurDatabase["prisma"], workflow: WorkflowConfig) {
  const store = db.externalAgentSubmission;
  const published = publicMarketWhere("qa");
  async function source(id: string) {
    const task = await db.agentTask.findUnique({ where: { idempotencyKey: `market:workflow:${id}` } });
    const stage = z.object({ sourceEventId: z.literal(id), stage: z.literal("qa") }).safeParse(task?.payloadJson);
    if (!stage.success || task?.jobName !== MURMUR_QUEUES.MARKET_PIPELINE) throw new TrustFault("EXTERNAL_SOURCE_NOT_IN_QA");
    const row = await db.sourceEvent.findUnique({ where: { id } });
    if (!row) throw new TrustFault("EXTERNAL_SOURCE_UNAVAILABLE");
    const event = eventSchema.parse(row.rawPayloadJson);
    if ((await hashCanonicalJson(event)).sha256 !== row.rawPayloadSha256) throw new TrustFault("EXTERNAL_SOURCE_INTEGRITY_MISMATCH");
    validateEvent(event, workflow);
    return event;
  }
  async function prior(kind: string, agent: Agent, request: Request) {
    const row = await store.findUnique({ where: { controllerId_kind_requestId: { controllerId: agent.id, kind, requestId: request.requestId } } });
    if (row && row.requestHash !== request.bodySha256) throw new TrustFault("EXTERNAL_REQUEST_ID_CONFLICT");
    return row;
  }
  async function save(kind: "proposal" | "evidence", agent: Agent, request: Request, canonicalKey: string,
    document: Prisma.InputJsonValue, target: { marketId?: string; sourceEventId?: string }) {
    const status = kind === "proposal" ? "VALIDATED_PENDING_REVIEW" : "UNVERIFIED_SUBMISSION";
    try {
      return await db.$transaction(async (tx) => {
        if (kind === "proposal" && await tx.marketProposal.findFirst({
          where: { OR: [{ canonicalKey }, { sourceEventId: target.sourceEventId }] }, select: { id: true },
        })) throw new TrustFault("EXTERNAL_PROPOSAL_DUPLICATE");
        const row = await tx.externalAgentSubmission.create({ data: { stage: "qa", controllerId: agent.id, requestId: request.requestId,
          requestHash: request.bodySha256, kind, status, canonicalKey, document, ...target } });
        await tx.activityEvent.create({ data: { eventId: `external:${row.id}`, type: `external.${kind}_submitted`,
          stage: "qa", agentId: agent.wallet, marketId: row.marketId, payloadJson: {
            status: row.status, externalWallet: agent.wallet, submissionId: row.id, sourceEventId: row.sourceEventId,
          } } });
        return row;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const earlier = await prior(kind, agent, request);
        if (earlier) return earlier;
        throw new TrustFault("EXTERNAL_SUBMISSION_DUPLICATE");
      }
      throw error;
    }
  }

  return {
    async event(id: string) {
      const event = await source(id);
      return { sourceEventId: id, category: event.category, eventTitle: event.title, questions: questionTemplates(event),
        provider: event.providerId, observationAtUtc: event.observationTimestampUtc, tradingEndAtUtc: event.tradingEndAtUtc,
        constraints: { minLiquidityAtomic: "1000000", maxLiquidityAtomic: String(workflow.liquidityMicro), mechanism: "AMM" } };
    },
    async propose(agent: Agent, request: Request, input: z.infer<typeof externalProposal>) {
      const earlier = await prior("proposal", agent, request);
      if (earlier) return earlier;
      if (input.draft.preferredMechanism !== "AMM") throw new TrustFault("EXTERNAL_MECHANISM_UNSUPPORTED");
      const event = await source(input.sourceEventId);
      const proposal = await validateProposal(event, input.draft, workflow);
      return save("proposal", agent, request, proposal.canonicalKey,
        { question: proposal.draft.question, description: proposal.description, rulesHash: proposal.rulesHash,
          canonicalRulesText: proposal.canonical, draft: proposal.draft }, { sourceEventId: input.sourceEventId });
    },
    async evidence(agent: Agent, request: Request, marketId: string, input: z.infer<typeof externalEvidence>) {
      const earlier = await prior("evidence", agent, request);
      if (earlier) {
        if (earlier.marketId !== marketId) throw new TrustFault("EXTERNAL_REQUEST_ID_CONFLICT");
        return earlier;
      }
      const market = await db.market.findFirst({ where: { id: marketId, ...published, marketRecordPda: { not: null } },
        select: { rulesHash: true, observationAtUtc: true, proposal: { select: { canonicalRulesText: true } } } });
      if (!market) throw new TrustFault("EXTERNAL_EVIDENCE_MARKET_NOT_FOUND");
      if (hash(market.proposal.canonicalRulesText) !== market.rulesHash || market.rulesHash !== input.rulesHash) {
        throw new TrustFault("EXTERNAL_EVIDENCE_RULES_MISMATCH");
      }
      const rules = z.object({ sourceUrl: z.string().url(), units: z.enum(["USD", "C"]),
        observationRule: z.enum(["EXACT_CANDLE_CLOSE", "FIRST_UPDATE_AT_OR_AFTER", "LATEST_STATION_REPORT_AT_OR_BEFORE"]),
        maxObservationDelaySeconds: z.number().int().min(0).max(3600) }).safeParse(JSON.parse(market.proposal.canonicalRulesText));
      const observedAt = Date.parse(input.observedAtUtc);
      const start = market.observationAtUtc.getTime();
      if (!rules.success || rules.data.units !== input.unit ||
          !matchesObservationSource(input.sourceUrl, rules.data.sourceUrl, rules.data.observationRule, start, observedAt)) {
        throw new TrustFault("EXTERNAL_EVIDENCE_RULES_MISMATCH");
      }
      const delta = rules.data.maxObservationDelaySeconds * 1000;
      const earliest = rules.data.observationRule === "LATEST_STATION_REPORT_AT_OR_BEFORE" ? start - delta : start;
      const latest = rules.data.observationRule === "FIRST_UPDATE_AT_OR_AFTER" ? start + delta : start;
      if (Date.now() < start || observedAt > Date.now() || observedAt < earliest || observedAt > latest) {
        throw new TrustFault("EXTERNAL_EVIDENCE_OBSERVATION_OUTSIDE_RULES");
      }
      // Public source and raw-document hash are claimant data. This intake never fetches a submitted URL.
      const { sha256: evidenceHash } = await hashCanonicalJson({ marketId, ...input });
      return save("evidence", agent, request, hash(`${agent.wallet}:${evidenceHash}`),
        { ...input, evidenceHash }, { marketId });
    },
  };
}

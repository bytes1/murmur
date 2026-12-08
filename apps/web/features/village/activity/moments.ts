import type { Activity } from "../../activity/activity";
import { getCitizenConfigById } from "../config/agent-registry";
import type { VillageMarketFollow } from "../types/village";

const phases: Record<string, readonly [label: string, hub: string]> = {
  "event.discovered": ["Event discovered", "news-guild"],
  "agent.chat_started": ["Answering a visitor", ""],
  "agent.chat_completed": ["Reply sent", ""],
  "agent.chat_failed": ["Reply unavailable", ""],
  "agent.suggestion_review_started": ["Reviewing a market suggestion", "town-hall"],
  "agent.suggestion_review_completed": ["Suggestion reviewed", "town-hall"],
  "research.started": ["Checking sources", "news-guild"],
  "research.completed": ["Research complete", "news-guild"],
  "proposal.drafting_started": ["Drafting proposal", "town-hall"],
  "market.proposed": ["Proposal drafted", "town-hall"],
  "proposal.validation_started": ["Proposal under review", "town-hall"],
  "market.approved": ["Proposal approved", "town-hall"],
  "market.rejected": ["Proposal rejected", "town-hall"],
  "market.creation_started": ["Registering market", "town-hall"],
  "market.registered": ["Market registered", "town-hall"],
  "treasury.budget_reserved": ["Budget reserved", "treasury"],
  "market.funding_started": ["Funding pending", "treasury"],
  "market.liquidity_confirmed": ["Funding confirmed", "treasury"],
  "market.funded_published": ["Market funded and published", "treasury"],
  "workflow.published": ["Market published", "treasury"],
  "oracle.vote_confirmed": ["Oracle vote confirmed", "oracle-temple"],
  "oracle.market_settled": ["Market settled", "oracle-temple"],
};

export type VillageMoment = {
  activity: Activity;
  speaker: string;
  label: string;
  hubId: string;
  handoff?: { from: string; to: string; fromName: string };
};

export function villageMoment(activity: Activity): VillageMoment | null {
  const actor = getCitizenConfigById(activity.agentId ?? "");
  const phase = phases[activity.type];
  if (!actor || (!phase && activity.type !== "workflow.blocked")) return null;
  if ((activity.type.startsWith("oracle.") || activity.type === "market.funded_published") && activity.status !== "confirmed") return null;
  const from = activity.handoff && getCitizenConfigById(activity.handoff.from);
  const handoff = from && activity.handoff?.to === actor.id ? { from: from.id, to: actor.id, fromName: from.name } : undefined;
  const label = activity.type === "research.completed" && activity.detail === "RESEARCH_UNSUITABLE"
    ? "Event unsuitable" : phase?.[0] ?? (activity.detail === "FINANCIAL_EXECUTION_DISABLED" ? "Proposal ready" : "Run stopped");
  return { activity, speaker: actor.name, label, hubId: phase?.[1] || actor.homeHubId, handoff };
}

export function momentTarget(moment: VillageMoment): VillageMarketFollow | null {
  const { workflowId, marketId, sourceEventId } = moment.activity;
  return workflowId || marketId || sourceEventId ? {
    title: "Selected workflow", workflowId, marketId: marketId ?? undefined, sourceEventId,
  } : null;
}

export function nextMomentCues(current: readonly VillageMoment[], incoming: VillageMoment) {
  return [incoming, ...current.filter((cue) => cue.hubId !== incoming.hubId &&
    cue.activity.agentId !== incoming.activity.agentId)].slice(0, 2);
}

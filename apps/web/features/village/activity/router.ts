import type { Activity } from "../../activity/activity";
import type { VillageCitizenEventCommand } from "../types/village";

const agentRoutes: Record<string, [string, VillageCitizenEventCommand["kind"]]> = {
  echo: ["news-guild", "research"], sage: ["news-guild", "research"], atlas: ["town-hall", "create"],
  sentinel: ["town-hall", "verify"], keeper: ["agent-embassy", "verify"], mint: ["treasury", "fund"],
  bull: ["crypto-district", "trade"], bear: ["crypto-district", "trade"],
  "oracle-alpha": ["oracle-temple", "vote"], "oracle-beta": ["oracle-temple", "vote"],
  "oracle-gamma": ["oracle-temple", "vote"], vigil: ["oracle-temple", "audit"],
};
const categoryHubs: Record<string, string> = { crypto: "crypto-district", sports: "sports-arena", weather: "observatory", politics: "town-hall" };
export function routeActivity(event: Activity, now: number): VillageCitizenEventCommand | null {
  const actor = event.agentId;
  const route = actor ? agentRoutes[actor] : undefined;
  const age = now - Date.parse(event.createdAt);
  if (!actor || !route || age > 45_000 || age < -10_000 || !/^(event\.|agent\.|research\.|proposal\.|market\.|oracle\.|trade\.|treasury\.|workflow\.|trust\.|vigil\.|commerce\.|AGENT_|REVOCATION_)/.test(event.type)) return null;
  if (event.type.startsWith("agent.chat_")) return null;
  if (event.type === "commerce.payment_finalized" && event.status !== "confirmed") return null;
  const [hub, kind] = event.commerce && event.type !== "commerce.report_consumed" ? ["news-guild", "research"] as const : route;
  const priority = event.status === "confirmed" || event.status === "failed" || event.status === "blocked" ? 3 : event.status === "completed" ? 2 : 1;
  return { id: event.id, sequence: event.sequence, agentId: actor, activityLabel: event.summary, kind, priority,
    targetHubId: kind === "trade" && event.category ? categoryHubs[event.category] ?? hub : hub,
    expiresAtMs: Date.parse(event.createdAt) + (priority === 3 ? 45_000 : 32_000) };
}

export function shouldReplaceCommand(previous: VillageCitizenEventCommand | undefined, next: VillageCitizenEventCommand, now: number) {
  return !previous || previous.id !== next.id && BigInt(next.sequence) > BigInt(previous.sequence) &&
    (previous.expiresAtMs <= now || next.priority >= previous.priority);
}

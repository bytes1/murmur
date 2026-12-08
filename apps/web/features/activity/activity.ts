export type Activity = {
  external?: { wallet: string; submissionId: string };
  id: string; sequence: string; type: string; agentId: string | null; marketId: string | null;
  txSignature: string | null; createdAt: string; category: string | null; evidenceHash: string | null;
  summary: string; detail?: string; outcome?: string;
  workflowId?: string; sourceEventId?: string; model?: string;
  handoff?: { from: string; to: string };
  status: "started" | "pending" | "completed" | "confirmed" | "blocked" | "failed" | "abstained" | "recorded";
  commerce?: { requestId: string; transactionHash: string | null; amountAtomic: string | null; asset: string | null;
    decimals: number | null; buyer: string | null; provider: string | null };
};

const receipts = new Set(["market.funded_published", "market.trade_confirmed", "trade.indexed", "oracle.vote_confirmed",
  "oracle.challenge_bond_deposited", "oracle.challenge_reviewed", "oracle.market_settled", "oracle.challenge_bond_refunded",
  "oracle.challenge_bond_forfeited", "oracle.challenge_bond_withdrawn", "oracle.redemption_confirmed", "agent.trade_confirmed"]);
const text = (value: unknown, pattern: RegExp) => typeof value === "string" && pattern.test(value) ? value : null;
const id = /^[a-zA-Z0-9_-]{1,100}$/;
export function normalizeActivity(raw: unknown, stage: string): Activity | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  const sequence = text(e.sequence, /^(0|[1-9][0-9]{0,18})$/);
  const eventId = text(e.eventId, /^[a-zA-Z0-9_.:-]{1,220}$/);
  const type = text(e.type, /^[a-zA-Z0-9_.:-]{1,80}$/);
  const createdAt = text(e.createdAtUtc, /^\d{4}-\d\d-\d\dT[^\s]{1,30}$/);
  if (e.stage !== stage || !sequence || !eventId || !type || !createdAt || !Number.isFinite(Date.parse(createdAt))) return null;
  const p = (e.payload && typeof e.payload === "object" ? e.payload : {}) as Record<string, unknown>;
  const workflowId = text(p.workflowId, id);
  const model = text(p.model, /^[\w./:-]{1,120}$/);
  const handoffFrom = text(p.handoffFromAgentId, id);
  const handoffTo = text(p.handoffToAgentId, id);
  const sourceEventId = text(p.sourceEventId, /^(source:[a-f0-9]{64}|[a-zA-Z0-9_-]{1,100})$/);
  const externalWallet = type.startsWith("external.") ? text(p.externalWallet, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/) : null;
  const submissionId = text(p.submissionId, /^[A-Za-z0-9_-]{1,88}$/);
  const txSignature = text(e.txSignature, /^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
  const commerceRequest = type.startsWith("commerce.") ? text(p.serviceRequestId, /^[0-9a-f]{64}$/) : null;
  const concordiumTx = commerceRequest ? text(p.concordiumTxHash, /^[0-9a-f]{64}$/) : null;
  const state = `${type} ${text(p.status, /^[A-Z_a-z]{1,50}$/) ?? ""}`.toLowerCase();
  const status = /failed|mismatch|rejected/.test(state) ? "failed" : /blocked|unavailable|revoked/.test(state) ? "blocked"
    : /abstain|\bhold\b|_hold/.test(state) ? "abstained" :
      (txSignature && receipts.has(type) || concordiumTx && type === "commerce.payment_finalized") ? "confirmed"
      : /completed|approved|validated|discovered|verified|delivered|consumed/.test(state) ? "completed" : /started|analyzing|requested|researching/.test(state) ? "started"
        : /pending|submitted|processing|confirm|verifying|reconciliation/.test(state) ? "pending" : "recorded";
  const label = type.replace(/^(agent|oracle|workflow|market|source|commerce|external)\./, "").replace(/[_.:-]+/g, " ").toLowerCase();
  const detailText = [p.publicSummary, p.summary, p.reason]
    .find((v): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= 240 && !/https?:\/\/|[\r\n]/i.test(v))?.trim() ?? null;
  const outcomeText = text(p.outcome, /^(YES|NO|UNKNOWN|APPROVE|REJECT)$/) ?? text(p.finalOutcome, /^(YES|NO)$/);
  return { id: eventId, sequence, type, createdAt, agentId: text(e.agentId, id), marketId: text(e.marketId, id), txSignature,
    category: text(p.category, /^(crypto|sports|weather|politics)$/), evidenceHash: text(p.evidenceHash, /^[a-f0-9]{64}$/),
    status, summary: label.charAt(0).toUpperCase() + label.slice(1),
    ...(workflowId ? { workflowId } : {}),
    ...(model ? { model } : {}),
    ...(workflowId && handoffFrom && handoffTo && handoffTo === e.agentId && handoffFrom !== handoffTo
      ? { handoff: { from: handoffFrom, to: handoffTo } } : {}),
    ...(sourceEventId ? { sourceEventId } : {}),
    ...(detailText ? { detail: detailText } : {}),
    ...(outcomeText ? { outcome: outcomeText } : {}),
    ...(externalWallet && submissionId ? { external: { wallet: externalWallet, submissionId } } : {}),
    ...(commerceRequest ? { commerce: { requestId: commerceRequest, transactionHash: concordiumTx,
      amountAtomic: text(p.amountAtomic, /^\d{1,24}$/), asset: text(p.asset, /^(CCD|USDR)$/),
      decimals: typeof p.decimals === "number" && Number.isInteger(p.decimals) && p.decimals >= 0 && p.decimals <= 18 ? p.decimals : null,
      buyer: text(p.buyerAgentId, id), provider: text(p.serviceProviderId, id) } } : {}) };
}

export function mergeActivity(current: readonly Activity[], incoming: readonly Activity[], limit = 100) {
  const byId = new Map(current.map((event) => [event.id, event]));
  const newEvents = [...incoming].sort((a, b) => BigInt(a.sequence) < BigInt(b.sequence) ? -1 : BigInt(a.sequence) > BigInt(b.sequence) ? 1 : 0)
    .filter((event) => {
      if (byId.has(event.id)) return false;
      byId.set(event.id, event);
      return true;
    });
  return { newEvents, events: [...byId.values()].sort((a, b) => BigInt(a.sequence) < BigInt(b.sequence) ? 1 : BigInt(a.sequence) > BigInt(b.sequence) ? -1 : 0).slice(0, limit) };
}

export function createFrameReader(onFrame: (frame: { id: string; data: string; heartbeat: boolean; caughtUp: boolean }) => void) {
  let buffer = "";
  return (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 262_144) throw new Error("SSE frame limit exceeded.");
    for (let boundary = buffer.search(/\r?\n\r?\n/); boundary >= 0; boundary = buffer.search(/\r?\n\r?\n/)) {
      const separator = /^\r?\n\r?\n/.exec(buffer.slice(boundary))![0];
      const lines = buffer.slice(0, boundary).split(/\r?\n/);
      buffer = buffer.slice(boundary + separator.length);
      const id = lines.find((line) => line.startsWith("id:"))?.slice(3).trim() ?? "";
      const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).replace(/^ /, "")).join("\n");
      const caughtUp = lines.includes(": caught_up");
      onFrame({ id, data, caughtUp, heartbeat: caughtUp || lines.some((line) => /^: (connected|heartbeat)\b/.test(line)) });
    }
  };
}

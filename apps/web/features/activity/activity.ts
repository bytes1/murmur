export type Activity = {
  id: string; sequence: string; type: string; agentId: string | null; marketId: string | null;
  txSignature: string | null; createdAt: string; category: string | null; evidenceHash: string | null;
  summary: string; status: "started" | "pending" | "completed" | "confirmed" | "blocked" | "failed" | "abstained" | "recorded";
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
  const txSignature = text(e.txSignature, /^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
  const state = `${type} ${text(p.status, /^[A-Z_a-z]{1,50}$/) ?? ""}`.toLowerCase();
  const status = /failed|mismatch|rejected/.test(state) ? "failed" : /blocked|unavailable|revoked/.test(state) ? "blocked"
    : /abstain|\bhold\b|_hold/.test(state) ? "abstained" : txSignature && receipts.has(type) ? "confirmed"
      : /completed|approved|validated|discovered|verified/.test(state) ? "completed" : /started|analyzing|requested|researching/.test(state) ? "started"
        : /pending|submitted|processing|confirm/.test(state) ? "pending" : "recorded";
  const label = type.replace(/^(agent|oracle|workflow|market|source)\./, "").replace(/[_.:-]+/g, " ").toLowerCase();
  return { id: eventId, sequence, type, createdAt, agentId: text(e.agentId, id), marketId: text(e.marketId, id), txSignature,
    category: text(p.category, /^(crypto|sports|weather|politics)$/), evidenceHash: text(p.evidenceHash, /^[a-f0-9]{64}$/),
    status, summary: label.charAt(0).toUpperCase() + label.slice(1) };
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

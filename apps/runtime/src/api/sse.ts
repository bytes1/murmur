import type { PrismaClient, PublicActivityEventDTO } from "@murmur/database";
import { readPublicActivityEventsAfter } from "@murmur/database";

export function parseEventCursor(
  lastEventIdHeader: string | undefined,
  cursorQuery: string | undefined,
): bigint {
  const raw = (lastEventIdHeader?.trim() || cursorQuery?.trim() || "0").trim();
  if (!/^(0|[1-9][0-9]*)$/.test(raw)) {
    throw new Error(`Invalid event cursor "${raw}". Expected unsigned integer sequence.`);
  }
  return BigInt(raw);
}

export function formatSseFrame(event: PublicActivityEventDTO): string {
  const safeEventName = event.type.replace(/[^a-zA-Z0-9_.:-]/g, "_");
  const payload = JSON.stringify({
    sequence: event.sequence,
    eventId: event.eventId,
    type: event.type,
    agentId: event.agentId,
    marketId: event.marketId,
    txSignature: event.txSignature,
    stage: event.stage,
    payload: event.payload,
    createdAtUtc: event.createdAtUtc,
  });
  return `id: ${event.sequence}\nevent: ${safeEventName}\ndata: ${payload}\n\n`;
}

export function createPublicActivitySseStream(params: {
  prisma: PrismaClient;
  initialCursor: bigint;
  signal: AbortSignal;
  pollIntervalMs?: number;
  heartbeatIntervalMs?: number;
  maxBatchSize?: number;
}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const pollIntervalMs = params.pollIntervalMs ?? 1_500;
  const heartbeatIntervalMs = params.heartbeatIntervalMs ?? 15_000;
  const maxBatchSize = Math.min(100, Math.max(1, params.maxBatchSize ?? 50));

  let cursor = params.initialCursor;
  let closed = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let polling = false;

  const cleanup = () => {
    closed = true;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const enqueueText = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          cleanup();
        }
      };

      const flushNewEvents = async () => {
        if (closed || polling) return;
        polling = true;
        try {
          // Replay in bounded chunks until caught up with durable Neon outbox
          for (let page = 0; page < 5 && !closed; page++) {
            const events = await readPublicActivityEventsAfter(
              params.prisma,
              cursor,
              maxBatchSize,
            );
            if (events.length === 0) break;
            for (const ev of events) {
              enqueueText(formatSseFrame(ev));
              const seq = BigInt(ev.sequence);
              if (seq > cursor) {
                cursor = seq;
              }
            }
            if (events.length < maxBatchSize) break;
          }
        } catch (err) {
          enqueueText(
            `: transient_poll_error ${
              err instanceof Error ? err.message.replace(/\r?\n/g, " ") : "unknown"
            }\n\n`,
          );
        } finally {
          polling = false;
        }
      };

      params.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      });

      enqueueText(`retry: 3000\n: connected cursor=${cursor.toString(10)}\n\n`);
      await flushNewEvents();

      if (!closed) {
        pollTimer = setInterval(() => {
          void flushNewEvents();
        }, pollIntervalMs);

        heartbeatTimer = setInterval(() => {
          enqueueText(`: heartbeat ${new Date().toISOString()}\n\n`);
        }, heartbeatIntervalMs);
      }
    },
    cancel() {
      cleanup();
    },
  });
}

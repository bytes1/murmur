import type { PrismaClient, PublicActivityEventDTO } from "@murmur/database";
import { readPublicActivityEventsAfter, readRecentPublicActivityEvents } from "@murmur/database";

export function parseEventCursor(
  lastEventIdHeader: string | undefined,
  cursorQuery: string | undefined,
): bigint {
  const raw = (lastEventIdHeader?.trim() || cursorQuery?.trim() || "0").trim();
  if (!/^(0|[1-9][0-9]{0,18})$/.test(raw) || BigInt(raw) > 9_223_372_036_854_775_807n) {
    throw new Error("Invalid event cursor. Expected unsigned integer sequence.");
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
  stage?: "qa" | "public";
  onClose?: () => void;
}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const pollIntervalMs = params.pollIntervalMs ?? 1_500;
  const heartbeatIntervalMs = params.heartbeatIntervalMs ?? 15_000;
  const maxBatchSize = Math.min(100, Math.max(1, params.maxBatchSize ?? 50));

  let cursor = params.initialCursor;
  let closed = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let serverlessCloseTimer: ReturnType<typeof setTimeout> | null = null;
  let polling = false;
  let caughtUp = false;
  let lastOverlapAt = Date.now();
  const emitted = new Set<string>();
  let onAbort: (() => void) | undefined;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (onAbort) params.signal.removeEventListener("abort", onAbort);
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (serverlessCloseTimer) {
      clearTimeout(serverlessCloseTimer);
      serverlessCloseTimer = null;
    }
    params.onClose?.();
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
      const sendEvent = (event: PublicActivityEventDTO) => {
        if (emitted.has(event.eventId)) return;
        emitted.add(event.eventId);
        if (emitted.size > 500) emitted.delete(emitted.values().next().value!);
        enqueueText(formatSseFrame(event));
      };

      const flushNewEvents = async () => {
        if (closed || polling || (controller.desiredSize ?? 0) < 0) return;
        polling = true;
        try {
          // Replay in bounded chunks until caught up with durable Neon outbox
          for (let page = 0; page < 5 && !closed; page++) {
            const events = await readPublicActivityEventsAfter(
              params.prisma,
              cursor,
              maxBatchSize,
              params.stage,
            );
            if (events.length === 0) {
              if (!caughtUp) { caughtUp = true; enqueueText(": caught_up\n\n"); }
              break;
            }
            for (const ev of events) {
              sendEvent(ev);
              const seq = BigInt(ev.sequence);
              if (seq > cursor) {
                cursor = seq;
              }
            }
            if (events.length < maxBatchSize) {
              if (!caughtUp) { caughtUp = true; enqueueText(": caught_up\n\n"); }
              break;
            }
          }
          // Sequence allocation can precede commit. Re-read a short overlap to recover late commits.
          if (caughtUp && !closed && Date.now() - lastOverlapAt >= 20_000) {
            lastOverlapAt = Date.now();
            const recent = await readRecentPublicActivityEvents(params.prisma, maxBatchSize, params.stage);
            for (const event of recent.reverse()) if (BigInt(event.sequence) <= cursor) sendEvent(event);
          }
        } catch {
          cleanup();
          try { controller.close(); } catch { /* consumer already cancelled */ }
        } finally {
          polling = false;
        }
      };

      onAbort = () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      if (params.signal.aborted) { onAbort(); return; }
      params.signal.addEventListener("abort", onAbort, { once: true });

      enqueueText(`retry: 3000\n: connected cursor=${cursor.toString(10)}\n\n`);
      await flushNewEvents();

      if (!closed) {
        pollTimer = setInterval(() => {
          void flushNewEvents();
        }, pollIntervalMs);

        heartbeatTimer = setInterval(() => {
          if ((controller.desiredSize ?? 0) >= 0) enqueueText(`: heartbeat ${new Date().toISOString()}\n\n`);
        }, heartbeatIntervalMs);

        // On Vercel serverless functions, close cleanly before function timeout so the browser reconnects smoothly.
        if (process.env.VERCEL === "1") {
          serverlessCloseTimer = setTimeout(() => {
            cleanup();
            try { controller.close(); } catch { /* already closed */ }
          }, 15_000);
        }
      }
    },
    cancel() {
      cleanup();
    },
  });
}

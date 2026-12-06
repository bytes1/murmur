"use client";

import { useSyncExternalStore } from "react";
import { getPublicEnv } from "@/lib/env";
import { createFrameReader, mergeActivity, normalizeActivity, type Activity } from "./activity";

type Health = "loading" | "connected" | "recovering" | "offline";
const initial = { status: "loading" as Health, events: [] as readonly Activity[], cursor: "0", revision: 0 };
let state = initial;
let seeded = false;
let controller: AbortController | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
const subs = new Set<() => void>();
const listeners = new Set<(events: readonly Activity[], live: boolean) => void>();
const base = () => getPublicEnv().runtimeUrl.replace(/\/+$/, "");
const stage = () => getPublicEnv().appStage;
const set = (next: typeof state) => { state = next; subs.forEach((callback) => callback()); };
const health = (status: Health) => { if (state.status !== status) set({ ...state, status }); };
const later = (cursor: string, prior: string) => /^(0|[1-9][0-9]{0,18})$/.test(cursor) && BigInt(cursor) > BigInt(prior);

function ingest(raw: unknown[], watermark: string, live: boolean) {
  const incoming = raw.flatMap((item) => {
    const event = normalizeActivity(item, stage());
    return event ? [event] : [];
  });
  const { newEvents, events } = mergeActivity(state.events, incoming);
  const cursor = later(watermark, state.cursor) ? watermark : state.cursor;
  if (newEvents.length || cursor !== state.cursor) set({ ...state, events, cursor, revision: state.revision + Number(newEvents.length > 0) });
  if (newEvents.length) listeners.forEach((callback) => callback(newEvents, live));
}

const active = () => subs.size > 0 && !document.hidden && navigator.onLine;
async function poll(signal: AbortSignal, catchup: boolean) {
  const after = catchup ? `&after=${state.cursor}` : "";
  const response = await fetch(`${base()}/api/activity?limit=80${after}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]), cache: "no-store" });
  if (!response.ok) throw new Error("Activity history is unavailable.");
  const data = await response.json() as { events?: unknown[]; watermark?: string; stage?: string };
  if (data.stage && data.stage !== stage()) throw new Error("Activity stage mismatch.");
  if (!Array.isArray(data.events) || signal.aborted) throw new Error("Activity response unavailable.");
  const tail = catchup ? data.events.at(-1) as { sequence?: string } | undefined : undefined;
  ingest(data.events, catchup ? tail?.sequence ?? state.cursor : data.watermark ?? state.cursor, false);
  seeded = true;
}

async function connect() {
  if (!active() || controller) return;
  const connection = new AbortController();
  controller = connection;
  const { signal } = connection;
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  const resetHeartbeat = () => {
    clearTimeout(heartbeat);
    heartbeat = setTimeout(() => connection.abort(new Error("Activity heartbeat timed out.")), 36_000);
  };
  try {
    if (!seeded || failures > 0) await poll(signal, seeded);
    resetHeartbeat();
    const response = await fetch(`${base()}/api/events?cursor=${state.cursor}`, { signal, headers: { Accept: "text/event-stream" }, cache: "no-store" });
    if (!response.ok || !response.body || !response.headers.get("Content-Type")?.includes("text/event-stream")) throw new Error("Activity stream unavailable.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let replayComplete = false;
    const parse = createFrameReader(({ id, data, heartbeat, caughtUp }) => {
      if (signal.aborted) return;
      if (caughtUp) replayComplete = true;
      if (heartbeat) { resetHeartbeat(); health("connected"); failures = 0; }
      if (!data) return;
      let raw: unknown;
      try { raw = JSON.parse(data); } catch { return; }
      const event = normalizeActivity(raw, stage());
      if (!event || event.sequence !== id) return;
      resetHeartbeat();
      health("connected");
      failures = 0;
      ingest([raw], id, replayComplete && later(id, state.cursor));
    });
    try {
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        parse(decoder.decode(value, { stream: true }));
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  } catch { /* Keep confirmed history during a network interruption. */ }
  finally {
    clearTimeout(heartbeat);
    if (controller === connection) {
      controller = undefined;
      if (active()) {
        health(seeded ? "recovering" : "offline");
        retry = setTimeout(() => { retry = undefined; void connect(); }, Math.min(30_000, 1200 * 2 ** Math.min(failures++, 5)));
      }
    }
  }
}

function suspend() { controller?.abort(); controller = undefined; clearTimeout(retry); retry = undefined; }
function visibility() {
  suspend();
  if (active()) { if (seeded) health("recovering"); void connect(); }
  else health(navigator.onLine && seeded ? "recovering" : "offline");
}
function subscribe(callback: () => void) {
  subs.add(callback);
  if (subs.size === 1) {
    window.addEventListener("online", visibility);
    window.addEventListener("offline", visibility);
    document.addEventListener("visibilitychange", visibility);
    visibility();
  }
  return () => {
    subs.delete(callback);
    if (subs.size) return;
    suspend();
    window.removeEventListener("online", visibility);
    window.removeEventListener("offline", visibility);
    document.removeEventListener("visibilitychange", visibility);
  };
}
export function listenToActivity(listener: (events: readonly Activity[], live: boolean) => void) {
  listeners.add(listener);
  const unsubscribe = subscribe(() => undefined);
  return () => { listeners.delete(listener); unsubscribe(); };
}
export function useActivityStream() { return useSyncExternalStore(subscribe, () => state, () => initial); }

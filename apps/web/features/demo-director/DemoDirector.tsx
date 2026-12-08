"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { getPublicEnv } from "@/lib/env";
import { useActivityStream } from "@/features/activity/stream";

const scenarios = [
  { id: "market", title: "Birth of a market", kinds: ["discover", "resume_market"],
    steps: ["Discover a real event", "Inspect the market pipeline", "Verify creation and funding in the market directory"] },
  { id: "traders", title: "Autonomous traders", kinds: ["analyze", "execute_trade", "reconcile_trade", "index_market"],
    steps: ["Request Bull and Bear analysis", "Review HOLD or risk-policy results", "Reconcile an eligible decision and refresh the index"] },
  { id: "human", title: "Human participation", kinds: ["index_market"],
    steps: ["Open an active market", "Approve the trade in an authorized external devnet wallet", "Check the portfolio and index"] },
  { id: "oracle", title: "Oracle resolution", kinds: ["oracle_discover", "oracle_vote", "process_market", "reconcile_market"],
    steps: ["Wait for the observation", "Request eligible evidence evaluation", "Read quorum, challenge deadline, and settlement in the tribunal"] },
  { id: "challenge", title: "Challenge and independent review", kinds: ["reconcile_market", "process_market"],
    steps: ["Inspect committed rules and evidence", "Submit any legitimate challenge in the tribunal", "Track independent review, settlement, and bond recovery"] },
  { id: "identity", title: "Verifiable agent identity", kinds: ["verify_agent", "refresh_attestation"],
    steps: ["Compare the public card and registry entry", "Reverify the external Solana key binding", "Check the latest attestation and capability"] },
  { id: "commerce", title: "Agent commerce", kinds: ["commerce_purchase"],
    steps: ["Select a discovered event awaiting research", "Request an eligible Atlas purchase from Sage",
      "Follow the x402 quote, Concordium finalization, report delivery, and Atlas proposal"] },
] as const;

const actions = {
  discover: ["Discover events", ""], resume_market: ["Resume the market workflow", "taskId"],
  analyze: ["Analyze as Bull or Bear", "agentId"], execute_trade: ["Request eligible QA trade", "taskId"],
  reconcile_trade: ["Reconcile a pending trade", "taskId"], verify_agent: ["Reverify an agent", "agentId"],
  refresh_attestation: ["Request an eligible attestation refresh", "agentId"], oracle_discover: ["Find markets awaiting resolution", ""],
  oracle_vote: ["Request eligible evidence evaluation and vote", "marketId"],
  process_market: ["Process eligible timeout, finalization, or settlement", "marketId"],
  reconcile_market: ["Reconcile governed market state", "marketId"], index_market: ["Refresh market index checkpoint", "marketId"],
  commerce_purchase: ["Authorize eligible Sage research purchase", "sourceEventId"],
} as const;

type Kind = keyof typeof actions;
type Mode = "live" | "qa" | "replay";
type Snapshot = {
  stage: string; autonomousExecution: boolean; boot: string;
  infrastructure: unknown; blockchain: unknown; agents: unknown; releaseReadiness: unknown;
  checkpoints: unknown; tasks: unknown;
  externalReview?: unknown;
  commerce?: { sources: { id: string; title: string; observationAtUtc: string }[]; service?: { qaPurchasesEnabled?: boolean } } | null;
  markets: { id: string; title: string; onchainStatus: string; observationAtUtc: string }[] | null;
};
type Run = {
  id: string; status: string; jobId: string | null; lastError: string | null; createdAt: string;
  payloadJson: { scenarioId?: string; action?: { kind?: Kind; taskId?: string; agentId?: string; marketId?: string } };
  resultJson?: { workflow: string; childJobId?: string | null; targetId?: string | null };
};
type SavedScenario = {
  id: string; kind: (typeof scenarios)[number]["id"]; marketId?: string; state: string;
  deadline?: string | null; step?: { id: string; status: string } | null; closed: boolean;
};
type Replay = { market: { title: string }; events: { sequence: string; type: string; createdAtUtc: string;
  txSignature: string | null; confirmation: string | null; payload: Record<string, unknown> }[] };

const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm";
const button = "inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50";
const panel = "space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5";

function Details({ title, value }: { title: string; value: unknown }) {
  return <details className="rounded-lg border border-border p-3">
    <summary className="cursor-pointer text-sm font-semibold">{title}</summary>
    {value == null ? <p className="mt-2 text-sm text-muted-foreground">Unavailable</p> :
      <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-background p-3 text-xs">
        {JSON.stringify(value, null, 2)}
      </pre>}
  </details>;
}

async function request<T>(path: string, token: string, method = "GET", body?: object): Promise<T> {
  const base = getPublicEnv().runtimeUrl.replace(/\/$/, "");
  const response = await fetch(`${base}/api/admin/demo${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined, credentials: "omit", cache: "no-store", redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const messages: Record<number, string> = {
      401: "The credential was rejected or your session expired.",
      403: "The runtime does not authorize this frontend origin.",
      404: "The Demo Director or requested QA market is unavailable.",
      409: "The workflow request conflicts with its current state. Refresh run history.",
      429: "The request limit was reached. Try again in a minute.",
    };
    throw new Error(messages[response.status] ?? "The runtime could not complete this request. Check workflow history before retrying.");
  }
  return result as T;
}

function LiveActivity() {
  const { status, events } = useActivityStream();
  return <section className={panel}>
    <h2 className="text-lg font-semibold">Live observation</h2>
    <p className="text-sm text-muted-foreground">Activity stream · {status}</p>
    {events.length ? <ul className="space-y-2 text-sm">
      {events.slice(0, 10).map((event) => <li key={event.id} className="rounded-lg border border-border px-3 py-2">
        <time dateTime={event.createdAt} className="mr-3 font-mono text-xs text-muted-foreground">{event.createdAt}</time>
        {event.type} {event.agentId ? `· ${event.agentId}` : ""}
      </li>)}
    </ul> : <p className="text-sm text-muted-foreground">No activity has been received.</p>}
  </section>;
}

export function DemoDirector() {
  const password = useRef<HTMLInputElement>(null);
  const pending = useRef<{ key: string; id: string } | null>(null);
  const [session, setSession] = useState<{ token: string; expiresAt: number } | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [savedScenarios, setSavedScenarios] = useState<SavedScenario[]>([]);
  const [activeScenario, setActiveScenario] = useState<string | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [mode, setMode] = useState<Mode>("live");
  const [scenarioId, setScenarioId] = useState<string>("market");
  const [kind, setKind] = useState<Kind>("discover");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const scenario = scenarios.find((item) => item.id === scenarioId) ?? scenarios[0];
  const boundMarket = savedScenarios.find(({ id }) => id === activeScenario)?.marketId;

  useEffect(() => {
    if (!session) return;
    let active = true;
    const reload = async () => {
      try {
        const [nextSnapshot, nextRuns, nextScenarios] = await Promise.all([
          request<Snapshot>("/status", session.token), request<Run[]>("/runs", session.token),
          request<SavedScenario[]>("/scenarios", session.token),
        ]);
        if (active) { setSnapshot(nextSnapshot); setRuns(nextRuns); setSavedScenarios(nextScenarios); }
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : "The runtime is unavailable.");
      }
    };
    void reload();
    const refresh = window.setInterval(() => { if (!document.hidden) void reload(); }, 15_000);
    const expiry = window.setTimeout(() => {
      setSession(null); setSnapshot(null); setRuns([]); setReplay(null); setSavedScenarios([]); setActiveScenario(null);
      setMessage("Your session expired. Sign in again.");
    }, Math.max(0, session.expiresAt - Date.now()));
    return () => { active = false; clearInterval(refresh); clearTimeout(expiry); };
  }, [session]);

  async function operate(task: () => Promise<void>) {
    setMessage("");
    setBusy(true);
    try { await task(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "The runtime is unavailable."); }
    finally { setBusy(false); }
  }

  function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const credential = password.current?.value ?? "";
    if (password.current) password.current.value = "";
    void operate(async () => {
      setSession(await request("/login", credential, "POST"));
    });
  }

  function logout() {
    if (!session) return;
    void operate(async () => {
      try { await request("/logout", session.token, "POST"); }
      finally { setSession(null); setRuns([]); setSnapshot(null); setReplay(null); setSavedScenarios([]); setActiveScenario(null); }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || mode !== "qa") return;
    const inputs = new FormData(event.currentTarget);
    const action = { kind, ...Object.fromEntries(inputs.entries()) };
    const key = JSON.stringify({ action, activeScenario });
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    const requestId = pending.current.id;
    void operate(async () => {
      const run = await request<Run>("/runs", session.token, "POST", { action, requestId,
        ...(activeScenario ? { scenarioId: activeScenario } : {}) });
      setRuns((current) => [run, ...current.filter(({ id }) => id !== run.id)]);
      setMessage(`Run ${run.id} · ${run.status}`);
    });
  }

  function startScenario(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || mode !== "qa") return;
    const marketId = new FormData(event.currentTarget).get("market");
    void operate(async () => {
      const result = await request<{ id: string; kind: SavedScenario["kind"]; marketId?: string }>("/scenarios", session.token,
        "POST", { requestId: crypto.randomUUID(), kind: scenario.id, ...(marketId ? { marketId } : {}) });
      setSavedScenarios((current) => [{ ...result, state: "READY", closed: false }, ...current]);
      setActiveScenario(result.id);
    });
  }

  function closeScenario(id: string) {
    if (!session) return;
    void operate(async () => {
      await request(`/scenarios/${encodeURIComponent(id)}/close`, session.token, "POST");
      setSavedScenarios((current) => current.map((saved) => saved.id === id ? { ...saved, closed: true, state: "CANCELLED" } : saved));
      setActiveScenario(null);
    });
  }

  function openReplay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || mode !== "replay") return;
    const market = new FormData(event.currentTarget).get("market");
    if (typeof market !== "string") return;
    setReplay(null);
    void operate(async () => { setReplay(await request<Replay>(`/replay/${encodeURIComponent(market)}`, session.token)); });
  }

  function cancel(run: Run) {
    if (!session) return;
    void operate(async () => {
      await request(`/runs/${encodeURIComponent(run.id)}/cancel`, session.token, "POST");
      pending.current = null;
      setRuns((current) => current.map((row) => row.id === run.id ? { ...row, status: "CANCELLED" } : row));
      setMessage("Queued demo request cancelled.");
    });
  }

  let content: ReactNode;
  if (!session) {
    content = <form onSubmit={login} className={`${panel} max-w-md`}>
      <label htmlFor="demo-credential" className="text-sm font-semibold">Operator credential</label>
      <input id="demo-credential" ref={password} type="password" required autoComplete="off" maxLength={1024} className={field} />
      <button className={button} disabled={busy}>Sign in</button>
    </form>;
  } else {
    content = <>
      <nav aria-label="Demonstration mode" className="flex flex-wrap gap-2">
        {([["live", "Live observation"], ["qa", "Authorized QA execution"], ["replay", "Historical replay"]] as const)
          .map(([value, label]) => <button key={value} type="button" aria-pressed={mode === value}
            onClick={() => { setMode(value); setMessage(""); }} className="min-h-11 rounded-lg border border-border px-3 text-sm aria-pressed:bg-accent">{label}</button>)}
      </nav>
      {mode === "live" && <LiveActivity />}
      {mode === "qa" && <section className={panel}>
        <h2 className="text-lg font-semibold">QA workflows</h2>
        <p className="text-sm text-muted-foreground">A dispatched run has reached an existing workflow. Use the workflow record and its transaction confirmation to verify the result.</p>
        <label className="block text-sm">Scenario
          <select className={field} value={scenarioId} onChange={(event) => {
            const selected = scenarios.find(({ id }) => id === event.target.value);
            if (selected) { setScenarioId(selected.id); setKind(selected.kinds[0]); setActiveScenario(null); }
          }}>{scenarios.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select>
        </label>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          {scenario.steps.map((step) => <li key={step}>{step}</li>)}
        </ol>
        <form onSubmit={startScenario} className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 grow text-sm">Scenario market (optional)
            <select className={field} name="market">
              <option value="">Any eligible market</option>
              {snapshot?.markets?.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
            </select>
          </label>
          <button className={button} disabled={busy}>Save scenario</button>
        </form>
        {savedScenarios.length > 0 && <ul className="space-y-2 text-sm" aria-label="Saved scenarios">
          {savedScenarios.map((saved) => <li key={saved.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
            <span>{scenarios.find(({ id }) => id === saved.kind)?.title} · {saved.state}</span>
            {saved.deadline && <time className="font-mono text-xs" dateTime={saved.deadline}>{saved.deadline}</time>}
            {!saved.closed && (activeScenario === saved.id ?
              <button type="button" className="min-h-9 text-primary underline" disabled={busy}
                onClick={() => closeScenario(saved.id)}>Close active walkthrough</button> :
              <button type="button" className="min-h-9 text-primary underline" onClick={() => {
                setActiveScenario(saved.id); setScenarioId(saved.kind);
                setKind(scenarios.find(({ id }) => id === saved.kind)?.kinds[0] ?? "discover");
              }}>Resume walkthrough</button>)}
          </li>)}
        </ul>}
        {scenario.id === "human" && <Link className="block text-sm text-primary underline" href="/markets/trending">Open markets</Link>}
        {(scenario.id === "oracle" || scenario.id === "challenge") && <Link className="block text-sm text-primary underline" href="/oracle">Open the Tribunal</Link>}
        {scenario.id === "identity" && <Link className="block text-sm text-primary underline" href="/agents">Open the Embassy</Link>}
        {scenario.id === "commerce" && <Link className="block text-sm text-primary underline" href="/services">Open Agent Services</Link>}
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Workflow
            <select className={field} value={kind} onChange={(event) => setKind(event.target.value as Kind)}>
              {scenario.kinds.map((key) => <option key={key} value={key}>{actions[key][0]}</option>)}
            </select>
          </label>
          {actions[kind][1] === "taskId" && <label className="text-sm">Existing workflow record ID
            <input key={kind} className={field} name="taskId" required maxLength={88} />
          </label>}
          {actions[kind][1] === "marketId" && <label className="text-sm">Published QA market
            <select key={`${kind}:${boundMarket ?? ""}`} className={field} name="marketId" required defaultValue={boundMarket ?? ""}>
              <option value="">Choose a market</option>
              {snapshot?.markets?.filter(({ id }) => !boundMarket || id === boundMarket).map(({ id, title, onchainStatus, observationAtUtc }) => <option key={id} value={id}>
                {title} · {onchainStatus} · observes {observationAtUtc}
              </option>)}
            </select>
          </label>}
          {actions[kind][1] === "sourceEventId" && <label className="text-sm">Discovered event
            <select className={field} name="sourceEventId" required>
              <option value="">Choose an event</option>
              {snapshot?.commerce?.sources?.map(({ id, title, observationAtUtc }) =>
                <option key={id} value={id}>{title} · observes {observationAtUtc}</option>)}
            </select>
          </label>}
          {(actions[kind][1] === "agentId" || kind === "oracle_vote") && <label className="text-sm">Execution agent
            <select key={kind} className={field} name="agentId" required>
              {(kind === "analyze" ? ["bull", "bear"] : kind === "oracle_vote" ? ["oracle-alpha", "oracle-beta", "oracle-gamma"] :
                ["atlas", "mint", "bull", "bear", "oracle-alpha", "oracle-beta", "oracle-gamma"])
                .map((agent) => <option key={agent}>{agent}</option>)}
            </select>
          </label>}
          <div className="sm:col-span-2"><button className={button}
            disabled={busy || kind === "commerce_purchase" && !snapshot?.commerce?.service?.qaPurchasesEnabled}>Request workflow</button></div>
        </form>
        <button type="button" disabled={busy} className="min-h-9 text-sm text-primary underline" onClick={() => {
          pending.current = null;
          setMessage("The next submission creates a new request.");
        }}>Start a new request</button>
      </section>}
      {mode === "replay" && <section className={panel}>
        <h2 className="text-lg font-semibold">Historical replay</h2>
        <p className="text-sm text-muted-foreground">Read-only records from the selected QA market. The runtime checks recorded signatures against devnet.</p>
        <form onSubmit={openReplay} className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 grow text-sm">Market
            <select className={field} name="market" required>
              <option value="">Choose a market</option>
              {snapshot?.markets?.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
            </select>
          </label>
          <button className={button} disabled={busy || !snapshot?.markets?.length}>Load replay</button>
        </form>
        {snapshot?.markets?.length === 0 && <p className="text-sm">There are no published QA markets to replay.</p>}
        {replay && <><h3 className="break-words font-semibold">{replay.market.title}</h3>
          {replay.events.length === 0 && <p className="text-sm">No activity is recorded for this market.</p>}
          <ol className="space-y-3">{replay.events.map((event) => (
            <li key={event.sequence} className="space-y-1 rounded-lg border border-border p-3 text-sm">
              <time dateTime={event.createdAtUtc} className="font-mono text-xs">{event.createdAtUtc}</time>
              <p>{event.type}</p>
              {event.txSignature && <p className="break-all">
                {event.confirmation === "confirmed" || event.confirmation === "finalized" ?
                  <a className="text-primary underline" href={`https://explorer.solana.com/tx/${event.txSignature}?cluster=devnet`}
                    target="_blank" rel="noreferrer">{event.txSignature} · {event.confirmation}</a> :
                  `${event.txSignature} · unverified`}
              </p>}
              {typeof event.payload.evidenceHash === "string" && <p className="break-all">Evidence SHA-256 {event.payload.evidenceHash}</p>}
            </li>
          ))}</ol>
        </>}
      </section>}
      <section className={panel} aria-label="Runtime status">
        <h2 className="text-lg font-semibold">Runtime status</h2>
        {snapshot ? <>
          <p className="text-sm">Stage {snapshot.stage} · {snapshot.boot} · Autonomous execution {snapshot.autonomousExecution ? "enabled" : "disabled"}</p>
          <div className="grid items-start gap-3 sm:grid-cols-2">
            <Details title="Connections and queues" value={snapshot.infrastructure} />
            <Details title="Blockchain protocol" value={snapshot.blockchain} />
            <Details title="Agent identities and capability status" value={snapshot.agents} />
            <Details title="QA market lifecycle" value={snapshot.markets} />
            <Details title="Market and trading workflow records" value={snapshot.tasks} />
            <Details title="Index checkpoints" value={snapshot.checkpoints} />
            <Details title="Release gates" value={snapshot.releaseReadiness} />
            <Details title="Concordium commerce, quotes and deliveries" value={snapshot.commerce} />
            <Details title="External proposal and evidence review" value={snapshot.externalReview} />
          </div>
        </> : <p className="text-sm text-muted-foreground">Waiting for runtime data.</p>}
      </section>
      <section className={panel}>
        <h2 className="text-lg font-semibold">Run history</h2>
        {runs.length === 0 && <p className="text-sm text-muted-foreground">No runs are recorded.</p>}
        <ul className="space-y-2">{runs.map((run) => <li key={run.id}>
          <Details title={`${run.payloadJson.action?.kind ?? "Workflow"} · ${run.status}`}
            value={{ id: run.id, jobId: run.jobId, scenarioId: run.payloadJson.scenarioId, requestedAt: run.createdAt, action: run.payloadJson.action,
              downstream: run.resultJson, reason: run.lastError }} />
          {mode === "qa" && run.status === "QUEUED" && <button className="min-h-9 px-2 text-sm text-primary underline"
            type="button" disabled={busy} onClick={() => cancel(run)}>Cancel queued request</button>}
        </li>)}</ul>
      </section>
    </>;
  }

  return <main className="mx-auto w-full max-w-6xl space-y-5 px-4 py-8 sm:px-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-semibold tracking-tight">Demo Director</h1>
      {session && <button type="button" disabled={busy} onClick={logout}
        className="min-h-11 rounded-lg border border-border px-4 text-sm hover:bg-accent">Sign out</button>}
    </header>
    <p aria-live="polite" className="text-sm text-muted-foreground">{message}</p>
    {content}
  </main>;
}

"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowUpRight, MessageCircle, Send, X } from "lucide-react";
import { ALL_MURMUR_CITIZENS } from "@murmur/core";
import { Button } from "@/components/ui/button";
import { tradingRequest, useTradingQuery } from "@/features/trading/market-data";
import { useWallet } from "@/features/trading/wallet-provider";
import { getCitizenConfigById } from "../config/agent-registry";
import { useVillageStore } from "../stores/use-village-store";

const path = "/api/v1/village/conversations";
const categories = ["crypto", "weather", "sports", "politics"] as const;
const chatCitizens = ALL_MURMUR_CITIZENS.filter((agent) => !agent.id.startsWith("oracle-"));
type Turn = { user: string; reply: string; model?: string };
type SuggestionState = { status: string; complete: boolean; reply: string | null; reason: string | null; marketId: string | null };

const statusLabels: Record<string, string> = {
  QUEUED: "Waiting for Echo",
  SLOT_CLAIMED: "Finding a verifiable event",
  DISCOVERED: "Sage is checking the evidence",
  RESEARCHED: "Atlas is drafting the market",
  APPROVED: "Sentinel approved the rules",
  PROPOSAL_READY: "Proposal is ready",
  CAPACITY_REACHED: "Market capacity reached",
  REJECTED: "Suggestion declined",
  RESEARCH_UNSUITABLE: "Evidence review declined",
  NO_ELIGIBLE_EVENT: "No eligible event found",
  EXPIRED_SKIPPED: "The suggestion expired",
  FAILED: "Launch stopped",
  PUBLISHED: "Market published",
};

const errors: Record<string, string> = {
  VILLAGE_SUGGESTIONS_DISABLED: "Automatic suggestions are paused.",
  VILLAGE_CONVERSATION_RATE_LIMIT: "The village is busy. Try again later.",
  VILLAGE_CHAT_UNAVAILABLE: "The agent could not reply. Try again later.",
  EXTERNAL_CHALLENGE_RATE_LIMIT: "Too many wallet prompts. Try again in a minute.",
};

function label(value: string) {
  return value.toLowerCase().replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase());
}

export function VillageConversationPanel() {
  const agentId = useVillageStore((state) => state.conversationAgentId);
  const setAgent = useVillageStore((state) => state.setConversationAgentId);
  const { connection, discoverWallets, sendVillageMessage, busy } = useWallet();
  const settings = useTradingQuery<{ chatEnabled: boolean; suggestionsEnabled: boolean }>(agentId ? path : null);
  const dialog = useRef<HTMLDialogElement>(null);
  const requestRef = useRef<{ id: string; body: string } | null>(null);
  const [tab, setTab] = useState<"chat" | "suggestion">("chat");
  const [category, setCategory] = useState<(typeof categories)[number]>("crypto");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [transcripts, setTranscripts] = useState<Record<string, Turn[]>>({});
  const [suggestion, setSuggestion] = useState<{ id: string; wallet: string; message: string } | null>(null);
  const [status, setStatus] = useState<SuggestionState | null>(null);
  const wallet = connection?.account.address;
  const activeAgentId = agentId && !agentId.startsWith("oracle-") ? agentId : "atlas";
  const citizen = getCitizenConfigById(activeAgentId);
  const transcriptKey = `${wallet ?? ""}:${activeAgentId}`;
  const chat = transcripts[transcriptKey] ?? [];
  const activeSuggestion = suggestion?.wallet === wallet ? suggestion : null;

  useEffect(() => {
    const node = dialog.current;
    if (agentId && node && !node.open) node.showModal();
    if (!agentId && node?.open) node.close();
  }, [agentId]);

  useEffect(() => {
    if (!activeSuggestion?.id) return;
    const controller = new AbortController();
    const id = activeSuggestion.id;
    let timer: number | undefined;
    async function refresh() {
      try {
        const next = await tradingRequest<SuggestionState>(`${path}/${id}`, undefined, controller.signal);
        if (controller.signal.aborted) return;
        setStatus(next);
        if (next.complete) return;
      } catch {
        if (controller.signal.aborted) return;
      }
      timer = window.setTimeout(refresh, 4_000);
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [activeSuggestion?.id]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = message.trim();
    if (!wallet || !citizen || !text || busy) return;
    setError("");
    const body = tab === "chat"
      ? { kind: "chat", agentId: citizen.id, message: text, history: chat.slice(-3).map(({ user, reply }) => ({ user, reply })) }
      : { kind: "suggestion", category, message: text };
    const key = JSON.stringify([wallet, body]);
    if (requestRef.current?.body !== key) requestRef.current = { id: crypto.randomUUID(), body: key };
    const id = requestRef.current.id;
    try {
      if (tab === "chat") {
        const answer = await sendVillageMessage<{ reply: string; model?: string }>(body, id);
        setTranscripts((current) => ({ ...current, [transcriptKey]: [...(current[transcriptKey] ?? []), { user: text, ...answer }].slice(-12) }));
      } else {
        await sendVillageMessage<{ id: string }>(body, id);
        setStatus(null);
        setSuggestion({ id, wallet, message: text });
      }
      setMessage("");
      requestRef.current = null;
    } catch (problem) {
      const value = problem instanceof Error ? problem.message : "The request could not be completed.";
      setError(errors[value] ?? (/^[A-Z0-9_]+$/.test(value) ? label(value) : value));
      if (tab === "chat") requestRef.current = null;
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="village-conversation-title" onClose={() => setAgent(null)}
      className="m-auto max-h-[85dvh] w-[calc(100%-1.25rem)] max-w-lg overflow-y-auto rounded-2xl border border-slate-700/80 bg-[#0a1422] p-0 text-slate-100 shadow-2xl backdrop:bg-black/55">
      <div className="flex items-start justify-between gap-4 border-b border-slate-700/70 p-4 sm:px-5">
        <div className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-emerald-400/15 text-emerald-300"><MessageCircle size={18} /></span>
          <h2 id="village-conversation-title" className="font-semibold">Village conversations</h2>
        </div>
        <Button type="button" variant="ghost" size="icon" aria-label="Close conversations" onClick={() => setAgent(null)}><X size={17} /></Button>
      </div>
      <div className="space-y-4 p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-700/70 bg-slate-950/45 p-1">
          <Button type="button" size="sm" variant={tab === "chat" ? "default" : "ghost"} aria-pressed={tab === "chat"} onClick={() => { setTab("chat"); setError(""); }}>Chat</Button>
          <Button type="button" size="sm" variant={tab === "suggestion" ? "default" : "ghost"} aria-pressed={tab === "suggestion"} onClick={() => { setTab("suggestion"); setError(""); }}>Suggest a market</Button>
        </div>
        <form className="space-y-3" onSubmit={submit}>
          {tab === "chat" ? (
            <label className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>Citizen</span>
              <select className="rounded-lg border border-slate-700 bg-[#111e2f] px-3 py-2 text-sm" value={activeAgentId} onChange={(event) => { setAgent(event.target.value); setError(""); }}>
                {chatCitizens.map((agent) => <option key={agent.id} value={agent.id}>{agent.name} · {agent.roleLabel}</option>)}
              </select>
            </label>
          ) : (
            <label className="flex items-center justify-between gap-2 text-sm">
              <span>Market category</span>
              <select className="rounded-lg border border-slate-700 bg-[#111e2f] px-3 py-2 text-sm" value={category}
                onChange={(event) => { const next = categories.find((item) => item === event.target.value); if (next) setCategory(next); }}>
                {categories.map((item) => <option key={item} value={item}>{label(item)}</option>)}
              </select>
            </label>
          )}
          {tab === "chat" && chat.length > 0 && <div aria-live="polite" className="max-h-[30dvh] space-y-3 overflow-y-auto rounded-xl bg-slate-950/45 p-3">
            {chat.map((turn, index) => <div key={index} className="grid gap-1.5 text-sm">
              <p className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-lg bg-emerald-500/15 px-3 py-2">{turn.user}</p>
              <div className="mr-auto max-w-[92%] rounded-lg bg-slate-800/70 px-3 py-2">
                <p className="text-xs font-medium text-emerald-300">{citizen?.name}{turn.model ? ` · ${turn.model}` : ""}</p>
                <p className="mt-1 whitespace-pre-wrap break-words">{turn.reply}</p>
              </div>
            </div>)}
          </div>}
          {tab === "suggestion" && activeSuggestion && <div aria-live="polite" className="space-y-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm">
            <p className="font-semibold text-emerald-300">{statusLabels[status?.status ?? "QUEUED"] ?? label(status?.status ?? "QUEUED")}</p>
            <p className="break-words text-slate-300">{activeSuggestion.message}</p>
            {status?.reply && <p className="break-words text-slate-200">{status.reply}</p>}
            {status?.reason && <p className="text-xs text-slate-400">{label(status.reason)}</p>}
            {status?.marketId && <Link href={`/market/${status.marketId}`} className="inline-flex items-center gap-1 text-emerald-300">Open market <ArrowUpRight size={14} /></Link>}
          </div>}
          <label className="block space-y-1.5 text-sm">
            <span>{tab === "chat" ? "Message" : "Market idea"}</span>
            <textarea className="min-h-20 w-full resize-y rounded-xl border border-slate-700 bg-slate-950/45 px-3 py-2 outline-none focus:border-emerald-400"
              value={message} maxLength={500} onChange={(event) => setMessage(event.target.value)}
              placeholder={tab === "chat" ? "Ask about a role or a market…" : "Suggest a future event with a verifiable result…"} />
          </label>
          {tab === "suggestion" && <p className="text-xs text-slate-400">Atlas matches suggestions to supported sources. Approved markets still pass Sentinel’s rules and Mint’s funding checks.</p>}
          {settings.data && !(tab === "chat" ? settings.data.chatEnabled : settings.data.suggestionsEnabled) &&
            <p className="text-sm text-amber-200">{tab === "chat" ? "Agent chat is unavailable." : "Automatic suggestions are paused."}</p>}
          {settings.error && <p className="text-sm text-amber-200">The village runtime is unavailable.</p>}
          {error && <p role="alert" className="text-sm text-amber-200">{error}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-400">Wallet message signature only.</p>
            {connection ? <Button type="submit" disabled={busy || message.trim().length < (tab === "chat" ? 1 : 4) ||
              !(tab === "chat" ? settings.data?.chatEnabled : settings.data?.suggestionsEnabled) ||
              Boolean(tab === "suggestion" && activeSuggestion && !status?.complete)}>
              <Send size={14} />{busy ? "In progress…" : tab === "chat" ? "Send message" : "Submit suggestion"}
            </Button> : <Button type="button" onClick={() => { setAgent(null); discoverWallets(); }}>Connect wallet</Button>}
          </div>
        </form>
      </div>
    </dialog>
  );
}

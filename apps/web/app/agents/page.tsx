import { AgentEmbassy } from "@/features/agents";
import { ExternalProfiles } from "@/features/agents/ExternalProfiles";

export default function AgentEmbassyPage() {
  return <>
    <AgentEmbassy />
    <div className="mx-auto w-full max-w-7xl px-4 pb-8 sm:px-6"><ExternalProfiles /></div>
  </>;
}

import { AGENT_REGISTRATION_PRIORITY, EXECUTION_AGENTS } from "@murmur/core";
import { cron } from "inngest";
import {
  TRUST_REFRESH_CRON,
  murmurInngest,
  trustRefreshRequestedEvent,
  type TrustRefreshRequestedData,
} from "./client";
import { withInngestContext } from "./context";

export function createTrustRefreshFunction(
  deps: { readonly withContext?: typeof withInngestContext } = {},
) {
  const runWithCtx = deps.withContext ?? withInngestContext;
  return murmurInngest.createFunction(
    {
      id: "murmur-trust-refresh",
      name: "Murmur Cross-Chain Agent Trust & Attestation Refresh",
      triggers: [cron(TRUST_REFRESH_CRON), trustRefreshRequestedEvent],
      concurrency: [{ limit: 1 }],
      retries: 2,
    },
    async ({ event, step }) => {
      const data = (event?.data ?? {}) as TrustRefreshRequestedData;
      const requested = data.agentIds?.length
        ? data.agentIds.filter((id) => EXECUTION_AGENTS.some((a) => a.id === id))
        : [...AGENT_REGISTRATION_PRIORITY];

      const results: Array<{
        agentId: string;
        lifecycleState: string;
        attestationStatus: string;
        executionEligible: boolean;
        error?: string;
      }> = [];

      for (const agentId of requested) {
        const result = await step.run(`refresh-trust-${agentId}`, async () =>
          runWithCtx({}, async (ctx) => {
            if (ctx.boot.mode !== "verified_ready") {
              return {
                agentId,
                lifecycleState: "LOCKED",
                attestationStatus: "UNAVAILABLE",
                executionEligible: false,
                error: `BOOT_${ctx.boot.mode.toUpperCase()}`,
              };
            }
            const writeAttestations =
              data.writeAttestations ?? ctx.keeper.config.writesEnabled;
            await ctx.keeper.refresh(agentId, writeAttestations);
            let summary = await ctx.keeper.getVerificationStatus(agentId);
            if (summary.lifecycleState === "UNAVAILABLE") {
              await new Promise((resolve) => setTimeout(resolve, 1_500));
              await ctx.keeper.refresh(agentId, writeAttestations);
              summary = await ctx.keeper.getVerificationStatus(agentId);
            }
            if (summary.lifecycleState === "UNAVAILABLE") {
              throw new Error(`TRUST_REFRESH_TRANSIENT_UNAVAILABLE:${agentId}`);
            }
            return {
              agentId,
              lifecycleState: summary.lifecycleState,
              attestationStatus: summary.dimensions.attestationStatus,
              executionEligible: summary.dimensions.executionEligible,
            };
          }),
        );
        results.push(result);
      }

      return {
        refreshedCount: results.length,
        eligibleCount: results.filter((item) => item.executionEligible).length,
        results,
      };
    },
  );
}

import { randomInt } from "node:crypto";
import { TrustFault } from "@murmur/concordium";
import { AGENT_REGISTRATION_PRIORITY, EXECUTION_AGENTS } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import { z } from "zod";
import { MURMUR_QUEUES, type MurmurDurableScheduler } from "../scheduler/boss";
import type { Keeper } from "./keeper";

export const trustJobPayloadSchema = z
  .object({
    action: z.enum(["verify", "refresh", "attest", "revoke"]),
    agentId: z.string().min(1).max(32),
    revision: z.number().int().min(0).optional(),
  })
  .strict();

export type TrustJobPayload = z.infer<typeof trustJobPayloadSchema>;

export function buildTrustJobDedupeKey(payload: TrustJobPayload): string {
  switch (payload.action) {
    case "verify":
      return `agent:verify:${payload.agentId}`;
    case "refresh":
      return `agent:refresh:${payload.agentId}`;
    case "attest":
      return `agent:attest:${payload.agentId}:${payload.revision ?? 0}`;
    case "revoke":
      return `agent:revoke:${payload.agentId}:${payload.revision ?? 0}`;
  }
}

export function computeTrustRetryDelayMs(
  attempt: number,
  jitterFn: (maxExclusive: number) => number = (m) => randomInt(m),
): number {
  const clamped = Math.max(1, Math.min(6, attempt));
  const baseMs = 5_000 * 2 ** (clamped - 1);
  return Math.min(180_000, baseMs + jitterFn(1_500));
}

export async function enqueueAgentTrustJob(
  scheduler: MurmurDurableScheduler,
  payload: TrustJobPayload,
): Promise<string | null> {
  const parsed = trustJobPayloadSchema.parse(payload);
  if (!EXECUTION_AGENTS.some((a) => a.id === parsed.agentId)) {
    throw new TrustFault("EXECUTION_AGENT_REQUIRED");
  }
  const dedupeKey = buildTrustJobDedupeKey(parsed);
  return scheduler.enqueueDeduplicated(
    MURMUR_QUEUES.TRUST_VERIFY,
    dedupeKey,
    parsed as unknown as Record<string, unknown>,
  );
}

export async function registerTrustVerificationJobs(deps: {
  readonly db: MurmurDatabase;
  readonly scheduler: MurmurDurableScheduler;
  readonly keeper: Keeper;
  readonly bootLocked: boolean;
}) {
  if (deps.bootLocked) {
    return;
  }

  await deps.scheduler.registerWorker<TrustJobPayload>(
    MURMUR_QUEUES.TRUST_VERIFY,
    async (jobs) => {
      for (const job of jobs) {
        const payload = trustJobPayloadSchema.parse(job.data);
        const shouldWrite =
          (payload.action === "attest" ||
            payload.action === "revoke" ||
            payload.action === "refresh") &&
          deps.keeper.config.writesEnabled;

        try {
          await deps.keeper.refresh(payload.agentId, shouldWrite);
        } catch (err) {
          const code =
            err instanceof TrustFault ? err.code : "TRUST_WORKER_FAILED";
          // Deterministic configuration or identity blocks do not spin retry storms
          if (
            [
              "BOOT_IDENTITY_MISMATCH",
              "EXECUTION_AGENT_REQUIRED",
              "ATTESTER_KEY_NOT_AUTHORIZED",
              "CONCORDIUM_TESTNET_REQUIRED",
            ].includes(code)
          ) {
            console.warn(
              `[@murmur/runtime:trust] Non-retryable fault for ${payload.agentId}: ${code}`,
            );
            continue;
          }
          throw err;
        }
      }
    },
  );

  // Verification and expiry run independently of the financial release switch.
  if (deps.keeper.config.owner || deps.keeper.config.writesEnabled) {
    const sweep = MURMUR_QUEUES.TRUST_SWEEP;
    await deps.scheduler.registerWorker(sweep, async () => {
      const cutoff = new Date(Date.now() - Math.max(30, deps.keeper.config.maxAge - 60) * 1000);
      const agents = await deps.db.prisma.agent.findMany({
        where: { id: { in: [...AGENT_REGISTRATION_PRIORITY] } },
        select: { id: true, active: true, trustVerifications: {
          orderBy: [{ checkedAtUtc: "desc" }, { id: "desc" }], take: 1,
          select: { checkedAtUtc: true, attestationRevision: true, attestationExpiresAtUtc: true },
        } },
      });
      for (const agent of agents) {
        const latest = agent.trustVerifications[0];
        const renewalDue = deps.keeper.config.writesEnabled && latest?.attestationExpiresAtUtc &&
          latest.attestationExpiresAtUtc.getTime() - Date.now() <= deps.keeper.config.renewal * 1000;
        if ((!latest || latest.checkedAtUtc <= cutoff || renewalDue) && (agent.active || deps.keeper.config.writesEnabled)) {
          await enqueueAgentTrustJob(deps.scheduler, { agentId: agent.id, action: "refresh" });
        }
      }
    });
    await deps.scheduler.boss.schedule(sweep, "* * * * *");
    await deps.scheduler.enqueueDeduplicated(sweep, "trust-sweep:boot", {});
  } else {
    await deps.scheduler.boss.unschedule(MURMUR_QUEUES.TRUST_SWEEP);
  }

  // Startup recovery: enqueue revocation propagation if any locally disabled or registry-revoked
  // agent still has an active attestation recorded in NeonDB and attestation writes are enabled.
  if (deps.keeper.config.writesEnabled) {
    const revokedOrDisabled = await deps.db.prisma.agent.findMany({
      where: {
        id: { in: [...AGENT_REGISTRATION_PRIORITY] },
        OR: [
          { active: false },
          { concordiumStatus: { in: ["REVOKED", "OPERATOR_DISABLED"] } },
        ],
      },
      include: {
        trustVerifications: {
          orderBy: [{ checkedAtUtc: "desc" }, { id: "desc" }],
          take: 1,
        },
      },
    });

    for (const row of revokedOrDisabled) {
      const latest = row.trustVerifications[0];
      const revision = (latest?.attestationRevision ?? 0) + 1;
      await enqueueAgentTrustJob(deps.scheduler, {
        action: "revoke",
        agentId: row.id,
        revision,
      });
    }
  }
}

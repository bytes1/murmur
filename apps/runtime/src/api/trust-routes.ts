import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { TrustFault } from "@murmur/concordium";
import { AGENT_REGISTRATION_PRIORITY, EXECUTION_AGENTS } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import type { VerificationChallengeService } from "../agents/challenges";
import { enqueueAgentTrustJob } from "../agents/jobs";
import type { Keeper } from "../agents/keeper";
import type { RuntimeConfig } from "../config";
import type { MurmurDurableScheduler } from "../scheduler/boss";

const challengeIssueSchema = z
  .object({
    wallet: z.string().min(32).max(48),
    operation: z.string().min(3).max(64).optional(),
  })
  .strict();

const challengeVerifySchema = z
  .object({
    nonce: z.string().regex(/^[0-9a-f]{64}$/),
    wallet: z.string().min(32).max(48),
    signature: z.string().min(80).max(160),
    operation: z.string().min(3).max(64).optional(),
    domain: z.string().min(1).max(160).optional(),
  })
  .strict();

const adminDisableSchema = z
  .object({
    reason: z.string().min(3).max(160).optional(),
  })
  .strict();

function createSlidingRateLimiter(maxPerWindow: number, windowMs: number) {
  const buckets = new Map<string, number[]>();
  return function checkAllowed(key: string, nowMs = Date.now()): boolean {
    if (buckets.size > 2048) {
      for (const [k, timestamps] of buckets) {
        const fresh = timestamps.filter((t) => nowMs - t < windowMs);
        if (fresh.length === 0) buckets.delete(k);
        else buckets.set(k, fresh);
      }
    }
    const existing = (buckets.get(key) ?? []).filter(
      (t) => nowMs - t < windowMs,
    );
    if (existing.length >= maxPerWindow) {
      buckets.set(key, existing);
      return false;
    }
    existing.push(nowMs);
    buckets.set(key, existing);
    return true;
  };
}

function verifyAdminSecretConstantTime(
  expectedSecret: string | null,
  providedHeader: string | undefined,
): "ok" | "unconfigured" | "unauthorized" {
  if (!expectedSecret || expectedSecret.length < 16) {
    return "unconfigured";
  }
  if (!providedHeader) {
    return "unauthorized";
  }
  const token = providedHeader.startsWith("Bearer ")
    ? providedHeader.slice(7).trim()
    : providedHeader.trim();
  if (!token) {
    return "unauthorized";
  }
  const expectedDigest = createHash("sha256")
    .update(expectedSecret, "utf8")
    .digest();
  const providedDigest = createHash("sha256").update(token, "utf8").digest();
  return timingSafeEqual(expectedDigest, providedDigest)
    ? "ok"
    : "unauthorized";
}

function clientKeyFromHeaders(headers: {
  header(name: string): string | undefined;
}): string {
  const forwarded = headers.header("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded && forwarded.length <= 64 ? forwarded : "local";
}

export function createTrustAndAdminRoutes(deps: {
  readonly config: RuntimeConfig;
  readonly db: MurmurDatabase;
  readonly keeper: Keeper;
  readonly challenges: VerificationChallengeService;
  readonly scheduler?: MurmurDurableScheduler | null;
}): Hono {
  const router = new Hono();
  const challengeRateLimit = createSlidingRateLimiter(20, 60_000);
  const adminRateLimit = createSlidingRateLimiter(30, 60_000);
  const executionIds = new Set(EXECUTION_AGENTS.map((a) => a.id));

  router.post(
    "/api/trust/challenge",
    bodyLimit({ maxSize: 4096 }),
    async (c) => {
      const ipKey = clientKeyFromHeaders(c.req);
      if (!challengeRateLimit(`ip:${ipKey}`)) {
        return c.json({ error: "RATE_LIMITED" }, 429);
      }
      const raw = await c.req.json().catch(() => null);
      const parsed = challengeIssueSchema.safeParse(raw);
      if (!parsed.success) {
        return c.json({ error: "INVALID_CHALLENGE_REQUEST" }, 400);
      }
      if (!challengeRateLimit(`wallet:${parsed.data.wallet.trim()}`)) {
        return c.json({ error: "RATE_LIMITED" }, 429);
      }
      try {
        const challenge = await deps.challenges.issueChallenge(parsed.data);
        return c.json({ challenge });
      } catch (err) {
        const code =
          err instanceof TrustFault ? err.code : "CHALLENGE_ISSUE_FAILED";
        return c.json({ error: code }, 400);
      }
    },
  );

  router.post(
    "/api/trust/verify",
    bodyLimit({ maxSize: 8192 }),
    async (c) => {
      const ipKey = clientKeyFromHeaders(c.req);
      if (!challengeRateLimit(`verify:${ipKey}`)) {
        return c.json({ error: "RATE_LIMITED" }, 429);
      }
      const raw = await c.req.json().catch(() => null);
      const parsed = challengeVerifySchema.safeParse(raw);
      if (!parsed.success) {
        return c.json({ error: "INVALID_CHALLENGE_VERIFICATION" }, 400);
      }
      try {
        const verification = await deps.challenges.verifySignedChallenge(
          parsed.data,
        );
        return c.json({ verification });
      } catch (err) {
        const code =
          err instanceof TrustFault
            ? err.code
            : "CHALLENGE_VERIFICATION_FAILED";
        const status =
          code === "CHALLENGE_ALREADY_CONSUMED"
            ? 409
            : code === "CHALLENGE_NOT_FOUND"
              ? 404
              : 400;
        return c.json({ error: code }, status);
      }
    },
  );

  // Admin middleware: constant-time secret check + rate limiting
  router.use("/api/admin/*", async (c, next) => {
    const ipKey = clientKeyFromHeaders(c.req);
    if (!adminRateLimit(`admin:${ipKey}`)) {
      return c.json({ error: "RATE_LIMITED" }, 429);
    }
    const provided =
      c.req.header("Authorization") ?? c.req.header("x-admin-secret");
    const auth = verifyAdminSecretConstantTime(
      deps.keeper.config.adminSecret,
      provided,
    );
    if (auth === "unconfigured") {
      return c.json({ error: "ADMIN_AUTH_NOT_CONFIGURED" }, 503);
    }
    if (auth !== "ok") {
      return c.json({ error: "UNAUTHORIZED" }, 401);
    }
    await next();
  });

  router.get("/api/admin/trust/status", async (c) => {
    const [citizens, pendingIntents] = await Promise.all([
      deps.keeper.listPublicCitizens(),
      deps.db.prisma.transactionIntent.findMany({
        where: {
          actionType: "AGENT_ATTESTATION",
          status: { in: ["PREPARED", "SUBMITTED", "TIMEOUT_UNKNOWN", "EXPIRED_UNKNOWN"] },
        },
        orderBy: { createdAt: "desc" },
        take: 25,
        select: {
          idempotencyKey: true,
          actorAgentId: true,
          signature: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    ]);

    return c.json({
      stage: deps.config.appStage,
      concordiumNetwork: "testnet",
      ownerConfigured: Boolean(deps.keeper.config.owner),
      attestationWritesEnabled: deps.keeper.config.writesEnabled,
      ttlSeconds: deps.keeper.config.ttl,
      renewalSeconds: deps.keeper.config.renewal,
      maxVerificationAgeSeconds: deps.keeper.config.maxAge,
      priorityOrder: AGENT_REGISTRATION_PRIORITY,
      pendingAttestationIntents: pendingIntents,
      agents: citizens.filter((item) => item.kind === "execution_agent"),
    });
  });

  router.post(
    "/api/admin/agents/:id/verify",
    bodyLimit({ maxSize: 2048 }),
    async (c) => {
      const id = c.req.param("id");
      if (!executionIds.has(id)) {
        return c.json({ error: "EXECUTION_AGENT_REQUIRED" }, 400);
      }
      try {
        const trust = await deps.keeper.verifyAgent(id);
        await deps.db.prisma.activityEvent.create({
          data: {
            agentId: id,
            stage: deps.config.appStage,
            type: "admin.agent_reverified",
            payloadJson: {
              lifecycleState: trust.lifecycleState,
              badgeStatus: trust.badgeStatus,
              executionEligible: trust.dimensions.executionEligible,
            },
          },
        });
        return c.json({ agentId: id, trust });
      } catch (err) {
        const code = err instanceof TrustFault ? err.code : "VERIFY_FAILED";
        return c.json({ error: code }, 400);
      }
    },
  );

  router.post(
    "/api/admin/agents/:id/attest",
    bodyLimit({ maxSize: 2048 }),
    async (c) => {
      const id = c.req.param("id");
      if (!executionIds.has(id)) {
        return c.json({ error: "EXECUTION_AGENT_REQUIRED" }, 400);
      }
      if (!deps.keeper.config.writesEnabled) {
        return c.json({ error: "ATTESTATION_WRITES_DISABLED" }, 409);
      }
      try {
        await deps.keeper.refresh(id, true);
        const trust = await deps.keeper.getVerificationStatus(id);
        return c.json({ agentId: id, trust });
      } catch (err) {
        const code = err instanceof TrustFault ? err.code : "ATTEST_FAILED";
        return c.json({ error: code }, 400);
      }
    },
  );

  router.post(
    "/api/admin/agents/:id/disable",
    bodyLimit({ maxSize: 2048 }),
    async (c) => {
      const id = c.req.param("id");
      if (!executionIds.has(id)) {
        return c.json({ error: "EXECUTION_AGENT_REQUIRED" }, 400);
      }
      const raw = await c.req.json().catch(() => ({}));
      const parsed = adminDisableSchema.safeParse(raw ?? {});
      if (!parsed.success) {
        return c.json({ error: "INVALID_DISABLE_REQUEST" }, 400);
      }
      try {
        const trust = await deps.keeper.disable(
          id,
          parsed.data.reason ?? "OPERATOR_DISABLED",
        );
        if (
          deps.scheduler &&
          deps.keeper.config.writesEnabled &&
          trust.dimensions.revocationPropagation === "PROPAGATION_PENDING"
        ) {
          await enqueueAgentTrustJob(deps.scheduler, {
            action: "revoke",
            agentId: id,
            revision: (trust.attestationRevision ?? 0) + 1,
          });
        }
        return c.json({ agentId: id, trust });
      } catch (err) {
        const code = err instanceof TrustFault ? err.code : "DISABLE_FAILED";
        return c.json({ error: code }, 400);
      }
    },
  );

  router.post(
    "/api/admin/agents/:id/propagate-revocation",
    bodyLimit({ maxSize: 2048 }),
    async (c) => {
      const id = c.req.param("id");
      if (!executionIds.has(id)) {
        return c.json({ error: "EXECUTION_AGENT_REQUIRED" }, 400);
      }
      if (!deps.keeper.config.writesEnabled) {
        return c.json({ error: "ATTESTATION_WRITES_DISABLED" }, 409);
      }
      try {
        await deps.keeper.refresh(id, true);
        const trust = await deps.keeper.getVerificationStatus(id);
        return c.json({ agentId: id, trust });
      } catch (err) {
        const code =
          err instanceof TrustFault
            ? err.code
            : "REVOCATION_PROPAGATION_FAILED";
        return c.json({ error: code }, 400);
      }
    },
  );

  return router;
}

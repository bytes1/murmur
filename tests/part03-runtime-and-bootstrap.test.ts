import { describe, expect, it } from "vitest";
import {
  buildAgentCardV1,
  EXECUTION_AGENTS,
  hashAgentCardBytes,
  serializeAgentCardV1,
  type AgentCardsManifest,
} from "@murmur/core";
import {
  isTransientNeonError,
  redactDatabaseUrl,
  sanitizePublicEventPayload,
  validateNeonDatabaseConfig,
} from "@murmur/database";
import {
  CURRENT_DERIVATION_VERSION,
  deriveAllExecutionAgentPublicKeys,
  deriveSolanaKeypairFromMasterSeed,
  generateAgentMasterSeedBase64,
} from "@murmur/solana/server";
import {
  verifyAgentBootIntegrity,
  type DbAgentIdentityRow,
} from "../apps/runtime/src/agents/boot-assertions";
import { formatSseFrame, parseEventCursor } from "../apps/runtime/src/api/sse";

const VALID_POOLED =
  "postgresql://neondb_owner:pass@ep-cool-river-123456-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require";
const VALID_DIRECT =
  "postgresql://neondb_owner:pass@ep-cool-river-123456.us-east-2.aws.neon.tech/neondb?sslmode=require";

describe("Part 03 NeonDB exclusivity, HD derivation, boot assertions, and SSE outbox", () => {
  it("enforces NeonDB pooled + direct config and rejects local/Docker/Railway Postgres", () => {
    const valid = validateNeonDatabaseConfig({
      DATABASE_URL: VALID_POOLED,
      DATABASE_URL_UNPOOLED: VALID_DIRECT,
      PG_BOSS_SCHEMA: "pgboss",
    });
    expect(valid.pgBossSchema).toBe("pgboss");
    expect(valid.pooledHostIsPooler).toBe(true);
    expect(valid.directHostIsPooler).toBe(false);
    expect(redactDatabaseUrl(valid.pooledUrl)).toBe(
      "postgresql://***@ep-cool-river-123456-pooler.us-east-2.aws.neon.tech/neondb",
    );

    // Reject localhost, Docker, Railway internal, sslmode=disable, pooler on direct, and pgboss=public
    expect(() =>
      validateNeonDatabaseConfig({
        DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/murmur",
        DATABASE_URL_UNPOOLED: VALID_DIRECT,
      }),
    ).toThrow(/forbidden non-Neon host/i);

    expect(() =>
      validateNeonDatabaseConfig({
        DATABASE_URL: "postgresql://postgres:pass@postgres.railway.internal:5432/railway",
        DATABASE_URL_UNPOOLED: VALID_DIRECT,
      }),
    ).toThrow(/forbidden non-Neon host/i);

    expect(() =>
      validateNeonDatabaseConfig({
        DATABASE_URL: VALID_POOLED,
        DATABASE_URL_UNPOOLED: VALID_POOLED,
      }),
    ).toThrow(/must use Neon's direct/i);

    expect(() =>
      validateNeonDatabaseConfig({
        DATABASE_URL: VALID_POOLED.replace("sslmode=require", "sslmode=disable"),
        DATABASE_URL_UNPOOLED: VALID_DIRECT,
      }),
    ).toThrow(/sslmode=disable is forbidden/i);

    expect(() =>
      validateNeonDatabaseConfig({
        DATABASE_URL: VALID_POOLED,
        DATABASE_URL_UNPOOLED: VALID_DIRECT,
        PG_BOSS_SCHEMA: "public",
      }),
    ).toThrow(/must be isolated from Prisma/i);
  });

  it("classifies Neon cold-start and transient socket errors for bounded retry", () => {
    expect(isTransientNeonError({ code: "57P01", message: "admin shutdown" })).toBe(
      true,
    );
    expect(isTransientNeonError({ code: "57P03", message: "cannot connect now" })).toBe(
      true,
    );
    expect(
      isTransientNeonError(new Error("Connection terminated unexpectedly")),
    ).toBe(true);
    expect(isTransientNeonError({ code: "23505", message: "unique_violation" })).toBe(
      false,
    );
  });

  it("derives identical deterministic SLIP-0010 Ed25519 wallets across restarts", () => {
    const seed = generateAgentMasterSeedBase64();
    const run1 = deriveAllExecutionAgentPublicKeys(seed, CURRENT_DERIVATION_VERSION);
    const run2 = deriveAllExecutionAgentPublicKeys(seed, CURRENT_DERIVATION_VERSION);

    expect(run1).toHaveLength(7);
    expect(run1).toEqual(run2);
    expect(new Set(run1.map((a) => a.publicKeyBase58)).size).toBe(7);

    // Verify exact path m/44'/501'/{index}'/0' matches individual helper
    const atlasSingle = deriveSolanaKeypairFromMasterSeed(seed, 0, 1);
    expect(atlasSingle.path).toBe("m/44'/501'/0'/0'");
    expect(atlasSingle.publicKeyBase58).toBe(run1[0]?.publicKeyBase58);

    // Reject malformed master seed or unsupported derivation version
    expect(() => deriveAllExecutionAgentPublicKeys("not-64-bytes", 1)).toThrow();
    expect(() => deriveAllExecutionAgentPublicKeys(seed, 2)).toThrow();
  });

  it("passes boot assertions on same-seed restart and fails closed on deliberate seed or card mismatch", async () => {
    const originalSeed = generateAgentMasterSeedBase64();
    const wrongSeed = generateAgentMasterSeedBase64();
    const appOrigin = "https://murmur.example.dev";

    const derived = deriveAllExecutionAgentPublicKeys(originalSeed, 1);
    const cardFiles = new Map<string, string>();
    const dbAgents: DbAgentIdentityRow[] = [];
    const manifestEntries: AgentCardsManifest["entries"] = [];

    for (const d of derived) {
      const card = buildAgentCardV1({
        agent: d.agent,
        solanaPublicKey: d.publicKeyBase58,
        derivationVersion: 1,
        appOrigin,
      });
      const bytes = serializeAgentCardV1(card);
      const sha256Hex = await hashAgentCardBytes(bytes);
      cardFiles.set(d.agentId, bytes);
      dbAgents.push({
        id: d.agentId,
        derivationIndex: d.index,
        derivationVersion: 1,
        solanaPublicKey: d.publicKeyBase58,
        cardVersion: "v1",
        cardSha256: sha256Hex,
        capabilityMask: d.agent.capabilityMask,
      });
      manifestEntries.push({
        agentId: d.agentId,
        cardVersion: "v1",
        relativePublicPath: `/agents/${d.agentId}/v1/agent-card.json`,
        publicUrl: `${appOrigin}/agents/${d.agentId}/v1/agent-card.json`,
        solanaPublicKey: d.publicKeyBase58,
        derivationVersion: 1,
        derivationIndex: d.index,
        capabilityMask: d.agent.capabilityMask,
        sha256Hex,
        byteLength: Buffer.byteLength(bytes, "utf8"),
      });
    }

    const manifest: AgentCardsManifest = {
      manifestVersion: 1,
      cardVersion: "v1",
      derivationVersion: 1,
      appOrigin,
      entries: manifestEntries,
    };

    // 1. Same-seed restart -> verified_ready (scheduling stays false while autonomous switch is false)
    const okResult = await verifyAgentBootIntegrity({
      masterSeedBase64: originalSeed,
      derivationVersion: 1,
      autonomousExecutionEnabled: false,
      allowPreBootstrapShell: true,
      dbAgents,
      cardFilesByAgentId: cardFiles,
      manifest,
    });
    expect(okResult.mode).toBe("verified_ready");
    expect(okResult.ready).toBe(true);
    expect(okResult.signingEnabled).toBe(true);
    expect(okResult.schedulingEnabled).toBe(false);
    expect(okResult.mismatches).toEqual([]);

    // 2. Deliberate master-seed mismatch -> mismatch_locked, zero seed leakage
    const mismatchResult = await verifyAgentBootIntegrity({
      masterSeedBase64: wrongSeed,
      derivationVersion: 1,
      autonomousExecutionEnabled: true,
      allowPreBootstrapShell: true,
      dbAgents,
      cardFilesByAgentId: cardFiles,
      manifest,
    });
    expect(mismatchResult.mode).toBe("mismatch_locked");
    expect(mismatchResult.ready).toBe(false);
    expect(mismatchResult.signingEnabled).toBe(false);
    expect(mismatchResult.schedulingEnabled).toBe(false);
    expect(mismatchResult.mismatches.length).toBeGreaterThanOrEqual(
      EXECUTION_AGENTS.length,
    );
    const joinedErrors = mismatchResult.mismatches.join("\n");
    expect(joinedErrors).not.toContain(originalSeed);
    expect(joinedErrors).not.toContain(wrongSeed);

    // 3. Tampered card bytes -> mismatch_locked on SHA-256 verification
    const tamperedCards = new Map(cardFiles);
    const atlasBytes = tamperedCards.get("atlas")!;
    tamperedCards.set(
      "atlas",
      atlasBytes.replace("Murmur Atlas", "Murmur Atlas Tampered"),
    );
    const tamperedResult = await verifyAgentBootIntegrity({
      masterSeedBase64: originalSeed,
      derivationVersion: 1,
      autonomousExecutionEnabled: false,
      allowPreBootstrapShell: true,
      dbAgents,
      cardFilesByAgentId: tamperedCards,
      manifest,
    });
    expect(tamperedResult.mode).toBe("mismatch_locked");
    expect(tamperedResult.signingEnabled).toBe(false);
    expect(tamperedResult.mismatches.some((m) => /SHA-256/i.test(m))).toBe(true);

    // 4. Explicit non-signing pre-bootstrap shell mode (empty DB + no cards)
    const preBootstrap = await verifyAgentBootIntegrity({
      masterSeedBase64: originalSeed,
      derivationVersion: 1,
      autonomousExecutionEnabled: false,
      allowPreBootstrapShell: true,
      dbAgents: [],
      cardFilesByAgentId: new Map(),
      manifest: null,
    });
    expect(preBootstrap.mode).toBe("pre_bootstrap_shell");
    expect(preBootstrap.ready).toBe(false);
    expect(preBootstrap.signingEnabled).toBe(false);
    expect(preBootstrap.schedulingEnabled).toBe(false);
  });

  it("sanitizes public outbox event payloads and formats SSE replay frames cleanly", () => {
    const clean = sanitizePublicEventPayload({
      agentId: "atlas",
      publicKey: "AtlasPubkey111",
      privateKey: "MUST_BE_STRIPPED",
      nested: {
        api_key: "SECRET",
        seed: "SEED",
        note: "safe",
      },
    });
    expect(clean).toEqual({
      agentId: "atlas",
      publicKey: "AtlasPubkey111",
      nested: { note: "safe" },
    });

    expect(parseEventCursor("42", undefined)).toBe(42n);
    expect(parseEventCursor(undefined, "17")).toBe(17n);
    expect(parseEventCursor(undefined, undefined)).toBe(0n);
    expect(() => parseEventCursor("-1", undefined)).toThrow();

    const frame = formatSseFrame({
      sequence: "12",
      eventId: "evt_12",
      type: "agent.bootstrap.completed",
      agentId: "atlas",
      marketId: null,
      txSignature: null,
      stage: "qa",
      payload: { ok: true },
      createdAtUtc: "2026-12-05T12:00:00.000Z",
    });
    expect(frame).toContain("id: 12\n");
    expect(frame).toContain("event: agent.bootstrap.completed\n");
    expect(frame).toContain('"sequence":"12"');
  });
});

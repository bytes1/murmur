/**
 * Read-only Part 11 Live Infrastructure, Historical Provider, Concordium & Release Readiness Probe.
 * Makes ZERO blockchain writes and ZERO database writes.
 */
import { resolve } from "node:path";
import { hashCanonicalJson, type CanonicalJsonValue } from "@murmur/core";
import { createMurmurDatabase } from "@murmur/database";
import {
  fetchHistoricalObservation,
  NWS_STATION,
} from "@murmur/data-providers";
import {
  evaluateResolution,
  hashOracleEvidenceDocument,
  verifyCanonicalEvidenceHash,
  type OracleEvidenceDocumentV1,
} from "@murmur/oracle";
import {
  HttpSolanaRpcClient,
  MURMUR_PROGRAM_ID,
  PREDICT_DEVNET_CONFIG,
  PublicKey,
  SOLANA_DEVNET_GENESIS_HASH,
} from "@murmur/solana/client";
import { createAttestations } from "../apps/runtime/src/agents/attestations";
import { runBootIntegrityCheck } from "../apps/runtime/src/agents/boot-assertions";
import { createKeeper } from "../apps/runtime/src/agents/keeper";
import { loadLocalEnvFallback, parseRuntimeConfig } from "../apps/runtime/src/config";
import { evaluateReleaseReadiness } from "../apps/runtime/src/oracle/release-readiness";

async function main() {
  const repoRoot = resolve(import.meta.dirname, "..");
  const env = { ...loadLocalEnvFallback(repoRoot), ...process.env };
  const runtime = parseRuntimeConfig(env);
  const db = createMurmurDatabase(runtime.database);
  const rpc = new HttpSolanaRpcClient({ endpoint: runtime.orbitflareRpcUrl });

  try {
    // 1. Live Coinbase historical 5m candle + deterministic evaluation + evidence hash check
    const nowSec = Math.floor(Date.now() / 1000);
    const closedCandle = Math.floor((nowSec - 60) / 300) * 300;
    const btcObs = await fetchHistoricalObservation({
      providerId: "coinbase-exchange",
      assetOrEventId: "BTC-USD",
      observationTimestamp: closedCandle,
      observationRule: "EXACT_CANDLE_CLOSE",
      maxObservationDelaySeconds: 0,
    });
    const sampleRules = {
      version: 1,
      type: "PRICE_THRESHOLD",
      provider: "coinbase-exchange",
      category: "crypto",
      sourceIdentifier: "BTC-USD",
      subject: "BTC/USD",
      timezone: "UTC",
      units: "USD",
      decimalPolicy: "EXACT_DECIMAL",
      observationTimestamp: closedCandle,
      tradingEndTimestamp: closedCandle - 60,
      observationRule: "EXACT_CANDLE_CLOSE",
      maxObservationDelaySeconds: 0,
      dataAvailabilityGraceSeconds: 300,
      comparison: "GT",
      equalityOutcome: "NO",
      threshold: "50000",
      outcomes: ["YES", "NO"],
      missingDataPolicy: "ESCALATE",
      maxConfidenceBps: null,
      referenceKind: "observed",
    };
    const rulesHashed = await hashCanonicalJson(sampleRules as unknown as CanonicalJsonValue);
    const btcEval = evaluateResolution({
      rules: sampleRules,
      rulesHash: rulesHashed.sha256,
      expectedRulesHash: rulesHashed.sha256,
      observation: btcObs,
      evidenceIds: btcObs ? [btcObs.rawResponseHash] : [],
    });
    const evidenceDoc: OracleEvidenceDocumentV1 = {
      schemaVersion: "murmur.oracle-evidence.v1",
      evidenceId: `probe:oracle-alpha:${closedCandle}`,
      marketId: "live-probe-read-only",
      oracleAgentId: "oracle-alpha",
      rulesHash: rulesHashed.sha256,
      providerId: "coinbase-exchange",
      sourceIdentifier: "BTC-USD",
      sourceReference: btcObs?.sourceReference ?? "unavailable",
      requiredObservationTimestamp: closedCandle,
      actualObservationTimestamp: btcObs?.observedAt ?? null,
      retrievedAtTimestamp: btcObs?.retrievedAt ?? nowSec,
      observationValue: btcObs?.value ?? null,
      units: "USD",
      exponent: null,
      confidence: null,
      rawResponseHash: btcObs?.rawResponseHash ?? null,
      evaluationOutcome: btcEval.outcome,
      reasonCode: btcEval.reasonCode,
      evaluatorVersion: btcEval.evaluatorVersion,
      publicSummary: btcEval.publicSummary,
    };
    const evHashed = await hashOracleEvidenceDocument(evidenceDoc);
    const evVerified = await verifyCanonicalEvidenceHash(evHashed.canonical, evHashed.sha256);

    // 2. Live NWS KJFK station historical temperature check
    const nwsObs = await fetchHistoricalObservation({
      providerId: "nws-station",
      assetOrEventId: NWS_STATION,
      observationTimestamp: nowSec,
      observationRule: "LATEST_STATION_REPORT_AT_OR_BEFORE",
      maxObservationDelaySeconds: 3600,
    }).catch(() => null);

    // 3. Live Solana Devnet + NeonDB + Oracle Council trust & release readiness
    const genesis = await rpc.getGenesisHash();
    const [murmurAcc, predictAcc] = (
      await rpc.getMultipleAccountsBase64([MURMUR_PROGRAM_ID, PREDICT_DEVNET_CONFIG.programId], "confirmed")
    ).value;
    const boot = await runBootIntegrityCheck({
      prisma: db.prisma,
      repoRoot,
      masterSeedBase64: runtime.agentMasterSeedBase64,
      derivationVersion: runtime.agentDerivationVersion,
      autonomousExecutionEnabled: runtime.autonomousExecutionEnabled,
      allowPreBootstrapShell: runtime.allowPreBootstrapShell,
    });
    const keeper = createKeeper({ db, runtime, boot, env, rpc });
    const citizens = await keeper.listPublicCitizens();
    let attestationAudit;
    if (process.argv.includes("--audit-attestations")) {
      const attestations = createAttestations({ db, rpc, signer: null, ttl: 0, renewal: 0, forbiddenSigners: [] });
      attestationAudit = await Promise.all(citizens.flatMap((citizen) => {
        if (!citizen.capability || !citizen.solanaPublicKey) return [];
        return [attestations.read(new PublicKey(citizen.solanaPublicKey)).then(({ address, now, state }) => ({
          id: citizen.id,
          wallet: citizen.solanaPublicKey,
          address: address.toBase58(),
          assignedCapability: citizen.capability,
          status: !state ? "ABSENT" : !state.active ? "REVOKED" : state.expiresAt <= BigInt(now) ? "EXPIRED" : "ACTIVE",
          onchainCapabilityMask: state?.capabilityMask ?? null,
          expiresAtUtc: state ? new Date(Number(state.expiresAt) * 1000).toISOString() : null,
          executionEligible: citizen.trust.dimensions.executionEligible,
        }))];
      }));
    }
    const oracles = citizens
      .filter((c) => c.capability === "VOTE")
      .map((c) => ({
        id: c.id,
        wallet: c.solanaPublicKey,
        lifecycleState: c.trust.lifecycleState,
        registryStatus: c.trust.dimensions.registryStatus,
        keyBindingStatus: c.trust.dimensions.keyBindingStatus,
        attestationStatus: c.trust.dimensions.attestationStatus,
        executionEligible: c.trust.dimensions.executionEligible,
        blockingReason: c.trust.dimensions.blockingReason,
      }));
    const readiness = await evaluateReleaseReadiness({ db, runtime, boot, rpc, keeper });

    console.log(
      JSON.stringify(
        {
          solanaDevnet: {
            genesisMatch: genesis === SOLANA_DEVNET_GENESIS_HASH,
            murmurExecutable: Boolean(murmurAcc?.executable),
            predictExecutable: Boolean(predictAcc?.executable),
          },
          historicalProviders: {
            coinbaseBtc5mClose: btcObs
              ? {
                  observedAtUtc: new Date(btcObs.observedAt * 1000).toISOString(),
                  valueUsd: btcObs.value,
                  rawResponseHash: btcObs.rawResponseHash,
                  evaluatedOutcome: btcEval.outcome,
                  evidenceHash: evHashed.sha256,
                  evidenceHashVerified: evVerified.verified,
                }
              : null,
            nwsKjfkStation: nwsObs
              ? {
                  observedAtUtc: new Date(nwsObs.observedAt * 1000).toISOString(),
                  valueC: nwsObs.value,
                  rawResponseHash: nwsObs.rawResponseHash,
                }
              : null,
            pythHermesKeyConfigured: Boolean(env.PYTH_API_KEY?.trim()),
          },
          oracleCouncilTrust: oracles,
          attestationAudit,
          releaseReadiness: readiness,
        },
        null,
        2,
      ),
    );
  } finally {
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

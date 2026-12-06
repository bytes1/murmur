import { describe, expect, it } from "vitest";
import {
  DEFAULT_RELEASE_GATES,
  evaluateStagePolicy,
  hashCanonicalJson,
  type CanonicalJsonValue,
} from "@murmur/core";
import {
  fetchHistoricalObservation,
  fetchHistoricalObservationWithRetry,
  NWS_STATION,
  ProviderError,
  PYTH_FEEDS,
} from "@murmur/data-providers";
import {
  compareFixedPointDecimals,
  computeDecimalDivergenceBps,
  evaluateNumericThreshold,
  evaluateResolution,
  hashChallengeEvidenceDocument,
  hashOracleEvidenceDocument,
  hashReviewEvidenceDocument,
  isDecimalRatioWithinBps,
  scaleFixedPointDecimal,
  verifyCanonicalEvidenceHash,
  type ChallengeEvidenceDocumentV1,
  type HistoricalObservation,
  type OracleEvidenceDocumentV1,
  type ReviewEvidenceDocumentV1,
} from "@murmur/oracle";
import {
  buildPredictClaimWinningsInstructions,
  derivePredictAta,
  derivePredictMarketPda,
  derivePredictNoMintPda,
  derivePredictMarketVaultPda,
  derivePredictYesMintPda,
  PREDICT_DEVNET_CONFIG as predict,
  PublicKey,
} from "@murmur/solana/client";
import { encodeBase58, Keypair } from "@murmur/solana/server";
import { decodeMarketTransaction } from "../apps/runtime/src/indexer/decode";
import { validatePublicEvidenceUrl } from "../apps/runtime/src/oracle/evidence-store";
import { deriveReviewOutcomeFromDecision } from "../apps/runtime/src/oracle/types";

function makeRules(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    type: "PRICE_THRESHOLD",
    provider: "pyth-hermes",
    category: "crypto",
    sourceIdentifier: PYTH_FEEDS["BTC/USD"],
    subject: "BTC/USD",
    timezone: "UTC",
    units: "USD",
    decimalPolicy: "EXACT_DECIMAL",
    observationTimestamp: 1796576400,
    tradingEndTimestamp: 1796576340,
    observationRule: "FIRST_UPDATE_AT_OR_AFTER",
    maxObservationDelaySeconds: 30,
    dataAvailabilityGraceSeconds: 60,
    comparison: "GT",
    equalityOutcome: "NO",
    threshold: "95000.50",
    outcomes: ["YES", "NO"],
    missingDataPolicy: "ESCALATE",
    maxConfidenceBps: 50,
    referenceKind: "observed",
    ...overrides,
  };
}

describe("Part 11 deterministic resolution evaluator & evidence integrity", () => {
  it("handles fixed-point operators GT, GTE, LT, LTE, EQ, negative exponents, and decimal normalization", () => {
    expect(compareFixedPointDecimals("100.000", "100")).toBe(0);
    expect(compareFixedPointDecimals("-5.50", "-5.49")).toBe(-1);
    expect(scaleFixedPointDecimal("9500050000000", -8)).toBe("95000.5");
    expect(scaleFixedPointDecimal("-125", -2)).toBe("-1.25");
    expect(evaluateNumericThreshold("95000.5000", "GT", "95000.5")).toBe("NO");
    expect(evaluateNumericThreshold("95000.5000", "GTE", "95000.5")).toBe("YES");
    expect(evaluateNumericThreshold("95000.5000", "LT", "95000.5")).toBe("NO");
    expect(evaluateNumericThreshold("95000.5000", "LTE", "95000.5")).toBe("YES");
    expect(evaluateNumericThreshold("95000.5000", "EQ", "95000.5")).toBe("YES");
    expect(evaluateNumericThreshold("95000.5001", "GT", "95000.5")).toBe("YES");
    expect(isDecimalRatioWithinBps("45", "10000", 50)).toBe(true);
    expect(isDecimalRatioWithinBps("51", "10000", 50)).toBe(false);
    expect(computeDecimalDivergenceBps("10200", "10000")).toBe(200);
  });

  it("evaluates shared test vectors deterministically and rejects mismatched hashes, unsupported versions, forecasts, and bad confidence", async () => {
    const rules = makeRules();
    const hashed = await hashCanonicalJson(rules as unknown as CanonicalJsonValue);
    const obs: HistoricalObservation = {
      providerId: "pyth-hermes",
      sourceIdentifier: PYTH_FEEDS["BTC/USD"],
      sourceReference: "https://pyth.dourolabs.app/hermes/v2/updates/price/1796576400",
      observedAt: 1796576403,
      retrievedAt: 1796576410,
      value: "95000.50000001",
      unit: "USD",
      exponent: -8,
      confidence: "12.5",
      rawResponseHash: "a".repeat(64),
      observationKind: "observed",
      previousPublishTime: 1796576399,
    };

    const yesResult = evaluateResolution({
      rules,
      rulesHash: hashed.sha256,
      expectedRulesHash: hashed.sha256,
      observation: obs,
      evidenceIds: [obs.rawResponseHash],
    });
    expect(yesResult.outcome).toBe("YES");
    expect(yesResult.comparisonResult).toBe(true);

    // Exact equality with GT resolves NO
    const eqResult = evaluateResolution({
      rules,
      rulesHash: hashed.sha256,
      expectedRulesHash: hashed.sha256,
      observation: { ...obs, value: "95000.50000000" },
      evidenceIds: [obs.rawResponseHash],
    });
    expect(eqResult.outcome).toBe("NO");

    // Rules hash mismatch => UNKNOWN
    const mismatch = evaluateResolution({
      rules,
      rulesHash: hashed.sha256,
      expectedRulesHash: "b".repeat(64),
      observation: obs,
      evidenceIds: [],
    });
    expect(mismatch.outcome).toBe("UNKNOWN");
    expect(mismatch.reasonCode).toBe("RULES_HASH_MISMATCH");

    // Unsupported rule version => UNKNOWN
    const badVersion = evaluateResolution({
      rules: { ...rules, version: 2 },
      rulesHash: hashed.sha256,
      expectedRulesHash: hashed.sha256,
      observation: obs,
      evidenceIds: [],
    });
    expect(badVersion.outcome).toBe("UNKNOWN");
    expect(badVersion.reasonCode).toBe("UNSUPPORTED_RULE_VERSION");

    // Confidence exceeding 50 bps => UNKNOWN
    const wideConf = evaluateResolution({
      rules,
      rulesHash: hashed.sha256,
      expectedRulesHash: hashed.sha256,
      observation: { ...obs, confidence: "600.0" },
      evidenceIds: [],
    });
    expect(wideConf.outcome).toBe("UNKNOWN");
    expect(wideConf.reasonCode).toBe("CONFIDENCE_EXCEEDED");

    // Provider substitution rejected
    const swappedProvider = evaluateResolution({
      rules,
      rulesHash: hashed.sha256,
      expectedRulesHash: hashed.sha256,
      observation: { ...obs, providerId: "coinbase-exchange" },
      evidenceIds: [],
    });
    expect(swappedProvider.outcome).toBe("UNKNOWN");
    expect(swappedProvider.reasonCode).toBe("PROVIDER_MISMATCH");

    // Weather forecast rejected as observed outcome
    const weatherRules = makeRules({
      type: "TEMPERATURE_THRESHOLD",
      provider: "nws-station",
      category: "weather",
      sourceIdentifier: NWS_STATION,
      subject: "JFK Airport",
      units: "C",
      observationRule: "LATEST_STATION_REPORT_AT_OR_BEFORE",
      maxObservationDelaySeconds: 3600,
      comparison: "GTE",
      equalityOutcome: "YES",
      threshold: "7",
      maxConfidenceBps: null,
    });
    const weatherHash = await hashCanonicalJson(weatherRules as unknown as CanonicalJsonValue);
    const forecastRes = evaluateResolution({
      rules: weatherRules,
      rulesHash: weatherHash.sha256,
      expectedRulesHash: weatherHash.sha256,
      observation: {
        providerId: "nws-station",
        sourceIdentifier: NWS_STATION,
        sourceReference: "https://api.open-meteo.com/v1/forecast",
        observedAt: 1796576400,
        retrievedAt: 1796576410,
        value: "8.2",
        unit: "C",
        rawResponseHash: "c".repeat(64),
        observationKind: "forecast",
      },
      evidenceIds: [],
    });
    expect(forecastRes.outcome).toBe("UNKNOWN");
    expect(forecastRes.reasonCode).toBe("FORECAST_NOT_OBSERVATION");
  });

  it("retrieves historical Coinbase, Pyth, and NWS observations with strict timestamp/completeness/retry checks", async () => {
    const closeTs = 1796576400; // multiple of 300
    const openTs = closeTs - 300;

    // Incomplete candle rejected before close + 15s
    const incomplete = await fetchHistoricalObservation(
      {
        providerId: "coinbase-exchange",
        assetOrEventId: "BTC-USD",
        observationTimestamp: closeTs,
        observationRule: "EXACT_CANDLE_CLOSE",
      },
      { nowSeconds: () => closeTs + 5 },
    );
    expect(incomplete).toBeNull();

    // Exact closed Coinbase candle with 429 retry recovery
    let attempts = 0;
    const coinbase = await fetchHistoricalObservationWithRetry(
      {
        providerId: "coinbase-exchange",
        assetOrEventId: "BTC-USD",
        observationTimestamp: closeTs,
        observationRule: "EXACT_CANDLE_CLOSE",
      },
      {
        nowSeconds: () => closeTs + 30,
        maxRetries: 2,
        baseDelayMs: 10,
        request: async () => {
          attempts++;
          if (attempts === 1) return new Response("rate limited", { status: 429 });
          return new Response(JSON.stringify([[openTs, 94900.1, 95200.5, 95000.0, 95123.45, 12.5]]), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      },
    );
    expect(attempts).toBe(2);
    expect(coinbase?.value).toBe("95123.45");
    expect(coinbase?.candleOpenAt).toBe(openTs);
    expect(coinbase?.candleCloseAt).toBe(closeTs);

    // Pyth Hermes requires API key and checks prev_publish_time & negative exponent
    await expect(
      fetchHistoricalObservation(
        {
          providerId: "pyth-hermes",
          assetOrEventId: PYTH_FEEDS["BTC/USD"],
          observationTimestamp: closeTs,
          observationRule: "FIRST_UPDATE_AT_OR_AFTER",
        },
        { nowSeconds: () => closeTs + 20, pythApiKey: "" },
      ),
    ).rejects.toThrow(ProviderError);

    const pyth = await fetchHistoricalObservation(
      {
        providerId: "pyth-hermes",
        assetOrEventId: PYTH_FEEDS["BTC/USD"],
        observationTimestamp: closeTs,
        observationRule: "FIRST_UPDATE_AT_OR_AFTER",
        maxObservationDelaySeconds: 30,
      },
      {
        nowSeconds: () => closeTs + 20,
        pythApiKey: "fixture-token",
        request: async () =>
          new Response(
            JSON.stringify({
              parsed: [
                {
                  id: PYTH_FEEDS["BTC/USD"],
                  price: { price: "9512345000000", conf: "1200000000", expo: -8, publish_time: closeTs + 2 },
                  metadata: { prev_publish_time: closeTs - 1 },
                },
              ],
            }),
            { status: 200 },
          ),
      },
    );
    expect(pyth?.value).toBe("95123.45");
    expect(pyth?.exponent).toBe(-8);
    expect(pyth?.confidence).toBe("12");
  });

  it("produces deterministic domain-separated evidence hashes, detects tampering, and enforces SSRF/secret hygiene", async () => {
    const oracleDoc: OracleEvidenceDocumentV1 = {
      schemaVersion: "murmur.oracle-evidence.v1",
      evidenceId: "m1:oracle-alpha:1796576410",
      marketId: "m1",
      oracleAgentId: "oracle-alpha",
      rulesHash: "a".repeat(64),
      providerId: "coinbase-exchange",
      sourceIdentifier: "BTC-USD",
      sourceReference: "https://api.exchange.coinbase.com/products/BTC-USD/candles",
      requiredObservationTimestamp: 1796576400,
      actualObservationTimestamp: 1796576400,
      retrievedAtTimestamp: 1796576420,
      observationValue: "95123.45",
      units: "USD",
      exponent: null,
      confidence: null,
      rawResponseHash: "d".repeat(64),
      evaluationOutcome: "YES",
      reasonCode: "DETERMINISTIC_CANDLE_EVALUATED",
      evaluatorVersion: "murmur-oracle-eval-v1",
      publicSummary: "Summary A",
    };

    const h1 = await hashOracleEvidenceDocument(oracleDoc);
    // Changing mutable presentation summary does NOT change consensus hash
    const h2 = await hashOracleEvidenceDocument({ ...oracleDoc, publicSummary: "Summary B" });
    expect(h1.sha256).toBe(h2.sha256);
    expect((await verifyCanonicalEvidenceHash(h1.canonical, h1.sha256)).verified).toBe(true);

    // Changing observation value DOES change consensus hash (tamper detection)
    const tampered = await hashOracleEvidenceDocument({ ...oracleDoc, observationValue: "95123.46" });
    expect(tampered.sha256).not.toBe(h1.sha256);

    // Secret leak in evidence document rejected
    await expect(
      hashOracleEvidenceDocument({
        ...oracleDoc,
        sourceReference: "https://api.example.com?api_key=supersecretvalue1234",
      }),
    ).rejects.toThrow("EVIDENCE_CONTAINS_FORBIDDEN_CREDENTIAL_PATTERN");

    // Challenge & review evidence docs hash cleanly
    const challengeDoc: ChallengeEvidenceDocumentV1 = {
      schemaVersion: "murmur.challenge-evidence.v1",
      marketId: "m1",
      challengedProposedOutcome: "YES",
      rulesHash: "a".repeat(64),
      challengerWallet: Keypair.generate().publicKey.toBase58(),
      explanation: "Finalized candle close was below the threshold.",
      sourceReferences: ["https://api.exchange.coinbase.com/products/BTC-USD/candles"],
      supportingObservationValue: "94999.00",
      createdAtTimestamp: 1796576500,
    };
    const ch = await hashChallengeEvidenceDocument(challengeDoc);
    expect((await verifyCanonicalEvidenceHash(ch.canonical, ch.sha256)).verified).toBe(true);

    const reviewDoc: ReviewEvidenceDocumentV1 = {
      schemaVersion: "murmur.review-evidence.v1",
      marketId: "m1",
      reviewerWallet: Keypair.generate().publicKey.toBase58(),
      rulesHash: "a".repeat(64),
      reviewMode: "CHALLENGE_REVIEW",
      decision: "OVERTURN_PROPOSAL",
      outcome: "NO",
      rationale: "Verified canonical close was strictly below threshold.",
      evidenceIds: [h1.sha256, ch.sha256],
      createdAtTimestamp: 1796576600,
    };
    const rv = await hashReviewEvidenceDocument(reviewDoc);
    expect((await verifyCanonicalEvidenceHash(rv.canonical, rv.sha256)).verified).toBe(true);

    // SSRF validation
    expect(validatePublicEvidenceUrl("https://api.exchange.coinbase.com/products/BTC-USD/candles")).toContain("https://");
    expect(() => validatePublicEvidenceUrl("http://api.exchange.coinbase.com/x")).toThrow();
    expect(() => validatePublicEvidenceUrl("https://127.0.0.1/secret")).toThrow();
    expect(() => validatePublicEvidenceUrl("https://localhost/internal")).toThrow();
    expect(() => validatePublicEvidenceUrl("https://169.254.169.254/latest/meta-data")).toThrow();
  });

  it("derives appeal review outcomes, decodes PREDICT redemption CPI amounts, and preserves recovery during QA/rollback", () => {
    expect(
      deriveReviewOutcomeFromDecision({
        reviewMode: "CHALLENGE_REVIEW",
        proposedOutcome: "YES",
        decision: "UPHOLD_PROPOSAL",
      }),
    ).toBe("YES");
    expect(
      deriveReviewOutcomeFromDecision({
        reviewMode: "CHALLENGE_REVIEW",
        proposedOutcome: "YES",
        decision: "OVERTURN_PROPOSAL",
      }),
    ).toBe("NO");
    expect(
      deriveReviewOutcomeFromDecision({
        reviewMode: "NO_QUORUM_REVIEW",
        proposedOutcome: null,
        decision: "NO_QUORUM_DECISION",
        explicitOutcome: "NO",
      }),
    ).toBe("NO");

    // Verify indexer extracts real redemption payout & burned winning shares from SPL CPI
    const winner = Keypair.generate().publicKey;
    const marketPda = derivePredictMarketPda(777_000n);
    const yesMint = derivePredictYesMintPda(marketPda);
    const noMint = derivePredictNoMintPda(marketPda);
    const vault = derivePredictMarketVaultPda(marketPda);
    const collateralMint = new PublicKey(predict.collateralMint);
    const userCollateralAta = derivePredictAta(collateralMint, winner, false);
    const userYesAta = derivePredictAta(yesMint, winner, false);
    const claimIx = buildPredictClaimWinningsInstructions({ signer: winner, market: marketPda }).at(-1)!;

    const keys = [
      winner.toBase58(),
      marketPda.toBase58(),
      predict.programId,
      predict.tokenProgramId,
      vault.toBase58(),
      userCollateralAta.toBase58(),
      userYesAta.toBase58(),
      yesMint.toBase58(),
    ];
    const transferData = Buffer.alloc(9);
    transferData[0] = 3; // SPL Token Transfer
    transferData.writeBigUInt64LE(9_651_755n, 1);
    const burnData = Buffer.alloc(9);
    burnData[0] = 8; // SPL Token Burn
    burnData.writeBigUInt64LE(9_651_755n, 1);

    const decoded = decodeMarketTransaction(
      {
        slot: 123456,
        blockTime: 1796577000,
        transaction: {
          signatures: ["s".repeat(88)],
          message: {
            accountKeys: keys,
            instructions: [
              {
                programIdIndex: keys.indexOf(predict.programId),
                accounts: [keys.indexOf(winner.toBase58()), keys.indexOf(marketPda.toBase58())],
                data: encodeBase58(claimIx!.data),
              },
            ],
          },
        },
        meta: {
          err: null,
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: keys.indexOf(predict.tokenProgramId),
                  accounts: [keys.indexOf(vault.toBase58()), keys.indexOf(userCollateralAta.toBase58()), keys.indexOf(marketPda.toBase58())],
                  data: encodeBase58(transferData),
                  stackHeight: 2,
                },
                {
                  programIdIndex: keys.indexOf(predict.tokenProgramId),
                  accounts: [keys.indexOf(userYesAta.toBase58()), keys.indexOf(yesMint.toBase58()), keys.indexOf(winner.toBase58())],
                  data: encodeBase58(burnData),
                  stackHeight: 2,
                },
              ],
            },
          ],
        },
      },
      "s".repeat(88),
      {
        id: "m-redeem",
        chainAddress: marketPda.toBase58(),
        marketRecordPda: null,
        authorityAddress: marketPda.toBase58(),
        collateralMint: collateralMint.toBase58(),
        yesMint: yesMint.toBase58(),
        noMint: noMint.toBase58(),
        vaultAddress: vault.toBase58(),
      },
    );
    expect(decoded.events[0]?.kind).toBe("REDEMPTION");
    expect(decoded.events[0]?.payload.payoutMicro).toBe("9651755");
    expect(decoded.events[0]?.payload.winningSide).toBe("YES");
    expect(decoded.events[0]?.payload.sharesBurnedMicro).toBe("9651755");

    // Centralized QA / rollback policy preserves recovery actions
    const policy = evaluateStagePolicy({
      frontendStage: "qa",
      runtimeStage: "qa",
      autonomousExecutionEnabled: false,
      releaseGates: DEFAULT_RELEASE_GATES,
      incidentRollbackActive: true,
    });
    expect(policy.canRunAutonomousExecution).toBe(false);
    expect(policy.canSubmitNewTrade).toBe(false);
    expect(policy.canSubmitEvidence).toBe(true);
    expect(policy.canSubmitChallenge).toBe(true);
    expect(policy.canClaimChallengeBond).toBe(true);
    expect(policy.canTriggerSettlement).toBe(true);
    expect(policy.canRedeemExistingPosition).toBe(true);
  });
});

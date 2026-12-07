import {
  ORACLE_COMPARISON_OPERATORS,
  type CommittedResolutionRulesV1,
  type HistoricalObservation,
  type OracleComparisonOperator,
  type ResolutionEvaluation,
} from "./types";
import { evaluateCandleClose } from "./evaluators/candle-close";
import { evaluatePriceDirection } from "./evaluators/price-direction";
import {
  evaluatePriceThreshold,
  ORACLE_EVALUATOR_VERSION,
} from "./evaluators/price-threshold";
import { evaluateWeatherThreshold } from "./evaluators/weather-threshold";
import { evaluateSportsMatchWinner } from "./evaluators/sports-winner";
import { evaluateOfficialRecordCount } from "./evaluators/official-record";

export class ResolutionRuleError extends Error {
  constructor(
    readonly code:
      | "UNSUPPORTED_RULE_VERSION"
      | "INVALID_RESOLUTION_RULES"
      | "RULES_HASH_MISMATCH",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "ResolutionRuleError";
  }
}

const VALID_RULES = new Set([
  "EXACT_CANDLE_CLOSE",
  "FIRST_UPDATE_AT_OR_AFTER",
  "LATEST_STATION_REPORT_AT_OR_BEFORE",
  "MATCH_FINAL_RESULT",
  "DAILY_PUBLICATION_COUNT",
]);
const VALID_TYPES = new Set([
  "PRICE_THRESHOLD",
  "PRICE_DIRECTION",
  "CANDLE_CLOSE",
  "TEMPERATURE_THRESHOLD",
  "SPORTS_MATCH_WINNER",
  "OFFICIAL_RECORD_COUNT",
]);
const VALID_OPERATORS = new Set<string>(ORACLE_COMPARISON_OPERATORS);

export function parseCommittedResolutionRules(
  raw: unknown,
): CommittedResolutionRulesV1 {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ResolutionRuleError("INVALID_RESOLUTION_RULES");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new ResolutionRuleError(
      "UNSUPPORTED_RULE_VERSION",
      `Unsupported resolution rules version: ${String(obj.version)}`,
    );
  }
  if (
    typeof obj.type !== "string" ||
    !VALID_TYPES.has(obj.type) ||
    typeof obj.provider !== "string" ||
    obj.provider.length === 0 ||
    typeof obj.category !== "string" ||
    typeof obj.sourceIdentifier !== "string" ||
    obj.sourceIdentifier.length === 0 ||
    typeof obj.subject !== "string" ||
    obj.timezone !== "UTC" ||
    typeof obj.units !== "string" ||
    obj.decimalPolicy !== "EXACT_DECIMAL" ||
    typeof obj.observationTimestamp !== "number" ||
    !Number.isInteger(obj.observationTimestamp) ||
    obj.observationTimestamp <= 0 ||
    typeof obj.tradingEndTimestamp !== "number" ||
    !Number.isInteger(obj.tradingEndTimestamp) ||
    obj.tradingEndTimestamp <= 0 ||
    typeof obj.observationRule !== "string" ||
    !VALID_RULES.has(obj.observationRule) ||
    typeof obj.maxObservationDelaySeconds !== "number" ||
    !Number.isInteger(obj.maxObservationDelaySeconds) ||
    obj.maxObservationDelaySeconds < 0 ||
    typeof obj.comparison !== "string" ||
    !VALID_OPERATORS.has(obj.comparison) ||
    typeof obj.threshold !== "string" ||
    (obj.equalityOutcome !== "YES" && obj.equalityOutcome !== "NO") ||
    typeof obj.missingDataPolicy !== "string"
  ) {
    throw new ResolutionRuleError("INVALID_RESOLUTION_RULES");
  }

  // Verify equalityOutcome agrees with committed operator
  const op = obj.comparison as OracleComparisonOperator;
  const expectedEquality =
    op === "GTE" || op === "LTE" || op === "EQ" ? "YES" : "NO";
  if (obj.equalityOutcome !== expectedEquality) {
    throw new ResolutionRuleError(
      "INVALID_RESOLUTION_RULES",
      `equalityOutcome (${String(obj.equalityOutcome)}) disagrees with operator ${op}`,
    );
  }

  return {
    version: 1,
    type: obj.type as CommittedResolutionRulesV1["type"],
    provider: obj.provider,
    category: obj.category,
    sourceIdentifier: obj.sourceIdentifier,
    subject: obj.subject,
    timezone: "UTC",
    units: obj.units,
    decimalPolicy: "EXACT_DECIMAL",
    observationTimestamp: obj.observationTimestamp,
    tradingEndTimestamp: obj.tradingEndTimestamp,
    observationRule: obj.observationRule as CommittedResolutionRulesV1["observationRule"],
    maxObservationDelaySeconds: obj.maxObservationDelaySeconds,
    dataAvailabilityGraceSeconds:
      typeof obj.dataAvailabilityGraceSeconds === "number" &&
      Number.isInteger(obj.dataAvailabilityGraceSeconds) &&
      obj.dataAvailabilityGraceSeconds >= 0
        ? obj.dataAvailabilityGraceSeconds
        : 60,
    comparison: op,
    equalityOutcome: obj.equalityOutcome,
    threshold: obj.threshold,
    baselineValue:
      typeof obj.baselineValue === "string" ? obj.baselineValue : null,
    outcomes: ["YES", "NO"],
    missingDataPolicy: obj.missingDataPolicy,
    maxConfidenceBps:
      typeof obj.maxConfidenceBps === "number" &&
      Number.isInteger(obj.maxConfidenceBps) &&
      obj.maxConfidenceBps >= 0
        ? obj.maxConfidenceBps
        : null,
    referenceKind: obj.referenceKind === "forecast" ? "forecast" : "observed",
    sourceUrl: typeof obj.sourceUrl === "string" ? obj.sourceUrl : null,
    coordinates:
      obj.coordinates &&
      typeof obj.coordinates === "object" &&
      typeof (obj.coordinates as { latitude?: unknown }).latitude === "number" &&
      typeof (obj.coordinates as { longitude?: unknown }).longitude === "number"
        ? {
            latitude: (obj.coordinates as { latitude: number }).latitude,
            longitude: (obj.coordinates as { longitude: number }).longitude,
          }
        : null,
  };
}

export function evaluateResolution(params: {
  readonly rules: unknown;
  readonly rulesHash: string;
  readonly expectedRulesHash: string;
  readonly observation: HistoricalObservation | null;
  readonly evidenceIds: readonly string[];
}): ResolutionEvaluation {
  const { rulesHash, expectedRulesHash, observation, evidenceIds } = params;
  if (
    !/^[a-f0-9]{64}$/.test(rulesHash) ||
    !/^[a-f0-9]{64}$/.test(expectedRulesHash) ||
    rulesHash !== expectedRulesHash
  ) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "RULES_HASH_MISMATCH",
      publicSummary:
        "Calculated rules hash does not match the committed on-chain MarketRecord rules hash.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }

  let rules: CommittedResolutionRulesV1;
  try {
    rules = parseCommittedResolutionRules(params.rules);
  } catch (error) {
    const code =
      error instanceof ResolutionRuleError
        ? error.code
        : "INVALID_RESOLUTION_RULES";
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: code,
      publicSummary: `Committed resolution rules failed validation (${code}).`,
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }

  if (!observation) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "OBSERVATION_MISSING",
      publicSummary:
        "Required historical observation is unavailable from the committed provider.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }

  if (observation.providerId !== rules.provider) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "PROVIDER_MISMATCH",
      publicSummary: `Observation provider ${observation.providerId} does not match committed provider ${rules.provider}.`,
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (observation.sourceIdentifier !== rules.sourceIdentifier) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "SOURCE_IDENTIFIER_MISMATCH",
      publicSummary: `Observation source ${observation.sourceIdentifier} does not match committed ${rules.sourceIdentifier}.`,
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (observation.unit !== rules.units) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "UNIT_MISMATCH",
      publicSummary: `Observation unit ${observation.unit} does not match committed ${rules.units}.`,
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }

  if (rules.type === "OFFICIAL_RECORD_COUNT") {
    return evaluateOfficialRecordCount({ rules, rulesHash, observation, evidenceIds });
  }
  if (rules.type === "SPORTS_MATCH_WINNER") {
    return evaluateSportsMatchWinner({ rules, rulesHash, observation, evidenceIds });
  }
  if (rules.type === "TEMPERATURE_THRESHOLD") {
    return evaluateWeatherThreshold({ rules, rulesHash, observation, evidenceIds });
  }
  if (rules.type === "PRICE_DIRECTION") {
    return evaluatePriceDirection({ rules, rulesHash, observation, evidenceIds });
  }
  if (
    rules.type === "CANDLE_CLOSE" ||
    (rules.type === "PRICE_THRESHOLD" &&
      rules.observationRule === "EXACT_CANDLE_CLOSE")
  ) {
    return evaluateCandleClose({ rules, rulesHash, observation, evidenceIds });
  }
  return evaluatePriceThreshold({ rules, rulesHash, observation, evidenceIds });
}

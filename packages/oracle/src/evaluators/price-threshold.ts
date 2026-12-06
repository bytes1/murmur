import {
  evaluateNumericThreshold,
  isDecimalRatioWithinBps,
  normalizeFixedPointDecimal,
  type CommittedResolutionRulesV1,
  type HistoricalObservation,
  type ResolutionEvaluation,
} from "../types";

export const ORACLE_EVALUATOR_VERSION = "murmur-oracle-eval-v1";

export function evaluatePriceThreshold(params: {
  readonly rules: CommittedResolutionRulesV1;
  readonly rulesHash: string;
  readonly observation: HistoricalObservation;
  readonly evidenceIds: readonly string[];
}): ResolutionEvaluation {
  const { rules, rulesHash, observation, evidenceIds } = params;
  if (observation.observationKind === "forecast") {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "FORECAST_NOT_OBSERVATION",
      publicSummary: "Forecast data cannot resolve an objective price market.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  const offset = observation.observedAt - rules.observationTimestamp;
  if (rules.observationRule === "FIRST_UPDATE_AT_OR_AFTER") {
    if (offset < 0 || offset > rules.maxObservationDelaySeconds) {
      return {
        outcome: "UNKNOWN",
        rulesHash,
        observationValue: observation.value,
        observationTimestamp: observation.observedAt,
        evidenceIds,
        reasonCode: "OBSERVATION_OUT_OF_WINDOW",
        publicSummary: `Observation timestamp ${observation.observedAt} is outside [${rules.observationTimestamp}, ${rules.observationTimestamp + rules.maxObservationDelaySeconds}].`,
        evaluatorVersion: ORACLE_EVALUATOR_VERSION,
      };
    }
    if (
      observation.previousPublishTime !== undefined &&
      observation.previousPublishTime >= rules.observationTimestamp
    ) {
      return {
        outcome: "UNKNOWN",
        rulesHash,
        observationValue: observation.value,
        observationTimestamp: observation.observedAt,
        evidenceIds,
        reasonCode: "NOT_FIRST_UPDATE_AT_OR_AFTER",
        publicSummary:
          "Provider metadata indicates an earlier update existed at or after the committed timestamp.",
        evaluatorVersion: ORACLE_EVALUATOR_VERSION,
      };
    }
  } else if (rules.observationRule === "EXACT_CANDLE_CLOSE") {
    if (offset !== 0) {
      return {
        outcome: "UNKNOWN",
        rulesHash,
        observationValue: observation.value,
        observationTimestamp: observation.observedAt,
        evidenceIds,
        reasonCode: "CANDLE_TIMESTAMP_MISMATCH",
        publicSummary: `Candle close timestamp ${observation.observedAt} does not equal required ${rules.observationTimestamp}.`,
        evaluatorVersion: ORACLE_EVALUATOR_VERSION,
      };
    }
  } else {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "UNSUPPORTED_OBSERVATION_RULE",
      publicSummary: `Unsupported price observation rule ${rules.observationRule}.`,
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }

  let normalizedValue: string;
  let normalizedThreshold: string;
  try {
    normalizedValue = normalizeFixedPointDecimal(observation.value);
    normalizedThreshold = normalizeFixedPointDecimal(rules.threshold);
  } catch {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "INVALID_DECIMAL_OBSERVATION",
      publicSummary: "Observation or threshold decimal representation is invalid.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }

  if (normalizedValue === "0" || normalizedValue.startsWith("-")) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      observationValue: normalizedValue,
      observationTimestamp: observation.observedAt,
      evidenceIds,
      reasonCode: "NON_POSITIVE_PRICE",
      publicSummary: "Price observation must be strictly positive.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }

  if (rules.maxConfidenceBps !== null) {
    if (
      !observation.confidence ||
      !isDecimalRatioWithinBps(
        observation.confidence,
        normalizedValue,
        rules.maxConfidenceBps,
      )
    ) {
      return {
        outcome: "UNKNOWN",
        rulesHash,
        observationValue: normalizedValue,
        observationTimestamp: observation.observedAt,
        evidenceIds,
        reasonCode: "CONFIDENCE_EXCEEDED",
        publicSummary: `Observation confidence interval exceeded committed limit of ${rules.maxConfidenceBps} bps.`,
        evaluatorVersion: ORACLE_EVALUATOR_VERSION,
      };
    }
  }

  const outcome = evaluateNumericThreshold(
    normalizedValue,
    rules.comparison,
    normalizedThreshold,
  );
  return {
    outcome,
    rulesHash,
    observationValue: normalizedValue,
    observationTimestamp: observation.observedAt,
    comparisonResult: outcome === "YES",
    evidenceIds,
    reasonCode: "DETERMINISTIC_THRESHOLD_EVALUATED",
    publicSummary: `${rules.subject} observed at ${normalizedValue} ${rules.units} (threshold ${rules.comparison} ${normalizedThreshold} ${rules.units}) => ${outcome}.`,
    evaluatorVersion: ORACLE_EVALUATOR_VERSION,
  };
}

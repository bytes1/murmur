import {
  evaluateNumericThreshold,
  normalizeFixedPointDecimal,
  type CommittedResolutionRulesV1,
  type HistoricalObservation,
  type ResolutionEvaluation,
} from "../types";
import { ORACLE_EVALUATOR_VERSION } from "./price-threshold";

export function evaluateCandleClose(params: {
  readonly rules: CommittedResolutionRulesV1;
  readonly rulesHash: string;
  readonly observation: HistoricalObservation;
  readonly evidenceIds: readonly string[];
}): ResolutionEvaluation {
  const { rules, rulesHash, observation, evidenceIds } = params;
  if (rules.observationRule !== "EXACT_CANDLE_CLOSE") {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "OBSERVATION_RULE_MISMATCH",
      publicSummary: "Candle close evaluator requires EXACT_CANDLE_CLOSE rule.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (observation.observedAt !== rules.observationTimestamp) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      observationValue: observation.value,
      observationTimestamp: observation.observedAt,
      evidenceIds,
      reasonCode: "CANDLE_CLOSE_TIMESTAMP_MISMATCH",
      publicSummary: `Candle close ${observation.observedAt} does not equal required ${rules.observationTimestamp}.`,
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (
    observation.candleOpenAt !== undefined &&
    observation.candleCloseAt !== undefined &&
    (observation.candleCloseAt !== rules.observationTimestamp ||
      observation.candleOpenAt >= observation.candleCloseAt)
  ) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      observationValue: observation.value,
      observationTimestamp: observation.observedAt,
      evidenceIds,
      reasonCode: "INCOMPLETE_OR_MALFORMED_CANDLE",
      publicSummary: "Candle open/close interval is malformed or incomplete.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (observation.retrievedAt < rules.observationTimestamp) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "CANDLE_NOT_YET_CLOSED",
      publicSummary: "Candle was retrieved before its committed close timestamp.",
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
      publicSummary: "Candle close value or threshold is not a valid decimal.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (normalizedValue === "0" || normalizedValue.startsWith("-")) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "NON_POSITIVE_PRICE",
      publicSummary: "Exchange candle close must be strictly positive.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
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
    reasonCode: "DETERMINISTIC_CANDLE_EVALUATED",
    publicSummary: `${rules.provider} ${rules.sourceIdentifier} finalized close ${normalizedValue} ${rules.units} (${rules.comparison} ${normalizedThreshold}) => ${outcome}.`,
    evaluatorVersion: ORACLE_EVALUATOR_VERSION,
  };
}

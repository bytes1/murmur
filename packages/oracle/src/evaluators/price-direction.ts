import {
  evaluateNumericThreshold,
  normalizeFixedPointDecimal,
  type CommittedResolutionRulesV1,
  type HistoricalObservation,
  type ResolutionEvaluation,
} from "../types";
import { ORACLE_EVALUATOR_VERSION } from "./price-threshold";

export function evaluatePriceDirection(params: {
  readonly rules: CommittedResolutionRulesV1;
  readonly rulesHash: string;
  readonly observation: HistoricalObservation;
  readonly evidenceIds: readonly string[];
}): ResolutionEvaluation {
  const { rules, rulesHash, observation, evidenceIds } = params;
  const baseline = rules.baselineValue ?? rules.threshold;
  const offset = observation.observedAt - rules.observationTimestamp;
  const validTime =
    rules.observationRule === "EXACT_CANDLE_CLOSE"
      ? offset === 0
      : rules.observationRule === "FIRST_UPDATE_AT_OR_AFTER"
        ? offset >= 0 && offset <= rules.maxObservationDelaySeconds
        : false;
  if (!validTime) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      observationValue: observation.value,
      observationTimestamp: observation.observedAt,
      evidenceIds,
      reasonCode: "OBSERVATION_OUT_OF_WINDOW",
      publicSummary: `Observation timestamp ${observation.observedAt} is outside committed direction window.`,
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  let normalizedValue: string;
  let normalizedBaseline: string;
  try {
    normalizedValue = normalizeFixedPointDecimal(observation.value);
    normalizedBaseline = normalizeFixedPointDecimal(baseline);
  } catch {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "INVALID_DECIMAL_OBSERVATION",
      publicSummary: "Price direction observation or baseline is not a valid decimal.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  const outcome = evaluateNumericThreshold(
    normalizedValue,
    rules.comparison,
    normalizedBaseline,
  );
  return {
    outcome,
    rulesHash,
    observationValue: normalizedValue,
    observationTimestamp: observation.observedAt,
    comparisonResult: outcome === "YES",
    evidenceIds,
    reasonCode: "DETERMINISTIC_DIRECTION_EVALUATED",
    publicSummary: `${rules.subject} moved to ${normalizedValue} ${rules.units} vs baseline ${normalizedBaseline} (${rules.comparison}) => ${outcome}.`,
    evaluatorVersion: ORACLE_EVALUATOR_VERSION,
  };
}

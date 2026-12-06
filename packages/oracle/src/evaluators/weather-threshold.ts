import {
  evaluateNumericThreshold,
  normalizeFixedPointDecimal,
  type CommittedResolutionRulesV1,
  type HistoricalObservation,
  type ResolutionEvaluation,
} from "../types";
import { ORACLE_EVALUATOR_VERSION } from "./price-threshold";

export function evaluateWeatherThreshold(params: {
  readonly rules: CommittedResolutionRulesV1;
  readonly rulesHash: string;
  readonly observation: HistoricalObservation;
  readonly evidenceIds: readonly string[];
}): ResolutionEvaluation {
  const { rules, rulesHash, observation, evidenceIds } = params;
  if (
    observation.observationKind === "forecast" ||
    observation.observationKind === "reanalysis"
  ) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "FORECAST_NOT_OBSERVATION",
      publicSummary:
        "Weather resolution requires an actual station observation, not a forecast or reanalysis.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (rules.observationRule !== "LATEST_STATION_REPORT_AT_OR_BEFORE") {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "OBSERVATION_RULE_MISMATCH",
      publicSummary: `Unsupported weather observation rule ${rules.observationRule}.`,
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  const offset = observation.observedAt - rules.observationTimestamp;
  if (offset > 0 || offset < -rules.maxObservationDelaySeconds) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      observationValue: observation.value,
      observationTimestamp: observation.observedAt,
      evidenceIds,
      reasonCode: "STATION_OBSERVATION_OUT_OF_WINDOW",
      publicSummary: `Station report timestamp ${observation.observedAt} is outside [${rules.observationTimestamp - rules.maxObservationDelaySeconds}, ${rules.observationTimestamp}].`,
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
      publicSummary: "Observed temperature or threshold is not a valid decimal.",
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
    reasonCode: "DETERMINISTIC_WEATHER_EVALUATED",
    publicSummary: `Station ${rules.sourceIdentifier} observed ${normalizedValue} ${rules.units} (${rules.comparison} ${normalizedThreshold} ${rules.units}) => ${outcome}.`,
    evaluatorVersion: ORACLE_EVALUATOR_VERSION,
  };
}

import {
  evaluateNumericThreshold,
  normalizeFixedPointDecimal,
  type CommittedResolutionRulesV1,
  type HistoricalObservation,
  type ResolutionEvaluation,
} from "../types";
import { ORACLE_EVALUATOR_VERSION } from "./price-threshold";

export function evaluateOfficialRecordCount(params: {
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
        "Politics resolution requires an official published government record, not a forecast.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (rules.observationRule !== "DAILY_PUBLICATION_COUNT") {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "OBSERVATION_RULE_MISMATCH",
      publicSummary: `Unsupported official record observation rule ${rules.observationRule}.`,
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (
    observation.sanitizedSnapshot &&
    typeof observation.sanitizedSnapshot.dailyTotalDocuments === "number" &&
    observation.sanitizedSnapshot.dailyTotalDocuments <= 0
  ) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "DAILY_ISSUE_NOT_PUBLISHED",
      publicSummary:
        "No daily Federal Register issue was published on the target date (holiday or delayed publication).",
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
      publicSummary: "Observed official record count is not a valid fixed-point value.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (!/^\d+$/.test(normalizedValue)) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      observationValue: normalizedValue,
      observationTimestamp: observation.observedAt,
      evidenceIds,
      reasonCode: "INVALID_RECORD_COUNT",
      publicSummary: `Expected non-negative integer document count, received ${normalizedValue}.`,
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
    reasonCode: "DETERMINISTIC_OFFICIAL_RECORD_EVALUATED",
    publicSummary: `Official ${rules.provider} record ${rules.sourceIdentifier} published ${normalizedValue} ${rules.units} (${rules.comparison} ${normalizedThreshold}) => ${outcome}.`,
    evaluatorVersion: ORACLE_EVALUATOR_VERSION,
  };
}

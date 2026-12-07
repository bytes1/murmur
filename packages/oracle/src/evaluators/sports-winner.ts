import {
  evaluateNumericThreshold,
  normalizeFixedPointDecimal,
  type CommittedResolutionRulesV1,
  type HistoricalObservation,
  type ResolutionEvaluation,
} from "../types";
import { ORACLE_EVALUATOR_VERSION } from "./price-threshold";

export function evaluateSportsMatchWinner(params: {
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
        "Sports resolution requires a completed official match result, not a pre-game schedule.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (rules.observationRule !== "MATCH_FINAL_RESULT") {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "OBSERVATION_RULE_MISMATCH",
      publicSummary: `Unsupported sports observation rule ${rules.observationRule}.`,
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }
  if (observation.sanitizedSnapshot?.completed === false) {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      evidenceIds,
      reasonCode: "MATCH_NOT_FINAL",
      publicSummary:
        "Official scoreboard does not report the match as final/completed yet.",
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
      publicSummary: "Observed match result encoding is not a valid fixed-point value.",
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }

  if (normalizedValue !== "0" && normalizedValue !== "1") {
    return {
      outcome: "UNKNOWN",
      rulesHash,
      observationValue: normalizedValue,
      observationTimestamp: observation.observedAt,
      evidenceIds,
      reasonCode: "AMBIGUOUS_MATCH_RESULT",
      publicSummary: `Expected binary match win value 0 or 1, received ${normalizedValue}.`,
      evaluatorVersion: ORACLE_EVALUATOR_VERSION,
    };
  }

  const outcome = evaluateNumericThreshold(
    normalizedValue,
    rules.comparison,
    normalizedThreshold,
  );
  const scoreDetail =
    observation.sanitizedSnapshot &&
    typeof observation.sanitizedSnapshot.teamScore === "string" &&
    typeof observation.sanitizedSnapshot.opponentScore === "string"
      ? ` (${String(observation.sanitizedSnapshot.teamName ?? rules.subject)} ${observation.sanitizedSnapshot.teamScore} - ${observation.sanitizedSnapshot.opponentScore} ${String(observation.sanitizedSnapshot.opponentName ?? "Opponent")})`
      : "";

  return {
    outcome,
    rulesHash,
    observationValue: normalizedValue,
    observationTimestamp: observation.observedAt,
    comparisonResult: outcome === "YES",
    evidenceIds,
    reasonCode: "DETERMINISTIC_SPORTS_EVALUATED",
    publicSummary: `Official ${rules.provider} final result for ${rules.subject}${scoreDetail}: win=${normalizedValue} (${rules.comparison} ${normalizedThreshold}) => ${outcome}.`,
    evaluatorVersion: ORACLE_EVALUATOR_VERSION,
  };
}

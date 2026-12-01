/**
 * @murmur/runtime server entrypoint skeleton (Part 01).
 * Full Hono API, pg-boss worker, Prisma migrations, boot key/card assertions,
 * and SSE outbox are implemented in Part 03.
 */

import {
  listExecutionAgentDerivationPaths,
  SOLANA_SERVER_BOUNDARY_MARKER,
} from "@murmur/solana/server";
import { loadRuntimeStageConfig, evaluateRuntimeRequestPolicy } from "./policies/index.js";

export function createRuntimeBootstrapSummary(
  env: Record<string, string | undefined> = process.env,
) {
  const stageConfig = loadRuntimeStageConfig(env);
  const policy = evaluateRuntimeRequestPolicy({ config: stageConfig });
  return {
    service: "@murmur/runtime",
    boundary: SOLANA_SERVER_BOUNDARY_MARKER,
    stage: stageConfig.runtimeStage,
    autonomousExecutionEnabled: stageConfig.autonomousExecutionEnabled,
    canRunAutonomousExecution: policy.canRunAutonomousExecution,
    configuredAgentCount: listExecutionAgentDerivationPaths().length,
  };
}

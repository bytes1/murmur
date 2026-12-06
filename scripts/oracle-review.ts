/**
 * Minimal Authorized Independent Appeal Reviewer CLI (Part 11 Section 28).
 * Inspects markets awaiting review, displays the full immutable review package,
 * and prepares an unsigned `resolve_challenge` transaction for external wallet signing.
 *
 * Usage:
 *   pnpm --filter @murmur/runtime exec tsx ../../scripts/oracle-review.ts --list
 *   pnpm --filter @murmur/runtime exec tsx ../../scripts/oracle-review.ts --inspect <marketId>
 */
import { resolve } from "node:path";
import { createMurmurDatabase } from "@murmur/database";
import { HttpSolanaRpcClient } from "@murmur/solana/client";
import { loadLocalEnvFallback, parseRuntimeConfig } from "../apps/runtime/src/config";
import {
  createAppealReviewService,
  parseOracleRuntimeConfig,
} from "../apps/runtime/src/oracle";

async function main() {
  const args = process.argv.slice(2);
  const repoRoot = resolve(import.meta.dirname, "..");
  const env = { ...loadLocalEnvFallback(repoRoot), ...process.env };
  const runtime = parseRuntimeConfig(env);
  const oracleConfig = parseOracleRuntimeConfig(env);
  const db = createMurmurDatabase(runtime.database);
  const rpc = new HttpSolanaRpcClient({ endpoint: runtime.orbitflareRpcUrl });
  const reviewService = createAppealReviewService({
    db,
    runtime,
    config: oracleConfig,
    rpc,
  });

  try {
    if (args.includes("--list") || args.length === 0) {
      const walletIdx = args.indexOf("--wallet");
      const wallet = walletIdx >= 0 ? args[walletIdx + 1] : undefined;
      const reviews = await reviewService.listMarketsAwaitingReview(wallet);
      console.log(JSON.stringify({ stage: runtime.appStage, pendingReviews: reviews }, null, 2));
      return;
    }

    const inspectIdx = args.indexOf("--inspect");
    if (inspectIdx >= 0) {
      const marketId = args[inspectIdx + 1];
      if (!marketId) throw new Error("Missing <marketId> after --inspect.");
      const pkg = await reviewService.buildReviewPackage(marketId);
      console.log(JSON.stringify(pkg, null, 2));
      return;
    }

    throw new Error("Supported flags: --list [--wallet <pubkey>] | --inspect <marketId>");
  } finally {
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

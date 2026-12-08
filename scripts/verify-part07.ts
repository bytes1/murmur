import { createMurmurDatabaseFromEnv } from "@murmur/database";
import { createCoinbaseProvider, createPythProvider, createWeatherProvider } from "@murmur/data-providers";
import { loadLocalEnvFallback } from "../apps/runtime/src/config";
import { parseWorkflowConfig } from "../apps/runtime/src/workflows/config";
import { createResearchModel, runAttributedResearch } from "../apps/runtime/src/workflows/research";
import { validateProposal } from "../apps/runtime/src/workflows/proposals";

async function main() {
  const env = { ...loadLocalEnvFallback(process.cwd()), ...process.env };
  const config = parseWorkflowConfig({ ...env, ENABLE_WEATHER_DISCOVERY: "true" });
  const providers = [createCoinbaseProvider(config.assets), createWeatherProvider(),
    ...(config.pythKey ? [createPythProvider(config.pythUrl, config.pythKey, config.assets)] : [])];
  const now = new Date();
  const checked = await Promise.allSettled(providers.map(async (provider) => {
    const events = await provider.discoverEvents(now);
    console.log(JSON.stringify({ provider: provider.id, futureEvents: events.map(({ subject, observationTimestampUtc, reference, historicalCheck }) => ({
      subject, observationTimestampUtc, reference, historicalCheck,
    })) }));
    return events;
  }));
  for (const [index, result] of checked.entries()) {
    if (result.status === "rejected") console.log(JSON.stringify({ provider: providers[index]!.id, result: String(result.reason) }));
  }
  if (!config.pythKey) console.log("Pyth: no configured key; authenticated historical read withheld.");
  const model = createResearchModel(config);
  const sample = checked.flatMap((result) => result.status === "fulfilled" ? result.value : [])[0];
  if (!model || !sample) console.log("Sage/Atlas: blocked by missing AI credential or provider event.");
  else {
    try {
      const { assessment: research, model: assessor } = await runAttributedResearch(model, sample, config);
      console.log(JSON.stringify({ role: "sage", model: assessor, suitable: research.suitable, confidenceBps: research.confidenceBps }));
      if (research.suitable) {
        const draft = await model.propose(sample, research, config.liquidityMicro);
        const proposal = await validateProposal(sample, draft, config);
        console.log(JSON.stringify({ role: "atlas", question: draft.question, rulesHash: proposal.rulesHash, canonicalKey: proposal.canonicalKey }));
      }
    } catch (error) {
      console.log(JSON.stringify({ model: model.id, result: "unverified", errorType: error instanceof Error ? error.name : "unknown",
        statusCode: typeof error === "object" && error && "statusCode" in error ? error.statusCode : undefined }));
    }
  }
  const db = createMurmurDatabaseFromEnv(env);
  try {
    const [all, sources] = await Promise.all([db.inspectSchemas(), db.prisma.sourceEvent.count()]);
    console.log(JSON.stringify({ databaseSchemaIsolation: all.isolated, sourceRows: sources, operation: "read-only" }));
  } finally { await db.disconnect(); }
}

main().catch((error: unknown) => {
  console.error("Part 07 probe failed", error instanceof Error ? error.name : "unknown");
  process.exitCode = 1;
});

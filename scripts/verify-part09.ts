import { resolve } from "node:path";
import { createMurmurDatabaseFromEnv } from "../packages/database/src/index";
import { createCoinbaseProvider } from "../packages/data-providers/src/index";
import { decodeBase64ToBytes, decodePredictMarketAccount, decodeSplTokenAccountAmount, deriveAgentAttestationPda, derivePredictAta,
  deriveProtocolConfigPda, HttpSolanaRpcClient, MURMUR_PROGRAM_ID, PREDICT_DEVNET_CONFIG as predict,
  PublicKey, SOLANA_DEVNET_GENESIS_HASH, SolanaHttpRpcError } from "../packages/solana/src/client/index";
import { loadLocalEnvFallback, parseRuntimeConfig } from "../apps/runtime/src/config";
import { indexedMarketWhere } from "../apps/runtime/src/indexer";
import { decodeMarketTransaction } from "../apps/runtime/src/indexer/decode";
import { parseWorkflowConfig } from "../apps/runtime/src/workflows/config";
import { workflowLanguageModel } from "../apps/runtime/src/workflows/research";
import { createDecisionModel } from "../apps/runtime/src/trading/strategy";

type HistoricalTransaction = {
  transaction: { message: { accountKeys: string[]; instructions: { programIdIndex: number; accounts: number[] }[] } };
  meta: { loadedAddresses?: { writable: string[]; readonly: string[] } };
};

async function probePredict(rpc: HttpSolanaRpcClient) {
  const signatures = await rpc.call<{ signature: string; err: unknown }[]>("getSignaturesForAddress", [predict.programId,
    { limit: 5, commitment: "finalized" }]);
  for (const { signature, err } of signatures) {
    if (err !== null) continue;
    const tx = await rpc.call<HistoricalTransaction | null>("getTransaction", [signature,
      { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 0 }]);
    if (!tx?.meta) continue;
    const message = tx.transaction.message;
    const keys = [...message.accountKeys, ...(tx.meta.loadedAddresses?.writable ?? []), ...(tx.meta.loadedAddresses?.readonly ?? [])];
    const candidates = [...new Set(message.instructions.filter((ix) => keys[ix.programIdIndex] === predict.programId)
      .flatMap((ix) => ix.accounts.slice(0, 3).map((index) => keys[index]).filter((key): key is string => !!key)))];
    if (!candidates.length) continue;
    const { value } = await rpc.getMultipleAccountsBase64(candidates);
    for (const [index, account] of value.entries()) {
      if (account?.owner !== predict.programId) continue;
      let state;
      try { state = decodePredictMarketAccount(decodeBase64ToBytes(account.data[0])); } catch { continue; }
      const chainAddress = candidates[index]!;
      const result = decodeMarketTransaction(tx, signature, { id: "external-predict-probe", chainAddress, marketRecordPda: null,
        authorityAddress: state.authority.toBase58(), collateralMint: state.collateralMint.toBase58(),
        yesMint: state.yesMint.toBase58(), noMint: state.noMint.toBase58(), vaultAddress: state.vault.toBase58() });
      if (result.events.length) {
        console.log(JSON.stringify({ externalPredictSample: signature, chainAddress, events: result.events }));
        if (result.events.some((event) => event.kind === "SWAP")) return;
      }
    }
  }
  console.log(JSON.stringify({ externalPredictSignaturesChecked: signatures.length, supportedSwapFound: false }));
}

async function main() {
  const env = { ...loadLocalEnvFallback(resolve(import.meta.dirname, "..")), ...process.env };
  const config = parseRuntimeConfig(env);
  const db = createMurmurDatabaseFromEnv(env);
  const rpc = new HttpSolanaRpcClient({ endpoint: config.orbitflareRpcUrl, maxRateLimitRetries: 2 });
  try {
    if (await rpc.getGenesisHash() !== SOLANA_DEVNET_GENESIS_HASH) throw new Error("DEVNET_REQUIRED");
    const [[chain, marketCount, ledger], agents] = await Promise.all([
      Promise.all([
        rpc.getMultipleAccountsBase64([predict.programId, MURMUR_PROGRAM_ID, deriveProtocolConfigPda()[0].toBase58()]),
        db.prisma.market.count({ where: indexedMarketWhere(config.appStage) }),
        db.prisma.$queryRaw<{ installed: boolean }[]>`SELECT to_regclass('public."MarketIndexCheckpoint"') IS NOT NULL AS installed`,
      ]),
      db.prisma.agent.findMany({ where: { id: { in: ["bull", "bear"] } }, select: { id: true, solanaPublicKey: true,
        dailySpendCapMicro: true, maxTradeMicro: true, capability: true } }),
    ]);
    const installed = ledger[0]?.installed === true;
    const indexed = installed ? await Promise.all([db.prisma.marketIndexCheckpoint.count(),
      db.prisma.trade.count({ where: { confirmation: "FINALIZED" } }), db.prisma.priceSnapshot.count({ where: { source: "OBSERVED_AMM" } })]) : null;
    console.log(JSON.stringify({ stage: config.appStage, autonomousExecution: config.autonomousExecutionEnabled, network: "solana-devnet",
      predictExecutable: chain.value[0]?.executable === true, murmurExecutable: chain.value[1]?.executable === true,
      protocolConfigPresent: chain.value[2]?.owner === MURMUR_PROGRAM_ID, eligibleMarketRecords: marketCount,
      indexSchemaInstalled: installed, indexedMarkets: indexed?.[0] ?? null, indexedTrades: indexed?.[1] ?? null, observedSnapshots: indexed?.[2] ?? null }));
    for (const agent of agents) {
      if (!agent.solanaPublicKey) continue;
      const wallet = new PublicKey(agent.solanaPublicKey);
      const collateral = derivePredictAta(new PublicKey(predict.collateralMint), wallet, false);
      const [attestation] = deriveAgentAttestationPda(wallet);
      const [sol, accounts, evaluations, confirmed] = await Promise.all([
        rpc.getBalance(wallet.toBase58()), rpc.getMultipleAccountsBase64([collateral.toBase58(), attestation.toBase58()]),
        db.prisma.agentDecision.count({ where: { agentId: agent.id, decisionType: { endsWith: "-v1" } } }),
        db.prisma.transactionIntent.count({ where: { actorAgentId: agent.id, actionType: "AGENT_TRADE", status: "CONFIRMED" } }),
      ]);
      const ata = accounts.value[0];
      console.log(JSON.stringify({ agent: agent.id, wallet: wallet.toBase58(), assignedCapability: agent.capability,
        attestationPresent: accounts.value[1]?.owner === MURMUR_PROGRAM_ID, availableSolLamports: sol,
        availableCollateralMicro: ata?.owner === predict.tokenProgramId ? decodeSplTokenAccountAmount(decodeBase64ToBytes(ata.data[0])).toString() : ata ? null : "0",
        dailySpendCapMicro: agent.dailySpendCapMicro, maxTradeMicro: agent.maxTradeMicro, evaluations, confirmed }));
    }
    if (process.argv.includes("--predict-history")) await probePredict(rpc);
    const roles = (["bull", "bear"] as const).filter((agent) => process.argv.includes("--model") || process.argv.includes(`--model=${agent}`));
    if (roles.length) {
      const workflow = parseWorkflowConfig(env);
      const model = workflowLanguageModel(workflow);
      if (!model) throw new Error("TRADING_MODEL_NOT_CONFIGURED");
      const [event] = await createCoinbaseProvider(["BTC/USD"]).discoverEvents();
      if (!event) throw new Error("FRESH_SOURCE_UNAVAILABLE");
      const evidence = [event.reference, event.historicalCheck].map(({ rawBytesSha256, value, unit, observedAtUtc }) =>
        ({ id: rawBytesSha256, value, unit, observedAtUtc }));
      const decide = createDecisionModel(model);
      for (const agent of roles) {
        const decision = await decide(agent, { subject: event.subject, observationAt: event.observationTimestampUtc, evidence,
          market: null, note: "Read-only source probe. No market price, executable quote or owned position is available." });
        if (decision.action !== "HOLD" || decision.evidenceIds.some((id) => !evidence.some((item) => item.id === id))) {
          throw new Error("MODEL_PROBE_REQUIRES_EVIDENCE_BACKED_HOLD");
        }
        console.log(JSON.stringify({ agent, model: `${workflow.aiProvider}/${workflow.aiModel}`, structuredAction: decision.action, verifiedEvidenceIds: decision.evidenceIds.length }));
      }
    }
  } finally { await db.disconnect(); }
}

main().catch((error: unknown) => {
  const status = error && typeof error === "object" && "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : undefined;
  console.error("Part 09 read-only verification failed.", error instanceof Error ? error.name : "UNKNOWN",
    error instanceof SolanaHttpRpcError ? { method: error.method, code: error.code, status: error.httpStatus } : status ?? "");
  process.exitCode = 1;
});

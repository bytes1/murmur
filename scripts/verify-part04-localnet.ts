/**
 * Part 04 End-to-End Integration Verification against:
 * 1. Cloned live devnet PREDICT pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`)
 *    + Metaplex (`metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s`)
 *    + Compiled Part 04 Murmur Anchor program (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`)
 *    on local `solana-test-validator` (`http://127.0.0.1:8899`)
 * 2. Live NeonDB (`DATABASE_URL` pooled + `DATABASE_URL_UNPOOLED` direct)
 *
 * Uses pure HTTP JSON-RPC (`HttpSolanaRpcClient` — ZERO WebSockets).
 * Cleans up only its own synthetic test rows from NeonDB at exit.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGENT_CAPABILITY_BITS,
  parseHumanAmountToMicro,
} from "@murmur/core";
import { createMurmurDatabase } from "@murmur/database";
import { createDefaultMarketEngineRegistry } from "@murmur/market-engine";
import {
  HttpSolanaRpcClient,
  MURMUR_ACCOUNT_SIZES,
  MURMUR_AUTHORITY_MODE,
  MURMUR_PROGRAM_ID,
  PREDICT_DEVNET_CONFIG,
  PublicKey,
  Transaction,
  buildCreateMarketInstructions,
  buildInitializeConfigInstruction,
  buildUpdateConfigInstruction,
  buildUpsertAgentAttestationInstruction,
  confirmTransactionHttpOnly,
  decodeBase64ToBytes,
  decodeMarketRecordAccount,
  decodePredictMarketAccount,
  decodeProtocolConfigAccount,
  decodeSplTokenAccountAmount,
  deriveBondVaultPda,
  derivePredictAta,
  deriveProtocolConfigPda,
  encodeBytesToBase64,
} from "@murmur/solana/client";
import { Keypair, encodeBase58 } from "@murmur/solana/server";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
} from "@solana/spl-token";
import { loadLocalEnvFallback, parseRuntimeConfig } from "../apps/runtime/src/config";
import { GovernedMarketService } from "../apps/runtime/src/markets/service";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LOCALNET_RPC_URL = "http://127.0.0.1:8899";

async function airdropAndConfirm(
  rpc: HttpSolanaRpcClient,
  pubkey: PublicKey,
  lamports: number,
): Promise<void> {
  const sig = await rpc.call<string>("requestAirdrop", [
    pubkey.toBase58(),
    lamports,
  ]);
  const height = await rpc.getBlockHeight("confirmed");
  const res = await confirmTransactionHttpOnly({
    rpc,
    signature: sig,
    lastValidBlockHeight: height + 150,
    policy: { pollIntervalMs: 300, maxTimeoutMs: 20_000 },
  });
  if (res.status !== "confirmed") {
    throw new Error(`Airdrop failed for ${pubkey.toBase58()}: ${res.status}`);
  }
}

async function sendSignedIxsHttp(
  rpc: HttpSolanaRpcClient,
  feePayer: Keypair,
  signers: Keypair[],
  ixs: Parameters<Transaction["add"]>,
): Promise<{
  ok: boolean;
  signature: string;
  unitsConsumed?: number;
  serializedBytes: number;
  error?: string;
}> {
  const { blockhash, lastValidBlockHeight } =
    await rpc.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: feePayer.publicKey,
    recentBlockhash: blockhash,
  });
  tx.add(...ixs);

  const uniqueSigners = Array.from(
    new Map(
      [feePayer, ...signers].map((k) => [k.publicKey.toBase58(), k]),
    ).values(),
  );
  tx.sign(...uniqueSigners);
  const raw = tx.serialize();
  const base64 = encodeBytesToBase64(raw);
  const signature = encodeBase58(tx.signatures[0]!.signature!);

  const sim = await rpc.simulateTransactionBase64(base64, {
    commitment: "confirmed",
    sigVerify: true,
    replaceRecentBlockhash: false,
  });
  if (sim.err) {
    return {
      ok: false,
      signature,
      unitsConsumed: sim.unitsConsumed,
      serializedBytes: raw.length,
      error: `${JSON.stringify(sim.err)} | ${(sim.logs ?? []).slice(-3).join(" ; ")}`,
    };
  }

  await rpc.sendTransactionBase64(base64, {
    skipPreflight: true,
    preflightCommitment: "confirmed",
    maxRetries: 0,
  });
  const poll = await confirmTransactionHttpOnly({
    rpc,
    signature,
    lastValidBlockHeight,
    policy: { pollIntervalMs: 300, maxTimeoutMs: 25_000 },
    resendRawTxBase64: base64,
  });
  if (poll.status !== "confirmed") {
    return {
      ok: false,
      signature,
      unitsConsumed: sim.unitsConsumed,
      serializedBytes: raw.length,
      error: poll.status === "failed" ? poll.error : poll.status,
    };
  }
  return {
    ok: true,
    signature,
    unitsConsumed: sim.unitsConsumed,
    serializedBytes: raw.length,
  };
}

async function mintLocalMusdc(
  rpc: HttpSolanaRpcClient,
  mintAuth: Keypair,
  recipient: PublicKey,
  amountMicro: bigint,
): Promise<void> {
  const collateralMint = new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint);
  const ata = derivePredictAta(collateralMint, recipient, false);
  const res = await sendSignedIxsHttp(rpc, mintAuth, [], [
    createAssociatedTokenAccountIdempotentInstruction(
      mintAuth.publicKey,
      ata,
      recipient,
      collateralMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createMintToInstruction(
      collateralMint,
      ata,
      mintAuth.publicKey,
      amountMicro,
      [],
      TOKEN_PROGRAM_ID,
    ),
  ]);
  if (!res.ok) {
    throw new Error(`Failed minting local mUSDC: ${res.error}`);
  }
}

async function main() {
  const env = { ...loadLocalEnvFallback(REPO_ROOT), ...process.env };
  const config = parseRuntimeConfig(env);
  const db = createMurmurDatabase(config.database);
  const rpc = new HttpSolanaRpcClient({ endpoint: LOCALNET_RPC_URL });

  const runSuffix = `part04-localnet-${Date.now()}`;
  const canonicalProposalKey = `qa:btc-above-100k:${runSuffix}`;
  let createdDbMarketId: string | null = null;
  let createdProposalKey: string | null = null;

  try {
    console.log("=== 1. Verify Localnet Cloned Programs ===");
    for (const [label, addr] of [
      ["Murmur", MURMUR_PROGRAM_ID],
      ["PREDICT", PREDICT_DEVNET_CONFIG.programId],
      ["Metaplex", PREDICT_DEVNET_CONFIG.metaplexMetadataProgramId],
    ]) {
      const info = await rpc.getAccountInfoBase64(addr, "confirmed");
      if (!info.value?.executable) {
        throw new Error(`${label} (${addr}) not executable on localnet!`);
      }
      console.log(`  OK ${label}: ${addr}`);
    }

    const mintAuthPath = resolve(
      REPO_ROOT,
      "wallets/localnet-spike/mint-auth-keypair.json",
    );
    const mintAuth = Keypair.fromSecretKey(
      Uint8Array.from(JSON.parse(readFileSync(mintAuthPath, "utf8"))),
    );

    const admin = mintAuth;
    const attester = Keypair.generate();
    const appealAuthority = Keypair.generate();
    const treasuryWallet = Keypair.generate();
    const outsider = Keypair.generate();
    const atlas = Keypair.generate();
    const mint = Keypair.generate();
    const bull = Keypair.generate();
    const oracleAlpha = Keypair.generate();
    const oracleBeta = Keypair.generate();
    const oracleGamma = Keypair.generate();

    await Promise.all([
      airdropAndConfirm(rpc, mintAuth.publicKey, 5_000_000_000),
      airdropAndConfirm(rpc, attester.publicKey, 2_000_000_000),
      airdropAndConfirm(rpc, outsider.publicKey, 2_000_000_000),
      airdropAndConfirm(rpc, atlas.publicKey, 5_000_000_000),
      airdropAndConfirm(rpc, mint.publicKey, 5_000_000_000),
      airdropAndConfirm(rpc, bull.publicKey, 5_000_000_000),
    ]);

    await mintLocalMusdc(rpc, mintAuth, mint.publicKey, parseHumanAmountToMicro("500"));
    await mintLocalMusdc(rpc, mintAuth, bull.publicKey, parseHumanAmountToMicro("200"));

    console.log("\n=== 2. ProtocolConfig Initialization & Authorization Guards ===");
    const badAtaIx = buildInitializeConfigInstruction({
      admin: admin.publicKey,
      attester: attester.publicKey,
      appealAuthority: appealAuthority.publicKey,
      treasuryWallet: treasuryWallet.publicKey,
      treasuryCollateralAta: outsider.publicKey, // non-canonical ATA MUST fail
    });
    const badAtaRes = await sendSignedIxsHttp(rpc, admin, [], [badAtaIx]);
    if (badAtaRes.ok) throw new Error("Expected non-canonical treasury ATA to be rejected!");
    console.log("  OK non-canonical treasury ATA rejected");

    const initIx = buildInitializeConfigInstruction({
      admin: admin.publicKey,
      attester: attester.publicKey,
      appealAuthority: appealAuthority.publicKey,
      treasuryWallet: treasuryWallet.publicKey,
    });
    const initRes = await sendSignedIxsHttp(rpc, admin, [], [initIx]);
    if (!initRes.ok) throw new Error(`initialize_config failed: ${initRes.error}`);
    console.log(
      `  OK initialize_config: sig=${initRes.signature} cu=${initRes.unitsConsumed} bytes=${initRes.serializedBytes}`,
    );

    const [configPda] = deriveProtocolConfigPda();
    const cfgRaw = await rpc.getAccountInfoBase64(configPda.toBase58());
    const decodedCfg = decodeProtocolConfigAccount(decodeBase64ToBytes(cfgRaw.value!.data[0]));
    if (decodedCfg.authorityMode !== MURMUR_AUTHORITY_MODE.PDA) {
      throw new Error("Config authorityMode is not PDA!");
    }
    if (!decodedCfg.reserved.every((b) => b === 0)) {
      throw new Error("ProtocolConfig _reserved tail is not zero-initialized!");
    }

    // Unauthorized update_config must fail
    const unauthUpdateIx = buildUpdateConfigInstruction({
      admin: outsider.publicKey,
      attester: attester.publicKey,
      appealAuthority: appealAuthority.publicKey,
      treasuryWallet: treasuryWallet.publicKey,
      creationPaused: true,
      minChallengeWindowSeconds: 60,
      maxChallengeWindowSeconds: 86_400,
      defaultChallengeWindowSeconds: 300,
      defaultInitialVoteWindowSeconds: 600,
      defaultAppealWindowSeconds: 600,
      defaultChallengeBondMicro: 10_000_000n,
      maxAuthorityFundLamports: 100_000_000n,
    });
    const unauthUpdateRes = await sendSignedIxsHttp(rpc, outsider, [], [unauthUpdateIx]);
    if (unauthUpdateRes.ok) throw new Error("Expected unauthorized update_config to fail!");
    console.log("  OK unauthorized update_config rejected");

    console.log("\n=== 3. AgentAttestation Upsert, Monotonic Revision & Revocation ===");
    const nowUnix = Math.floor(Date.now() / 1_000);
    const idHash = Uint8Array.from(createHash("sha256").update("qa-atlas-identity").digest());
    const regCommit = Uint8Array.from(createHash("sha256").update("concordium:testnet:12802,0").digest());

    // Non-attester rejected
    const fakeAttIx = buildUpsertAgentAttestationInstruction({
      payer: outsider.publicKey,
      attester: outsider.publicKey,
      wallet: atlas.publicKey,
      identityHash: idHash,
      registryCommitment: regCommit,
      capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
      expiresAtUnix: nowUnix + 3600,
      active: true,
      revision: 1n,
    });
    const fakeAttRes = await sendSignedIxsHttp(rpc, outsider, [], [fakeAttIx]);
    if (fakeAttRes.ok) throw new Error("Expected non-attester upsert to be rejected!");
    console.log("  OK unauthorized upsert_agent_attestation rejected");

    // Local validator fixtures for creator, trader and assigned council.
    for (const [label, kp, cap] of [
      ["atlas", atlas, AGENT_CAPABILITY_BITS.CREATE],
      ["bull", bull, AGENT_CAPABILITY_BITS.TRADE],
      ["oracle-alpha", oracleAlpha, AGENT_CAPABILITY_BITS.VOTE],
      ["oracle-beta", oracleBeta, AGENT_CAPABILITY_BITS.VOTE],
      ["oracle-gamma", oracleGamma, AGENT_CAPABILITY_BITS.VOTE],
    ] as const) {
      const attIx = buildUpsertAgentAttestationInstruction({
        payer: attester.publicKey,
        attester: attester.publicKey,
        wallet: kp.publicKey,
        identityHash: idHash,
        registryCommitment: regCommit,
        capabilityMask: cap,
        expiresAtUnix: nowUnix + 3600,
        active: true,
        revision: 1n,
      });
      const r = await sendSignedIxsHttp(rpc, attester, [], [attIx]);
      if (!r.ok) throw new Error(`Attestation upsert failed for ${label}: ${r.error}`);
      console.log(`  OK attested ${label} (rev=1, cap=${cap}): cu=${r.unitsConsumed}`);
    }

    // Stale revision replay (rev=1 again) rejected
    const staleIx = buildUpsertAgentAttestationInstruction({
      payer: attester.publicKey,
      attester: attester.publicKey,
      wallet: atlas.publicKey,
      identityHash: idHash,
      registryCommitment: regCommit,
      capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
      expiresAtUnix: nowUnix + 7200,
      active: true,
      revision: 1n,
    });
    const staleRes = await sendSignedIxsHttp(rpc, attester, [], [staleIx]);
    if (staleRes.ok) throw new Error("Expected stale attestation revision to be rejected!");
    console.log("  OK stale attestation revision replay rejected");

    // Revoke Atlas (rev=2, active=false), verify create_market fails, then reactivate (rev=3)
    const revokeIx = buildUpsertAgentAttestationInstruction({
      payer: attester.publicKey,
      attester: attester.publicKey,
      wallet: atlas.publicKey,
      identityHash: idHash,
      registryCommitment: regCommit,
      capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
      expiresAtUnix: nowUnix + 3600,
      active: false,
      revision: 2n,
    });
    const revokeRes = await sendSignedIxsHttp(rpc, attester, [], [revokeIx]);
    if (!revokeRes.ok) throw new Error(`Revoke failed: ${revokeRes.error}`);

    const rulesHashHex = createHash("sha256").update(`rules:${runSuffix}`).digest("hex");
    const dummySeed = Uint8Array.from(createHash("sha256").update(`revoked:${runSuffix}`).digest());
    const revokedCreate = buildCreateMarketInstructions({
      payer: atlas.publicKey,
      creator: atlas.publicKey,
      marketSeed: dummySeed,
      marketId: 9_999_001n,
      endTsUnix: nowUnix + 900,
      observationTsUnix: nowUnix + 900,
      name: "Should fail revoked",
      initialPriceBps: 5000,
      rulesHash: Uint8Array.from(Buffer.from(rulesHashHex, "hex")),
      oracleMembers: [oracleAlpha.publicKey, oracleBeta.publicKey, oracleGamma.publicKey],
      authorityFundLamports: 45_000_000n,
      isQaMarket: true,
    });
    const revokedCreateRes = await sendSignedIxsHttp(
      rpc,
      atlas,
      [],
      revokedCreate.instructions,
    );
    if (revokedCreateRes.ok) {
      throw new Error("Expected revoked Atlas to be blocked from create_market!");
    }
    console.log("  OK revoked Atlas blocked from create_market");

    // Non-CREATE capability (Bull = TRADE) blocked from create_market
    const bullCreate = buildCreateMarketInstructions({
      payer: bull.publicKey,
      creator: bull.publicKey,
      marketSeed: dummySeed,
      marketId: 9_999_002n,
      endTsUnix: nowUnix + 900,
      observationTsUnix: nowUnix + 900,
      name: "Should fail cap",
      initialPriceBps: 5000,
      rulesHash: Uint8Array.from(Buffer.from(rulesHashHex, "hex")),
      oracleMembers: [oracleAlpha.publicKey, oracleBeta.publicKey, oracleGamma.publicKey],
      authorityFundLamports: 45_000_000n,
      isQaMarket: true,
    });
    const bullCreateRes = await sendSignedIxsHttp(
      rpc,
      bull,
      [],
      bullCreate.instructions,
    );
    if (bullCreateRes.ok) {
      throw new Error("Expected TRADE-only Bull to be blocked from create_market!");
    }
    console.log("  OK TRADE-only agent blocked from create_market");

    // Re-activate Atlas (rev=3)
    const reactivateIx = buildUpsertAgentAttestationInstruction({
      payer: attester.publicKey,
      attester: attester.publicKey,
      wallet: atlas.publicKey,
      identityHash: idHash,
      registryCommitment: regCommit,
      capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
      expiresAtUnix: nowUnix + 3600,
      active: true,
      revision: 3n,
    });
    const reactivateRes = await sendSignedIxsHttp(rpc, attester, [], [reactivateIx]);
    if (!reactivateRes.ok) throw new Error(`Reactivate failed: ${reactivateRes.error}`);

    // Appeal authority conflict rejected
    const conflictCreate = buildCreateMarketInstructions({
      payer: atlas.publicKey,
      creator: atlas.publicKey,
      marketSeed: dummySeed,
      marketId: 9_999_003n,
      endTsUnix: nowUnix + 900,
      observationTsUnix: nowUnix + 900,
      name: "Conflict council",
      initialPriceBps: 5000,
      rulesHash: Uint8Array.from(Buffer.from(rulesHashHex, "hex")),
      oracleMembers: [appealAuthority.publicKey, oracleBeta.publicKey, oracleGamma.publicKey],
      authorityFundLamports: 45_000_000n,
      isQaMarket: true,
    });
    const conflictRes = await sendSignedIxsHttp(
      rpc,
      atlas,
      [],
      conflictCreate.instructions,
    );
    if (conflictRes.ok) {
      throw new Error("Expected appeal authority in oracle council to be rejected!");
    }
    console.log("  OK appeal-authority/oracle-council conflict rejected");

    console.log("\n=== 4. GovernedMarketService + NeonDB + PDA Market Creation ===");
    const marketService = new GovernedMarketService({
      db,
      rpc,
      appStage: "qa",
      qaAllowlist: [atlas.publicKey.toBase58()],
    });

    const endAt = new Date((nowUnix + 900) * 1_000);
    const created = await marketService.createGovernedMarket({
      canonicalProposalKey,
      proposerAgentId: "atlas",
      category: "crypto",
      title: "QA Part 04: BTC-USD 5m close above 100000.00?",
      upstreamShortName: "QA BTC > $100k (Part 04)?",
      description: "Automated localnet Part 04 verification market.",
      tradingEndAtUtc: endAt,
      observationAtUtc: endAt,
      resolutionRulesJson: {
        provider: "coinbase-5m-candle",
        symbol: "BTC-USD",
        operator: "GT",
        thresholdDecimal: "100000.00",
      },
      canonicalRulesText: `{"operator":"GT","provider":"coinbase-5m-candle","symbol":"BTC-USD","thresholdDecimal":"100000.00"}`,
      rulesHashHex,
      initialProbabilityBps: 5000,
      plannedLiquidityMicro: parseHumanAmountToMicro("50"),
      oracleMembers: [
        oracleAlpha.publicKey.toBase58(),
        oracleBeta.publicKey.toBase58(),
        oracleGamma.publicKey.toBase58(),
      ],
      creatorKeypair: atlas,
      payerKeypair: mint, // Verify split Atlas CREATE + Mint SOL-funding signer works inside 1,232 bytes!
      isQaMarket: true,
      isSmokeTest: true,
      confirmationPolicy: { pollIntervalMs: 300, maxTimeoutMs: 25_000 },
    });
    createdDbMarketId = created.marketId;
    createdProposalKey = canonicalProposalKey;

    console.log("  OK Governed PDA market created (split creator+payer):", {
      marketId: created.marketId,
      upstreamAddress: created.reference.upstreamAddress,
      marketRecordPda: created.reference.marketRecordPda,
      authorityAddress: created.reference.authorityAddress,
      serializedByteLength: created.serializedByteLength,
      simulatedUnitsConsumed: created.simulatedUnitsConsumed,
      fundedRentLamports: created.fundedRentLamports.toString(10),
    });

    // Verify MarketRecord on-chain (510 bytes, rulesHash, PDA authority, zero _reserved, NO bond vault!)
    const recordInfo = await rpc.getAccountInfoBase64(created.reference.marketRecordPda!);
    const decodedRecord = decodeMarketRecordAccount(
      decodeBase64ToBytes(recordInfo.value!.data[0]),
    );
    if (recordInfo.value!.data[0] && decodeBase64ToBytes(recordInfo.value!.data[0]).length !== MURMUR_ACCOUNT_SIZES.marketRecord) {
      throw new Error("MarketRecord byte length mismatch!");
    }
    if (Buffer.from(decodedRecord.rulesHash).toString("hex") !== rulesHashHex) {
      throw new Error("Immutable rulesHash mismatch on MarketRecord!");
    }
    const [bondVaultPda] = deriveBondVaultPda(
      new PublicKey(created.reference.marketRecordPda!),
    );
    const bondVaultInfo = await rpc.getAccountInfoBase64(bondVaultPda.toBase58());
    if (bondVaultInfo.value !== null) {
      throw new Error("Challenge bond vault MUST NOT be initialized during create_market!");
    }
    const authInfo = await rpc.getAccountInfoBase64(created.reference.authorityAddress!);
    if (
      authInfo.value &&
      (authInfo.value.owner !== "11111111111111111111111111111111" ||
        decodeBase64ToBytes(authInfo.value.data[0]).length !== 0)
    ) {
      throw new Error("market_authority PDA must be zero-data System Program-owned!");
    }
    const upstreamRaw = await rpc.getAccountInfoBase64(created.reference.upstreamAddress);
    const decodedUpstream = decodePredictMarketAccount(
      decodeBase64ToBytes(upstreamRaw.value!.data[0]),
    );
    if (decodedUpstream.authority.toBase58() !== created.reference.authorityAddress) {
      throw new Error("PREDICT Market.authority does not match Murmur PDA authority!");
    }
    console.log("  OK verified MarketRecord (510B), zero-data PDA authority, rulesHash, and zero lazy bond vault");

    // Verify duplicate market creation is blocked both in NeonDB service AND on-chain
    const dupService = await marketService.createGovernedMarket({
      canonicalProposalKey,
      proposerAgentId: "atlas",
      category: "crypto",
      title: "Duplicate attempt",
      upstreamShortName: "QA BTC > $100k (Part 04)?",
      description: "Duplicate",
      tradingEndAtUtc: endAt,
      observationAtUtc: endAt,
      resolutionRulesJson: {},
      canonicalRulesText: "{}",
      rulesHashHex,
      initialProbabilityBps: 5000,
      plannedLiquidityMicro: parseHumanAmountToMicro("50"),
      oracleMembers: [
        oracleAlpha.publicKey.toBase58(),
        oracleBeta.publicKey.toBase58(),
        oracleGamma.publicKey.toBase58(),
      ],
      creatorKeypair: atlas,
      isQaMarket: true,
      isSmokeTest: true,
    });
    if (!dupService.alreadyExisted) {
      throw new Error("Expected duplicate createGovernedMarket to return alreadyExisted=true!");
    }
    const dupChain = buildCreateMarketInstructions({
      payer: atlas.publicKey,
      creator: atlas.publicKey,
      marketSeed: Uint8Array.from(Buffer.from(created.reference.marketSeedHex!, "hex")),
      marketId: BigInt(created.reference.marketId),
      endTsUnix: nowUnix + 900,
      observationTsUnix: nowUnix + 900,
      name: "Duplicate chain",
      initialPriceBps: 5000,
      rulesHash: Uint8Array.from(Buffer.from(rulesHashHex, "hex")),
      oracleMembers: [oracleAlpha.publicKey, oracleBeta.publicKey, oracleGamma.publicKey],
      authorityFundLamports: 45_000_000n,
      isQaMarket: true,
    });
    const dupChainRes = await sendSignedIxsHttp(rpc, atlas, [], dupChain.instructions);
    if (dupChainRes.ok) {
      throw new Error("Expected duplicate on-chain market_seed creation to fail!");
    }
    console.log("  OK duplicate market creation rejected (both NeonDB idempotent & on-chain PDA init)");

    console.log("\n=== 5. Separate Mint Liquidity Funding & Idempotency ===");
    const funded = await marketService.fundGovernedMarket({
      marketId: created.marketId,
      funderAgentId: "mint",
      mintKeypair: mint,
      collateralMicro: parseHumanAmountToMicro("50"),
      confirmationPolicy: { pollIntervalMs: 300, maxTimeoutMs: 25_000 },
    });
    if (funded.reconciledLiquidityMicro !== 50_000_000n || !funded.publishedAtUtc) {
      throw new Error("Expected market funded to 50 mUSDC and published!");
    }
    const fundedRetry = await marketService.fundGovernedMarket({
      marketId: created.marketId,
      funderAgentId: "mint",
      mintKeypair: mint,
      collateralMicro: parseHumanAmountToMicro("50"),
    });
    if (!fundedRetry.alreadyFunded) {
      throw new Error("Expected repeated fundGovernedMarket to return alreadyFunded=true!");
    }
    console.log("  OK Mint funded 50 mUSDC & published; duplicate retry skipped cleanly");

    console.log("\n=== 6. Full MarketEngine AMM Lifecycle (Quote, Buy, Slippage, Sell, Positions, Withdraw, Claim Plan) ===");
    const registry = createDefaultMarketEngineRegistry({ rpc });
    const engine = registry.resolveOrReject("AMM");

    const liveState = await engine.getMarket(created.reference);
    console.log("  MarketState:", {
      yesPriceBps: liveState.yesPriceBps,
      noPriceBps: liveState.noPriceBps,
      liquidityMicro: liveState.liquidityMicro.toString(10),
      totalLpSharesQ48: liveState.totalLpSharesQ48.toString(10),
    });

    // Helper to execute an unsigned ExecutionPlan built by MarketEngine
    const execPlan = async (
      plan: { serializedTransactionBase64?: string },
      signer: Keypair,
    ) => {
      const tx = Transaction.from(
        Buffer.from(plan.serializedTransactionBase64!, "base64"),
      );
      tx.sign(signer);
      const raw = tx.serialize();
      const base64 = encodeBytesToBase64(raw);
      const sig = encodeBase58(tx.signatures[0]!.signature!);
      const sim = await rpc.simulateTransactionBase64(base64, {
        commitment: "confirmed",
        sigVerify: true,
        replaceRecentBlockhash: false,
      });
      if (sim.err) {
        return {
          ok: false,
          sig,
          cu: sim.unitsConsumed,
          bytes: raw.length,
          err: JSON.stringify(sim.err),
        };
      }
      await rpc.sendTransactionBase64(base64, { skipPreflight: true, maxRetries: 0 });
      const { lastValidBlockHeight } = await rpc.getLatestBlockhash("confirmed");
      const poll = await confirmTransactionHttpOnly({
        rpc,
        signature: sig,
        lastValidBlockHeight: lastValidBlockHeight + 50,
        policy: { pollIntervalMs: 300, maxTimeoutMs: 25_000 },
      });
      return {
        ok: poll.status === "confirmed",
        sig,
        cu: sim.unitsConsumed,
        bytes: raw.length,
        err: poll.status === "failed" ? poll.error : undefined,
      };
    };

    // 6a. BUY YES (5 mUSDC)
    const buyYesQuote = await engine.getQuote({
      reference: created.reference,
      side: "YES",
      action: "BUY",
      amountInMicro: parseHumanAmountToMicro("5"),
      maxSlippageBps: 100,
    });
    const buyYesPlan = await engine.buildTrade({
      reference: created.reference,
      side: "YES",
      action: "BUY",
      amountInMicro: buyYesQuote.amountInMicro,
      maxSlippageBps: 100,
      minOutMicro: buyYesQuote.minOutMicro,
      wallet: bull.publicKey.toBase58(),
    });
    const buyYesExec = await execPlan(buyYesPlan, bull);
    if (!buyYesExec.ok) throw new Error(`BUY YES failed: ${buyYesExec.err}`);

    const [posAfterBuyYes] = await engine.getPositions(bull.publicKey.toBase58(), [
      created.reference,
    ]);
    const creatorFeeAta = derivePredictAta(
      new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint),
      new PublicKey(created.reference.authorityAddress!),
      true,
    );
    const creatorFeeInfo = await rpc.getAccountInfoBase64(creatorFeeAta.toBase58());
    const creatorFeeBal = decodeSplTokenAccountAmount(
      decodeBase64ToBytes(creatorFeeInfo.value!.data[0]),
    );
    console.log("  OK BUY YES (5 mUSDC):", {
      quotedOut: buyYesQuote.expectedOutMicro.toString(10),
      actualYesOut: posAfterBuyYes!.yesSharesMicro.toString(10),
      creatorFeeCollected: creatorFeeBal.toString(10),
      cu: buyYesExec.cu,
      bytes: buyYesExec.bytes,
    });
    if (creatorFeeBal !== 50_000n) {
      throw new Error(`Expected 50,000 micro-mUSDC creator fee, got ${creatorFeeBal}`);
    }

    // 6b. Slippage protection test: unrealistic minOutMicro MUST be rejected
    const badSlippagePlan = await engine.buildTrade({
      reference: created.reference,
      side: "YES",
      action: "BUY",
      amountInMicro: parseHumanAmountToMicro("2"),
      maxSlippageBps: 100,
      minOutMicro: parseHumanAmountToMicro("100"), // impossible output
      wallet: bull.publicKey.toBase58(),
    });
    const badSlippageExec = await execPlan(badSlippagePlan, bull);
    if (badSlippageExec.ok) {
      throw new Error("Expected impossible slippage minOutMicro to fail on-chain!");
    }
    console.log("  OK slippage protection rejected excessive minOutMicro on-chain");

    // 6c. SELL YES (2 YES shares)
    const bullUsdcAta = derivePredictAta(
      new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint),
      bull.publicKey,
      false,
    );
    const usdcBeforeSell = decodeSplTokenAccountAmount(
      decodeBase64ToBytes((await rpc.getAccountInfoBase64(bullUsdcAta.toBase58())).value!.data[0]),
    );
    const sellYesQuote = await engine.getQuote({
      reference: created.reference,
      side: "YES",
      action: "SELL",
      amountInMicro: parseHumanAmountToMicro("2"),
      maxSlippageBps: 150,
    });
    const sellYesPlan = await engine.buildTrade({
      reference: created.reference,
      side: "YES",
      action: "SELL",
      amountInMicro: sellYesQuote.amountInMicro,
      maxSlippageBps: 150,
      minOutMicro: sellYesQuote.minOutMicro,
      wallet: bull.publicKey.toBase58(),
    });
    const sellYesExec = await execPlan(sellYesPlan, bull);
    if (!sellYesExec.ok) throw new Error(`SELL YES failed: ${sellYesExec.err}`);
    const usdcAfterSell = decodeSplTokenAccountAmount(
      decodeBase64ToBytes((await rpc.getAccountInfoBase64(bullUsdcAta.toBase58())).value!.data[0]),
    );
    console.log("  OK SELL YES (2 YES):", {
      quotedUsdcOut: sellYesQuote.expectedOutMicro.toString(10),
      actualUsdcOut: (usdcAfterSell - usdcBeforeSell).toString(10),
      cu: sellYesExec.cu,
      bytes: sellYesExec.bytes,
    });

    // 6d. BUY NO (4 mUSDC) + SELL NO (1.5 NO)
    const buyNoQuote = await engine.getQuote({
      reference: created.reference,
      side: "NO",
      action: "BUY",
      amountInMicro: parseHumanAmountToMicro("4"),
      maxSlippageBps: 100,
    });
    const buyNoPlan = await engine.buildTrade({
      reference: created.reference,
      side: "NO",
      action: "BUY",
      amountInMicro: buyNoQuote.amountInMicro,
      maxSlippageBps: 100,
      minOutMicro: buyNoQuote.minOutMicro,
      wallet: bull.publicKey.toBase58(),
    });
    const buyNoExec = await execPlan(buyNoPlan, bull);
    if (!buyNoExec.ok) throw new Error(`BUY NO failed: ${buyNoExec.err}`);

    const sellNoQuote = await engine.getQuote({
      reference: created.reference,
      side: "NO",
      action: "SELL",
      amountInMicro: parseHumanAmountToMicro("1.5"),
      maxSlippageBps: 150,
    });
    const sellNoPlan = await engine.buildTrade({
      reference: created.reference,
      side: "NO",
      action: "SELL",
      amountInMicro: sellNoQuote.amountInMicro,
      maxSlippageBps: 150,
      minOutMicro: sellNoQuote.minOutMicro,
      wallet: bull.publicKey.toBase58(),
    });
    const sellNoExec = await execPlan(sellNoPlan, bull);
    if (!sellNoExec.ok) throw new Error(`SELL NO failed: ${sellNoExec.err}`);
    console.log("  OK BUY NO & SELL NO executed cleanly:", {
      buyNoCu: buyNoExec.cu,
      sellNoCu: sellNoExec.cu,
    });

    // 6e. Mint LP position retrieval & 25% liquidity withdrawal
    const [mintPosBefore] = await engine.getPositions(mint.publicKey.toBase58(), [
      created.reference,
    ]);
    if (!mintPosBefore || mintPosBefore.lpSharesQ48 <= 0n) {
      throw new Error("Expected Mint to hold positive LP shares!");
    }
    const burnShares = mintPosBefore.lpSharesQ48 / 4n;
    const withdrawPlan = await engine.withdrawLiquidity({
      reference: created.reference,
      wallet: mint.publicKey.toBase58(),
      sharesToBurnQ48: burnShares,
    });
    const withdrawExec = await execPlan(withdrawPlan, mint);
    if (!withdrawExec.ok) {
      throw new Error(`withdraw_liquidity failed: ${withdrawExec.err}`);
    }
    const [mintPosAfter] = await engine.getPositions(mint.publicKey.toBase58(), [
      created.reference,
    ]);
    console.log("  OK LP withdraw_liquidity (25%):", {
      sharesBefore: mintPosBefore.lpSharesQ48.toString(10),
      sharesAfter: mintPosAfter!.lpSharesQ48.toString(10),
      yesReceived: mintPosAfter!.yesSharesMicro.toString(10),
      noReceived: mintPosAfter!.noSharesMicro.toString(10),
      cu: withdrawExec.cu,
      bytes: withdrawExec.bytes,
    });

    // 6f. Claim winnings transaction construction check (unsigned builder verification only)
    const claimPlan = await engine.buildClaim(
      created.reference,
      bull.publicKey.toBase58(),
    );
    if (!claimPlan.fitsLegacyPacketLimit || claimPlan.serializedByteLength > 1232) {
      throw new Error("Claim transaction exceeds legacy packet limit!");
    }
    console.log("  OK buildClaim unsigned tx verified:", {
      bytes: claimPlan.serializedByteLength,
      cu: claimPlan.estimatedComputeUnits,
    });

    // 6g. Final NeonDB reconciliation check
    const reconciled = await marketService.reconcileMarketFromChain(created.marketId);
    console.log("  OK NeonDB reconciled from chain:", {
      liquidityMicro: reconciled.liquidityMicro.toString(10),
      yesPriceBps: reconciled.yesPriceBps,
      onchainStatus: reconciled.onchainStatus,
    });

    console.log("\n=== ALL PART 04 LOCALNET + NEONDB VERIFICATION CHECKS PASSED ===");
  } finally {
    // Clean up only synthetic test rows created by this run from NeonDB.
    if (createdDbMarketId) {
      await db.prisma.activityEvent
        .deleteMany({ where: { marketId: createdDbMarketId } })
        .catch(() => undefined);
      await db.prisma.priceSnapshot
        .deleteMany({ where: { marketId: createdDbMarketId } })
        .catch(() => undefined);
      await db.prisma.treasuryAllocation
        .deleteMany({ where: { marketId: createdDbMarketId } })
        .catch(() => undefined);
      await db.prisma.transactionIntent
        .deleteMany({
          where: {
            OR: [
              { marketId: createdDbMarketId },
              ...(createdProposalKey
                ? [{ idempotencyKey: `market:create:${createdProposalKey}` }]
                : []),
            ],
          },
        })
        .catch(() => undefined);
      await db.prisma.market
        .delete({ where: { id: createdDbMarketId } })
        .catch(() => undefined);
    }
    if (createdProposalKey) {
      await db.prisma.marketProposal
        .delete({ where: { canonicalKey: createdProposalKey } })
        .catch(() => undefined);
    }
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error("Part 04 localnet verification failed:", err);
  process.exit(1);
});

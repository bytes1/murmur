import { describe, expect, it } from "vitest";
import { deriveOracleChainPhase, ORACLE_ACTIVITY_EVENT_KINDS } from "@murmur/oracle";
import {
  MURMUR_ACCOUNT_SIZES,
  MURMUR_DISCRIMINATORS,
  MURMUR_PROGRAM_ID,
  MURMUR_PROGRAM_IDL,
  PREDICT_DEVNET_CONFIG,
  PREDICT_DISCRIMINATORS,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  Transaction,
  buildChallengeResolutionInstruction,
  buildClaimChallengeBondInstruction,
  buildCreateMarketInstructions,
  buildEscalateExpiredInstruction,
  buildFinalizeResolutionInstruction,
  buildResolveChallengeInstruction,
  buildSubmitOracleVoteInstruction,
  challengeBondDisposition,
  decodeAgentAttestationAccount,
  decodeChallengeRecordAccount,
  decodeMarketRecordAccount,
  decodeOracleVoteAccount,
  decodeProtocolConfigAccount,
  deriveChallengeRecordPda,
  deriveMarketAuthorityPda,
  deriveMarketRecordPda,
  derivePredictMarketPda,
  deriveProtocolConfigPda,
  encodeBase58,
  fitSplitPayerMarketName,
  measureAndAssertLegacyTxSize,
  HttpSolanaRpcClient,
} from "@murmur/solana/client";
import { Keypair } from "@murmur/solana/server";
import original from "../contracts/solana/tests/fixtures/part04-murmur-idl.json";
import fixtures from "../contracts/solana/tests/fixtures/part04-account-fixtures.json";
import { decodeMarketTransaction } from "../apps/runtime/src/indexer/decode";
import { readOracleState } from "../apps/runtime/src/api/oracle-state";

const signer = Keypair.generate().publicKey;
const marketSeed = new Uint8Array(32).fill(7);
const rulesHash = new Uint8Array(32).fill(8);
const evidenceHash = new Uint8Array(32).fill(9);
const [marketRecord] = deriveMarketRecordPda(marketSeed);
const upstreamMarket = Keypair.generate().publicKey;

describe("Part 10 frozen IDL and governance transactions", () => {
  it("preserves the original address, discriminators, sizes and declaration order for every account field and enum", () => {
    expect(MURMUR_PROGRAM_IDL.address).toBe(original.address);
    for (const account of original.accounts) {
      expect(MURMUR_PROGRAM_IDL.accounts.find(({ name }) => name === account.name)).toEqual(account);
    }
    for (const type of original.types) {
      expect(MURMUR_PROGRAM_IDL.types.find(({ name }) => name === type.name)?.type).toEqual(type.type);
    }

    // Verify all 5 frozen Part 04 binary account fixtures still deserialize cleanly
    const cfg = Buffer.from(fixtures.accounts.ProtocolConfig.serializedHex, "hex");
    expect(cfg.length).toBe(MURMUR_ACCOUNT_SIZES.protocolConfig);
    expect(decodeProtocolConfigAccount(cfg).version).toBe(1);

    const att = Buffer.from(fixtures.accounts.AgentAttestation.serializedHex, "hex");
    expect(att.length).toBe(MURMUR_ACCOUNT_SIZES.agentAttestation);
    expect(decodeAgentAttestationAccount(att).revision).toBe(7n);

    const mkt = Buffer.from(fixtures.accounts.MarketRecord.serializedHex, "hex");
    expect(mkt.length).toBe(MURMUR_ACCOUNT_SIZES.marketRecord);
    expect(decodeMarketRecordAccount(mkt).quorum).toBe(2);

    const vote = Buffer.from(fixtures.accounts.OracleVote.serializedHex, "hex");
    expect(vote.length).toBe(MURMUR_ACCOUNT_SIZES.oracleVote);
    expect(decodeOracleVoteAccount(vote).outcome).toBe(1);

    const ch = Buffer.from(fixtures.accounts.ChallengeRecord.serializedHex, "hex");
    expect(ch.length).toBe(MURMUR_ACCOUNT_SIZES.challengeRecord);
    expect(decodeChallengeRecordAccount(ch).amount).toBe(10_000_000n);
  });

  it("matches Anchor discriminators, argument widths, and account counts", () => {
    const cases = [
      ["submit_oracle_vote", buildSubmitOracleVoteInstruction({ voter: signer, marketRecord, outcome: "UNKNOWN", rulesHash, evidenceHash }), 73],
      ["challenge_resolution", buildChallengeResolutionInstruction({ challenger: signer, marketRecord, evidenceHash }), 40],
      ["resolve_challenge", buildResolveChallengeInstruction({ reviewer: signer, marketRecord, outcome: "NO", evidenceHash }), 41],
      ["escalate_expired", buildEscalateExpiredInstruction(signer, marketRecord), 8],
      ["finalize_resolution", buildFinalizeResolutionInstruction(signer, { marketSeed, upstreamMarket }), 8],
      ["claim_challenge_bond", buildClaimChallengeBondInstruction({ payer: signer, marketRecord, beneficiary: signer }), 8],
    ] as const;
    for (const [name, instruction, length] of cases) {
      const contract = MURMUR_PROGRAM_IDL.instructions.find((ix) => ix.name === name);
      expect([...instruction.data.subarray(0, 8)]).toEqual(contract?.discriminator);
      expect(instruction.keys.length).toEqual(contract?.accounts.length);
      expect(instruction.data.length).toBe(length);
      expect(instruction.keys[1]?.pubkey.equals(marketRecord)).toBe(true);
      if (name !== "submit_oracle_vote") expect(instruction.keys[2]?.pubkey.equals(deriveChallengeRecordPda(marketRecord)[0])).toBe(true);
    }
    expect(() => buildChallengeResolutionInstruction({ challenger: signer, marketRecord, evidenceHash: new Uint8Array(32) })).toThrow();
  });

  it("fits the maximum split-signer market creation into the 1,232-byte legacy packet", () => {
    const payer = Keypair.generate().publicKey;
    const args = { payer, creator: signer, marketSeed, marketId: 123n, rulesHash, name: "x".repeat(58),
      endTsUnix: 1800000000n, observationTsUnix: 1800000000n, initialPriceBps: 5000, authorityFundLamports: 45_000_000n,
      oracleMembers: [Keypair.generate().publicKey, Keypair.generate().publicKey, Keypair.generate().publicKey] as const, isQaMarket: true };
    const tx = new Transaction({ feePayer: payer, recentBlockhash: "11111111111111111111111111111111" })
      .add(...buildCreateMarketInstructions(args).instructions);
    expect(measureAndAssertLegacyTxSize(tx).serializedByteLength).toBe(1232);
    expect(() => buildCreateMarketInstructions({ ...args, name: "x".repeat(59) })).toThrow();
    expect(fitSplitPayerMarketName("x".repeat(64), true)).toBe("x".repeat(58));
    expect(fitSplitPayerMarketName("x".repeat(64), false)).toBe("x".repeat(64));
  });

  it("identifies finalized governance instructions and decodes Anchor event logs for quorum, timeout, refund, and forfeit", () => {
    expect(ORACLE_ACTIVITY_EVENT_KINDS).toContain("ORACLE_QUORUM_REACHED");
    expect(ORACLE_ACTIVITY_EVENT_KINDS).toContain("APPEAL_TIMEOUT");
    expect(ORACLE_ACTIVITY_EVENT_KINDS).toContain("CHALLENGE_BOND_REFUNDED");
    expect(ORACLE_ACTIVITY_EVENT_KINDS).toContain("CHALLENGE_BOND_FORFEITED");

    const challenge = buildChallengeResolutionInstruction({ challenger: signer, marketRecord, evidenceHash });
    const key = upstreamMarket.toBase58();
    const keys = [challenge.programId.toBase58(), ...challenge.keys.map(({ pubkey }) => pubkey.toBase58())];
    const signature = "2".repeat(87);
    const tx = { slot: 1, blockTime: 1800000000, meta: { err: null }, transaction: { signatures: [signature], message: {
      accountKeys: keys, instructions: [{ programIdIndex: 0, accounts: challenge.keys.map((_, index) => index + 1), data: encodeBase58(challenge.data) }],
    } } };
    const decoded = decodeMarketTransaction(tx, signature, { id: "unit-fixture", chainAddress: key, marketRecordPda: marketRecord.toBase58(),
      authorityAddress: key, collateralMint: key, yesMint: key, noMint: key, vaultAddress: key });
    expect(decoded.events).toMatchObject([{ kind: "CHALLENGE_BOND_DEPOSITED", wallet: signer.toBase58(), payload: { evidenceHash: "09".repeat(32) } }]);
    expect(decoded.events[0]?.fill).toBeUndefined();

    // Verify Anchor Program data log distinguishes refund vs forfeit on claim_challenge_bond
    const claimIx = buildClaimChallengeBondInstruction({ payer: signer, marketRecord, beneficiary: signer });
    const claimKeys = [claimIx.programId.toBase58(), ...claimIx.keys.map(({ pubkey }) => pubkey.toBase58())];
    const claimedEventBuf = Buffer.alloc(89);
    Buffer.from(MURMUR_DISCRIMINATORS.eventChallengeBondClaimed).copy(claimedEventBuf, 0);
    Buffer.from(marketRecord.toBytes()).copy(claimedEventBuf, 8);
    Buffer.from(signer.toBytes()).copy(claimedEventBuf, 40);
    claimedEventBuf.writeBigUInt64LE(10_000_000n, 72);
    claimedEventBuf[80] = 2; // ForfeitTreasury
    claimedEventBuf.writeBigInt64LE(1800000100n, 81);
    const claimTx = {
      slot: 2,
      blockTime: 1800000100,
      meta: {
        err: null,
        logMessages: [
          `Program ${MURMUR_PROGRAM_ID} invoke [1]`,
          `Program data: ${claimedEventBuf.toString("base64")}`,
          `Program ${MURMUR_PROGRAM_ID} success`,
        ],
      },
      transaction: {
        signatures: [signature],
        message: {
          accountKeys: claimKeys,
          instructions: [{ programIdIndex: 0, accounts: claimIx.keys.map((_, i) => i + 1), data: encodeBase58(claimIx.data) }],
        },
      },
    };
    const decodedClaim = decodeMarketTransaction(claimTx, signature, { id: "unit-fixture", chainAddress: key, marketRecordPda: marketRecord.toBase58(),
      authorityAddress: key, collateralMint: key, yesMint: key, noMint: key, vaultAddress: key });
    expect(decodedClaim.events[0]).toMatchObject({
      kind: "CHALLENGE_BOND_FORFEITED",
      payload: { beneficiary: signer.toBase58(), amountMicro: "10000000", entitlement: "FORFEIT_TREASURY" },
    });
  });

  it("uses chain time for phase, detects settlement mismatch in readOracleState, and keeps late upheld proposals refundable", async () => {
    const c = decodeChallengeRecordAccount(Buffer.from(fixtures.accounts.ChallengeRecord.serializedHex, "hex"));
    expect(challengeBondDisposition(c, signer, c.appealDeadline - 1n).eligible).toBe(false);
    expect(challengeBondDisposition(c, signer, c.appealDeadline).disposition).toBe("REFUND_CHALLENGER");
    const reviewed = { ...c, reviewOutcome: 1, reviewEvidenceHash: evidenceHash, reviewedAt: c.appealDeadline, bondEntitlement: 1 };
    expect(challengeBondDisposition(reviewed, signer, c.appealDeadline + 100n).beneficiary?.equals(c.challenger)).toBe(true);
    expect(challengeBondDisposition({ ...reviewed, bondClaimed: true }, signer, c.appealDeadline + 100n).eligible).toBe(false);
    const deadlines = { endTs: 100n, observationTs: 150n, initialVoteDeadline: 200n };
    expect(deriveOracleChainPhase("OPEN", 100n, deadlines)).toBe("AWAITING_EVIDENCE");
    expect(deriveOracleChainPhase("OPEN", 150n, deadlines)).toBe("VOTING");
    expect(deriveOracleChainPhase("OPEN", 200n, deadlines)).toBe("NO_QUORUM_DEADLINE_PASSED");

    // Verify readOracleState never labels a market SETTLED if upstream PREDICT disagrees
    const seed = new Uint8Array(32).fill(0x55);
    const [recPda, recBump] = deriveMarketRecordPda(seed);
    const [authPda, authBump] = deriveMarketAuthorityPda(seed);
    const upMarket = derivePredictMarketPda(42_000n);
    const mintKey = new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint);
    const recBuf = Buffer.from(fixtures.accounts.MarketRecord.serializedHex, "hex");
    // Patch valid addresses, bump, status = Settled (6), settled = true, final_outcome = Yes (1), upstream_winning_side = 1
    Buffer.from(upMarket.toBytes()).copy(recBuf, 9);
    recBuf.writeBigUInt64LE(42_000n, 41);
    Buffer.from(seed).copy(recBuf, 49);
    Buffer.from(authPda.toBytes()).copy(recBuf, 113);
    recBuf[145] = authBump;
    recBuf[146] = 0; // PDA
    Buffer.from(mintKey.toBytes()).copy(recBuf, 147);
    recBuf[376] = 1; // finalOutcome = Yes
    recBuf[433] = 6; // status = Settled
    recBuf[434] = 1; // settled = true
    recBuf[443] = 1; // upstreamWinningSide = 1
    recBuf[445] = recBump;
    const decodedRec = decodeMarketRecordAccount(recBuf);

    // Build upstream PREDICT account that is STILL unresolved (mismatch!)
    const predictBuf = Buffer.alloc(443);
    Buffer.from(PREDICT_DISCRIMINATORS.accountMarket).copy(predictBuf, 0);
    Buffer.from(authPda.toBytes()).copy(predictBuf, 8);
    predictBuf.writeBigUInt64LE(42_000n, 40);
    Buffer.from(mintKey.toBytes()).copy(predictBuf, 48);
    predictBuf.writeBigInt64LE(decodedRec.endTs, 184);
    predictBuf[312] = 0; // resolved = false!
    predictBuf[313] = 0; // winningSide = 0!

    const clockBuf = Buffer.alloc(40);
    clockBuf.writeBigInt64LE(decodedRec.endTs + 500n, 32);

    const cfgBuf = Buffer.from(fixtures.accounts.ProtocolConfig.serializedHex, "hex");
    const [cfgPda] = deriveProtocolConfigPda();
    const accountMap = new Map<string, { owner: string; data: [string, "base64"] }>([
      [recPda.toBase58(), { owner: MURMUR_PROGRAM_ID, data: [recBuf.toString("base64"), "base64"] }],
      [upMarket.toBase58(), { owner: PREDICT_DEVNET_CONFIG.programId, data: [predictBuf.toString("base64"), "base64"] }],
      [SYSVAR_CLOCK_PUBKEY.toBase58(), { owner: "Sysvar1111111111111111111111111111111111111", data: [clockBuf.toString("base64"), "base64"] }],
      [cfgPda.toBase58(), { owner: MURMUR_PROGRAM_ID, data: [cfgBuf.toString("base64"), "base64"] }],
    ]);

    const mockRpc = new HttpSolanaRpcClient({
      endpoint: "https://rpc.example",
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
        if (body.method === "getAccountInfo") {
          return Response.json({ jsonrpc: "2.0", id: body.id, result: { context: { slot: 99 }, value: accountMap.get(String(body.params[0])) ?? null } });
        }
        if (body.method === "getMultipleAccounts") {
          const addrs = body.params[0] as string[];
          return Response.json({ jsonrpc: "2.0", id: body.id, result: { context: { slot: 99 }, value: addrs.map((a) => accountMap.get(a) ?? null) } });
        }
        throw new Error(`Unexpected method ${body.method}`);
      },
    });

    const { hashCanonicalJson } = await import("@murmur/core");
    const hashed = await hashCanonicalJson({ test: true });
    Buffer.from(hashed.sha256, "hex").copy(recBuf, 179);
    accountMap.set(recPda.toBase58(), { owner: MURMUR_PROGRAM_ID, data: [recBuf.toString("base64"), "base64"] });

    const oracle = await readOracleState(mockRpc, {
      stage: decodedRec.isQaMarket ? "qa" : "public",
      authorityMode: "PDA",
      marketRecordPda: recPda.toBase58(),
      marketSeedHex: Buffer.from(seed).toString("hex"),
      upstreamMarketId: "42000",
      chainAddress: upMarket.toBase58(),
      authorityAddress: authPda.toBase58(),
      collateralMint: mintKey.toBase58(),
      rulesHash: hashed.sha256,
      tradingEndAtUtc: new Date(Number(decodedRec.endTs) * 1000),
      observationAtUtc: new Date(Number(decodedRec.observationTs) * 1000),
      proposal: {
        canonicalRulesText: hashed.canonical,
        resolutionRulesJson: { test: true },
        selectedMechanism: "AMM",
      },
    });
    expect(oracle.settlement).toBe("MISMATCH");
    expect(oracle.status).toBe("SETTLEMENT_MISMATCH");
    expect(oracle.settledAt).toBeNull();
  });
});

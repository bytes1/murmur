import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { AGENT_CAPABILITY_BITS as caps } from "@murmur/core";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction,
  createTransferCheckedInstruction } from "@solana/spl-token";
import { SYSVAR_CLOCK_PUBKEY, SystemProgram } from "@solana/web3.js";
import { buildChallengeResolutionInstruction, buildClaimChallengeBondInstruction, buildCreateMarketInstructions,
  buildEscalateExpiredInstruction, buildFinalizeResolutionInstruction, buildInitializeConfigInstruction, buildPredictClaimWinningsInstructions,
  buildPredictDepositLiquidityInstructions, buildPredictSwapInstructions, buildResolveChallengeInstruction, buildSubmitOracleVoteInstruction,
  buildUpdateConfigInstruction, buildUpsertAgentAttestationInstruction, confirmTransactionHttpOnly, decodeBase64ToBytes,
  decodeChallengeRecordAccount, decodeMarketRecordAccount, decodePredictMarketAccount, deriveAgentAttestationPda, deriveBondVaultPda,
  deriveChallengeRecordPda, derivePredictAta, encodeBytesToBase64, HttpSolanaRpcClient, MURMUR_PROGRAM_ID, PREDICT_DEVNET_CONFIG as predict,
  PublicKey, readNoQuorumReview, SOLANA_DEVNET_GENESIS_HASH, Transaction } from "@murmur/solana/client";
import { Keypair, encodeBase58 } from "@murmur/solana/server";

const port = Number(process.env.MURMUR_LOCALNET_RPC_PORT ?? 8899);
assert(Number.isSafeInteger(port) && port > 1024 && port < 65535);
const rpc = new HttpSolanaRpcClient({ endpoint: `http://127.0.0.1:${port}` });
const mint = new PublicKey(predict.collateralMint);
const bond = 10_000_000n;
const CAPABILITY_REVIEW = 1 << 4;
const hash = (label: string) => createHash("sha256").update(`isolated-local-fixture:${label}`).digest();

async function transaction(label: string, payer: Keypair, ixs: Parameters<Transaction["add"]>, reject?: RegExp) {
  const validity = await rpc.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: validity.blockhash }).add(...ixs);
  tx.sign(payer);
  const wire = tx.serialize();
  const payload = encodeBytesToBase64(wire);
  const simulation = await rpc.simulateTransactionBase64(payload, { commitment: "confirmed", sigVerify: true, replaceRecentBlockhash: false });
  if (reject) {
    assert(simulation.err, `${label} unexpectedly passed simulation`);
    assert.match((simulation.logs ?? []).join("\n"), reject, `${label} failed for an unexpected reason`);
    console.log(JSON.stringify({ label, result: "REJECTED_IN_SIMULATION", bytes: wire.length, cu: simulation.unitsConsumed }));
    return;
  }
  assert(!simulation.err, `${label}: ${JSON.stringify(simulation.err)} ${(simulation.logs ?? []).join("\n")}`);
  const signature = encodeBase58(tx.signature!);
  assert.equal(await rpc.sendTransactionBase64(payload, { skipPreflight: true, maxRetries: 0 }), signature);
  const result = await confirmTransactionHttpOnly({ rpc, signature, lastValidBlockHeight: validity.lastValidBlockHeight,
    resendRawTxBase64: payload, policy: { maxTimeoutMs: 25_000, pollIntervalMs: 300 } });
  assert.equal(result.status, "confirmed", label);
  console.log(JSON.stringify({ label, signature, bytes: wire.length, accounts: tx.compileMessage().accountKeys.length, cu: simulation.unitsConsumed }));
}

async function account(address: PublicKey) {
  const { value } = await rpc.getAccountInfoBase64(address.toBase58(), "confirmed");
  return value;
}
async function bytes(address: PublicKey) {
  const value = await account(address);
  assert(value, `Missing account ${address.toBase58()}`);
  return decodeBase64ToBytes(value.data[0]);
}
async function clock() {
  const data = await bytes(SYSVAR_CLOCK_PUBKEY);
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigInt64(32, true);
}
async function waitUntil(target: bigint) {
  console.log(JSON.stringify({ waitingForValidatorClock: target.toString() }));
  for (let attempt = 0; attempt < 270; attempt++) {
    if (await clock() >= target) return;
    await delay(2_000);
  }
  throw new Error("Local validator clock did not reach committed deadline");
}

async function main() {
  assert.notEqual(await rpc.getGenesisHash(), SOLANA_DEVNET_GENESIS_HASH);
  assert.equal((await account(new PublicKey(MURMUR_PROGRAM_ID)))?.executable, true);
  assert.equal((await account(new PublicKey(predict.programId)))?.executable, true);
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(resolve(import.meta.dirname, "../wallets/localnet-spike/mint-auth-keypair.json"), "utf8"))));
  const mintData = await bytes(mint);
  assert.deepEqual(Buffer.from(mintData.slice(4, 36)), admin.publicKey.toBuffer(), "The test requires the synthetic local mint authority");
  const [attester, creator, alpha, beta, gamma, reviewer, treasury, challenger, outsider, lowBalance, agentReviewer] = Array.from({ length: 11 }, () => Keypair.generate()) as
    [Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair];
  const council = [alpha.publicKey, beta.publicKey, gamma.publicKey] as const;
  const airdrop = await rpc.call<string>("requestAirdrop", [admin.publicKey.toBase58(), 25_000_000_000]);
  const last = await rpc.getBlockHeight("confirmed");
  assert.equal((await confirmTransactionHttpOnly({ rpc, signature: airdrop, lastValidBlockHeight: last + 150,
    policy: { maxTimeoutMs: 25_000, pollIntervalMs: 300 } })).status, "confirmed");
  await transaction("fund fixture signers", admin, [attester, creator, alpha, beta, gamma, reviewer, challenger, outsider, lowBalance, agentReviewer]
    .map((key) => SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: key.publicKey,
      lamports: key === creator ? 900_000_000 : 120_000_000 })));

  const ata = (key: PublicKey) => derivePredictAta(mint, key, false);
  const fundMusdc = (key: PublicKey, amount: bigint) => [
    createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata(key), key, mint, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID),
    createMintToInstruction(mint, ata(key), admin.publicKey, amount),
  ];
  await transaction("fund local mUSDC", admin, [
    ...fundMusdc(challenger.publicKey, 100n * bond),
    ...fundMusdc(creator.publicKey, 200n * bond),
    ...fundMusdc(lowBalance.publicKey, bond - 1n),
  ]);
  const policy = { attester: attester.publicKey, appealAuthority: reviewer.publicKey, treasuryWallet: treasury.publicKey,
    treasuryCollateralAta: ata(treasury.publicKey), minChallengeWindowSeconds: 60, maxChallengeWindowSeconds: 86_400,
    defaultChallengeWindowSeconds: 60, defaultInitialVoteWindowSeconds: 120, defaultAppealWindowSeconds: 60,
    defaultChallengeBondMicro: bond, maxAuthorityFundLamports: 100_000_000n };
  await transaction("reject initialization by unrelated signer", outsider,
    [buildInitializeConfigInstruction({ ...policy, admin: outsider.publicKey })], /Unauthorized/);
  await transaction("initialize_config", admin, [buildInitializeConfigInstruction({ ...policy, admin: admin.publicKey })]);

  // Administrative config security tests
  await transaction("reject unauthorized update_config", outsider,
    [buildUpdateConfigInstruction({ ...policy, admin: outsider.publicKey, creationPaused: false })], /Unauthorized/);
  await transaction("reject invalid config bounds", admin,
    [buildUpdateConfigInstruction({ ...policy, admin: admin.publicKey, minChallengeWindowSeconds: 10, creationPaused: false })], /InvalidConfigBounds/);

  const end = await clock() + 330n;
  const attest = (key: Keypair, capabilityMask: number, revision = 1n, active = true, expiresAtUnix = Number(end) + 900) =>
    buildUpsertAgentAttestationInstruction({ payer: attester.publicKey, attester: attester.publicKey, wallet: key.publicKey,
      identityHash: hash(key.publicKey.toBase58()), registryCommitment: hash("local-attestation"), capabilityMask, expiresAtUnix, active, revision });
  for (const [key, role] of [[creator, caps.CREATE], [alpha, caps.VOTE], [beta, caps.VOTE], [gamma, caps.VOTE], [outsider, caps.TRADE]] as const) {
    await transaction("upsert local fixture attestation", attester, [attest(key, role)]);
  }

  const setup = (label: string, i: number, customCouncil: readonly [PublicKey, PublicKey, PublicKey] = council) => {
    const marketSeed = hash(label);
    const rulesHash = hash(`rules/${label}`);
    const build = buildCreateMarketInstructions({ payer: creator.publicKey, creator: creator.publicKey, marketSeed, marketId: 100_000n + BigInt(i),
      endTsUnix: Number(end), observationTsUnix: Number(end), name: `Local fixture ${label}`, initialPriceBps: 5000, rulesHash,
      oracleMembers: customCouncil, authorityFundLamports: 45_000_000n, isQaMarket: true });
    return { ...build, marketSeed, rulesHash };
  };

  // Reject council member overlapping appeal_authority
  await transaction("upsert temporary reviewer VOTE attestation for conflict check", attester, [attest(reviewer, caps.VOTE, 1n)]);
  const conflictMarket = setup("conflict", 99, [alpha.publicKey, beta.publicKey, reviewer.publicKey]);
  await transaction("reject appeal authority in oracle council", creator, [...conflictMarket.instructions], /AppealAuthorityConflict/);
  // Deactivate reviewer's temporary attestation so we can test attested reviewer missing REVIEW capability on an agent-reviewer market below
  await transaction("assign agentReviewer as prospective appeal authority", admin,
    [buildUpdateConfigInstruction({ ...policy, admin: admin.publicKey, appealAuthority: agentReviewer.publicKey, creationPaused: false })]);
  await transaction("attest agentReviewer with TRADE only (missing REVIEW)", attester, [attest(agentReviewer, caps.TRADE, 1n)]);
  const directTimeout = setup("direct-timeout", 6);
  await transaction("create direct-timeout market with attested reviewer", creator, [...directTimeout.instructions]);
  // Restore human reviewer (empty attestation PDA) for the main markets
  const humanReviewer = Keypair.generate();
  await transaction("fund humanReviewer", admin, [SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: humanReviewer.publicKey, lamports: 50_000_000 })]);
  await transaction("restore unattested human appeal authority", admin,
    [buildUpdateConfigInstruction({ ...policy, admin: admin.publicKey, appealAuthority: humanReviewer.publicKey, creationPaused: false })]);

  const markets = ["plain", "refund", "forfeit", "timeout", "no-quorum", "no-win"].map((name, idx) => setup(name, idx));
  for (const market of markets) {
    await transaction("create_market", creator, [...market.instructions]);
    assert.equal(await account(deriveBondVaultPda(market.accounts.marketRecordPda)[0]), null, "Escrow must be lazy");
  }
  const [plain, refund, forfeit, timeout, noQuorum, noWin] = markets as [
    ReturnType<typeof setup>, ReturnType<typeof setup>, ReturnType<typeof setup>,
    ReturnType<typeof setup>, ReturnType<typeof setup>, ReturnType<typeof setup>,
  ];
  const record = (m: ReturnType<typeof setup>) => m.accounts.marketRecordPda;
  const readMarket = async (m: ReturnType<typeof setup>) => decodeMarketRecordAccount(await bytes(record(m)));
  const readChallenge = async (m: ReturnType<typeof setup>) => decodeChallengeRecordAccount(await bytes(deriveChallengeRecordPda(record(m))[0]));
  const vote = (m: ReturnType<typeof setup>, voter: Keypair, outcome: "YES" | "NO" | "UNKNOWN") =>
    buildSubmitOracleVoteInstruction({ marketRecord: record(m), voter: voter.publicKey, outcome, rulesHash: m.rulesHash, evidenceHash: hash("sample observation") });
  const challenge = (m: ReturnType<typeof setup>, signer = challenger) =>
    buildChallengeResolutionInstruction({ marketRecord: record(m), challenger: signer.publicKey, evidenceHash: hash("counter-evidence") });
  const review = (m: ReturnType<typeof setup>, outcome: "NO" | "YES", signer = humanReviewer) =>
    buildResolveChallengeInstruction({ marketRecord: record(m), reviewer: signer.publicKey, outcome, evidenceHash: hash("review evidence") });
  const claim = (m: ReturnType<typeof setup>, recipient: PublicKey) => buildClaimChallengeBondInstruction({ payer: outsider.publicKey, marketRecord: record(m), beneficiary: recipient });
  const final = (m: ReturnType<typeof setup>) => buildFinalizeResolutionInstruction(outsider.publicKey, { marketSeed: m.marketSeed, upstreamMarket: m.accounts.upstreamMarketPda });
  const balance = async (key: PublicKey) => {
    const token = await rpc.getTokenAccountBalance(key.toBase58());
    assert(token, `Missing token account ${key.toBase58()}`);
    return BigInt(token.amount);
  };
  const vault = (m: ReturnType<typeof setup>) => deriveBondVaultPda(record(m))[0];

  await transaction("fund cloned PREDICT pool", creator, buildPredictDepositLiquidityInstructions({ signer: creator.publicKey,
    market: plain.accounts.upstreamMarketPda, amountMicro: 100_000_000n }));
  const upstreamSwap = buildPredictSwapInstructions({ signer: challenger.publicKey, market: plain.accounts.upstreamMarketPda,
    creatorAuthority: plain.accounts.marketAuthorityPda, direction: "usdcToYes", amountInMicro: 5_000_000n, minOutputMicro: 1n });
  await transaction("cloned PREDICT swap before expiry", challenger, upstreamSwap);

  await transaction("reject vote before observation", alpha, [vote(plain, alpha, "YES")], /OracleDeadline/);
  await transaction("reject challenge before proposal (OPEN)", challenger, [challenge(plain)], /InvalidOracleState/);
  await transaction("prefund the future refund vault with SOL", admin,
    [SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: vault(refund), lamports: 2_500_000 })]);
  await transaction("reject treasury redirection", admin, [buildUpdateConfigInstruction({ ...policy, admin: admin.publicKey,
    treasuryWallet: outsider.publicKey, treasuryCollateralAta: ata(outsider.publicKey), creationPaused: false })], /ImmutableTreasury/);
  await transaction("pause new creation", admin, [buildUpdateConfigInstruction({ ...policy, admin: admin.publicKey, appealAuthority: humanReviewer.publicKey, creationPaused: true })]);
  await transaction("reject new market while creation paused", creator, [...setup("paused-blocked", 88).instructions], /CreationPaused/);
  await waitUntil(end);

  await transaction("cloned PREDICT rejects swap after expiry", challenger, upstreamSwap, /MarketExpired|MarketEnded|market has expired/i);

  // Voting edge checks: mismatched rules, non-council, wrong attestation PDA, revoked, missing VOTE capability
  await transaction("reject mismatched rules commitment", alpha, [buildSubmitOracleVoteInstruction({ marketRecord: record(plain), voter: alpha.publicKey,
    outcome: "YES", rulesHash: hash("other rules"), evidenceHash: hash("evidence") })], /InvalidRulesHash/);
  await transaction("reject non-council TRADE wallet", outsider, [vote(plain, outsider, "YES")], /OracleNotAssigned/);
  const wrongAttestationVote = vote(plain, alpha, "YES");
  wrongAttestationVote.keys[2] = { ...wrongAttestationVote.keys[2]!, pubkey: deriveAgentAttestationPda(beta.publicKey)[0] };
  await transaction("reject wrong wallet attestation PDA on vote", alpha, [wrongAttestationVote], /ConstraintSeeds|InvalidAttestationWallet/);

  await transaction("submit first vote", alpha, [vote(plain, alpha, "YES")]);
  await transaction("reject duplicate vote", alpha, [vote(plain, alpha, "NO")], /already in use|AccountAlreadyInitialized/i);
  await transaction("propose with quorum", beta, [vote(plain, beta, "YES")]);
  await transaction("reject vote after quorum", gamma, [vote(plain, gamma, "YES")], /InvalidOracleState/);
  await transaction("reject finalize during challenge window", outsider, [final(plain)], /OracleDeadline/);

  // Test two matching NO votes establishing NO proposal + council revocation preserving prior accepted votes
  await transaction("submit first NO vote", alpha, [vote(noWin, alpha, "NO")]);
  await transaction("revoke gamma attestation", attester, [attest(gamma, caps.VOTE, 2n, false, Number(end) + 900)]);
  await transaction("reject vote from revoked council member", gamma, [vote(noWin, gamma, "NO")], /AttestationInactive/);
  await transaction("downgrade gamma attestation to TRADE (missing VOTE)", attester, [attest(gamma, caps.TRADE, 3n, true, Number(end) + 900)]);
  await transaction("reject vote from council member missing VOTE capability", gamma, [vote(noWin, gamma, "NO")], /MissingCapability/);
  await transaction("restore gamma VOTE attestation", attester, [attest(gamma, caps.VOTE, 4n, true, Number(end) + 900)]);
  await transaction("second NO vote establishes NO proposal", beta, [vote(noWin, beta, "NO")]);
  assert.equal((await readMarket(noWin)).proposedOutcome, 2);

  for (const m of [refund, forfeit, timeout, directTimeout]) {
    await transaction("submit council vote", alpha, [vote(m, alpha, "YES")]);
    await transaction("propose challenged market", beta, [vote(m, beta, "YES")]);
  }

  // Challenge edge checks: empty collateral, insufficient balance (atomic rollback), wrong owner ATA, wrong mint, wrong vault, wrong vault authority
  await transaction("reject empty challenger collateral", outsider, [challenge(refund, outsider)], /InvalidBondTokenAccount/);
  await transaction("reject insufficient collateral atomically", lowBalance, [challenge(refund, lowBalance)], /insufficient funds|custom program error: 0x1/i);
  assert.equal(await account(deriveChallengeRecordPda(record(refund))[0]), null, "Failed escrow transfer must not create ChallengeRecord");
  const wrongOwnerSource = challenge(refund, challenger);
  wrongOwnerSource.keys[3] = { ...wrongOwnerSource.keys[3]!, pubkey: ata(creator.publicKey) };
  await transaction("reject wrong source ATA owner", challenger, [wrongOwnerSource], /InvalidBondTokenAccount/);
  const badMint = challenge(refund);
  badMint.keys[6] = { ...badMint.keys[6]!, pubkey: treasury.publicKey };
  await transaction("reject substituted collateral mint", challenger, [badMint], /ConstraintAddress/);
  const badVault = challenge(refund);
  badVault.keys[4] = { ...badVault.keys[4]!, pubkey: vault(forfeit) };
  await transaction("reject wrong bond vault PDA", challenger, [badVault], /ConstraintSeeds/);
  const badVaultAuth = challenge(refund);
  badVaultAuth.keys[5] = { ...badVaultAuth.keys[5]!, pubkey: outsider.publicKey };
  await transaction("reject wrong bond vault authority PDA", challenger, [badVaultAuth], /ConstraintSeeds/);
  assert.equal(await account(deriveChallengeRecordPda(record(refund))[0]), null);

  for (const m of [refund, forfeit, timeout, directTimeout]) await transaction("challenge_resolution", challenger, [challenge(m)]);
  assert.equal(await balance(vault(refund)), bond);
  await transaction("reject duplicate challenge", challenger, [challenge(refund)], /already in use|AccountAlreadyInitialized/i);
  await transaction("reject unauthorized review", outsider, [review(refund, "NO", outsider)], /Unauthorized/);
  await transaction("reject attested reviewer lacking REVIEW capability", agentReviewer, [review(directTimeout, "NO", agentReviewer)], /MissingCapability/);
  // Test raw UNKNOWN review byte rejected on-chain
  const unknownReview = review(refund, "NO");
  unknownReview.data[8] = 3;
  await transaction("reject UNKNOWN outcome in resolve_challenge", humanReviewer, [unknownReview], /InvalidOracleOutcome/);
  await transaction("reject finalization during dispute", outsider, [final(refund)], /InvalidOracleState/);
  await transaction("reject bond claim before appeal deadline", outsider, [claim(timeout, challenger.publicKey)], /BondUnavailable/);
  await transaction("unsolicited vault deposit", challenger, [createTransferCheckedInstruction(ata(challenger.publicKey), mint,
    vault(refund), challenger.publicKey, 123n, 6)]);
  await transaction("resolve_challenge overturns YES to NO", humanReviewer, [review(refund, "NO")]);
  await transaction("resolve_challenge upholds YES", humanReviewer, [review(forfeit, "YES")]);
  await transaction("reject repeated review", humanReviewer, [review(refund, "YES")], /InvalidOracleState/);
  for (const [m, outcome] of [[refund, 2], [forfeit, 1]] as const) {
    await transaction("finalize_resolution with challenge bond unclaimed", outsider, [final(m)]);
    assert.equal((await readMarket(m)).status, "SETTLED");
    const predictRecord = decodePredictMarketAccount(await bytes(m.accounts.upstreamMarketPda));
    assert.equal(predictRecord.winningSide, outcome);
    assert(predictRecord.resolved);
  }
  await transaction("reject duplicate finalization", outsider, [final(refund)], /InvalidOracleState/);
  await transaction("reject forfeiture to challenger", outsider, [claim(forfeit, challenger.publicKey)], /InvalidBondBeneficiary/);
  assert.equal((await readChallenge(forfeit)).bondClaimed, false, "Failed claim must not mark bondClaimed");
  const refundBefore = await balance(ata(challenger.publicKey));
  await transaction("claim_challenge_bond after settlement", outsider, [claim(refund, challenger.publicKey)]);
  assert.equal(await balance(ata(challenger.publicKey)), refundBefore + bond);
  assert.equal(await balance(vault(refund)), 123n);
  await transaction("reject duplicate withdrawal", outsider, [claim(refund, challenger.publicKey)], /BondAlreadyClaimed/);
  await transaction("treasury forfeiture creates its missing ATA after settlement", outsider, [claim(forfeit, treasury.publicKey)]);
  assert.equal(await balance(ata(treasury.publicKey)), bond);
  assert((await readChallenge(forfeit)).bondClaimed);

  await transaction("mixed council vote YES", alpha, [vote(noQuorum, alpha, "YES")]);
  await transaction("mixed council abstention", beta, [vote(noQuorum, beta, "UNKNOWN")]);
  await transaction("reject early no-quorum escalation", outsider, [buildEscalateExpiredInstruction(outsider.publicKey, record(noQuorum))], /OracleDeadline/);
  await transaction("reject ordinary finalization without quorum", outsider, [final(noQuorum)], /InvalidOracleState/);

  const expires = (await readChallenge(directTimeout)).appealDeadline;
  await waitUntil(expires);

  // Reject challenge at/after challenge_deadline on unchallenged market
  await transaction("reject challenge at or after challenge_deadline", challenger, [challenge(plain)], /OracleDeadline/);

  // Direct timeout claim from DISPUTED transitions atomically to ESCALATED and returns principal!
  const directBefore = await balance(ata(challenger.publicKey));
  await transaction("direct claim_challenge_bond from DISPUTED at appeal timeout", outsider, [claim(directTimeout, challenger.publicKey)]);
  assert.equal(await balance(ata(challenger.publicKey)), directBefore + bond);
  assert.equal((await readMarket(directTimeout)).status, "ESCALATED");
  assert.equal((await readChallenge(directTimeout)).bondClaimed, true);
  // Now grant REVIEW capability to agentReviewer and complete late review after timeout refund!
  await transaction("grant REVIEW capability to agentReviewer", attester, [attest(agentReviewer, CAPABILITY_REVIEW, 2n, true, Number(end) + 900)]);
  await transaction("attested reviewer with REVIEW completes late review", agentReviewer, [review(directTimeout, "YES", agentReviewer)]);
  await transaction("settle directTimeout market after late review", outsider, [final(directTimeout)]);

  await transaction("escalate_expired after appeal timeout", outsider, [buildEscalateExpiredInstruction(outsider.publicKey, record(timeout))]);
  await transaction("reject unresolved escalated finalization", outsider, [final(timeout)], /InvalidOracleState/);
  await transaction("perform late review upholding YES", humanReviewer, [review(timeout, "YES")]);
  await transaction("settle before timeout refund", outsider, [final(timeout)]);
  const lateBefore = await balance(ata(challenger.publicKey));
  await transaction("refund timeout bond after late settlement", outsider, [claim(timeout, challenger.publicKey)]);
  assert.equal(await balance(ata(challenger.publicKey)), lateBefore + bond);

  // Finalize unchallenged YES (`plain`) and NO (`noWin`) proposals, then redeem winning YES tokens from PREDICT!
  await transaction("finalize unchallenged YES quorum", outsider, [final(plain)]);
  assert.equal(decodePredictMarketAccount(await bytes(plain.accounts.upstreamMarketPda)).winningSide, 1);
  await transaction("finalize unchallenged NO quorum", outsider, [final(noWin)]);
  assert.equal(decodePredictMarketAccount(await bytes(noWin.accounts.upstreamMarketPda)).winningSide, 2);

  const beforeRedeem = await balance(ata(challenger.publicKey));
  const claimWinningsIxs = buildPredictClaimWinningsInstructions({
    signer: challenger.publicKey,
    market: plain.accounts.upstreamMarketPda,
  });
  await transaction("redeem winning YES tokens from settled PREDICT pool", challenger, claimWinningsIxs);
  const afterRedeem = await balance(ata(challenger.publicKey));
  assert(afterRedeem > beforeRedeem, `Expected winning YES payout > 0 (before=${beforeRedeem}, after=${afterRedeem})`);
  console.log(JSON.stringify({ label: "predict_winnings_redeemed", payoutMicro: (afterRedeem - beforeRedeem).toString() }));

  await waitUntil((await readMarket(noQuorum)).initialVoteDeadline);
  await transaction("reject late vote at/after initial_vote_deadline", gamma, [vote(noQuorum, gamma, "YES")], /OracleDeadline/);
  await transaction("escalate no-quorum vote", outsider, [buildEscalateExpiredInstruction(outsider.publicKey, record(noQuorum))]);
  await transaction("review no-quorum escalation", humanReviewer, [review(noQuorum, "NO")]);
  assert.deepEqual(Buffer.from(readNoQuorumReview(await readMarket(noQuorum))!.review!.evidenceHash), hash("review evidence"));
  await transaction("settle independently reviewed no-quorum market", outsider, [final(noQuorum)]);
  assert.equal((await readMarket(noQuorum)).finalOutcome, 2);
  console.log("PASS isolated local-validator governance, escrow, winning redemption and cloned PREDICT settlement");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });

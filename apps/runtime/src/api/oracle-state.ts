import { deriveOracleChainPhase } from "@murmur/oracle";
import { challengeBondDisposition, decodeBase64ToBytes, decodeChallengeRecordAccount, decodeMarketRecordAccount,
  decodeOracleVoteAccount, decodePredictMarketAccount, decodeProtocolConfigAccount, deriveBondVaultPda, deriveChallengeRecordPda,
  deriveOracleVotePda, derivePredictAta, deriveProtocolConfigPda, MURMUR_PROGRAM_ID, PREDICT_DEVNET_CONFIG as predict,
  PublicKey, readNoQuorumReview, SYSVAR_CLOCK_PUBKEY, type HttpSolanaRpcClient } from "@murmur/solana/client";
import { verifyGovernedMarket } from "../trading/market";

const outcome = [null, "YES", "NO", "UNKNOWN"] as const;
const reviews = ["PENDING", "UPHELD_PROPOSAL", "OVERTURNED_TO_YES", "OVERTURNED_TO_NO", "TIMED_OUT"] as const;
const iso = (timestamp: bigint) => timestamp > 0n ? new Date(Number(timestamp) * 1000).toISOString() : null;
const hex = (data: Uint8Array) => Buffer.from(data).toString("hex");
type RpcAccount = Awaited<ReturnType<HttpSolanaRpcClient["getMultipleAccountsBase64"]>>["value"][number];
function bytes(account: RpcAccount | undefined, owner?: string) {
  if (!account || (owner && account.owner !== owner)) throw new Error("ORACLE_ACCOUNT_OWNER_MISMATCH");
  return decodeBase64ToBytes(account.data[0]);
}

export async function readOracleState(rpc: HttpSolanaRpcClient, market: Parameters<typeof verifyGovernedMarket>[1],
  commitment: "confirmed" | "finalized" = "confirmed") {
  const initial = await verifyGovernedMarket(rpc, market, commitment);
  const recordKey = new PublicKey(market.marketRecordPda!);
  const challengeKey = deriveChallengeRecordPda(recordKey)[0];
  const voteKeys = initial.oracleMembers.map((member) => deriveOracleVotePda(recordKey, member));
  const addresses = [recordKey, challengeKey, SYSVAR_CLOCK_PUBKEY, initial.upstreamMarket, deriveProtocolConfigPda()[0], ...voteKeys.map(([key]) => key)];
  const { slot, value: [recordAccount, challengeAccount, clockAccount, upstreamAccount, configAccount, ...voteAccounts] } =
    await rpc.getMultipleAccountsBase64(addresses.map((key) => key.toBase58()), commitment);
  const m = decodeMarketRecordAccount(bytes(recordAccount, MURMUR_PROGRAM_ID));
  if (m.bump !== initial.bump || hex(m.rulesHash) !== market.rulesHash || !m.upstreamMarket.equals(initial.upstreamMarket)
      || !m.oracleMembers.every((member, index) => member.equals(initial.oracleMembers[index]!))) throw new Error("ORACLE_MARKET_MISMATCH");
  const clock = bytes(clockAccount, "Sysvar1111111111111111111111111111111111111");
  const now = new DataView(clock.buffer, clock.byteOffset, clock.byteLength).getBigInt64(32, true);
  const upstream = decodePredictMarketAccount(bytes(upstreamAccount, predict.programId));
  const upstreamMatches = upstream.authority.equals(m.authorityPubkey) && upstream.marketId === m.upstreamMarketId
    && upstream.collateralMint.equals(m.collateralMint) && upstream.endTs === m.endTs;
  if (!upstreamMatches) throw new Error("ORACLE_UPSTREAM_MARKET_MISMATCH");
  const matchingSettlement = m.settled && upstream.resolved && m.finalOutcome >= 1 && m.finalOutcome <= 2
    && upstream.winningSide === m.finalOutcome && m.upstreamWinningSide === upstream.winningSide;
  const settlement = matchingSettlement ? ("VERIFIED" as const) : m.settled || upstream.resolved ? ("MISMATCH" as const) : ("PENDING" as const);
  const status = m.status === "SETTLED" && !matchingSettlement ? "SETTLEMENT_MISMATCH" : deriveOracleChainPhase(m.status, now, m);

  const votes = voteAccounts.flatMap((vote, index) => {
    if (!vote || (vote.owner === "11111111111111111111111111111111" && vote.data[0] === "")) return [];
    const decoded = decodeOracleVoteAccount(bytes(vote, MURMUR_PROGRAM_ID));
    const [address, bump] = voteKeys[index]!;
    if (decoded.bump !== bump || decoded.version !== 1 || !decoded.market.equals(recordKey) ||
        !decoded.voter.equals(m.oracleMembers[index]!) || hex(decoded.rulesHash) !== market.rulesHash || !outcome[decoded.outcome]) throw new Error("ORACLE_VOTE_MISMATCH");
    return [{ address: address.toBase58(), voter: decoded.voter.toBase58(), outcome: outcome[decoded.outcome],
      rulesHash: hex(decoded.rulesHash), evidenceHash: hex(decoded.evidenceHash), submittedAt: iso(decoded.submittedAt) }];
  });
  const challenge = !challengeAccount || (challengeAccount.owner === "11111111111111111111111111111111" && challengeAccount.data[0] === "")
    ? null : decodeChallengeRecordAccount(bytes(challengeAccount, MURMUR_PROGRAM_ID));
  if ((challenge === null) !== (m.appealDeadline === 0n)) throw new Error("ORACLE_CHALLENGE_MISSING");
  const noQuorum = readNoQuorumReview(m);
  let dispute = null;
  if (challenge) {
    const [vault, vaultBump] = deriveBondVaultPda(recordKey);
    const config = decodeProtocolConfigAccount(bytes(configAccount, MURMUR_PROGRAM_ID));
    if (challenge.version !== 1 || challenge.bump !== deriveChallengeRecordPda(recordKey)[1] || !challenge.market.equals(recordKey)
        || !challenge.bondVault.equals(vault) || challenge.bondVaultBump !== vaultBump
        || !challenge.challengerRefundAta.equals(derivePredictAta(m.collateralMint, challenge.challenger, true))
        || challenge.amount !== m.challengeBondMicro || challenge.appealDeadline !== m.appealDeadline) throw new Error("ORACLE_CHALLENGE_MISMATCH");
    const bond = challengeBondDisposition(challenge, config.treasuryWallet, now);
    dispute = { address: challengeKey.toBase58(), challenger: challenge.challenger.toBase58(), submittedAt: iso(challenge.submittedAt),
      evidenceHash: hex(challenge.evidenceHash), appealDeadline: iso(challenge.appealDeadline), reviewOutcome: reviews[challenge.reviewOutcome] ?? null,
      reviewEvidenceHash: challenge.reviewEvidenceHash.some(Boolean) ? hex(challenge.reviewEvidenceHash) : null, reviewedAt: iso(challenge.reviewedAt),
      bond: { vault: challenge.bondVault.toBase58(), amountMicro: challenge.amount.toString(), disposition: bond.disposition,
        beneficiary: bond.beneficiary?.toBase58() ?? null, eligible: bond.eligible, claimed: challenge.bondClaimed, claimedAt: iso(challenge.bondClaimedAt) } };
  }
  return { slot, clockAt: iso(now), marketRecord: recordKey.toBase58(), upstreamMarket: m.upstreamMarket.toBase58(), status,
    onchainStatus: m.status, settlement, settledAt: matchingSettlement ? iso(m.settledAt) : null, rulesHash: hex(m.rulesHash),
    council: m.oracleMembers.map((key) => key.toBase58()), quorum: m.quorum, tallies: { yes: m.yesVotes, no: m.noVotes, unknown: m.abstentions }, votes,
    proposedOutcome: outcome[m.proposedOutcome] ?? null, proposedAt: iso(m.proposedAt), observationAt: iso(m.observationTs),
    initialVoteDeadline: iso(m.initialVoteDeadline), challengeDeadline: iso(m.challengeDeadline), challengeBondMicro: m.challengeBondMicro.toString(),
    appealAuthority: m.appealAuthority.toBase58(), appealDeadline: iso(m.appealDeadline), challenge: dispute,
    escalation: noQuorum ? { reason: noQuorum.reason, reviewEvidenceHash: noQuorum.review ? hex(noQuorum.review.evidenceHash) : null,
      reviewedAt: noQuorum.review ? iso(noQuorum.review.reviewedAt) : null } : null,
    finalOutcome: outcome[m.finalOutcome] ?? null, upstreamOutcome: upstream.resolved ? outcome[upstream.winningSide] ?? null : null };
}

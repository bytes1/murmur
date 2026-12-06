import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
export { SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { MURMUR_PROGRAM_ID, PREDICT_DEVNET_CONFIG } from "./constants";
import { MURMUR_DISCRIMINATORS as ix, type DecodedChallengeRecord, type DecodedMarketRecord } from "./murmur-ix";
import { deriveAgentAttestationPda, deriveBondVaultAuthorityPda, deriveBondVaultPda, deriveChallengeRecordPda,
  deriveMarketAuthorityPda, deriveMarketRecordPda, deriveOracleVotePda, deriveProtocolConfigPda } from "./murmur-pda";
import { derivePredictAta } from "./predict";

const programId = new PublicKey(MURMUR_PROGRAM_ID);
const mint = new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint);
const outcomeTag = { YES: 1, NO: 2, UNKNOWN: 3 } as const;
type OracleVoteOutcome = keyof typeof outcomeTag;
type BinarySettlementOutcome = Exclude<OracleVoteOutcome, "UNKNOWN">;
type Data = NonNullable<ConstructorParameters<typeof TransactionInstruction>[0]["data"]>;

function commitment(hash: Uint8Array) {
  if (hash.length !== 32 || !hash.some(Boolean)) throw new RangeError("Commitment must be a nonzero 32-byte hash.");
  return hash;
}
function outcome(value: OracleVoteOutcome, allowUnknown: boolean) {
  const byte = outcomeTag[value];
  if (!byte || (!allowUnknown && byte === 3)) throw new RangeError("Unsupported oracle outcome.");
  return Uint8Array.of(byte);
}
function meta(pubkey: PublicKey, isWritable = false, isSigner = false) { return { pubkey, isWritable, isSigner }; }
function instruction(keys: ReturnType<typeof meta>[], ...parts: Uint8Array[]) {
  const data = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) { data.set(part, offset); offset += part.length; }
  return new TransactionInstruction({ programId, keys, data: data as Data });
}

export function buildSubmitOracleVoteInstruction(params: {
  marketRecord: PublicKey; voter: PublicKey; outcome: OracleVoteOutcome; rulesHash: Uint8Array; evidenceHash: Uint8Array;
}) {
  const { marketRecord, voter } = params;
  return instruction([meta(voter, true, true), meta(marketRecord, true), meta(deriveAgentAttestationPda(voter)[0]),
    meta(deriveOracleVotePda(marketRecord, voter)[0], true), meta(SystemProgram.programId)],
  ix.ixSubmitOracleVote, outcome(params.outcome, true), commitment(params.rulesHash), commitment(params.evidenceHash));
}

export function buildChallengeResolutionInstruction(params: { marketRecord: PublicKey; challenger: PublicKey; evidenceHash: Uint8Array }) {
  const { marketRecord, challenger } = params;
  return instruction([meta(challenger, true, true), meta(marketRecord, true), meta(deriveChallengeRecordPda(marketRecord)[0], true),
    meta(derivePredictAta(mint, challenger, true), true), meta(deriveBondVaultPda(marketRecord)[0], true),
    meta(deriveBondVaultAuthorityPda(marketRecord)[0]), meta(mint), meta(TOKEN_PROGRAM_ID), meta(SystemProgram.programId)],
  ix.ixChallengeResolution, commitment(params.evidenceHash));
}

export function buildResolveChallengeInstruction(params: {
  marketRecord: PublicKey; reviewer: PublicKey; outcome: BinarySettlementOutcome; evidenceHash: Uint8Array;
}) {
  const { marketRecord, reviewer } = params;
  return instruction([meta(reviewer, false, true), meta(marketRecord, true), meta(deriveChallengeRecordPda(marketRecord)[0], true),
    meta(deriveAgentAttestationPda(reviewer)[0])], ix.ixResolveChallenge, outcome(params.outcome, false), commitment(params.evidenceHash));
}

export function buildEscalateExpiredInstruction(caller: PublicKey, marketRecord: PublicKey) {
  return instruction([meta(caller, false, true), meta(marketRecord, true), meta(deriveChallengeRecordPda(marketRecord)[0], true)], ix.ixEscalateExpired);
}

export function buildFinalizeResolutionInstruction(caller: PublicKey, market: Pick<DecodedMarketRecord, "marketSeed" | "upstreamMarket">) {
  const [record] = deriveMarketRecordPda(market.marketSeed);
  return instruction([meta(caller, false, true), meta(record, true), meta(deriveChallengeRecordPda(record)[0]),
    meta(deriveMarketAuthorityPda(market.marketSeed)[0]), meta(market.upstreamMarket, true), meta(new PublicKey(PREDICT_DEVNET_CONFIG.programId))], ix.ixFinalizeResolution);
}

export function buildClaimChallengeBondInstruction(params: { payer: PublicKey; marketRecord: PublicKey; beneficiary: PublicKey }) {
  const { payer, marketRecord, beneficiary } = params;
  return instruction([meta(payer, true, true), meta(marketRecord, true), meta(deriveChallengeRecordPda(marketRecord)[0], true),
    meta(deriveProtocolConfigPda()[0]), meta(deriveBondVaultPda(marketRecord)[0], true), meta(deriveBondVaultAuthorityPda(marketRecord)[0]),
    meta(beneficiary), meta(derivePredictAta(mint, beneficiary, true), true), meta(mint), meta(TOKEN_PROGRAM_ID),
    meta(ASSOCIATED_TOKEN_PROGRAM_ID), meta(SystemProgram.programId)], ix.ixClaimChallengeBond);
}

export function challengeBondDisposition(challenge: DecodedChallengeRecord, treasury: PublicKey, chainTime: bigint) {
  const late = chainTime >= challenge.appealDeadline;
  const pending = challenge.reviewOutcome === 0;
  const timedOut = challenge.reviewOutcome === 4;
  const reviewed = challenge.reviewOutcome >= 1 && challenge.reviewOutcome <= 3 && challenge.reviewedAt >= challenge.submittedAt
    && challenge.reviewedAt <= chainTime && challenge.reviewEvidenceHash.some(Boolean);
  const forfeit = reviewed && challenge.reviewOutcome === 1 && challenge.reviewedAt < challenge.appealDeadline;
  const timeoutValid = pending && challenge.reviewedAt === 0n || timedOut && challenge.bondEntitlement === 1;
  const disposition = timeoutValid ? late ? "REFUND_CHALLENGER" : "PENDING"
    : reviewed && challenge.bondEntitlement === (forfeit ? 2 : 1) ? forfeit ? "FORFEIT_TREASURY" : "REFUND_CHALLENGER" : "UNVERIFIED";
  return { disposition, eligible: !challenge.bondClaimed && (disposition === "REFUND_CHALLENGER" || disposition === "FORFEIT_TREASURY"),
    beneficiary: disposition === "FORFEIT_TREASURY" ? treasury : disposition === "REFUND_CHALLENGER" ? challenge.challenger : null } as const;
}

export function readNoQuorumReview(market: Pick<DecodedMarketRecord, "reserved">) {
  const data = market.reserved;
  if (data.length !== 64 || data[0] !== 1) return null;
  const evidenceHash = data.slice(1, 33);
  const reviewedAt = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigInt64(33, true);
  return { reason: "NO_QUORUM", review: evidenceHash.some(Boolean) && reviewedAt > 0n ? { evidenceHash, reviewedAt } : null } as const;
}

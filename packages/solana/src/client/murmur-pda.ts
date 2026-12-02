import { PublicKey } from "@solana/web3.js";
import { MURMUR_PROGRAM_ID, MARKET_AUTHORITY_SEED } from "./constants";

const TEXT_ENCODER = new TextEncoder();

/**
 * Frozen Part 04 PDA seeds — MUST NEVER change across Part 04 -> Part 10 upgrade.
 */
export const MURMUR_PDA_SEEDS = Object.freeze({
  protocolConfig: "protocol_config",
  agentAttestation: "agent_attestation",
  marketRecord: "market_record",
  marketAuthority: MARKET_AUTHORITY_SEED,
  oracleVote: "oracle_vote",
  challengeRecord: "challenge_record",
  bondVaultAuthority: "bond_vault_authority",
  bondVault: "bond_vault",
} as const);

/**
 * Frozen Part 04 Anchor account allocation sizes (including 8-byte discriminator).
 * Audited against Rust `InitSpace` unit tests in `contracts/solana/programs/murmur/src/state.rs`.
 */
export const MURMUR_ACCOUNT_SIZES = Object.freeze({
  reservedBytesLen: 64,
  protocolConfig: 388,
  agentAttestation: 199,
  marketRecord: 510,
  oracleVote: 147,
  challengeRecord: 246,
} as const);

/**
 * Frozen Part 04 Borsh enum discriminants (declaration order in `state.rs`).
 */
export const MURMUR_AUTHORITY_MODE = Object.freeze({
  PDA: 0,
  TRUSTED_SIGNER: 1,
} as const);

export const MURMUR_MARKET_STATUS = Object.freeze({
  OPEN: 0,
  PROPOSED: 1,
  DISPUTED: 2,
  REVIEWED: 3,
  ESCALATED: 4,
  FINALIZED: 5,
  SETTLED: 6,
} as const);

export const MURMUR_OUTCOME_CHOICE = Object.freeze({
  UNSET: 0,
  YES: 1,
  NO: 2,
  UNKNOWN: 3,
} as const);

export const MURMUR_CHALLENGE_REVIEW_OUTCOME = Object.freeze({
  PENDING: 0,
  UPHELD_PROPOSAL: 1,
  OVERTURNED_TO_YES: 2,
  OVERTURNED_TO_NO: 3,
  TIMED_OUT: 4,
} as const);

export const MURMUR_BOND_ENTITLEMENT = Object.freeze({
  PENDING: 0,
  REFUND_CHALLENGER: 1,
  FORFEIT_TREASURY: 2,
} as const);

export type MurmurMarketStatusName =
  | "OPEN"
  | "PROPOSED"
  | "DISPUTED"
  | "REVIEWED"
  | "ESCALATED"
  | "FINALIZED"
  | "SETTLED";

export function murmurMarketStatusFromByte(byte: number): MurmurMarketStatusName {
  switch (byte) {
    case MURMUR_MARKET_STATUS.OPEN:
      return "OPEN";
    case MURMUR_MARKET_STATUS.PROPOSED:
      return "PROPOSED";
    case MURMUR_MARKET_STATUS.DISPUTED:
      return "DISPUTED";
    case MURMUR_MARKET_STATUS.REVIEWED:
      return "REVIEWED";
    case MURMUR_MARKET_STATUS.ESCALATED:
      return "ESCALATED";
    case MURMUR_MARKET_STATUS.FINALIZED:
      return "FINALIZED";
    case MURMUR_MARKET_STATUS.SETTLED:
      return "SETTLED";
    default:
      throw new RangeError(`Unknown Murmur MarketStatus discriminant: ${byte}`);
  }
}

export function hexToFixedBytes32(hex: string, label = "hash"): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new RangeError(`Expected 64-char hex string for ${label}`);
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function deriveProtocolConfigPda(
  programId: PublicKey = new PublicKey(MURMUR_PROGRAM_ID),
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode(MURMUR_PDA_SEEDS.protocolConfig)],
    programId,
  );
}

export function deriveAgentAttestationPda(
  wallet: PublicKey,
  programId: PublicKey = new PublicKey(MURMUR_PROGRAM_ID),
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode(MURMUR_PDA_SEEDS.agentAttestation), wallet.toBytes()],
    programId,
  );
}

export function deriveMarketRecordPda(
  marketSeed: Uint8Array,
  programId: PublicKey = new PublicKey(MURMUR_PROGRAM_ID),
): [PublicKey, number] {
  if (marketSeed.length !== 32) {
    throw new RangeError(`marketSeed must be 32 bytes (got ${marketSeed.length})`);
  }
  return PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode(MURMUR_PDA_SEEDS.marketRecord), marketSeed],
    programId,
  );
}

export function deriveMarketAuthorityPda(
  marketSeed: Uint8Array,
  programId: PublicKey = new PublicKey(MURMUR_PROGRAM_ID),
): [PublicKey, number] {
  if (marketSeed.length !== 32) {
    throw new RangeError(`marketSeed must be 32 bytes (got ${marketSeed.length})`);
  }
  return PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode(MURMUR_PDA_SEEDS.marketAuthority), marketSeed],
    programId,
  );
}

export function deriveOracleVotePda(
  marketRecord: PublicKey,
  voter: PublicKey,
  programId: PublicKey = new PublicKey(MURMUR_PROGRAM_ID),
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [
      TEXT_ENCODER.encode(MURMUR_PDA_SEEDS.oracleVote),
      marketRecord.toBytes(),
      voter.toBytes(),
    ],
    programId,
  );
}

export function deriveChallengeRecordPda(
  marketRecord: PublicKey,
  programId: PublicKey = new PublicKey(MURMUR_PROGRAM_ID),
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode(MURMUR_PDA_SEEDS.challengeRecord), marketRecord.toBytes()],
    programId,
  );
}

export function deriveBondVaultAuthorityPda(
  marketRecord: PublicKey,
  programId: PublicKey = new PublicKey(MURMUR_PROGRAM_ID),
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [
      TEXT_ENCODER.encode(MURMUR_PDA_SEEDS.bondVaultAuthority),
      marketRecord.toBytes(),
    ],
    programId,
  );
}

export function deriveBondVaultPda(
  marketRecord: PublicKey,
  programId: PublicKey = new PublicKey(MURMUR_PROGRAM_ID),
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode(MURMUR_PDA_SEEDS.bondVault), marketRecord.toBytes()],
    programId,
  );
}

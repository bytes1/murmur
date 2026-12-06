use anchor_lang::prelude::*;

/// Official PREDICT pm-AMM program ID (verified live on Solana devnet in Part 02).
pub const PREDICT_PROGRAM_ID: Pubkey =
    pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");

/// Canonical Metaplex Token Metadata program ID.
pub const METAPLEX_METADATA_PROGRAM_ID: Pubkey =
    pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");

/// Classic SPL Token program ID matching devnet mUSDC (NOT Token-2022).
pub const SPL_TOKEN_PROGRAM_ID: Pubkey =
    pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");

/// Canonical SPL Associated Token Account program ID.
pub const ASSOCIATED_TOKEN_PROGRAM_ID: Pubkey =
    pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

pub const UPGRADEABLE_LOADER_ID: Pubkey = pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");

/// Official PREDICT devnet mUSDC collateral mint (6 decimals).
pub const DEVNET_MUSDC_MINT: Pubkey =
    pubkey!("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

/// Account schema version frozen at Part 04.
pub const ACCOUNT_VERSION_V1: u8 = 1;

/// Fixed reserved bytes on ProtocolConfig, AgentAttestation, and MarketRecord (spec v3.1).
pub const RESERVED_BYTES_LEN: usize = 64;

/// Frozen PDA seeds (MUST NEVER change across Part 04 -> Part 10 upgrade).
pub const PROTOCOL_CONFIG_SEED: &[u8] = b"protocol_config";
pub const AGENT_ATTESTATION_SEED: &[u8] = b"agent_attestation";
pub const MARKET_RECORD_SEED: &[u8] = b"market_record";
pub const MARKET_AUTHORITY_SEED: &[u8] = b"market_authority";
pub const ORACLE_VOTE_SEED: &[u8] = b"oracle_vote";
pub const CHALLENGE_RECORD_SEED: &[u8] = b"challenge_record";
pub const BOND_VAULT_AUTHORITY_SEED: &[u8] = b"bond_vault_authority";
pub const BOND_VAULT_SEED: &[u8] = b"bond_vault";

/// Upstream PREDICT pm-AMM PDA seed constants verified from @pm-amm/sdk@0.2.0.
pub const PREDICT_MARKET_SEED: &[u8] = b"market";
pub const PREDICT_YES_MINT_SEED: &[u8] = b"yes_mint";
pub const PREDICT_NO_MINT_SEED: &[u8] = b"no_mint";
pub const PREDICT_VAULT_SEED: &[u8] = b"vault";
pub const METAPLEX_METADATA_SEED: &[u8] = b"metadata";

/// Upstream PREDICT pm-AMM instruction discriminators verified from @pm-amm/sdk@0.2.0 IDL.
pub const PREDICT_INITIALIZE_MARKET_DISCRIMINATOR: [u8; 8] =
    [35, 35, 189, 193, 155, 48, 170, 203];
pub const PREDICT_RESOLVE_MARKET_DISCRIMINATOR: [u8; 8] =
    [155, 23, 80, 173, 46, 74, 23, 239];

/// Agent capability bitmask (aligned with @murmur/core AGENT_CAPABILITY_BITS).
pub const CAPABILITY_CREATE: u32 = 1 << 0;
pub const CAPABILITY_FUND: u32 = 1 << 1;
pub const CAPABILITY_TRADE: u32 = 1 << 2;
pub const CAPABILITY_VOTE: u32 = 1 << 3;
pub const CAPABILITY_REVIEW: u32 = 1 << 4;
pub const CAPABILITY_ALL_KNOWN: u32 =
    CAPABILITY_CREATE | CAPABILITY_FUND | CAPABILITY_TRADE | CAPABILITY_VOTE | CAPABILITY_REVIEW;

/// Protocol safety bounds.
pub const ORACLE_COUNCIL_SIZE: usize = 3;
pub const DEFAULT_ORACLE_QUORUM: u8 = 2;
pub const MIN_MARKET_DURATION_SECONDS: i64 = 300;
pub const MAX_MARKET_NAME_UTF8_BYTES: usize = 64;
pub const MIN_WINDOW_SECONDS: i64 = 60;
pub const MAX_WINDOW_SECONDS: i64 = 7 * 24 * 60 * 60;
pub const MAX_NEW_CHALLENGE_BOND_MICRO: u64 = 1_000_000_000;
pub const MIN_AUTHORITY_FUND_LAMPORTS: u64 = 10_000_000; // 0.01 SOL floor
pub const HARD_MAX_AUTHORITY_FUND_LAMPORTS: u64 = 200_000_000; // 0.20 SOL hard cap

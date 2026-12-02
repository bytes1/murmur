use anchor_lang::prelude::*;

#[error_code]
pub enum MurmurError {
    #[msg("Unauthorized caller for privileged instruction")]
    Unauthorized,
    #[msg("Invalid default or zero public key provided")]
    InvalidPubkey,
    #[msg("Upstream program ID does not match verified PREDICT pm-AMM")]
    InvalidUpstreamProgram,
    #[msg("Collateral mint does not match verified devnet mUSDC")]
    InvalidCollateralMint,
    #[msg("Token program does not match verified classic SPL Token program")]
    InvalidTokenProgram,
    #[msg("Treasury collateral ATA does not match canonical SPL ATA derivation")]
    InvalidTreasuryAta,
    #[msg("Unsupported or mismatched market authority mode")]
    UnsupportedAuthorityMode,
    #[msg("Invalid protocol window or bond configuration bounds")]
    InvalidConfigBounds,
    #[msg("Market creation is currently paused by protocol config")]
    CreationPaused,
    #[msg("Attestation identity hash or registry commitment cannot be all zeros")]
    InvalidAttestationCommitment,
    #[msg("Attestation capability mask is empty or contains unknown bits")]
    InvalidCapabilityMask,
    #[msg("Attestation revision must be strictly greater than existing revision")]
    StaleAttestationRevision,
    #[msg("Attestation wallet does not match PDA seed")]
    InvalidAttestationWallet,
    #[msg("Agent attestation is inactive or revoked")]
    AttestationInactive,
    #[msg("Agent attestation has expired")]
    AttestationExpired,
    #[msg("Agent attestation lacks required capability for this action")]
    MissingCapability,
    #[msg("Market seed cannot be all zeros")]
    InvalidMarketSeed,
    #[msg("Market rules hash cannot be all zeros")]
    InvalidRulesHash,
    #[msg("Market name must be 1..=64 UTF-8 bytes")]
    InvalidMarketName,
    #[msg("Initial price must be 0 (50/50) or 100..=9900 bps")]
    InvalidInitialPrice,
    #[msg("Market end timestamp must be at least 300 seconds in the future")]
    InvalidEndTimestamp,
    #[msg("Observation timestamp must be at or after trading end timestamp")]
    InvalidObservationTimestamp,
    #[msg("Authority funding lamports out of configured bounded range")]
    InvalidFundingAmount,
    #[msg("Oracle council must contain three distinct non-default members")]
    InvalidOracleCouncil,
    #[msg("Appeal authority cannot be one of the market's three oracle voters")]
    AppealAuthorityConflict,
    #[msg("Derived upstream PREDICT PDA account does not match market ID")]
    InvalidUpstreamPda,
    #[msg("Challenge window is outside protocol config bounds")]
    InvalidChallengeWindow,
    #[msg("Vote or appeal window is outside safe bounds")]
    InvalidLifecycleWindow,
    #[msg("Challenge bond amount must be strictly positive")]
    InvalidChallengeBond,
    #[msg("Arithmetic overflow or underflow")]
    MathOverflow,
    #[msg("Invalid winning side for upstream resolution")]
    InvalidWinningSide,
}

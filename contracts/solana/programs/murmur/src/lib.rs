use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::system_program;

pub mod constants;
pub mod errors;
pub mod escrow;
pub mod events;
pub mod governance;
pub mod state;

use constants::*;
use errors::MurmurError;
use events::*;
use governance::*;
use state::*;

declare_id!("A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f");

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct InitializeConfigArgs {
    pub attester: Pubkey,
    pub appeal_authority: Pubkey,
    pub treasury_wallet: Pubkey,
    pub treasury_collateral_ata: Pubkey,
    pub upstream_program: Pubkey,
    pub collateral_mint: Pubkey,
    pub token_program: Pubkey,
    pub authority_mode: AuthorityMode,
    pub min_challenge_window_seconds: i64,
    pub max_challenge_window_seconds: i64,
    pub default_challenge_window_seconds: i64,
    pub default_initial_vote_window_seconds: i64,
    pub default_appeal_window_seconds: i64,
    pub default_challenge_bond_micro: u64,
    pub max_authority_fund_lamports: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct UpdateConfigArgs {
    pub attester: Pubkey,
    pub appeal_authority: Pubkey,
    pub treasury_wallet: Pubkey,
    pub treasury_collateral_ata: Pubkey,
    pub creation_paused: bool,
    pub min_challenge_window_seconds: i64,
    pub max_challenge_window_seconds: i64,
    pub default_challenge_window_seconds: i64,
    pub default_initial_vote_window_seconds: i64,
    pub default_appeal_window_seconds: i64,
    pub default_challenge_bond_micro: u64,
    pub max_authority_fund_lamports: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct UpsertAgentAttestationArgs {
    pub wallet: Pubkey,
    pub identity_hash: [u8; 32],
    pub registry_commitment: [u8; 32],
    pub capability_mask: u32,
    pub expires_at: i64,
    pub active: bool,
    pub revision: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct CreateMarketArgs {
    pub market_seed: [u8; 32],
    pub market_id: u64,
    pub end_ts: i64,
    pub observation_ts: i64,
    pub name: String,
    pub initial_price_bps: u16,
    pub rules_hash: [u8; 32],
    pub oracle_members: [Pubkey; ORACLE_COUNCIL_SIZE],
    /// Pass 0 to use `ProtocolConfig.default_challenge_window_seconds`.
    pub challenge_window_seconds: i64,
    /// Pass 0 to use `ProtocolConfig.default_initial_vote_window_seconds`.
    pub initial_vote_window_seconds: i64,
    /// Pass 0 to use `ProtocolConfig.default_appeal_window_seconds`.
    pub appeal_window_seconds: i64,
    /// Pass 0 to use `ProtocolConfig.default_challenge_bond_micro`.
    pub challenge_bond_micro: u64,
    pub authority_fund_lamports: u64,
    pub is_qa_market: bool,
}

fn derive_canonical_ata(owner: &Pubkey, mint: &Pubkey, token_program: &Pubkey) -> Pubkey {
    let (ata, _) = Pubkey::find_program_address(
        &[owner.as_ref(), token_program.as_ref(), mint.as_ref()],
        &ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    ata
}

fn validate_config_bounds(
    min_challenge_window_seconds: i64,
    max_challenge_window_seconds: i64,
    default_challenge_window_seconds: i64,
    default_initial_vote_window_seconds: i64,
    default_appeal_window_seconds: i64,
    default_challenge_bond_micro: u64,
    max_authority_fund_lamports: u64,
) -> Result<()> {
    require!(
        min_challenge_window_seconds >= MIN_WINDOW_SECONDS
            && max_challenge_window_seconds >= min_challenge_window_seconds
            && max_challenge_window_seconds <= MAX_WINDOW_SECONDS,
        MurmurError::InvalidConfigBounds
    );
    require!(
        default_challenge_window_seconds >= min_challenge_window_seconds
            && default_challenge_window_seconds <= max_challenge_window_seconds,
        MurmurError::InvalidConfigBounds
    );
    require!(
        default_initial_vote_window_seconds >= MIN_WINDOW_SECONDS
            && default_initial_vote_window_seconds <= MAX_WINDOW_SECONDS
            && default_appeal_window_seconds >= MIN_WINDOW_SECONDS
            && default_appeal_window_seconds <= MAX_WINDOW_SECONDS,
        MurmurError::InvalidConfigBounds
    );
    require!(
        (1..=MAX_NEW_CHALLENGE_BOND_MICRO).contains(&default_challenge_bond_micro),
        MurmurError::InvalidChallengeBond
    );
    require!(
        max_authority_fund_lamports >= MIN_AUTHORITY_FUND_LAMPORTS
            && max_authority_fund_lamports <= HARD_MAX_AUTHORITY_FUND_LAMPORTS,
        MurmurError::InvalidFundingAmount
    );
    Ok(())
}

#[program]
pub mod murmur {
    use super::*;

    /// One-time initialization of the singleton `ProtocolConfig` PDA.
    /// Pins official PREDICT pm-AMM, devnet mUSDC, classic SPL Token, and frozen `PDA` authority mode.
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        args: InitializeConfigArgs,
    ) -> Result<()> {
        {
            let data = ctx.accounts.program_data.try_borrow_data()?;
            // Upgradeable loader ProgramData header: u32 variant, u64 slot, option tag, pubkey.
            require!(data.len() >= 45 && data[..4] == 3u32.to_le_bytes() && data[12] == 1
                && data[13..45] == ctx.accounts.admin.key().to_bytes(), MurmurError::Unauthorized);
        }
        require!(args.attester != Pubkey::default(), MurmurError::InvalidPubkey);
        require!(
            args.appeal_authority != Pubkey::default(),
            MurmurError::InvalidPubkey
        );
        require!(
            args.treasury_wallet != Pubkey::default(),
            MurmurError::InvalidPubkey
        );
        require_keys_eq!(
            args.upstream_program,
            PREDICT_PROGRAM_ID,
            MurmurError::InvalidUpstreamProgram
        );
        require_keys_eq!(
            args.collateral_mint,
            DEVNET_MUSDC_MINT,
            MurmurError::InvalidCollateralMint
        );
        require_keys_eq!(
            args.token_program,
            SPL_TOKEN_PROGRAM_ID,
            MurmurError::InvalidTokenProgram
        );
        require!(
            args.authority_mode == AuthorityMode::Pda,
            MurmurError::UnsupportedAuthorityMode
        );

        let expected_treasury_ata = derive_canonical_ata(
            &args.treasury_wallet,
            &args.collateral_mint,
            &args.token_program,
        );
        require_keys_eq!(
            args.treasury_collateral_ata,
            expected_treasury_ata,
            MurmurError::InvalidTreasuryAta
        );

        validate_config_bounds(
            args.min_challenge_window_seconds,
            args.max_challenge_window_seconds,
            args.default_challenge_window_seconds,
            args.default_initial_vote_window_seconds,
            args.default_appeal_window_seconds,
            args.default_challenge_bond_micro,
            args.max_authority_fund_lamports,
        )?;

        let config = &mut ctx.accounts.config;
        config.version = ACCOUNT_VERSION_V1;
        config.admin = ctx.accounts.admin.key();
        config.attester = args.attester;
        config.appeal_authority = args.appeal_authority;
        config.treasury_wallet = args.treasury_wallet;
        config.treasury_collateral_ata = args.treasury_collateral_ata;
        config.upstream_program = args.upstream_program;
        config.collateral_mint = args.collateral_mint;
        config.token_program = args.token_program;
        config.authority_mode = args.authority_mode;
        config.creation_paused = false;
        config.min_challenge_window_seconds = args.min_challenge_window_seconds;
        config.max_challenge_window_seconds = args.max_challenge_window_seconds;
        config.default_challenge_window_seconds = args.default_challenge_window_seconds;
        config.default_initial_vote_window_seconds = args.default_initial_vote_window_seconds;
        config.default_appeal_window_seconds = args.default_appeal_window_seconds;
        config.default_challenge_bond_micro = args.default_challenge_bond_micro;
        config.max_authority_fund_lamports = args.max_authority_fund_lamports;
        config.bump = ctx.bumps.config;
        config._reserved = [0u8; RESERVED_BYTES_LEN];

        emit!(ConfigInitialized {
            admin: config.admin,
            attester: config.attester,
            appeal_authority: config.appeal_authority,
            treasury_wallet: config.treasury_wallet,
            upstream_program: config.upstream_program,
            collateral_mint: config.collateral_mint,
            authority_mode: config.authority_mode,
        });

        Ok(())
    }

    /// Admin-only prospective config update. Cannot mutate upstream program/mint/authority mode
    /// and cannot alter snapshotted rules, councils, or outcomes of existing markets.
    pub fn update_config(ctx: Context<UpdateConfig>, args: UpdateConfigArgs) -> Result<()> {
        require!(args.attester != Pubkey::default(), MurmurError::InvalidPubkey);
        require!(
            args.appeal_authority != Pubkey::default(),
            MurmurError::InvalidPubkey
        );
        require!(
            args.treasury_wallet != Pubkey::default(),
            MurmurError::InvalidPubkey
        );

        let config = &mut ctx.accounts.config;
        require_keys_eq!(args.treasury_wallet, config.treasury_wallet, MurmurError::ImmutableTreasury);
        require_keys_eq!(args.treasury_collateral_ata, config.treasury_collateral_ata, MurmurError::ImmutableTreasury);
        let expected_treasury_ata = derive_canonical_ata(
            &args.treasury_wallet,
            &config.collateral_mint,
            &config.token_program,
        );
        require_keys_eq!(
            args.treasury_collateral_ata,
            expected_treasury_ata,
            MurmurError::InvalidTreasuryAta
        );

        validate_config_bounds(
            args.min_challenge_window_seconds,
            args.max_challenge_window_seconds,
            args.default_challenge_window_seconds,
            args.default_initial_vote_window_seconds,
            args.default_appeal_window_seconds,
            args.default_challenge_bond_micro,
            args.max_authority_fund_lamports,
        )?;

        config.attester = args.attester;
        config.appeal_authority = args.appeal_authority;
        config.treasury_wallet = args.treasury_wallet;
        config.treasury_collateral_ata = args.treasury_collateral_ata;
        config.creation_paused = args.creation_paused;
        config.min_challenge_window_seconds = args.min_challenge_window_seconds;
        config.max_challenge_window_seconds = args.max_challenge_window_seconds;
        config.default_challenge_window_seconds = args.default_challenge_window_seconds;
        config.default_initial_vote_window_seconds = args.default_initial_vote_window_seconds;
        config.default_appeal_window_seconds = args.default_appeal_window_seconds;
        config.default_challenge_bond_micro = args.default_challenge_bond_micro;
        config.max_authority_fund_lamports = args.max_authority_fund_lamports;

        emit!(ConfigUpdated {
            admin: config.admin,
            attester: config.attester,
            appeal_authority: config.appeal_authority,
            creation_paused: config.creation_paused,
        });

        Ok(())
    }

    /// Attester-only upsert of a short-lived Concordium -> Solana `AgentAttestation`.
    /// Enforces strictly monotonic `revision` to block stale-revision reactivation of revoked wallets.
    pub fn upsert_agent_attestation(
        ctx: Context<UpsertAgentAttestation>,
        args: UpsertAgentAttestationArgs,
    ) -> Result<()> {
        require!(args.wallet != Pubkey::default(), MurmurError::InvalidPubkey);
        require!(
            args.identity_hash != [0u8; 32] && args.registry_commitment != [0u8; 32],
            MurmurError::InvalidAttestationCommitment
        );
        require!(
            args.capability_mask != 0 && (args.capability_mask & !CAPABILITY_ALL_KNOWN) == 0,
            MurmurError::InvalidCapabilityMask
        );

        let now = Clock::get()?.unix_timestamp;
        if args.active {
            require!(args.expires_at > now, MurmurError::AttestationExpired);
        }

        let att = &mut ctx.accounts.attestation;
        if att.version == 0 {
            require!(args.revision >= 1, MurmurError::StaleAttestationRevision);
            att.version = ACCOUNT_VERSION_V1;
            att.wallet = args.wallet;
            att.bump = ctx.bumps.attestation;
            att._reserved = [0u8; RESERVED_BYTES_LEN];
        } else {
            require_keys_eq!(att.wallet, args.wallet, MurmurError::InvalidAttestationWallet);
            require!(
                args.revision > att.revision,
                MurmurError::StaleAttestationRevision
            );
        }

        att.identity_hash = args.identity_hash;
        att.registry_commitment = args.registry_commitment;
        att.capability_mask = args.capability_mask;
        att.expires_at = args.expires_at;
        att.active = args.active;
        att.revision = args.revision;
        att.updated_at = now;

        emit!(AgentAttestationUpserted {
            wallet: att.wallet,
            capability_mask: att.capability_mask,
            revision: att.revision,
            active: att.active,
            expires_at: att.expires_at,
        });

        Ok(())
    }

    /// Creates a governed PREDICT pm-AMM binary market owned by Murmur's per-market zero-data
    /// System Program-owned signer PDA (`[b"market_authority", market_seed]`) and atomically
    /// initializes the frozen `MarketRecord` PDA (`[b"market_record", market_seed]`).
    ///
    /// The challenge path creates its own escrow vault if it is needed.
    pub fn create_market(ctx: Context<CreateMarket>, args: CreateMarketArgs) -> Result<()> {
        let config = &ctx.accounts.config;
        require!(!config.creation_paused, MurmurError::CreationPaused);
        require!(
            config.authority_mode == AuthorityMode::Pda,
            MurmurError::UnsupportedAuthorityMode
        );

        let now = Clock::get()?.unix_timestamp;

        // 1. Verify creator's live CREATE attestation.
        let att = &ctx.accounts.creator_attestation;
        require_keys_eq!(
            att.wallet,
            ctx.accounts.creator.key(),
            MurmurError::InvalidAttestationWallet
        );
        require!(att.active, MurmurError::AttestationInactive);
        require!(att.expires_at > now, MurmurError::AttestationExpired);
        require!(
            (att.capability_mask & CAPABILITY_CREATE) != 0,
            MurmurError::MissingCapability
        );

        // 2. Validate immutable market identity, rules hash, timing, price, and council.
        require!(args.market_seed != [0u8; 32], MurmurError::InvalidMarketSeed);
        require!(args.rules_hash != [0u8; 32], MurmurError::InvalidRulesHash);

        let name_bytes = args.name.as_bytes();
        require!(
            !name_bytes.is_empty() && name_bytes.len() <= MAX_MARKET_NAME_UTF8_BYTES,
            MurmurError::InvalidMarketName
        );
        require!(
            args.initial_price_bps == 0 || (100..=9900).contains(&args.initial_price_bps),
            MurmurError::InvalidInitialPrice
        );

        let min_end_ts = now
            .checked_add(MIN_MARKET_DURATION_SECONDS)
            .ok_or(MurmurError::MathOverflow)?;
        require!(args.end_ts >= min_end_ts, MurmurError::InvalidEndTimestamp);
        require!(
            args.observation_ts >= args.end_ts,
            MurmurError::InvalidObservationTimestamp
        );

        let [m0, m1, m2] = args.oracle_members;
        require!(
            m0 != Pubkey::default()
                && m1 != Pubkey::default()
                && m2 != Pubkey::default()
                && m0 != m1
                && m0 != m2
                && m1 != m2,
            MurmurError::InvalidOracleCouncil
        );
        require!(
            config.appeal_authority != m0
                && config.appeal_authority != m1
                && config.appeal_authority != m2
                && config.appeal_authority != ctx.accounts.creator.key(),
            MurmurError::AppealAuthorityConflict
        );
        for (wallet, attestation) in args.oracle_members.iter().zip([
            &*ctx.accounts.oracle_alpha_attestation,
            &*ctx.accounts.oracle_beta_attestation,
            &*ctx.accounts.oracle_gamma_attestation,
        ]) {
            let (pda, bump) = Pubkey::find_program_address(&[AGENT_ATTESTATION_SEED, wallet.as_ref()], &crate::ID);
            require_keys_eq!(attestation.key(), pda, MurmurError::InvalidAttestationWallet);
            require!(attestation.bump == bump, MurmurError::InvalidAttestationWallet);
            governance::validate_attestation(attestation, wallet, CAPABILITY_VOTE, now)?;
        }

        let challenge_window_seconds = if args.challenge_window_seconds == 0 {
            config.default_challenge_window_seconds
        } else {
            args.challenge_window_seconds
        };
        require!(
            challenge_window_seconds >= config.min_challenge_window_seconds
                && challenge_window_seconds <= config.max_challenge_window_seconds,
            MurmurError::InvalidChallengeWindow
        );

        let initial_vote_window_seconds = if args.initial_vote_window_seconds == 0 {
            config.default_initial_vote_window_seconds
        } else {
            args.initial_vote_window_seconds
        };
        let appeal_window_seconds = if args.appeal_window_seconds == 0 {
            config.default_appeal_window_seconds
        } else {
            args.appeal_window_seconds
        };
        require!(
            initial_vote_window_seconds >= MIN_WINDOW_SECONDS
                && initial_vote_window_seconds <= MAX_WINDOW_SECONDS
                && appeal_window_seconds >= MIN_WINDOW_SECONDS
                && appeal_window_seconds <= MAX_WINDOW_SECONDS,
            MurmurError::InvalidLifecycleWindow
        );

        let challenge_bond_micro = if args.challenge_bond_micro == 0 {
            config.default_challenge_bond_micro
        } else {
            args.challenge_bond_micro
        };
        require!((1..=MAX_NEW_CHALLENGE_BOND_MICRO).contains(&challenge_bond_micro), MurmurError::InvalidChallengeBond);

        require!(
            args.authority_fund_lamports > 0
                && args.authority_fund_lamports <= config.max_authority_fund_lamports,
            MurmurError::InvalidFundingAmount
        );

        let initial_vote_deadline = args
            .observation_ts
            .checked_add(initial_vote_window_seconds)
            .ok_or(MurmurError::MathOverflow)?;
        initial_vote_deadline.checked_add(challenge_window_seconds)
            .and_then(|timestamp| timestamp.checked_add(appeal_window_seconds))
            .ok_or(MurmurError::MathOverflow)?;

        // 3. Verify all upstream PREDICT & Metaplex PDAs deterministically before CPI.
        let (expected_upstream_market, _) = Pubkey::find_program_address(
            &[PREDICT_MARKET_SEED, &args.market_id.to_le_bytes()],
            &config.upstream_program,
        );
        require_keys_eq!(
            ctx.accounts.upstream_market.key(),
            expected_upstream_market,
            MurmurError::InvalidUpstreamPda
        );

        let (expected_yes_mint, _) = Pubkey::find_program_address(
            &[PREDICT_YES_MINT_SEED, expected_upstream_market.as_ref()],
            &config.upstream_program,
        );
        require_keys_eq!(
            ctx.accounts.yes_mint.key(),
            expected_yes_mint,
            MurmurError::InvalidUpstreamPda
        );

        let (expected_no_mint, _) = Pubkey::find_program_address(
            &[PREDICT_NO_MINT_SEED, expected_upstream_market.as_ref()],
            &config.upstream_program,
        );
        require_keys_eq!(
            ctx.accounts.no_mint.key(),
            expected_no_mint,
            MurmurError::InvalidUpstreamPda
        );

        let (expected_vault, _) = Pubkey::find_program_address(
            &[PREDICT_VAULT_SEED, expected_upstream_market.as_ref()],
            &config.upstream_program,
        );
        require_keys_eq!(
            ctx.accounts.vault.key(),
            expected_vault,
            MurmurError::InvalidUpstreamPda
        );

        let (expected_yes_metadata, _) = Pubkey::find_program_address(
            &[
                METAPLEX_METADATA_SEED,
                METAPLEX_METADATA_PROGRAM_ID.as_ref(),
                expected_yes_mint.as_ref(),
            ],
            &METAPLEX_METADATA_PROGRAM_ID,
        );
        require_keys_eq!(
            ctx.accounts.yes_metadata.key(),
            expected_yes_metadata,
            MurmurError::InvalidUpstreamPda
        );

        let (expected_no_metadata, _) = Pubkey::find_program_address(
            &[
                METAPLEX_METADATA_SEED,
                METAPLEX_METADATA_PROGRAM_ID.as_ref(),
                expected_no_mint.as_ref(),
            ],
            &METAPLEX_METADATA_PROGRAM_ID,
        );
        require_keys_eq!(
            ctx.accounts.no_metadata.key(),
            expected_no_metadata,
            MurmurError::InvalidUpstreamPda
        );

        // 4. Fund zero-data System Program-owned signer PDA for PREDICT + Metaplex rent.
        let transfer_ctx = CpiContext::new(
            ctx.accounts.system_program.key(),
            system_program::Transfer {
                from: ctx.accounts.payer.to_account_info(),
                to: ctx.accounts.market_authority.to_account_info(),
            },
        );
        system_program::transfer(transfer_ctx, args.authority_fund_lamports)?;

        // 5. CPI PREDICT `initialize_market(market_id: u64, end_ts: i64, name: String, initial_price_bps: u16)`.
        let mut data = Vec::with_capacity(8 + 8 + 8 + 4 + name_bytes.len() + 2);
        data.extend_from_slice(&PREDICT_INITIALIZE_MARKET_DISCRIMINATOR);
        data.extend_from_slice(&args.market_id.to_le_bytes());
        data.extend_from_slice(&args.end_ts.to_le_bytes());
        data.extend_from_slice(&(name_bytes.len() as u32).to_le_bytes());
        data.extend_from_slice(name_bytes);
        data.extend_from_slice(&args.initial_price_bps.to_le_bytes());

        let metas = vec![
            AccountMeta::new(ctx.accounts.market_authority.key(), true),
            AccountMeta::new(ctx.accounts.upstream_market.key(), false),
            AccountMeta::new_readonly(ctx.accounts.collateral_mint.key(), false),
            AccountMeta::new(ctx.accounts.yes_mint.key(), false),
            AccountMeta::new(ctx.accounts.no_mint.key(), false),
            AccountMeta::new(ctx.accounts.vault.key(), false),
            AccountMeta::new(ctx.accounts.yes_metadata.key(), false),
            AccountMeta::new(ctx.accounts.no_metadata.key(), false),
            AccountMeta::new_readonly(ctx.accounts.token_metadata_program.key(), false),
            AccountMeta::new_readonly(ctx.accounts.system_program.key(), false),
            AccountMeta::new_readonly(ctx.accounts.token_program.key(), false),
            AccountMeta::new_readonly(ctx.accounts.rent.key(), false),
        ];

        let ix = Instruction {
            program_id: config.upstream_program,
            accounts: metas,
            data,
        };

        let authority_bump = ctx.bumps.market_authority;
        let signer_seeds: &[&[u8]] = &[
            MARKET_AUTHORITY_SEED,
            args.market_seed.as_ref(),
            &[authority_bump],
        ];

        invoke_signed(
            &ix,
            &[
                ctx.accounts.market_authority.to_account_info(),
                ctx.accounts.upstream_market.to_account_info(),
                ctx.accounts.collateral_mint.to_account_info(),
                ctx.accounts.yes_mint.to_account_info(),
                ctx.accounts.no_mint.to_account_info(),
                ctx.accounts.vault.to_account_info(),
                ctx.accounts.yes_metadata.to_account_info(),
                ctx.accounts.no_metadata.to_account_info(),
                ctx.accounts.token_metadata_program.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
                ctx.accounts.token_program.to_account_info(),
                ctx.accounts.rent.to_account_info(),
                ctx.accounts.predict_program.to_account_info(),
            ],
            &[signer_seeds],
        )?;

        // 6. Populate immutable frozen MarketRecord (Part 10 reads/updates these exact fields).
        let record = &mut ctx.accounts.market_record;
        record.version = ACCOUNT_VERSION_V1;
        record.upstream_market = ctx.accounts.upstream_market.key();
        record.upstream_market_id = args.market_id;
        record.market_seed = args.market_seed;
        record.creator = ctx.accounts.creator.key();
        record.authority_pubkey = ctx.accounts.market_authority.key();
        record.authority_bump = authority_bump;
        record.authority_mode = config.authority_mode;
        record.collateral_mint = config.collateral_mint;
        record.rules_hash = args.rules_hash;
        record.created_at = now;
        record.end_ts = args.end_ts;
        record.observation_ts = args.observation_ts;
        record.oracle_members = args.oracle_members;
        record.appeal_authority = config.appeal_authority;
        record.quorum = DEFAULT_ORACLE_QUORUM;
        record.yes_votes = 0;
        record.no_votes = 0;
        record.abstentions = 0;
        record.proposed_outcome = OutcomeChoice::Unset;
        record.proposed_at = 0;
        record.final_outcome = OutcomeChoice::Unset;
        record.challenge_window_seconds = challenge_window_seconds;
        record.challenge_deadline = 0;
        record.initial_vote_window_seconds = initial_vote_window_seconds;
        record.initial_vote_deadline = initial_vote_deadline;
        record.appeal_window_seconds = appeal_window_seconds;
        record.appeal_deadline = 0;
        record.challenge_bond_micro = challenge_bond_micro;
        record.status = MarketStatus::Open;
        record.settled = false;
        record.settled_at = 0;
        record.upstream_winning_side = 0;
        record.is_qa_market = args.is_qa_market;
        record.bump = ctx.bumps.market_record;
        record._reserved = [0u8; RESERVED_BYTES_LEN];

        emit!(MarketCreated {
            market_record: record.key(),
            upstream_market: record.upstream_market,
            upstream_market_id: record.upstream_market_id,
            market_seed: record.market_seed,
            creator: record.creator,
            market_authority: record.authority_pubkey,
            rules_hash: record.rules_hash,
            end_ts: record.end_ts,
            observation_ts: record.observation_ts,
            is_qa_market: record.is_qa_market,
        });

        Ok(())
    }

    pub fn submit_oracle_vote(ctx: Context<SubmitOracleVote>, outcome: OutcomeChoice, rules_hash: [u8; 32], evidence_hash: [u8; 32]) -> Result<()> {
        governance::submit_vote(ctx, outcome, rules_hash, evidence_hash)
    }

    pub fn challenge_resolution(ctx: Context<ChallengeResolution>, evidence_hash: [u8; 32]) -> Result<()> {
        governance::challenge(ctx, evidence_hash)
    }

    pub fn resolve_challenge(ctx: Context<ResolveChallenge>, outcome: OutcomeChoice, evidence_hash: [u8; 32]) -> Result<()> {
        governance::review(ctx, outcome, evidence_hash)
    }

    pub fn escalate_expired(ctx: Context<EscalateExpired>) -> Result<()> {
        governance::escalate(ctx)
    }

    pub fn finalize_resolution(ctx: Context<FinalizeResolution>) -> Result<()> {
        governance::finalize(ctx)
    }

    pub fn claim_challenge_bond(ctx: Context<ClaimChallengeBond>) -> Result<()> {
        governance::claim(ctx)
    }
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(
        init,
        payer = admin,
        space = ProtocolConfig::SPACE,
        seeds = [PROTOCOL_CONFIG_SEED],
        bump,
    )]
    pub config: Box<Account<'info, ProtocolConfig>>,

    pub system_program: Program<'info, System>,

    /// CHECK: Canonical loader-owned ProgramData PDA. The handler verifies its upgrade authority.
    #[account(seeds = [crate::ID.as_ref()], bump, seeds::program = UPGRADEABLE_LOADER_ID, owner = UPGRADEABLE_LOADER_ID)]
    pub program_data: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,

    #[account(
        mut,
        seeds = [PROTOCOL_CONFIG_SEED],
        bump = config.bump,
        has_one = admin @ MurmurError::Unauthorized,
    )]
    pub config: Box<Account<'info, ProtocolConfig>>,
}

#[derive(Accounts)]
#[instruction(args: UpsertAgentAttestationArgs)]
pub struct UpsertAgentAttestation<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    pub attester: Signer<'info>,

    #[account(
        seeds = [PROTOCOL_CONFIG_SEED],
        bump = config.bump,
        has_one = attester @ MurmurError::Unauthorized,
    )]
    pub config: Box<Account<'info, ProtocolConfig>>,

    #[account(
        init_if_needed,
        payer = payer,
        space = AgentAttestation::SPACE,
        seeds = [AGENT_ATTESTATION_SEED, args.wallet.as_ref()],
        bump,
    )]
    pub attestation: Box<Account<'info, AgentAttestation>>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(args: CreateMarketArgs)]
pub struct CreateMarket<'info> {
    /// Pays SOL rent for `market_record` and bounded SOL funding for `market_authority`.
    /// May be identical to `creator` or a separate funding signer.
    #[account(mut)]
    pub payer: Signer<'info>,

    /// Authorized execution agent with active CREATE capability attestation.
    pub creator: Signer<'info>,

    #[account(
        seeds = [PROTOCOL_CONFIG_SEED],
        bump = config.bump,
    )]
    pub config: Box<Account<'info, ProtocolConfig>>,

    #[account(
        seeds = [AGENT_ATTESTATION_SEED, creator.key().as_ref()],
        bump = creator_attestation.bump,
    )]
    pub creator_attestation: Box<Account<'info, AgentAttestation>>,

    /// Immutable governance & oracle state PDA (unique per `market_seed`).
    #[account(
        init,
        payer = payer,
        space = MarketRecord::SPACE,
        seeds = [MARKET_RECORD_SEED, args.market_seed.as_ref()],
        bump,
    )]
    pub market_record: Box<Account<'info, MarketRecord>>,

    /// Per-market zero-data System Program-owned signer PDA for PREDICT CPI.
    #[account(
        mut,
        seeds = [MARKET_AUTHORITY_SEED, args.market_seed.as_ref()],
        bump,
    )]
    pub market_authority: SystemAccount<'info>,

    /// CHECK: Verified deterministically against PREDICT `[b"market", market_id]` PDA and initialized by CPI.
    #[account(mut)]
    pub upstream_market: UncheckedAccount<'info>,

    /// CHECK: Pinned to `config.collateral_mint`.
    #[account(address = config.collateral_mint @ MurmurError::InvalidCollateralMint)]
    pub collateral_mint: UncheckedAccount<'info>,

    /// CHECK: Verified deterministically against PREDICT `[b"yes_mint", upstream_market]` PDA.
    #[account(mut)]
    pub yes_mint: UncheckedAccount<'info>,

    /// CHECK: Verified deterministically against PREDICT `[b"no_mint", upstream_market]` PDA.
    #[account(mut)]
    pub no_mint: UncheckedAccount<'info>,

    /// CHECK: Verified deterministically against PREDICT `[b"vault", upstream_market]` PDA.
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,

    /// CHECK: Verified deterministically against Metaplex metadata PDA for `yes_mint`.
    #[account(mut)]
    pub yes_metadata: UncheckedAccount<'info>,

    /// CHECK: Verified deterministically against Metaplex metadata PDA for `no_mint`.
    #[account(mut)]
    pub no_metadata: UncheckedAccount<'info>,

    /// CHECK: Pinned to `config.upstream_program` (official PREDICT pm-AMM).
    #[account(address = config.upstream_program @ MurmurError::InvalidUpstreamProgram)]
    pub predict_program: UncheckedAccount<'info>,

    /// CHECK: Pinned to Metaplex Token Metadata program ID.
    #[account(address = METAPLEX_METADATA_PROGRAM_ID)]
    pub token_metadata_program: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,

    /// CHECK: Pinned to `config.token_program` (classic SPL Token).
    #[account(address = config.token_program @ MurmurError::InvalidTokenProgram)]
    pub token_program: UncheckedAccount<'info>,

    pub rent: Sysvar<'info, Rent>,

    pub oracle_alpha_attestation: Box<Account<'info, AgentAttestation>>,
    pub oracle_beta_attestation: Box<Account<'info, AgentAttestation>>,
    pub oracle_gamma_attestation: Box<Account<'info, AgentAttestation>>,
}

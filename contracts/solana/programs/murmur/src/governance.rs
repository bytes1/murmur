use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
};
use anchor_lang::system_program;

use crate::{constants::*, errors::MurmurError, escrow, events::*, state::*};

const NO_QUORUM: u8 = 1;
const NO_QUORUM_EVIDENCE: core::ops::Range<usize> = 1..33;
const NO_QUORUM_REVIEW_AT: core::ops::Range<usize> = 33..41;

fn deadline(start: i64, window: i64) -> Result<i64> {
    start
        .checked_add(window)
        .ok_or_else(|| error!(MurmurError::MathOverflow))
}

fn binary(outcome: OutcomeChoice) -> bool {
    matches!(outcome, OutcomeChoice::Yes | OutcomeChoice::No)
}

fn validate_evidence(evidence: &[u8; 32]) -> Result<()> {
    require!(*evidence != [0; 32], MurmurError::InvalidEvidenceHash);
    Ok(())
}

pub fn validate_attestation(
    att: &AgentAttestation,
    wallet: &Pubkey,
    capability: u32,
    now: i64,
) -> Result<()> {
    require!(
        att.version == ACCOUNT_VERSION_V1 && att.revision > 0,
        MurmurError::InvalidAttestationCommitment
    );
    require_keys_eq!(att.wallet, *wallet, MurmurError::InvalidAttestationWallet);
    require!(att.active, MurmurError::AttestationInactive);
    require!(now < att.expires_at, MurmurError::AttestationExpired);
    require!(
        att.capability_mask & capability != 0,
        MurmurError::MissingCapability
    );
    require!(
        att.identity_hash != [0; 32] && att.registry_commitment != [0; 32],
        MurmurError::InvalidAttestationCommitment
    );
    Ok(())
}

fn validate_market(m: &MarketRecord) -> Result<()> {
    let [a, b, c] = m.oracle_members;
    let window = MIN_WINDOW_SECONDS..=MAX_WINDOW_SECONDS;
    require!(
        m.version == ACCOUNT_VERSION_V1
            && m.quorum == DEFAULT_ORACLE_QUORUM
            && m.authority_mode == AuthorityMode::Pda
            && m.collateral_mint == DEVNET_MUSDC_MINT
            && m.rules_hash != [0; 32]
            && m.market_seed != [0; 32]
            && m.end_ts > m.created_at
            && m.observation_ts >= m.end_ts
            && m.initial_vote_deadline
                == deadline(m.observation_ts, m.initial_vote_window_seconds)?
            && window.contains(&m.initial_vote_window_seconds)
            && window.contains(&m.challenge_window_seconds)
            && window.contains(&m.appeal_window_seconds)
            && m.challenge_bond_micro > 0
            && a != Pubkey::default()
            && b != Pubkey::default()
            && c != Pubkey::default()
            && a != b
            && a != c
            && b != c
            && !m.oracle_members.contains(&m.appeal_authority)
            && m.appeal_authority != Pubkey::default(),
        MurmurError::InvalidMarketPolicy
    );
    Ok(())
}

fn has_proposal(m: &MarketRecord) -> bool {
    let votes = match m.proposed_outcome {
        OutcomeChoice::Yes => m.yes_votes,
        OutcomeChoice::No => m.no_votes,
        _ => return false,
    };
    votes >= m.quorum
        && m.proposed_at >= m.observation_ts
        && m.proposed_at < m.initial_vote_deadline
        && m.proposed_at.checked_add(m.challenge_window_seconds) == Some(m.challenge_deadline)
}

fn record_vote(m: &mut MarketRecord, outcome: OutcomeChoice, now: i64) -> Result<bool> {
    require!(
        m.status == MarketStatus::Open && m.proposed_outcome == OutcomeChoice::Unset,
        MurmurError::InvalidOracleState
    );
    require!(
        now >= m.observation_ts && now >= m.end_ts && now < m.initial_vote_deadline,
        MurmurError::OracleDeadline
    );
    let tally = match outcome {
        OutcomeChoice::Yes => &mut m.yes_votes,
        OutcomeChoice::No => &mut m.no_votes,
        OutcomeChoice::Unknown => &mut m.abstentions,
        OutcomeChoice::Unset => return err!(MurmurError::InvalidOracleOutcome),
    };
    *tally = tally.checked_add(1).ok_or(MurmurError::MathOverflow)?;
    if *tally == m.quorum && binary(outcome) {
        m.proposed_outcome = outcome;
        m.proposed_at = now;
        m.challenge_deadline = deadline(now, m.challenge_window_seconds)?;
        m.status = MarketStatus::Proposed;
        return Ok(true);
    }
    Ok(false)
}

pub fn submit_vote(
    ctx: Context<SubmitOracleVote>,
    outcome: OutcomeChoice,
    rules_hash: [u8; 32],
    evidence_hash: [u8; 32],
) -> Result<()> {
    let m = &mut ctx.accounts.market_record;
    let now = Clock::get()?.unix_timestamp;
    let voter = ctx.accounts.voter.key();
    validate_market(m)?;
    validate_evidence(&evidence_hash)?;
    require!(m.rules_hash == rules_hash, MurmurError::InvalidRulesHash);
    require!(
        m.oracle_members.contains(&voter),
        MurmurError::OracleNotAssigned
    );
    validate_attestation(
        &ctx.accounts.voter_attestation,
        &voter,
        CAPABILITY_VOTE,
        now,
    )?;
    let proposed = record_vote(m, outcome, now)?;
    **ctx.accounts.oracle_vote = OracleVote {
        version: ACCOUNT_VERSION_V1,
        market: m.key(),
        voter,
        outcome,
        evidence_hash,
        rules_hash,
        submitted_at: now,
        bump: ctx.bumps.oracle_vote,
    };
    emit!(OracleVoteSubmitted {
        market_record: m.key(),
        voter,
        outcome,
        evidence_hash,
        rules_hash,
        submitted_at: now
    });
    if proposed {
        emit!(ResolutionProposed {
            market_record: m.key(),
            outcome,
            proposed_at: now,
            challenge_deadline: m.challenge_deadline
        });
    }
    Ok(())
}

pub fn challenge(ctx: Context<ChallengeResolution>, evidence_hash: [u8; 32]) -> Result<()> {
    let a = ctx.accounts;
    let m = &mut a.market_record;
    let now = Clock::get()?.unix_timestamp;
    validate_market(m)?;
    validate_evidence(&evidence_hash)?;
    require!(
        m.status == MarketStatus::Proposed && has_proposal(m),
        MurmurError::InvalidOracleState
    );
    require!(now < m.challenge_deadline, MurmurError::OracleDeadline);
    let appeal_deadline = deadline(now, m.appeal_window_seconds)?;
    let market_key = m.key();
    let vault_seeds: &[&[u8]] = &[
        BOND_VAULT_SEED,
        market_key.as_ref(),
        &[ctx.bumps.bond_vault],
    ];
    let mint = a.collateral_mint.to_account_info();
    let token = a.token_program.to_account_info();
    let source = a.challenger_collateral.to_account_info();
    let vault = a.bond_vault.to_account_info();
    let challenger = a.challenger.to_account_info();
    escrow::validate_mint(&mint)?;
    require_keys_eq!(
        a.challenger_collateral.key(),
        crate::derive_canonical_ata(challenger.key, mint.key, token.key),
        MurmurError::InvalidBondTokenAccount
    );
    escrow::validate_token_account(&source, challenger.key, false)?;
    escrow::initialize_vault(
        &vault,
        &mint,
        &a.bond_vault_authority.key(),
        &challenger,
        &a.system_program.to_account_info(),
        &token,
        vault_seeds,
    )?;
    escrow::transfer_checked(
        &source,
        &mint,
        &vault,
        &challenger,
        &token,
        m.challenge_bond_micro,
        &[],
    )?;

    **a.challenge_record = ChallengeRecord {
        version: ACCOUNT_VERSION_V1,
        market: market_key,
        challenger: *challenger.key,
        challenger_refund_ata: *source.key,
        bond_vault: *vault.key,
        evidence_hash,
        amount: m.challenge_bond_micro,
        submitted_at: now,
        appeal_deadline,
        review_outcome: ChallengeReviewOutcome::Pending,
        review_evidence_hash: [0; 32],
        reviewed_at: 0,
        bond_entitlement: BondEntitlement::Pending,
        bond_claimed: false,
        bond_claimed_at: 0,
        bump: ctx.bumps.challenge_record,
        bond_vault_bump: ctx.bumps.bond_vault,
    };
    m.appeal_deadline = appeal_deadline;
    m.status = MarketStatus::Disputed;
    emit!(ChallengeSubmitted {
        market_record: market_key,
        challenger: *challenger.key,
        amount: m.challenge_bond_micro,
        appeal_deadline,
        evidence_hash,
        submitted_at: now
    });
    Ok(())
}

fn read_challenge(
    info: &AccountInfo,
    market_key: &Pubkey,
    m: &MarketRecord,
) -> Result<Option<ChallengeRecord>> {
    if info.owner == &system_program::ID && info.data_is_empty() {
        require!(m.appeal_deadline == 0, MurmurError::InvalidChallengeRecord);
        return Ok(None);
    }
    require_keys_eq!(*info.owner, crate::ID, MurmurError::InvalidChallengeRecord);
    let data = info.try_borrow_data()?;
    require!(
        data.len() == ChallengeRecord::SPACE,
        MurmurError::InvalidChallengeRecord
    );
    let c = ChallengeRecord::try_deserialize(&mut &data[..])?;
    let (_, bump) =
        Pubkey::find_program_address(&[CHALLENGE_RECORD_SEED, market_key.as_ref()], &crate::ID);
    require!(c.bump == bump, MurmurError::InvalidChallengeRecord);
    validate_challenge(&c, market_key, m)?;
    Ok(Some(c))
}

fn validate_challenge(c: &ChallengeRecord, key: &Pubkey, m: &MarketRecord) -> Result<()> {
    let (vault, bump) = Pubkey::find_program_address(&[BOND_VAULT_SEED, key.as_ref()], &crate::ID);
    require!(
        has_proposal(m)
            && c.version == ACCOUNT_VERSION_V1
            && &c.market == key
            && c.amount == m.challenge_bond_micro
            && c.evidence_hash != [0; 32]
            && c.submitted_at >= m.proposed_at
            && c.submitted_at < m.challenge_deadline
            && c.appeal_deadline == m.appeal_deadline
            && c.appeal_deadline == deadline(c.submitted_at, m.appeal_window_seconds)?
            && c.bond_vault == vault
            && c.bond_vault_bump == bump
            && c.challenger_refund_ata
                == crate::derive_canonical_ata(
                    &c.challenger,
                    &DEVNET_MUSDC_MINT,
                    &SPL_TOKEN_PROGRAM_ID
                ),
        MurmurError::InvalidChallengeRecord
    );
    Ok(())
}

fn persist_challenge(info: &AccountInfo, challenge: &ChallengeRecord) -> Result<()> {
    challenge.try_serialize(&mut &mut info.try_borrow_mut_data()?[..])
}

fn mark_appeal_timeout(m: &mut MarketRecord, c: &mut ChallengeRecord, now: i64) -> Result<()> {
    require!(
        m.status == MarketStatus::Disputed && c.review_outcome == ChallengeReviewOutcome::Pending,
        MurmurError::InvalidOracleState
    );
    require!(now >= c.appeal_deadline, MurmurError::OracleDeadline);
    c.review_outcome = ChallengeReviewOutcome::TimedOut;
    c.bond_entitlement = BondEntitlement::RefundChallenger;
    m.status = MarketStatus::Escalated;
    Ok(())
}

fn record_review(
    m: &mut MarketRecord,
    c: &mut ChallengeRecord,
    outcome: OutcomeChoice,
    evidence: [u8; 32],
    now: i64,
) -> Result<()> {
    require!(
        matches!(m.status, MarketStatus::Disputed | MarketStatus::Escalated)
            && c.reviewed_at == 0
            && matches!(
                c.review_outcome,
                ChallengeReviewOutcome::Pending | ChallengeReviewOutcome::TimedOut
            ),
        MurmurError::InvalidOracleState
    );
    require!(
        binary(outcome) && has_proposal(m),
        MurmurError::InvalidOracleOutcome
    );
    let uphold = outcome == m.proposed_outcome;
    c.review_outcome = if uphold {
        ChallengeReviewOutcome::UpheldProposal
    } else if outcome == OutcomeChoice::Yes {
        ChallengeReviewOutcome::OverturnedToYes
    } else {
        ChallengeReviewOutcome::OverturnedToNo
    };
    c.bond_entitlement = if uphold && now < c.appeal_deadline {
        BondEntitlement::ForfeitTreasury
    } else {
        BondEntitlement::RefundChallenger
    };
    c.review_evidence_hash = evidence;
    c.reviewed_at = now;
    m.final_outcome = outcome;
    m.status = MarketStatus::Reviewed;
    Ok(())
}

pub fn review(
    ctx: Context<ResolveChallenge>,
    outcome: OutcomeChoice,
    evidence_hash: [u8; 32],
) -> Result<()> {
    let a = ctx.accounts;
    let m = &mut a.market_record;
    let now = Clock::get()?.unix_timestamp;
    let reviewer = a.reviewer.key();
    let key = m.key();
    validate_market(m)?;
    validate_evidence(&evidence_hash)?;
    require!(binary(outcome), MurmurError::InvalidOracleOutcome);
    require_keys_eq!(reviewer, m.appeal_authority, MurmurError::Unauthorized);
    require!(
        !m.oracle_members.contains(&reviewer),
        MurmurError::AppealAuthorityConflict
    );
    let att = a.reviewer_attestation.to_account_info();
    if att.owner == &crate::ID {
        let data = att.try_borrow_data()?;
        require!(
            data.len() == AgentAttestation::SPACE,
            MurmurError::InvalidAttestationCommitment
        );
        let raw = AgentAttestation::try_deserialize(&mut &data[..])?;
        require!(
            raw.bump == ctx.bumps.reviewer_attestation,
            MurmurError::InvalidAttestationWallet
        );
        validate_attestation(&raw, &reviewer, CAPABILITY_REVIEW, now)?;
    } else {
        require!(
            *att.owner == system_program::ID && att.data_is_empty(),
            MurmurError::InvalidAttestationCommitment
        );
    }

    let info = a.challenge_record.to_account_info();
    let entitlement = if let Some(mut c) = read_challenge(&info, &key, m)? {
        if m.status == MarketStatus::Disputed && now >= c.appeal_deadline {
            mark_appeal_timeout(m, &mut c, now)?;
            emit!(ResolutionEscalated {
                market_record: key,
                appeal_timed_out: true,
                escalated_at: now
            });
        }
        record_review(m, &mut c, outcome, evidence_hash, now)?;
        persist_challenge(&info, &c)?;
        c.bond_entitlement
    } else {
        require!(
            m.status == MarketStatus::Escalated
                && m._reserved[0] == NO_QUORUM
                && m.proposed_outcome == OutcomeChoice::Unset
                && now >= m.initial_vote_deadline,
            MurmurError::InvalidOracleState
        );
        m._reserved[NO_QUORUM_EVIDENCE].copy_from_slice(&evidence_hash);
        m._reserved[NO_QUORUM_REVIEW_AT].copy_from_slice(&now.to_le_bytes());
        m.final_outcome = outcome;
        m.status = MarketStatus::Reviewed;
        BondEntitlement::Pending
    };
    emit!(ResolutionReviewed {
        market_record: key,
        reviewer,
        outcome,
        evidence_hash,
        reviewed_at: now,
        bond_entitlement: entitlement
    });
    Ok(())
}

pub fn escalate(ctx: Context<EscalateExpired>) -> Result<()> {
    let m = &mut ctx.accounts.market_record;
    let now = Clock::get()?.unix_timestamp;
    let key = m.key();
    validate_market(m)?;
    let info = ctx.accounts.challenge_record.to_account_info();
    let timed_out = if let Some(mut c) = read_challenge(&info, &key, m)? {
        mark_appeal_timeout(m, &mut c, now)?;
        persist_challenge(&info, &c)?;
        true
    } else {
        require!(
            m.status == MarketStatus::Open
                && m.yes_votes < m.quorum
                && m.no_votes < m.quorum
                && m.proposed_outcome == OutcomeChoice::Unset
                && m._reserved == [0; RESERVED_BYTES_LEN],
            MurmurError::InvalidOracleState
        );
        require!(now >= m.initial_vote_deadline, MurmurError::OracleDeadline);
        m.status = MarketStatus::Escalated;
        m._reserved[0] = NO_QUORUM;
        false
    };
    emit!(ResolutionEscalated {
        market_record: key,
        appeal_timed_out: timed_out,
        escalated_at: now
    });
    Ok(())
}

fn payable_bond(c: &ChallengeRecord, now: i64) -> Result<BondEntitlement> {
    require!(!c.bond_claimed, MurmurError::BondAlreadyClaimed);
    let entitlement = match c.review_outcome {
        ChallengeReviewOutcome::Pending if now >= c.appeal_deadline && c.reviewed_at == 0 => {
            BondEntitlement::RefundChallenger
        }
        ChallengeReviewOutcome::TimedOut
            if now >= c.appeal_deadline
                && c.bond_entitlement == BondEntitlement::RefundChallenger =>
        {
            BondEntitlement::RefundChallenger
        }
        ChallengeReviewOutcome::UpheldProposal
        | ChallengeReviewOutcome::OverturnedToYes
        | ChallengeReviewOutcome::OverturnedToNo
            if c.reviewed_at >= c.submitted_at
                && c.reviewed_at <= now
                && c.review_evidence_hash != [0; 32] =>
        {
            let expected = if c.review_outcome == ChallengeReviewOutcome::UpheldProposal
                && c.reviewed_at < c.appeal_deadline
            {
                BondEntitlement::ForfeitTreasury
            } else {
                BondEntitlement::RefundChallenger
            };
            require!(c.bond_entitlement == expected, MurmurError::BondUnavailable);
            expected
        }
        _ => return err!(MurmurError::BondUnavailable),
    };
    Ok(entitlement)
}

pub fn claim(ctx: Context<ClaimChallengeBond>) -> Result<()> {
    let a = ctx.accounts;
    let m = &mut a.market_record;
    let c = &mut a.challenge_record;
    let key = m.key();
    let now = Clock::get()?.unix_timestamp;
    validate_market(m)?;
    validate_challenge(c, &key, m)?;
    require!(
        matches!(
            m.status,
            MarketStatus::Disputed
                | MarketStatus::Escalated
                | MarketStatus::Reviewed
                | MarketStatus::Finalized
                | MarketStatus::Settled
        ),
        MurmurError::InvalidOracleState
    );
    let entitlement = payable_bond(c, now)?;
    let (beneficiary, target) = if entitlement == BondEntitlement::ForfeitTreasury {
        (a.config.treasury_wallet, a.config.treasury_collateral_ata)
    } else {
        (c.challenger, c.challenger_refund_ata)
    };
    require_keys_eq!(
        a.beneficiary.key(),
        beneficiary,
        MurmurError::InvalidBondBeneficiary
    );
    require_keys_eq!(
        a.beneficiary_collateral.key(),
        target,
        MurmurError::InvalidBondBeneficiary
    );

    let mint = a.collateral_mint.to_account_info();
    let vault = a.bond_vault.to_account_info();
    let token = a.token_program.to_account_info();
    let authority = a.bond_vault_authority.to_account_info();
    escrow::validate_mint(&mint)?;
    escrow::validate_token_account(&vault, authority.key, true)?;
    let destination = a.beneficiary_collateral.to_account_info();
    escrow::ensure_beneficiary_ata(
        &destination,
        &a.beneficiary.to_account_info(),
        &mint,
        &a.payer.to_account_info(),
        &a.system_program.to_account_info(),
        &token,
        &a.associated_token_program.to_account_info(),
    )?;
    let signer: &[&[u8]] = &[
        BOND_VAULT_AUTHORITY_SEED,
        key.as_ref(),
        &[ctx.bumps.bond_vault_authority],
    ];
    escrow::transfer_checked(
        &vault,
        &mint,
        &destination,
        &authority,
        &token,
        c.amount,
        &[signer],
    )?;

    if m.status == MarketStatus::Disputed {
        mark_appeal_timeout(m, c, now)?;
        emit!(ResolutionEscalated {
            market_record: key,
            appeal_timed_out: true,
            escalated_at: now
        });
    }
    c.bond_claimed = true;
    c.bond_claimed_at = now;
    emit!(ChallengeBondClaimed {
        market_record: key,
        beneficiary,
        amount: c.amount,
        entitlement,
        claimed_at: now
    });
    Ok(())
}

fn final_outcome(m: &MarketRecord, c: Option<&ChallengeRecord>, now: i64) -> Result<OutcomeChoice> {
    match m.status {
        MarketStatus::Proposed => {
            require!(
                c.is_none() && has_proposal(m),
                MurmurError::InvalidOracleState
            );
            require!(now >= m.challenge_deadline, MurmurError::OracleDeadline);
            Ok(m.proposed_outcome)
        }
        MarketStatus::Reviewed => {
            require!(binary(m.final_outcome), MurmurError::InvalidOracleOutcome);
            if let Some(c) = c {
                let outcome = match c.review_outcome {
                    ChallengeReviewOutcome::UpheldProposal => m.proposed_outcome,
                    ChallengeReviewOutcome::OverturnedToYes => OutcomeChoice::Yes,
                    ChallengeReviewOutcome::OverturnedToNo => OutcomeChoice::No,
                    _ => return err!(MurmurError::InvalidOracleState),
                };
                require!(
                    outcome == m.final_outcome
                        && c.review_evidence_hash != [0; 32]
                        && c.reviewed_at >= c.submitted_at
                        && c.reviewed_at <= now,
                    MurmurError::InvalidOracleState
                );
            } else {
                let reviewed =
                    i64::from_le_bytes(m._reserved[NO_QUORUM_REVIEW_AT].try_into().unwrap());
                require!(
                    m._reserved[0] == NO_QUORUM
                        && m._reserved[NO_QUORUM_EVIDENCE] != [0; 32]
                        && reviewed >= m.initial_vote_deadline
                        && reviewed <= now,
                    MurmurError::InvalidOracleState
                );
            }
            Ok(m.final_outcome)
        }
        _ => err!(MurmurError::InvalidOracleState),
    }
}

fn predict_status(info: &AccountInfo, m: &MarketRecord) -> Result<(u8, u8)> {
    require_keys_eq!(
        *info.owner,
        PREDICT_PROGRAM_ID,
        MurmurError::InvalidUpstreamProgram
    );
    let (market, _) = Pubkey::find_program_address(
        &[PREDICT_MARKET_SEED, &m.upstream_market_id.to_le_bytes()],
        &PREDICT_PROGRAM_ID,
    );
    require_keys_eq!(*info.key, market, MurmurError::InvalidUpstreamPda);
    let data = info.try_borrow_data()?;
    // Pinned PREDICT Market layout from @pm-amm/sdk 0.2.0, including its Anchor discriminator.
    require!(
        data.len() >= 429
            && data[..8] == [219, 190, 213, 55, 0, 227, 198, 154]
            && data[8..40] == m.authority_pubkey.to_bytes()
            && data[40..48] == m.upstream_market_id.to_le_bytes()
            && data[48..80] == m.collateral_mint.to_bytes()
            && data[184..192] == m.end_ts.to_le_bytes(),
        MurmurError::UpstreamMarketMismatch
    );
    Ok((data[312], data[313]))
}

pub fn finalize(ctx: Context<FinalizeResolution>) -> Result<()> {
    let a = ctx.accounts;
    let m = &mut a.market_record;
    let now = Clock::get()?.unix_timestamp;
    let key = m.key();
    validate_market(m)?;
    let challenge = read_challenge(&a.challenge_record.to_account_info(), &key, m)?;
    let outcome = final_outcome(m, challenge.as_ref(), now)?;
    let upstream = a.upstream_market.to_account_info();
    require!(
        a.market_authority.data_is_empty() && !m.settled && predict_status(&upstream, m)? == (0, 0),
        MurmurError::UpstreamMarketMismatch
    );
    let mut data = PREDICT_RESOLVE_MARKET_DISCRIMINATOR.to_vec();
    data.push(if outcome == OutcomeChoice::Yes { 0 } else { 1 });
    let signer: &[&[u8]] = &[
        MARKET_AUTHORITY_SEED,
        m.market_seed.as_ref(),
        &[m.authority_bump],
    ];
    invoke_signed(
        &Instruction {
            program_id: PREDICT_PROGRAM_ID,
            accounts: vec![
                AccountMeta::new_readonly(a.market_authority.key(), true),
                AccountMeta::new(upstream.key(), false),
            ],
            data,
        },
        &[
            a.market_authority.to_account_info(),
            upstream.clone(),
            a.predict_program.to_account_info(),
        ],
        &[signer],
    )?;
    let expected = outcome as u8;
    require!(
        predict_status(&upstream, m)? == (1, expected),
        MurmurError::UpstreamMarketMismatch
    );

    m.final_outcome = outcome;
    m.status = MarketStatus::Settled;
    m.settled = true;
    m.settled_at = now;
    m.upstream_winning_side = expected;
    emit!(MarketSettled {
        market_record: key,
        upstream_market: upstream.key(),
        outcome,
        settled_at: now
    });
    Ok(())
}

#[derive(Accounts)]
pub struct SubmitOracleVote<'info> {
    #[account(mut)]
    pub voter: Signer<'info>,
    #[account(mut, seeds = [MARKET_RECORD_SEED, market_record.market_seed.as_ref()], bump = market_record.bump)]
    pub market_record: Box<Account<'info, MarketRecord>>,
    #[account(seeds = [AGENT_ATTESTATION_SEED, voter.key().as_ref()], bump = voter_attestation.bump)]
    pub voter_attestation: Box<Account<'info, AgentAttestation>>,
    #[account(init, payer = voter, space = OracleVote::SPACE, seeds = [ORACLE_VOTE_SEED, market_record.key().as_ref(), voter.key().as_ref()], bump)]
    pub oracle_vote: Box<Account<'info, OracleVote>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ChallengeResolution<'info> {
    #[account(mut)]
    pub challenger: Signer<'info>,
    #[account(mut, seeds = [MARKET_RECORD_SEED, market_record.market_seed.as_ref()], bump = market_record.bump)]
    pub market_record: Box<Account<'info, MarketRecord>>,
    #[account(init, payer = challenger, space = ChallengeRecord::SPACE, seeds = [CHALLENGE_RECORD_SEED, market_record.key().as_ref()], bump)]
    pub challenge_record: Box<Account<'info, ChallengeRecord>>,
    /// CHECK: Canonical SPL account, mint and authority checked before escrow CPI.
    #[account(mut)]
    pub challenger_collateral: UncheckedAccount<'info>,
    /// CHECK: Seed-validated canonical SPL vault, validated in escrow initializer.
    #[account(mut, seeds = [BOND_VAULT_SEED, market_record.key().as_ref()], bump)]
    pub bond_vault: UncheckedAccount<'info>,
    #[account(seeds = [BOND_VAULT_AUTHORITY_SEED, market_record.key().as_ref()], bump)]
    pub bond_vault_authority: SystemAccount<'info>,
    /// CHECK: Pinned SPL mint, validated including decimals.
    #[account(address = DEVNET_MUSDC_MINT)]
    pub collateral_mint: UncheckedAccount<'info>,
    /// CHECK: Pinned executable classic SPL Token program.
    #[account(address = SPL_TOKEN_PROGRAM_ID, executable)]
    pub token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ResolveChallenge<'info> {
    pub reviewer: Signer<'info>,
    #[account(mut, seeds = [MARKET_RECORD_SEED, market_record.market_seed.as_ref()], bump = market_record.bump)]
    pub market_record: Box<Account<'info, MarketRecord>>,
    /// CHECK: Canonical challenge PDA. May be empty for no-quorum escalation.
    #[account(mut, seeds = [CHALLENGE_RECORD_SEED, market_record.key().as_ref()], bump)]
    pub challenge_record: UncheckedAccount<'info>,
    /// CHECK: Canonical PDA, validated as an active REVIEW attestation when present.
    #[account(seeds = [AGENT_ATTESTATION_SEED, reviewer.key().as_ref()], bump)]
    pub reviewer_attestation: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct EscalateExpired<'info> {
    pub caller: Signer<'info>,
    #[account(mut, seeds = [MARKET_RECORD_SEED, market_record.market_seed.as_ref()], bump = market_record.bump)]
    pub market_record: Box<Account<'info, MarketRecord>>,
    /// CHECK: Canonical PDA, may be empty in the no-quorum path.
    #[account(mut, seeds = [CHALLENGE_RECORD_SEED, market_record.key().as_ref()], bump)]
    pub challenge_record: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct FinalizeResolution<'info> {
    pub caller: Signer<'info>,
    #[account(mut, seeds = [MARKET_RECORD_SEED, market_record.market_seed.as_ref()], bump = market_record.bump)]
    pub market_record: Box<Account<'info, MarketRecord>>,
    /// CHECK: Canonical PDA checked even when no challenge exists.
    #[account(seeds = [CHALLENGE_RECORD_SEED, market_record.key().as_ref()], bump)]
    pub challenge_record: UncheckedAccount<'info>,
    #[account(address = market_record.authority_pubkey, seeds = [MARKET_AUTHORITY_SEED, market_record.market_seed.as_ref()], bump = market_record.authority_bump)]
    pub market_authority: SystemAccount<'info>,
    /// CHECK: Pinned account, owner, discriminator, identity and outcome validated in handler.
    #[account(mut, address = market_record.upstream_market, owner = PREDICT_PROGRAM_ID)]
    pub upstream_market: UncheckedAccount<'info>,
    /// CHECK: Pinned executable PREDICT program.
    #[account(address = PREDICT_PROGRAM_ID, executable)]
    pub predict_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ClaimChallengeBond<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [MARKET_RECORD_SEED, market_record.market_seed.as_ref()], bump = market_record.bump)]
    pub market_record: Box<Account<'info, MarketRecord>>,
    #[account(mut, seeds = [CHALLENGE_RECORD_SEED, market_record.key().as_ref()], bump = challenge_record.bump)]
    pub challenge_record: Box<Account<'info, ChallengeRecord>>,
    #[account(seeds = [PROTOCOL_CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ProtocolConfig>>,
    /// CHECK: Canonical escrow PDA, validated mint and authority before transfer.
    #[account(mut, address = challenge_record.bond_vault, seeds = [BOND_VAULT_SEED, market_record.key().as_ref()], bump = challenge_record.bond_vault_bump)]
    pub bond_vault: UncheckedAccount<'info>,
    #[account(seeds = [BOND_VAULT_AUTHORITY_SEED, market_record.key().as_ref()], bump)]
    pub bond_vault_authority: SystemAccount<'info>,
    /// CHECK: Owner selected by the recorded entitlement, and validated in the handler.
    pub beneficiary: UncheckedAccount<'info>,
    /// CHECK: Canonical ATA for the fixed destination, validated in the handler.
    #[account(mut)]
    pub beneficiary_collateral: UncheckedAccount<'info>,
    /// CHECK: Pinned SPL mint, validated including decimals.
    #[account(address = DEVNET_MUSDC_MINT)]
    pub collateral_mint: UncheckedAccount<'info>,
    /// CHECK: Pinned executable classic SPL Token program.
    #[account(address = SPL_TOKEN_PROGRAM_ID, executable)]
    pub token_program: UncheckedAccount<'info>,
    /// CHECK: Pinned executable ATA program.
    #[account(address = ASSOCIATED_TOKEN_PROGRAM_ID, executable)]
    pub associated_token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> Vec<u8> {
        let contents = include_str!("../../../tests/fixtures/part04-account-fixtures.json");
        let item = contents.split_once(&format!("\"{name}\": {{")).unwrap().1;
        let hex = item
            .split_once("\"serializedHex\": \"")
            .unwrap()
            .1
            .split('"')
            .next()
            .unwrap();
        (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
            .collect()
    }

    fn market() -> MarketRecord {
        let mut record =
            MarketRecord::try_deserialize(&mut fixture("MarketRecord").as_slice()).unwrap();
        record.collateral_mint = DEVNET_MUSDC_MINT;
        record
    }

    #[test]
    fn windows_and_quorum_follow_exact_clock_boundaries() {
        let mut m = market();
        validate_market(&m).unwrap();
        let obs = m.observation_ts;
        let end = m.initial_vote_deadline;
        assert!(record_vote(&mut m, OutcomeChoice::Yes, obs - 1).is_err());
        assert!(record_vote(&mut m, OutcomeChoice::Yes, end).is_err());
        assert!(!record_vote(&mut m, OutcomeChoice::Unknown, obs).unwrap());
        assert!(!record_vote(&mut m, OutcomeChoice::Yes, obs).unwrap());
        assert!(record_vote(&mut m, OutcomeChoice::Yes, end - 1).unwrap());
        let challenge_deadline = m.challenge_deadline;
        assert!(record_vote(&mut m, OutcomeChoice::No, end - 1).is_err());
        assert_eq!(m.challenge_deadline, challenge_deadline);
        assert!(final_outcome(&m, None, challenge_deadline - 1).is_err());
        assert_eq!(
            final_outcome(&m, None, challenge_deadline).unwrap(),
            OutcomeChoice::Yes
        );
        assert!(deadline(i64::MAX, 1).is_err());
    }

    #[test]
    fn revoked_expired_wrong_wallet_and_wrong_capability_are_rejected() {
        let mut att =
            AgentAttestation::try_deserialize(&mut fixture("AgentAttestation").as_slice()).unwrap();
        let key = att.wallet;
        let expires = att.expires_at;
        assert!(validate_attestation(&att, &key, CAPABILITY_VOTE, expires - 1).is_err());
        att.capability_mask = CAPABILITY_VOTE;
        assert!(validate_attestation(&att, &key, CAPABILITY_VOTE, expires - 1).is_ok());
        assert!(validate_attestation(&att, &key, CAPABILITY_REVIEW, expires - 1).is_err());
        assert!(
            validate_attestation(&att, &Pubkey::default(), CAPABILITY_VOTE, expires - 1).is_err()
        );
        assert!(validate_attestation(&att, &key, CAPABILITY_VOTE, expires).is_err());
        att.active = false;
        assert!(validate_attestation(&att, &key, CAPABILITY_VOTE, expires - 1).is_err());
    }

    #[test]
    fn timely_uphold_forfeits_but_late_uphold_preserves_refund_even_when_finalized() {
        for timely in [true, false] {
            let mut m = market();
            let obs = m.observation_ts;
            record_vote(&mut m, OutcomeChoice::Yes, obs).unwrap();
            record_vote(&mut m, OutcomeChoice::Yes, obs + 1).unwrap();
            m.status = MarketStatus::Disputed;
            let mut c =
                ChallengeRecord::try_deserialize(&mut fixture("ChallengeRecord").as_slice())
                    .unwrap();
            let time = c.appeal_deadline - i64::from(timely);
            assert!(payable_bond(&c, c.appeal_deadline - 1).is_err());
            if !timely {
                mark_appeal_timeout(&mut m, &mut c, time).unwrap();
            }
            record_review(&mut m, &mut c, OutcomeChoice::Yes, [7; 32], time).unwrap();
            assert_eq!(
                final_outcome(&m, Some(&c), time).unwrap(),
                OutcomeChoice::Yes
            );
            m.status = MarketStatus::Finalized;
            assert!(final_outcome(&m, Some(&c), time).is_err());
            assert_eq!(
                payable_bond(&c, time).unwrap(),
                if timely {
                    BondEntitlement::ForfeitTreasury
                } else {
                    BondEntitlement::RefundChallenger
                }
            );
            c.bond_claimed = true;
            assert!(payable_bond(&c, time).is_err());
        }
    }

    #[test]
    fn no_quorum_review_metadata_uses_only_reserved_bytes_and_remains_binary() {
        let mut m = market();
        let mut previous = Vec::new();
        m.try_serialize(&mut previous).unwrap();
        m._reserved[0] = NO_QUORUM;
        m._reserved[NO_QUORUM_EVIDENCE].copy_from_slice(&[9; 32]);
        m._reserved[NO_QUORUM_REVIEW_AT].copy_from_slice(&m.initial_vote_deadline.to_le_bytes());
        let mut updated = Vec::new();
        m.try_serialize(&mut updated).unwrap();
        assert_eq!(updated.len(), MarketRecord::SPACE);
        assert_eq!(updated[..446], previous[..446]);
        let mut stored = MarketRecord::try_deserialize(&mut updated.as_slice()).unwrap();
        stored.status = MarketStatus::Reviewed;
        assert!(final_outcome(&stored, None, m.initial_vote_deadline).is_err());
        stored.final_outcome = OutcomeChoice::No;
        assert_eq!(
            final_outcome(&stored, None, m.initial_vote_deadline).unwrap(),
            OutcomeChoice::No
        );
    }
}

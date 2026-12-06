use anchor_lang::prelude::*;
use crate::state::{AuthorityMode, BondEntitlement, OutcomeChoice};

#[event]
pub struct ConfigInitialized {
    pub admin: Pubkey,
    pub attester: Pubkey,
    pub appeal_authority: Pubkey,
    pub treasury_wallet: Pubkey,
    pub upstream_program: Pubkey,
    pub collateral_mint: Pubkey,
    pub authority_mode: AuthorityMode,
}

#[event]
pub struct ConfigUpdated {
    pub admin: Pubkey,
    pub attester: Pubkey,
    pub appeal_authority: Pubkey,
    pub creation_paused: bool,
}

#[event]
pub struct AgentAttestationUpserted {
    pub wallet: Pubkey,
    pub capability_mask: u32,
    pub revision: u64,
    pub active: bool,
    pub expires_at: i64,
}

#[event]
pub struct MarketCreated {
    pub market_record: Pubkey,
    pub upstream_market: Pubkey,
    pub upstream_market_id: u64,
    pub market_seed: [u8; 32],
    pub creator: Pubkey,
    pub market_authority: Pubkey,
    pub rules_hash: [u8; 32],
    pub end_ts: i64,
    pub observation_ts: i64,
    pub is_qa_market: bool,
}

#[event]
pub struct OracleVoteSubmitted {
    pub market_record: Pubkey,
    pub voter: Pubkey,
    pub outcome: OutcomeChoice,
    pub evidence_hash: [u8; 32],
    pub rules_hash: [u8; 32],
    pub submitted_at: i64,
}

#[event]
pub struct ResolutionProposed {
    pub market_record: Pubkey,
    pub outcome: OutcomeChoice,
    pub proposed_at: i64,
    pub challenge_deadline: i64,
}

#[event]
pub struct ChallengeSubmitted {
    pub market_record: Pubkey,
    pub challenger: Pubkey,
    pub amount: u64,
    pub appeal_deadline: i64,
    pub evidence_hash: [u8; 32],
    pub submitted_at: i64,
}

#[event]
pub struct ResolutionEscalated {
    pub market_record: Pubkey,
    pub appeal_timed_out: bool,
    pub escalated_at: i64,
}

#[event]
pub struct ResolutionReviewed {
    pub market_record: Pubkey,
    pub reviewer: Pubkey,
    pub outcome: OutcomeChoice,
    pub evidence_hash: [u8; 32],
    pub reviewed_at: i64,
    pub bond_entitlement: BondEntitlement,
}

#[event]
pub struct MarketSettled {
    pub market_record: Pubkey,
    pub upstream_market: Pubkey,
    pub outcome: OutcomeChoice,
    pub settled_at: i64,
}

#[event]
pub struct ChallengeBondClaimed {
    pub market_record: Pubkey,
    pub beneficiary: Pubkey,
    pub amount: u64,
    pub entitlement: BondEntitlement,
    pub claimed_at: i64,
}

use anchor_lang::prelude::*;
use crate::state::AuthorityMode;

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

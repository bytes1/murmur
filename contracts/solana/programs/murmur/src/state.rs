use anchor_lang::prelude::*;
use crate::constants::{ORACLE_COUNCIL_SIZE, RESERVED_BYTES_LEN};

/// Frozen authority mode enum (Part 02 decided `Pda`; `TrustedSigner` preserved for schema completeness).
/// NEVER reorder variants after Part 04 deployment (Borsh assigns 0, 1 in declaration order).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
#[repr(u8)]
pub enum AuthorityMode {
    /// Discriminant 0
    Pda,
    /// Discriminant 1
    TrustedSigner,
}

/// Frozen on-chain MarketRecord lifecycle status enum (spec v3.1 section 6.1 & 6.3).
/// OPEN/AWAITING_EVIDENCE/VOTING sub-stages are derived from chain clock + timestamps.
/// NEVER reorder variants after Part 04 deployment (Borsh assigns 0..=6 in declaration order).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
#[repr(u8)]
pub enum MarketStatus {
    /// Discriminant 0
    Open,
    /// Discriminant 1
    Proposed,
    /// Discriminant 2
    Disputed,
    /// Discriminant 3
    Reviewed,
    /// Discriminant 4
    Escalated,
    /// Discriminant 5
    Finalized,
    /// Discriminant 6
    Settled,
}

/// Frozen binary outcome + abstention representation used by votes, proposals, and final outcomes.
/// `Yes` (1) and `No` (2) match PREDICT's stored `Market.winning_side` convention;
/// PREDICT `resolve_market` CPI explicitly translates `Yes -> 0`, `No -> 1`.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
#[repr(u8)]
pub enum OutcomeChoice {
    /// Discriminant 0
    Unset,
    /// Discriminant 1
    Yes,
    /// Discriminant 2
    No,
    /// Discriminant 3
    Unknown,
}

/// Frozen disposition recorded on `ChallengeRecord` during Part 10 appeal review / timeout.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
#[repr(u8)]
pub enum ChallengeReviewOutcome {
    /// Discriminant 0
    Pending,
    /// Discriminant 1
    UpheldProposal,
    /// Discriminant 2
    OverturnedToYes,
    /// Discriminant 3
    OverturnedToNo,
    /// Discriminant 4
    TimedOut,
}

/// Immutable beneficiary entitlement stored on `ChallengeRecord` so bond claims remain
/// payable after `FINALIZED` or `SETTLED` without ever relying on market status alone.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
#[repr(u8)]
pub enum BondEntitlement {
    /// Discriminant 0
    Pending,
    /// Discriminant 1
    RefundChallenger,
    /// Discriminant 2
    ForfeitTreasury,
}

/// Global protocol configuration singleton PDA (`[b"protocol_config"]`).
/// Admin can update prospective defaults/pauses, but can NEVER arbitrarily resolve markets.
#[account]
#[derive(InitSpace)]
pub struct ProtocolConfig {
    pub version: u8,
    pub admin: Pubkey,
    pub attester: Pubkey,
    pub appeal_authority: Pubkey,
    pub treasury_wallet: Pubkey,
    pub treasury_collateral_ata: Pubkey,
    pub upstream_program: Pubkey,
    pub collateral_mint: Pubkey,
    pub token_program: Pubkey,
    pub authority_mode: AuthorityMode,
    pub creation_paused: bool,
    pub min_challenge_window_seconds: i64,
    pub max_challenge_window_seconds: i64,
    pub default_challenge_window_seconds: i64,
    pub default_initial_vote_window_seconds: i64,
    pub default_appeal_window_seconds: i64,
    pub default_challenge_bond_micro: u64,
    pub max_authority_fund_lamports: u64,
    pub bump: u8,
    pub _reserved: [u8; RESERVED_BYTES_LEN],
}

impl ProtocolConfig {
    pub const SPACE: usize = 8 + Self::INIT_SPACE;
}

/// Concordium -> Solana trusted agent attestation PDA (`[b"agent_attestation", wallet]`).
/// Strictly monotonic `revision` prevents stale replay from reactivating a revoked agent.
#[account]
#[derive(InitSpace)]
pub struct AgentAttestation {
    pub version: u8,
    pub wallet: Pubkey,
    pub identity_hash: [u8; 32],
    pub registry_commitment: [u8; 32],
    pub capability_mask: u32,
    pub expires_at: i64,
    pub active: bool,
    pub revision: u64,
    pub updated_at: i64,
    pub bump: u8,
    pub _reserved: [u8; RESERVED_BYTES_LEN],
}

impl AgentAttestation {
    pub const SPACE: usize = 8 + Self::INIT_SPACE;
}

/// Per-market Murmur governance & oracle state PDA (`[b"market_record", market_seed]`).
/// Strictly separate from the zero-data System Program-owned `[b"market_authority", market_seed]` PDA.
/// All Part 10 voting, challenge, appeal, and settlement fields are frozen here in Part 04.
#[account]
#[derive(InitSpace)]
pub struct MarketRecord {
    pub version: u8,
    pub upstream_market: Pubkey,
    pub upstream_market_id: u64,
    pub market_seed: [u8; 32],
    pub creator: Pubkey,
    pub authority_pubkey: Pubkey,
    pub authority_bump: u8,
    pub authority_mode: AuthorityMode,
    pub collateral_mint: Pubkey,
    pub rules_hash: [u8; 32],
    pub created_at: i64,
    pub end_ts: i64,
    pub observation_ts: i64,
    pub oracle_members: [Pubkey; ORACLE_COUNCIL_SIZE],
    pub appeal_authority: Pubkey,
    pub quorum: u8,
    pub yes_votes: u8,
    pub no_votes: u8,
    pub abstentions: u8,
    pub proposed_outcome: OutcomeChoice,
    pub proposed_at: i64,
    pub final_outcome: OutcomeChoice,
    pub challenge_window_seconds: i64,
    pub challenge_deadline: i64,
    pub initial_vote_window_seconds: i64,
    pub initial_vote_deadline: i64,
    pub appeal_window_seconds: i64,
    pub appeal_deadline: i64,
    pub challenge_bond_micro: u64,
    pub status: MarketStatus,
    pub settled: bool,
    pub settled_at: i64,
    pub upstream_winning_side: u8,
    pub is_qa_market: bool,
    pub bump: u8,
    pub _reserved: [u8; RESERVED_BYTES_LEN],
}

impl MarketRecord {
    pub const SPACE: usize = 8 + Self::INIT_SPACE;
}

/// Immutable per-voter oracle vote PDA (`[b"oracle_vote", market_record, voter]`).
/// Layout frozen in Part 04; handler implemented in Part 10 upgrade on the same Program ID.
#[account]
#[derive(InitSpace)]
pub struct OracleVote {
    pub version: u8,
    pub market: Pubkey,
    pub voter: Pubkey,
    pub outcome: OutcomeChoice,
    pub evidence_hash: [u8; 32],
    pub rules_hash: [u8; 32],
    pub submitted_at: i64,
    pub bump: u8,
}

impl OracleVote {
    pub const SPACE: usize = 8 + Self::INIT_SPACE;
}

/// Per-market bonded dispute record PDA (`[b"challenge_record", market_record]`).
/// Layout frozen in Part 04; lazy bond vault + handlers implemented in Part 10 upgrade.
#[account]
#[derive(InitSpace)]
pub struct ChallengeRecord {
    pub version: u8,
    pub market: Pubkey,
    pub challenger: Pubkey,
    pub challenger_refund_ata: Pubkey,
    pub bond_vault: Pubkey,
    pub evidence_hash: [u8; 32],
    pub amount: u64,
    pub submitted_at: i64,
    pub appeal_deadline: i64,
    pub review_outcome: ChallengeReviewOutcome,
    pub review_evidence_hash: [u8; 32],
    pub reviewed_at: i64,
    pub bond_entitlement: BondEntitlement,
    pub bond_claimed: bool,
    pub bond_claimed_at: i64,
    pub bump: u8,
    pub bond_vault_bump: u8,
}

impl ChallengeRecord {
    pub const SPACE: usize = 8 + Self::INIT_SPACE;
}

#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::prelude::borsh::to_vec;
    use anchor_lang::{AccountDeserialize, AccountSerialize, Discriminator};

    #[test]
    fn frozen_part04_account_sizes_match_audited_constants() {
        assert_eq!(ProtocolConfig::INIT_SPACE, 380);
        assert_eq!(ProtocolConfig::SPACE, 388);

        assert_eq!(AgentAttestation::INIT_SPACE, 191);
        assert_eq!(AgentAttestation::SPACE, 199);

        assert_eq!(MarketRecord::INIT_SPACE, 502);
        assert_eq!(MarketRecord::SPACE, 510);

        assert_eq!(OracleVote::INIT_SPACE, 139);
        assert_eq!(OracleVote::SPACE, 147);

        assert_eq!(ChallengeRecord::INIT_SPACE, 238);
        assert_eq!(ChallengeRecord::SPACE, 246);
    }

    #[test]
    fn frozen_part04_enum_discriminants_are_stable() {
        assert_eq!(to_vec(&AuthorityMode::Pda).unwrap(), vec![0]);
        assert_eq!(to_vec(&AuthorityMode::TrustedSigner).unwrap(), vec![1]);

        assert_eq!(to_vec(&MarketStatus::Open).unwrap(), vec![0]);
        assert_eq!(to_vec(&MarketStatus::Proposed).unwrap(), vec![1]);
        assert_eq!(to_vec(&MarketStatus::Disputed).unwrap(), vec![2]);
        assert_eq!(to_vec(&MarketStatus::Reviewed).unwrap(), vec![3]);
        assert_eq!(to_vec(&MarketStatus::Escalated).unwrap(), vec![4]);
        assert_eq!(to_vec(&MarketStatus::Finalized).unwrap(), vec![5]);
        assert_eq!(to_vec(&MarketStatus::Settled).unwrap(), vec![6]);

        assert_eq!(to_vec(&OutcomeChoice::Unset).unwrap(), vec![0]);
        assert_eq!(to_vec(&OutcomeChoice::Yes).unwrap(), vec![1]);
        assert_eq!(to_vec(&OutcomeChoice::No).unwrap(), vec![2]);
        assert_eq!(to_vec(&OutcomeChoice::Unknown).unwrap(), vec![3]);

        assert_eq!(to_vec(&ChallengeReviewOutcome::Pending).unwrap(), vec![0]);
        assert_eq!(
            to_vec(&ChallengeReviewOutcome::UpheldProposal).unwrap(),
            vec![1]
        );
        assert_eq!(
            to_vec(&ChallengeReviewOutcome::OverturnedToYes).unwrap(),
            vec![2]
        );
        assert_eq!(
            to_vec(&ChallengeReviewOutcome::OverturnedToNo).unwrap(),
            vec![3]
        );
        assert_eq!(to_vec(&ChallengeReviewOutcome::TimedOut).unwrap(), vec![4]);

        assert_eq!(to_vec(&BondEntitlement::Pending).unwrap(), vec![0]);
        assert_eq!(
            to_vec(&BondEntitlement::RefundChallenger).unwrap(),
            vec![1]
        );
        assert_eq!(to_vec(&BondEntitlement::ForfeitTreasury).unwrap(), vec![2]);
    }

    fn pk(byte: u8) -> Pubkey {
        Pubkey::new_from_array([byte; 32])
    }

    fn to_hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{:02x}", b)).collect()
    }

    #[test]
    fn all_five_accounts_roundtrip_serialize_and_match_exact_space() {
        let config = ProtocolConfig {
            version: 1,
            admin: pk(1),
            attester: pk(2),
            appeal_authority: pk(3),
            treasury_wallet: pk(4),
            treasury_collateral_ata: pk(5),
            upstream_program: pk(6),
            collateral_mint: pk(7),
            token_program: pk(8),
            authority_mode: AuthorityMode::Pda,
            creation_paused: false,
            min_challenge_window_seconds: 60,
            max_challenge_window_seconds: 86_400,
            default_challenge_window_seconds: 300,
            default_initial_vote_window_seconds: 600,
            default_appeal_window_seconds: 600,
            default_challenge_bond_micro: 10_000_000,
            max_authority_fund_lamports: 100_000_000,
            bump: 254,
            _reserved: [0u8; 64],
        };
        let mut buf = Vec::new();
        config.try_serialize(&mut buf).unwrap();
        assert_eq!(buf.len(), ProtocolConfig::SPACE);
        assert_eq!(&buf[..8], ProtocolConfig::DISCRIMINATOR);
        assert_eq!(&buf[buf.len() - 64..], &[0u8; 64]);
        let decoded_config = ProtocolConfig::try_deserialize(&mut buf.as_slice()).unwrap();
        assert_eq!(decoded_config.admin, pk(1));
        assert_eq!(decoded_config.authority_mode, AuthorityMode::Pda);

        let att = AgentAttestation {
            version: 1,
            wallet: pk(10),
            identity_hash: [0xaa; 32],
            registry_commitment: [0xbb; 32],
            capability_mask: 1,
            expires_at: 1_800_000_000,
            active: true,
            revision: 7,
            updated_at: 1_799_000_000,
            bump: 253,
            _reserved: [0u8; 64],
        };
        let mut att_buf = Vec::new();
        att.try_serialize(&mut att_buf).unwrap();
        assert_eq!(att_buf.len(), AgentAttestation::SPACE);
        assert_eq!(&att_buf[..8], AgentAttestation::DISCRIMINATOR);
        assert_eq!(&att_buf[att_buf.len() - 64..], &[0u8; 64]);
        let decoded_att = AgentAttestation::try_deserialize(&mut att_buf.as_slice()).unwrap();
        assert_eq!(decoded_att.revision, 7);
        assert!(decoded_att.active);

        let market = MarketRecord {
            version: 1,
            upstream_market: pk(20),
            upstream_market_id: 42_000,
            market_seed: [0x11; 32],
            creator: pk(21),
            authority_pubkey: pk(22),
            authority_bump: 252,
            authority_mode: AuthorityMode::Pda,
            collateral_mint: pk(23),
            rules_hash: [0x22; 32],
            created_at: 1_799_000_000,
            end_ts: 1_799_000_900,
            observation_ts: 1_799_000_900,
            oracle_members: [pk(31), pk(32), pk(33)],
            appeal_authority: pk(34),
            quorum: 2,
            yes_votes: 0,
            no_votes: 0,
            abstentions: 0,
            proposed_outcome: OutcomeChoice::Unset,
            proposed_at: 0,
            final_outcome: OutcomeChoice::Unset,
            challenge_window_seconds: 300,
            challenge_deadline: 0,
            initial_vote_window_seconds: 600,
            initial_vote_deadline: 1_799_001_500,
            appeal_window_seconds: 600,
            appeal_deadline: 0,
            challenge_bond_micro: 10_000_000,
            status: MarketStatus::Open,
            settled: false,
            settled_at: 0,
            upstream_winning_side: 0,
            is_qa_market: true,
            bump: 251,
            _reserved: [0u8; 64],
        };
        let mut m_buf = Vec::new();
        market.try_serialize(&mut m_buf).unwrap();
        assert_eq!(m_buf.len(), MarketRecord::SPACE);
        assert_eq!(&m_buf[..8], MarketRecord::DISCRIMINATOR);
        assert_eq!(&m_buf[m_buf.len() - 64..], &[0u8; 64]);
        let decoded_m = MarketRecord::try_deserialize(&mut m_buf.as_slice()).unwrap();
        assert_eq!(decoded_m.upstream_market_id, 42_000);
        assert_eq!(decoded_m.status, MarketStatus::Open);

        let vote = OracleVote {
            version: 1,
            market: pk(40),
            voter: pk(31),
            outcome: OutcomeChoice::Yes,
            evidence_hash: [0x33; 32],
            rules_hash: [0x22; 32],
            submitted_at: 1_799_001_000,
            bump: 250,
        };
        let mut v_buf = Vec::new();
        vote.try_serialize(&mut v_buf).unwrap();
        assert_eq!(v_buf.len(), OracleVote::SPACE);
        assert_eq!(&v_buf[..8], OracleVote::DISCRIMINATOR);
        let decoded_v = OracleVote::try_deserialize(&mut v_buf.as_slice()).unwrap();
        assert_eq!(decoded_v.outcome, OutcomeChoice::Yes);

        let challenge = ChallengeRecord {
            version: 1,
            market: pk(40),
            challenger: pk(50),
            challenger_refund_ata: pk(51),
            bond_vault: pk(52),
            evidence_hash: [0x44; 32],
            amount: 10_000_000,
            submitted_at: 1_799_001_100,
            appeal_deadline: 1_799_001_700,
            review_outcome: ChallengeReviewOutcome::Pending,
            review_evidence_hash: [0u8; 32],
            reviewed_at: 0,
            bond_entitlement: BondEntitlement::Pending,
            bond_claimed: false,
            bond_claimed_at: 0,
            bump: 249,
            bond_vault_bump: 248,
        };
        let mut c_buf = Vec::new();
        challenge.try_serialize(&mut c_buf).unwrap();
        assert_eq!(c_buf.len(), ChallengeRecord::SPACE);
        assert_eq!(&c_buf[..8], ChallengeRecord::DISCRIMINATOR);
        let decoded_c = ChallengeRecord::try_deserialize(&mut c_buf.as_slice()).unwrap();
        assert_eq!(decoded_c.amount, 10_000_000);
        assert_eq!(decoded_c.bond_entitlement, BondEntitlement::Pending);

        println!("FIXTURE_PROTOCOL_CONFIG_HEX={}", to_hex(&buf));
        println!("FIXTURE_AGENT_ATTESTATION_HEX={}", to_hex(&att_buf));
        println!("FIXTURE_MARKET_RECORD_HEX={}", to_hex(&m_buf));
        println!("FIXTURE_ORACLE_VOTE_HEX={}", to_hex(&v_buf));
        println!("FIXTURE_CHALLENGE_RECORD_HEX={}", to_hex(&c_buf));
    }
}

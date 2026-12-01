use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::system_program;

declare_id!("A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f");

pub const PREDICT_PROGRAM_ID: Pubkey =
    pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
pub const METAPLEX_METADATA_PROGRAM_ID: Pubkey =
    pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
pub const SPL_TOKEN_PROGRAM_ID: Pubkey =
    pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const DEVNET_MUSDC_MINT: Pubkey =
    pubkey!("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

pub const MARKET_AUTHORITY_SEED: &[u8] = b"market_authority";
pub const MAX_AUTHORITY_FUND_LAMPORTS: u64 = 200_000_000; // 0.20 SOL cap

/// Upstream PREDICT pm-AMM instruction discriminators verified from @pm-amm/sdk@0.2.0 IDL.
pub const PREDICT_INITIALIZE_MARKET_DISCRIMINATOR: [u8; 8] =
    [35, 35, 189, 193, 155, 48, 170, 203];
pub const PREDICT_RESOLVE_MARKET_DISCRIMINATOR: [u8; 8] =
    [155, 23, 80, 173, 46, 74, 23, 239];

#[program]
pub mod murmur {
    use super::*;

    /// Part 02 authority CPI spike:
    /// Funds a per-market zero-data System Program-owned PDA and CPIs PREDICT `initialize_market`.
    pub fn create_market_pda_spike(
        ctx: Context<CreateMarketPdaSpike>,
        market_seed: [u8; 32],
        market_id: u64,
        end_ts: i64,
        name: String,
        initial_price_bps: u16,
        authority_fund_lamports: u64,
    ) -> Result<()> {
        let name_bytes = name.as_bytes();
        require!(
            !name_bytes.is_empty() && name_bytes.len() <= 64,
            SpikeError::InvalidMarketName
        );
        require!(
            initial_price_bps == 0 || (100..=9900).contains(&initial_price_bps),
            SpikeError::InvalidInitialPrice
        );
        require!(
            authority_fund_lamports > 0
                && authority_fund_lamports <= MAX_AUTHORITY_FUND_LAMPORTS,
            SpikeError::InvalidFundingAmount
        );

        // 1. Fund zero-data System Program-owned signer PDA before PREDICT CPI.
        let transfer_ctx = CpiContext::new(
            ctx.accounts.system_program.key(),
            system_program::Transfer {
                from: ctx.accounts.payer.to_account_info(),
                to: ctx.accounts.market_authority.to_account_info(),
            },
        );
        system_program::transfer(transfer_ctx, authority_fund_lamports)?;

        // 2. Encode PREDICT `initialize_market(market_id: u64, end_ts: i64, name: String, initial_price_bps: u16)`.
        let mut data = Vec::with_capacity(8 + 8 + 8 + 4 + name_bytes.len() + 2);
        data.extend_from_slice(&PREDICT_INITIALIZE_MARKET_DISCRIMINATOR);
        data.extend_from_slice(&market_id.to_le_bytes());
        data.extend_from_slice(&end_ts.to_le_bytes());
        data.extend_from_slice(&(name_bytes.len() as u32).to_le_bytes());
        data.extend_from_slice(name_bytes);
        data.extend_from_slice(&initial_price_bps.to_le_bytes());

        let metas = vec![
            AccountMeta::new(ctx.accounts.market_authority.key(), true),
            AccountMeta::new(ctx.accounts.market.key(), false),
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
            program_id: PREDICT_PROGRAM_ID,
            accounts: metas,
            data,
        };

        let authority_bump = ctx.bumps.market_authority;
        let signer_seeds: &[&[u8]] = &[
            MARKET_AUTHORITY_SEED,
            market_seed.as_ref(),
            &[authority_bump],
        ];

        invoke_signed(
            &ix,
            &[
                ctx.accounts.market_authority.to_account_info(),
                ctx.accounts.market.to_account_info(),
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

        Ok(())
    }

    /// Part 02 authority CPI spike:
    /// Resolves a PDA-owned PREDICT market via `invoke_signed` after expiry.
    /// `winning_side`: 0 = Side::Yes (sets Market.winning_side = 1), 1 = Side::No (sets = 2).
    pub fn resolve_market_pda_spike(
        ctx: Context<ResolveMarketPdaSpike>,
        market_seed: [u8; 32],
        winning_side: u8,
    ) -> Result<()> {
        require!(winning_side <= 1, SpikeError::InvalidWinningSide);

        let mut data = Vec::with_capacity(9);
        data.extend_from_slice(&PREDICT_RESOLVE_MARKET_DISCRIMINATOR);
        data.push(winning_side);

        let metas = vec![
            AccountMeta::new_readonly(ctx.accounts.market_authority.key(), true),
            AccountMeta::new(ctx.accounts.market.key(), false),
        ];

        let ix = Instruction {
            program_id: PREDICT_PROGRAM_ID,
            accounts: metas,
            data,
        };

        let authority_bump = ctx.bumps.market_authority;
        let signer_seeds: &[&[u8]] = &[
            MARKET_AUTHORITY_SEED,
            market_seed.as_ref(),
            &[authority_bump],
        ];

        invoke_signed(
            &ix,
            &[
                ctx.accounts.market_authority.to_account_info(),
                ctx.accounts.market.to_account_info(),
                ctx.accounts.predict_program.to_account_info(),
            ],
            &[signer_seeds],
        )?;

        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(market_seed: [u8; 32])]
pub struct CreateMarketPdaSpike<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    /// Per-market zero-data System Program-owned signer PDA.
    #[account(
        mut,
        seeds = [MARKET_AUTHORITY_SEED, market_seed.as_ref()],
        bump,
    )]
    pub market_authority: SystemAccount<'info>,

    /// CHECK: Verified and initialized by PREDICT pm-AMM CPI.
    #[account(mut)]
    pub market: UncheckedAccount<'info>,

    /// CHECK: Verified against devnet mUSDC mint constant.
    #[account(address = DEVNET_MUSDC_MINT)]
    pub collateral_mint: UncheckedAccount<'info>,

    /// CHECK: Derived and initialized by PREDICT pm-AMM CPI.
    #[account(mut)]
    pub yes_mint: UncheckedAccount<'info>,

    /// CHECK: Derived and initialized by PREDICT pm-AMM CPI.
    #[account(mut)]
    pub no_mint: UncheckedAccount<'info>,

    /// CHECK: Derived and initialized by PREDICT pm-AMM CPI.
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,

    /// CHECK: Metaplex metadata PDA initialized by PREDICT nested CPI.
    #[account(mut)]
    pub yes_metadata: UncheckedAccount<'info>,

    /// CHECK: Metaplex metadata PDA initialized by PREDICT nested CPI.
    #[account(mut)]
    pub no_metadata: UncheckedAccount<'info>,

    /// CHECK: Pinned to official PREDICT pm-AMM program ID.
    #[account(address = PREDICT_PROGRAM_ID)]
    pub predict_program: UncheckedAccount<'info>,

    /// CHECK: Pinned to Metaplex Token Metadata program ID.
    #[account(address = METAPLEX_METADATA_PROGRAM_ID)]
    pub token_metadata_program: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,

    /// CHECK: Pinned to classic SPL Token program ID matching devnet mUSDC.
    #[account(address = SPL_TOKEN_PROGRAM_ID)]
    pub token_program: UncheckedAccount<'info>,

    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
#[instruction(market_seed: [u8; 32])]
pub struct ResolveMarketPdaSpike<'info> {
    pub caller: Signer<'info>,

    /// Per-market zero-data System Program-owned signer PDA.
    #[account(
        seeds = [MARKET_AUTHORITY_SEED, market_seed.as_ref()],
        bump,
    )]
    pub market_authority: SystemAccount<'info>,

    /// CHECK: PREDICT market account validated by upstream `resolve_market`.
    #[account(mut)]
    pub market: UncheckedAccount<'info>,

    /// CHECK: Pinned to official PREDICT pm-AMM program ID.
    #[account(address = PREDICT_PROGRAM_ID)]
    pub predict_program: UncheckedAccount<'info>,
}

#[error_code]
pub enum SpikeError {
    #[msg("Market name must be 1..=64 UTF-8 bytes")]
    InvalidMarketName,
    #[msg("Initial price must be 0 or 100..=9900 bps")]
    InvalidInitialPrice,
    #[msg("Authority funding lamports out of bounded range")]
    InvalidFundingAmount,
    #[msg("Winning side must be 0 (Yes) or 1 (No)")]
    InvalidWinningSide,
}

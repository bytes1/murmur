use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
};
use anchor_lang::system_program::{self, Allocate, Assign, Transfer};

use crate::{constants::*, errors::MurmurError};

const TOKEN_ACCOUNT_LEN: usize = 165;
const MINT_LEN: usize = 82;
const MUSDC_DECIMALS: u8 = 6;

pub fn validate_mint(info: &AccountInfo) -> Result<()> {
    require_keys_eq!(
        *info.key,
        DEVNET_MUSDC_MINT,
        MurmurError::InvalidCollateralMint
    );
    require_keys_eq!(
        *info.owner,
        SPL_TOKEN_PROGRAM_ID,
        MurmurError::InvalidTokenProgram
    );
    let data = info.try_borrow_data()?;
    require!(
        data.len() == MINT_LEN && data[44] == MUSDC_DECIMALS && data[45] == 1,
        MurmurError::InvalidCollateralMint
    );
    Ok(())
}

pub fn validate_token_account(info: &AccountInfo, owner: &Pubkey, vault: bool) -> Result<()> {
    require_keys_eq!(
        *info.owner,
        SPL_TOKEN_PROGRAM_ID,
        MurmurError::InvalidBondTokenAccount
    );
    let data = info.try_borrow_data()?;
    require!(
        data.len() == TOKEN_ACCOUNT_LEN
            && data[0..32] == DEVNET_MUSDC_MINT.to_bytes()
            && data[32..64] == owner.to_bytes()
            && data[108] == 1
            && data[109..113] == [0; 4],
        MurmurError::InvalidBondTokenAccount
    );
    // A canonical vault must never have a delegate or close authority.
    require!(
        !vault || (data[72..76] == [0; 4] && data[129..133] == [0; 4]),
        MurmurError::InvalidBondTokenAccount
    );
    Ok(())
}

pub fn initialize_vault<'info>(
    vault: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    authority: &Pubkey,
    payer: &AccountInfo<'info>,
    system: &AccountInfo<'info>,
    token: &AccountInfo<'info>,
    seeds: &[&[u8]],
) -> Result<()> {
    if vault.owner != &SPL_TOKEN_PROGRAM_ID {
        require!(
            *vault.owner == system_program::ID && vault.data_is_empty(),
            MurmurError::InvalidBondTokenAccount
        );
        let top_up = Rent::get()?
            .minimum_balance(TOKEN_ACCOUNT_LEN)
            .max(1)
            .saturating_sub(vault.lamports());
        if top_up > 0 {
            system_program::transfer(
                CpiContext::new(
                    *system.key,
                    Transfer {
                        from: payer.clone(),
                        to: vault.clone(),
                    },
                ),
                top_up,
            )?;
        }
        let signer = &[seeds];
        system_program::allocate(
            CpiContext::new_with_signer(
                *system.key,
                Allocate {
                    account_to_allocate: vault.clone(),
                },
                signer,
            ),
            TOKEN_ACCOUNT_LEN as u64,
        )?;
        system_program::assign(
            CpiContext::new_with_signer(
                *system.key,
                Assign {
                    account_to_assign: vault.clone(),
                },
                signer,
            ),
            &SPL_TOKEN_PROGRAM_ID,
        )?;
        // Classic SPL InitializeAccount3 takes the owner in data and needs no rent account.
        let mut data = vec![18];
        data.extend_from_slice(authority.as_ref());
        invoke_signed(
            &Instruction {
                program_id: SPL_TOKEN_PROGRAM_ID,
                accounts: vec![
                    AccountMeta::new(*vault.key, false),
                    AccountMeta::new_readonly(*mint.key, false),
                ],
                data,
            },
            &[vault.clone(), mint.clone(), token.clone()],
            &[],
        )?;
    }
    validate_token_account(vault, authority, true)
}

pub fn ensure_beneficiary_ata<'info>(
    account: &AccountInfo<'info>,
    owner: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    payer: &AccountInfo<'info>,
    system: &AccountInfo<'info>,
    token: &AccountInfo<'info>,
    associated: &AccountInfo<'info>,
) -> Result<()> {
    require_keys_eq!(
        *account.key,
        crate::derive_canonical_ata(owner.key, mint.key, token.key),
        MurmurError::InvalidBondBeneficiary
    );
    if account.owner != &SPL_TOKEN_PROGRAM_ID {
        require!(
            *account.owner == system_program::ID && account.data_is_empty(),
            MurmurError::InvalidBondTokenAccount
        );
        // SPL ATA CreateIdempotent recreates a closed canonical ATA with the caller paying rent.
        invoke_signed(
            &Instruction {
                program_id: ASSOCIATED_TOKEN_PROGRAM_ID,
                accounts: vec![
                    AccountMeta::new(*payer.key, true),
                    AccountMeta::new(*account.key, false),
                    AccountMeta::new_readonly(*owner.key, false),
                    AccountMeta::new_readonly(*mint.key, false),
                    AccountMeta::new_readonly(*system.key, false),
                    AccountMeta::new_readonly(*token.key, false),
                ],
                data: vec![1],
            },
            &[
                payer.clone(),
                account.clone(),
                owner.clone(),
                mint.clone(),
                system.clone(),
                token.clone(),
                associated.clone(),
            ],
            &[],
        )?;
    }
    validate_token_account(account, owner.key, false)
}

pub fn transfer_checked<'info>(
    source: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    target: &AccountInfo<'info>,
    authority: &AccountInfo<'info>,
    token: &AccountInfo<'info>,
    amount: u64,
    signer: &[&[&[u8]]],
) -> Result<()> {
    require_keys_neq!(
        *source.key,
        *target.key,
        MurmurError::InvalidBondTokenAccount
    );
    let mut data = vec![12];
    data.extend_from_slice(&amount.to_le_bytes());
    data.push(MUSDC_DECIMALS);
    invoke_signed(
        &Instruction {
            program_id: SPL_TOKEN_PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(*source.key, false),
                AccountMeta::new_readonly(*mint.key, false),
                AccountMeta::new(*target.key, false),
                AccountMeta::new_readonly(*authority.key, true),
            ],
            data,
        },
        &[
            source.clone(),
            mint.clone(),
            target.clone(),
            authority.clone(),
            token.clone(),
        ],
        signer,
    )?;
    Ok(())
}

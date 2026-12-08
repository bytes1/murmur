#![cfg_attr(not(feature = "std"), no_std)]

use concordium_std::*;

const NONE: u8 = 0;
const YES: u8 = 1;
const NO: u8 = 2;
const ABSTAINED: u8 = 3;

#[derive(Serialize, SchemaType, Clone, Copy)]
struct CouncilVote {
    token_id: u64,
    outcome: u8,
}

// Version 1 is dedicated to the Murmur Devnet program and Concordium Testnet
// CIS-8004 registry (12802, 0). The deployer selects a trusted attestor.
#[derive(Serialize, SchemaType, Clone)]
struct Receipt {
    market: [u8; 32],
    solana_signature: [u8; 64],
    solana_slot: u64,
    rules_hash: [u8; 32],
    votes_hash: [u8; 32],
    bundle_hash: [u8; 32],
    final_outcome: u8,
    review_outcome: u8,
    votes: [CouncilVote; 3],
}

#[derive(Serialize, SchemaType, Clone, Default, Debug, PartialEq, Eq)]
struct Record {
    agreed: u64,
    disagreed: u64,
    abstained: u64,
    missed: u64,
}

impl Record {
    fn add(&mut self, vote: u8, outcome: u8) -> Result<(), Error> {
        let count = match vote {
            NONE => &mut self.missed,
            ABSTAINED => &mut self.abstained,
            _ if vote == outcome => &mut self.agreed,
            _ => &mut self.disagreed,
        };
        *count = count.checked_add(1).ok_or(Error::Overflow)?;
        Ok(())
    }
}

#[derive(Serial, DeserialWithState)]
#[concordium(state_parameter = "S")]
struct State<S: HasStateApi> {
    owner: AccountAddress,
    attestor: AccountAddress,
    receipts: StateMap<[u8; 32], Receipt, S>,
    records: StateMap<u64, Record, S>,
}

#[derive(Serialize, SchemaType, Reject, Debug, PartialEq, Eq)]
enum Error {
    #[from(ParseError)]
    Parse,
    Unauthorized,
    InvalidReceipt,
    DuplicateMarket,
    Overflow,
    LogFailed,
}

#[init(
    contract = "murmur_reputation",
    parameter = "AccountAddress",
    error = "Error"
)]
fn init(ctx: &InitContext, builder: &mut StateBuilder) -> Result<State<StateApi>, Error> {
    let attestor = ctx.parameter_cursor().get()?;
    Ok(State {
        owner: ctx.init_origin(),
        attestor,
        receipts: builder.new_map(),
        records: builder.new_map(),
    })
}

impl Receipt {
    fn validate(&self) -> Result<(), Error> {
        ensure!(
            matches!(self.final_outcome, YES | NO)
                && self.review_outcome <= 5
                && self.market != [0; 32]
                && self.solana_signature != [0; 64]
                && self.solana_slot > 0
                && self.rules_hash != [0; 32]
                && self.votes_hash != [0; 32]
                && self.bundle_hash != [0; 32],
            Error::InvalidReceipt
        );
        for (i, vote) in self.votes.iter().enumerate() {
            ensure!(
                vote.outcome <= ABSTAINED
                    && self.votes[..i].iter().all(|v| v.token_id != vote.token_id),
                Error::InvalidReceipt
            );
        }
        Ok(())
    }
}

#[receive(
    contract = "murmur_reputation",
    name = "anchor",
    parameter = "Receipt",
    error = "Error",
    mutable,
    enable_logger
)]
fn anchor(
    ctx: &ReceiveContext,
    host: &mut Host<State<StateApi>>,
    logger: &mut Logger,
) -> Result<(), Error> {
    let state = host.state_mut();
    ensure!(
        ctx.sender() == Address::Account(state.attestor),
        Error::Unauthorized
    );
    let receipt: Receipt = ctx.parameter_cursor().get()?;
    receipt.validate()?;
    ensure!(
        state.receipts.get(&receipt.market).is_none(),
        Error::DuplicateMarket
    );
    for vote in receipt.votes {
        let mut record = state
            .records
            .entry(vote.token_id)
            .or_insert_with(Record::default);
        record.add(vote.outcome, receipt.final_outcome)?;
    }
    logger
        .log(&(receipt.market, receipt.bundle_hash))
        .map_err(|_| Error::LogFailed)?;
    let _ = state.receipts.insert(receipt.market, receipt);
    Ok(())
}

#[receive(
    contract = "murmur_reputation",
    name = "set_attestor",
    parameter = "AccountAddress",
    error = "Error",
    mutable
)]
fn set_attestor(ctx: &ReceiveContext, host: &mut Host<State<StateApi>>) -> Result<(), Error> {
    let state = host.state_mut();
    ensure!(
        ctx.sender() == Address::Account(state.owner),
        Error::Unauthorized
    );
    state.attestor = ctx.parameter_cursor().get()?;
    Ok(())
}

#[receive(
    contract = "murmur_reputation",
    name = "attestor",
    return_value = "AccountAddress"
)]
fn attestor(_ctx: &ReceiveContext, host: &Host<State<StateApi>>) -> ReceiveResult<AccountAddress> {
    Ok(host.state().attestor)
}

#[receive(
    contract = "murmur_reputation",
    name = "receipt",
    parameter = "[u8; 32]",
    return_value = "Option<Receipt>",
    error = "Error"
)]
fn receipt(ctx: &ReceiveContext, host: &Host<State<StateApi>>) -> Result<Option<Receipt>, Error> {
    let market = ctx.parameter_cursor().get()?;
    Ok(host
        .state()
        .receipts
        .get(&market)
        .map(|value| value.clone()))
}

#[receive(
    contract = "murmur_reputation",
    name = "record",
    parameter = "u64",
    return_value = "Option<Record>",
    error = "Error"
)]
fn record(ctx: &ReceiveContext, host: &Host<State<StateApi>>) -> Result<Option<Record>, Error> {
    let token = ctx.parameter_cursor().get()?;
    Ok(host.state().records.get(&token).map(|value| value.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_agreement_disagreement_abstentions_and_missed_votes() {
        let mut record = Record::default();
        for vote in [YES, NO, ABSTAINED, NONE] {
            record.add(vote, NO).unwrap();
        }
        assert_eq!(
            record,
            Record {
                agreed: 1,
                disagreed: 1,
                abstained: 1,
                missed: 1
            }
        );
    }

    #[test]
    fn validates_unique_voters_and_the_wire_layout() {
        let mut receipt = Receipt {
            market: [1; 32],
            solana_signature: [2; 64],
            solana_slot: 234,
            rules_hash: [3; 32],
            votes_hash: [4; 32],
            bundle_hash: [5; 32],
            final_outcome: YES,
            review_outcome: 0,
            votes: [
                CouncilVote {
                    token_id: 7,
                    outcome: NO,
                },
                CouncilVote {
                    token_id: 8,
                    outcome: ABSTAINED,
                },
                CouncilVote {
                    token_id: 9,
                    outcome: NONE,
                },
            ],
        };
        assert_eq!(to_bytes(&receipt).len(), 229);
        assert!(receipt.validate().is_ok());
        receipt.votes[2].token_id = 7;
        assert_eq!(receipt.validate(), Err(Error::InvalidReceipt));
    }
}

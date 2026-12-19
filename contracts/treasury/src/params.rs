use crate::errors::Error;
use soroban_sdk::contracttype;

/// Cash-drawer rules: 5 numbers, in stroops (1 USDC = 10_000_000). No floats anywhere.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Params {
    pub target_op: i128,    // ideal operating balance
    pub refill_below: i128, // refill when balance < this
    pub sweep_above: i128,  // sweep when balance > this
    pub min_action: i128,   // actions smaller than this are ignored (fee saver)
    pub max_in_vault: i128, // cap on value held in vault (0 = unlimited)
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Action {
    None,
    Sweep(i128),
    Refill(i128),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Balances {
    pub op: i128,
    pub vault_shares: i128,
    pub vault_value: i128,
    pub total: i128,
}

/// `0 <= refill_below < target_op < sweep_above`, `min_action > 0`, `max_in_vault >= 0`.
pub fn validate(p: &Params) -> Result<(), Error> {
    if p.refill_below < 0
        || p.refill_below >= p.target_op
        || p.target_op >= p.sweep_above
        || p.min_action <= 0
        || p.max_in_vault < 0
    {
        return Err(Error::InvalidParams);
    }
    Ok(())
}

/// Deterministic decision (spec 7.5). `op` = treasury USDC balance, `v` = value of treasury's vault position.
pub fn decide(p: &Params, op: i128, v: i128) -> Action {
    if op > p.sweep_above {
        let mut x = op - p.target_op;
        if p.max_in_vault > 0 {
            let room = if p.max_in_vault > v {
                p.max_in_vault - v
            } else {
                0
            };
            if room < x {
                x = room;
            }
        }
        return if x >= p.min_action {
            Action::Sweep(x)
        } else {
            Action::None
        };
    }
    if op < p.refill_below {
        let need = p.target_op - op;
        let x = if need < v { need } else { v };
        return if x >= p.min_action {
            Action::Refill(x)
        } else {
            Action::None
        };
    }
    Action::None
}

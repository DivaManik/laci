//! 🧪 MOCK VAULT — FOR UNIT TESTS ONLY (spec 7.11). Mimics the subset of the DeFindex vault interface that
//! `treasury` uses (see docs/gates/g3-vault-interface.rs). Never deployed to testnet; the real vault is used in D3+.
//! Behaviour copied from the real vault as observed in gate G3:
//!  * single asset, share token, shares minted pro-rata to managed funds (price per share != 1 once yield exists)
//!  * `deposit` pulls USDC with `asset.transfer(from -> vault)` (needs `from` auth, like the real vault)
//!  * all divisions floor (rounding can lose 1 stroop)
//!
//! "Yield" is simulated in tests by minting extra asset directly to the vault address.
#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, token, vec, Address, Env, Vec};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StrategyAllocation {
    pub amount: i128,
    pub paused: bool,
    pub strategy_address: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetInvestmentAllocation {
    pub asset: Address,
    pub strategy_allocations: Vec<Option<StrategyAllocation>>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Strategy {
    pub address: Address,
    pub name: soroban_sdk::String,
    pub paused: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetStrategySet {
    pub address: Address,
    pub strategies: Vec<Strategy>,
}

#[contracttype]
enum Key {
    Asset,
    Supply,
    Bal(Address),
}

#[contract]
pub struct MockVault;

fn supply(e: &Env) -> i128 {
    e.storage().instance().get(&Key::Supply).unwrap_or(0)
}
fn asset(e: &Env) -> Address {
    e.storage().instance().get(&Key::Asset).unwrap()
}
fn total_assets(e: &Env) -> i128 {
    token::Client::new(e, &asset(e)).balance(&e.current_contract_address())
}

#[contractimpl]
impl MockVault {
    pub fn __constructor(e: Env, asset: Address) {
        e.storage().instance().set(&Key::Asset, &asset);
        e.storage().instance().set(&Key::Supply, &0i128);
    }

    pub fn deposit(
        e: Env,
        amounts_desired: Vec<i128>,
        amounts_min: Vec<i128>,
        from: Address,
        _invest: bool,
    ) -> (
        Vec<i128>,
        i128,
        Option<Vec<Option<AssetInvestmentAllocation>>>,
    ) {
        from.require_auth();
        let amount = amounts_desired.get(0).unwrap();
        assert!(amount > 0, "mock: amount");
        assert!(amount >= amounts_min.get(0).unwrap(), "mock: min");
        let ta = total_assets(&e);
        let s = supply(&e);
        let shares = if s == 0 || ta == 0 {
            amount
        } else {
            amount * s / ta
        };
        assert!(shares > 0, "mock: shares");
        token::Client::new(&e, &asset(&e)).transfer(&from, e.current_contract_address(), &amount);
        e.storage().instance().set(&Key::Supply, &(s + shares));
        let b: i128 = e
            .storage()
            .persistent()
            .get(&Key::Bal(from.clone()))
            .unwrap_or(0);
        e.storage().persistent().set(&Key::Bal(from), &(b + shares));
        (vec![&e, amount], shares, None)
    }

    pub fn withdraw(
        e: Env,
        withdraw_shares: i128,
        min_amounts_out: Vec<i128>,
        from: Address,
    ) -> Vec<i128> {
        from.require_auth();
        let b: i128 = e
            .storage()
            .persistent()
            .get(&Key::Bal(from.clone()))
            .unwrap_or(0);
        assert!(withdraw_shares > 0 && withdraw_shares <= b, "mock: shares");
        let out = withdraw_shares * total_assets(&e) / supply(&e);
        assert!(out >= min_amounts_out.get(0).unwrap(), "mock: min out");
        e.storage()
            .persistent()
            .set(&Key::Bal(from.clone()), &(b - withdraw_shares));
        e.storage()
            .instance()
            .set(&Key::Supply, &(supply(&e) - withdraw_shares));
        token::Client::new(&e, &asset(&e)).transfer(&e.current_contract_address(), &from, &out);
        vec![&e, out]
    }

    /// Like the real vault: one asset, no strategies listed (the mock does not invest).
    pub fn get_assets(e: Env) -> Vec<AssetStrategySet> {
        vec![
            &e,
            AssetStrategySet {
                address: asset(&e),
                strategies: Vec::new(&e),
            },
        ]
    }

    pub fn balance(e: Env, id: Address) -> i128 {
        e.storage().persistent().get(&Key::Bal(id)).unwrap_or(0)
    }

    pub fn total_supply(e: Env) -> i128 {
        supply(&e)
    }

    pub fn get_asset_amounts_per_shares(e: Env, vault_shares: i128) -> Vec<i128> {
        let s = supply(&e);
        let v = if s == 0 {
            0
        } else {
            vault_shares * total_assets(&e) / s
        };
        vec![&e, v]
    }
}

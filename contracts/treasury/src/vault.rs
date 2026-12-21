//! Thin wrapper over the DeFindex vault. Interface copied from `stellar contract info interface`
//! (docs/gates/g3-vault-interface.rs); auth shape proven by gate G3 (docs/gates.md).
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contractclient, contracttype, vec, Address, Env, IntoVal, Symbol, Vec,
};

use crate::errors::Error;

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

/// Subset of the vault's `AssetStrategySet` / `Strategy` (docs/gates/g3-vault-interface.rs); only `address` is read.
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

#[contractclient(name = "DefindexVaultClient")]
#[allow(dead_code)]
pub trait DefindexVault {
    fn deposit(
        env: Env,
        amounts_desired: Vec<i128>,
        amounts_min: Vec<i128>,
        from: Address,
        invest: bool,
    ) -> (
        Vec<i128>,
        i128,
        Option<Vec<Option<AssetInvestmentAllocation>>>,
    );
    fn withdraw(
        env: Env,
        withdraw_shares: i128,
        min_amounts_out: Vec<i128>,
        from: Address,
    ) -> Vec<i128>;
    fn balance(env: Env, id: Address) -> i128;
    fn get_assets(env: Env) -> Vec<AssetStrategySet>;
    fn get_asset_amounts_per_shares(env: Env, vault_shares: i128) -> Vec<i128>;
}

pub fn shares_of(env: &Env, vault: &Address) -> i128 {
    DefindexVaultClient::new(env, vault).balance(&env.current_contract_address())
}

/// True when `vault` is a single-asset vault of exactly `usdc` (what `deposit`/`pull` here assume: one-element amount vectors).
pub fn is_usdc_vault(env: &Env, vault: &Address, usdc: &Address) -> bool {
    let assets = DefindexVaultClient::new(env, vault).get_assets();
    assets.len() == 1 && assets.get(0).map(|a| a.address == *usdc).unwrap_or(false)
}

/// Value (in asset stroops) of `shares` of the vault.
pub fn value_of(env: &Env, vault: &Address, shares: i128) -> i128 {
    if shares <= 0 {
        return 0;
    }
    DefindexVaultClient::new(env, vault)
        .get_asset_amounts_per_shares(&shares)
        .get(0)
        .unwrap_or(0)
}

/// Deposit `x` USDC held by this contract into the vault. Returns minted shares.
pub fn deposit(env: &Env, usdc: &Address, vault: &Address, x: i128) -> Result<i128, Error> {
    let me = env.current_contract_address();
    // The vault pulls funds with usdc.transfer(treasury -> VAULT, x); that nested call needs our authorisation (gate G3).
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: usdc.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: (me.clone(), vault.clone(), x).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);
    let min = x.checked_mul(995).ok_or(Error::Overflow)? / 1000; // 99.5% fence
    let (_amounts, shares, _alloc) =
        DefindexVaultClient::new(env, vault).deposit(&vec![env, x], &vec![env, min], &me, &true);
    Ok(shares)
}

/// Pull `need` USDC (asset stroops) out of the vault into this contract.
/// `shares_owned`/`value` describe the current position. Returns (assets received, shares burned).
pub fn pull(
    env: &Env,
    vault: &Address,
    need: i128,
    shares_owned: i128,
    value: i128,
) -> Result<(i128, i128), Error> {
    if need <= 0 || shares_owned <= 0 || value <= 0 {
        return Err(Error::VaultError);
    }
    let shares = if need >= value {
        shares_owned
    } else {
        // ceil(need * shares_owned / value), capped at shares_owned
        let n = need.checked_mul(shares_owned).ok_or(Error::Overflow)?;
        let s = n / value + if n % value != 0 { 1 } else { 0 };
        if s > shares_owned {
            shares_owned
        } else {
            s
        }
    };
    let min_out = need.checked_mul(999).ok_or(Error::Overflow)? / 1000;
    let out = DefindexVaultClient::new(env, vault)
        .withdraw(
            &shares,
            &vec![env, min_out],
            &env.current_contract_address(),
        )
        .get(0)
        .unwrap_or(0);
    Ok((out, shares))
}

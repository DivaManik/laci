//! G2/G3 SPIKE contract (not the product). Receives USDC (G2: target of a W-address transfer) and
//! deposits to / withdraws from the real DeFindex vault (G3). Safe to delete after the gates pass.
#![no_std]
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contractimpl, contracttype, symbol_short, token, vec, Address, Env,
    IntoVal, Symbol, Val, Vec,
};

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

/// Subset of the DeFindex vault interface (copied from `stellar contract info interface`, see docs/gates/g3-vault-interface.rs).
#[contractclient(name = "DefindexVaultClient")]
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
    fn get_asset_amounts_per_shares(env: Env, vault_shares: i128) -> Vec<i128>;
}

#[contracttype]
enum Key {
    Owner,
}

#[contract]
pub struct SpikeVault;

#[contractimpl]
impl SpikeVault {
    pub fn __constructor(env: Env, owner: Address) {
        env.storage().instance().set(&Key::Owner, &owner);
    }

    fn owner(env: &Env) -> Address {
        let o: Address = env.storage().instance().get(&Key::Owner).unwrap();
        o.require_auth();
        o
    }

    /// Needed so funds received through a W-address are never locked.
    pub fn pay_out(env: Env, usdc: Address, to: Address, amount: i128) {
        Self::owner(&env);
        token::Client::new(&env, &usdc).transfer(&env.current_contract_address(), &to, &amount);
    }

    /// G3: deposit `amount` of `usdc` held by this contract into the DeFindex vault. Returns minted shares.
    /// `auth_to` = address the nested `usdc.transfer(self, auth_to, amount)` goes to (vault or strategy; found by G3).
    pub fn vault_deposit(
        env: Env,
        vault: Address,
        usdc: Address,
        amount: i128,
        auth_to: Address,
    ) -> i128 {
        Self::owner(&env);
        let me = env.current_contract_address();
        env.authorize_as_current_contract(vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: usdc.clone(),
                    fn_name: Symbol::new(&env, "transfer"),
                    args: (me.clone(), auth_to, amount).into_val(&env),
                },
                sub_invocations: vec![&env],
            }),
        ]);
        let min = amount * 995 / 1000;
        let (_amts, shares, _alloc) = DefindexVaultClient::new(&env, &vault).deposit(
            &vec![&env, amount],
            &vec![&env, min],
            &me,
            &true,
        );
        shares
    }

    /// G3: burn `shares` and receive USDC back into this contract.
    pub fn vault_withdraw(env: Env, vault: Address, shares: i128, min_out: i128) -> Vec<i128> {
        Self::owner(&env);
        let me = env.current_contract_address();
        DefindexVaultClient::new(&env, &vault).withdraw(&shares, &vec![&env, min_out], &me)
    }

    pub fn ping(_env: Env) -> Symbol {
        symbol_short!("pong")
    }
}

#[allow(dead_code)]
fn _unused(_: Val) {}

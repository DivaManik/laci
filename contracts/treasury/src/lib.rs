//! Laci treasury — per-merchant cash drawer on Stellar (spec section 7).
//! * Rules are numbers (`Params`), decisions are deterministic (`preview`), no LLM.
//! * `sweep`/`refill` are permissionless but can only move funds treasury <-> configured vault.
//! * Only the owner can send money out (`withdraw`/`refund`), change params or pause.
//! * First wasm: no upgrade function, no owner/vault/usdc setter. This wasm adds two OWNER-ONLY functions (spec 7.13):
//!   `set_vault` (only while the old vault holds none of our shares) and `upgrade`. Treasuries deployed from the first wasm stay without them.
//! * USDC received through a W-address (CAP-84) is invisible to this contract (SAC runs no code in the receiver);
//!   matching is off-chain from the SAC `transfer` event. `withdraw`/`refund` guarantee those funds can leave.
#![no_std]

mod errors;
mod events;
mod params;
mod registry;
mod vault;

#[cfg(test)]
mod test;

pub use errors::Error;
pub use params::{Action, Balances, Params};

use soroban_sdk::{contract, contractimpl, contracttype, token, Address, BytesN, Env, String};

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = DAY_LEDGERS * 7;
const TTL_EXTEND_TO: u32 = DAY_LEDGERS * 30;
/// Store name length limits in bytes (UTF-8); the UI limits to 2-50 characters.
const NAME_MIN_BYTES: u32 = 2;
const NAME_MAX_BYTES: u32 = 64;

#[contracttype]
enum Key {
    Owner,
    Usdc,
    Vault,
    Params,
    Paused,
    Nonce,
    Name,
    Registry,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub owner: Address,
    pub usdc: Address,
    pub vault: Address,
    pub params: Params,
    pub paused: bool,
}

fn get<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(e: &Env, k: &Key) -> T {
    e.storage().instance().get(k).unwrap()
}

fn validate_name(name: &String) -> Result<(), Error> {
    if (NAME_MIN_BYTES..=NAME_MAX_BYTES).contains(&name.len()) {
        Ok(())
    } else {
        Err(Error::InvalidName)
    }
}

fn bump(e: &Env) {
    e.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn require_owner(e: &Env) -> Address {
    let o: Address = get(e, &Key::Owner);
    o.require_auth();
    o
}

fn next_nonce(e: &Env) -> u64 {
    let n: u64 = e.storage().instance().get(&Key::Nonce).unwrap_or(0) + 1;
    e.storage().instance().set(&Key::Nonce, &n);
    n
}

fn usdc_balance(e: &Env) -> i128 {
    token::Client::new(e, &get::<Address>(e, &Key::Usdc)).balance(&e.current_contract_address())
}

fn read_balances(e: &Env) -> Balances {
    let vault: Address = get(e, &Key::Vault);
    let op = usdc_balance(e);
    let vault_shares = vault::shares_of(e, &vault);
    let vault_value = vault::value_of(e, &vault, vault_shares);
    Balances {
        op,
        vault_shares,
        vault_value,
        total: op + vault_value,
    }
}

fn decide(e: &Env) -> Action {
    let b = read_balances(e);
    params::decide(&get::<Params>(e, &Key::Params), b.op, b.vault_value)
}

fn pull_for_payout(e: &Env, amount: i128) -> Result<i128, Error> {
    // returns amount pulled from the vault so that op >= amount
    let vault: Address = get(e, &Key::Vault);
    let b = read_balances(e);
    if b.op >= amount {
        return Ok(0);
    }
    if b.total < amount {
        return Err(Error::Insufficient);
    }
    // +1 stroop buffer for vault rounding; never more than the position is worth
    let want = (amount - b.op + 1).min(b.vault_value);
    let (out, _shares) = vault::pull(e, &vault, want, b.vault_shares, b.vault_value)?;
    if usdc_balance(e) < amount {
        return Err(Error::Insufficient);
    }
    Ok(out)
}

#[contract]
pub struct Treasury;

#[contractimpl]
impl Treasury {
    pub fn __constructor(
        e: Env,
        owner: Address,
        usdc: Address,
        vault: Address,
        params: Params,
        name: String,
        registry: Address,
    ) -> Result<(), Error> {
        params::validate(&params)?;
        validate_name(&name)?;
        // Unique store name across all treasuries: fails the whole deploy with NameTaken when another shop already has it.
        registry::claim(&e, &registry, &name)?;
        let s = e.storage().instance();
        s.set(&Key::Owner, &owner);
        s.set(&Key::Usdc, &usdc);
        s.set(&Key::Vault, &vault);
        s.set(&Key::Params, &params);
        s.set(&Key::Paused, &false);
        s.set(&Key::Nonce, &0u64);
        s.set(&Key::Name, &name);
        s.set(&Key::Registry, &registry);
        bump(&e);
        Ok(())
    }

    // ---------- views ----------
    pub fn owner(e: Env) -> Address {
        get(&e, &Key::Owner)
    }

    pub fn name(e: Env) -> String {
        get(&e, &Key::Name)
    }

    /// The name registry this treasury was deployed against (`config()` keeps its shape).
    pub fn registry(e: Env) -> Address {
        get(&e, &Key::Registry)
    }

    pub fn config(e: Env) -> Config {
        Config {
            owner: get(&e, &Key::Owner),
            usdc: get(&e, &Key::Usdc),
            vault: get(&e, &Key::Vault),
            params: get(&e, &Key::Params),
            paused: get(&e, &Key::Paused),
        }
    }

    pub fn balances(e: Env) -> Balances {
        read_balances(&e)
    }

    pub fn preview(e: Env) -> Action {
        decide(&e)
    }

    // ---------- permissionless keeper actions ----------
    /// Anyone may call. Takes NO address argument: money can only go treasury -> configured vault.
    pub fn sweep(e: Env) -> Result<i128, Error> {
        if get::<bool>(&e, &Key::Paused) {
            return Err(Error::Paused);
        }
        let x = match decide(&e) {
            Action::Sweep(x) => x,
            _ => return Err(Error::NothingToDo),
        };
        let usdc: Address = get(&e, &Key::Usdc);
        let vault: Address = get(&e, &Key::Vault);
        let op_before = usdc_balance(&e);
        vault::deposit(&e, &usdc, &vault, x)?;
        let after = read_balances(&e);
        events::Swept {
            nonce: next_nonce(&e),
            amount: x,
            op_before,
            op_after: after.op,
            vault_value_after: after.vault_value,
        }
        .publish(&e);
        bump(&e);
        Ok(x)
    }

    /// Anyone may call. Takes NO address argument: money can only go vault -> treasury.
    pub fn refill(e: Env) -> Result<i128, Error> {
        if get::<bool>(&e, &Key::Paused) {
            return Err(Error::Paused);
        }
        let x = match decide(&e) {
            Action::Refill(x) => x,
            _ => return Err(Error::NothingToDo),
        };
        let vault: Address = get(&e, &Key::Vault);
        let b = read_balances(&e);
        let (out, shares) = vault::pull(&e, &vault, x, b.vault_shares, b.vault_value)?;
        let op_after = usdc_balance(&e);
        events::Refilled {
            nonce: next_nonce(&e),
            amount: out,
            shares_burned: shares,
            op_before: b.op,
            op_after,
        }
        .publish(&e);
        bump(&e);
        Ok(out)
    }

    // ---------- owner only ----------
    pub fn set_params(e: Env, p: Params) -> Result<(), Error> {
        require_owner(&e);
        params::validate(&p)?;
        e.storage().instance().set(&Key::Params, &p);
        events::ParamsSet { params: p }.publish(&e);
        bump(&e);
        Ok(())
    }

    /// Display name of the store; unique across the registry (case/whitespace-insensitive). Never read by sweep/refill/withdraw/refund.
    pub fn set_name(e: Env, name: String) -> Result<(), Error> {
        require_owner(&e);
        validate_name(&name)?;
        // Atomic: the registry frees the old name and takes the new one, or errors (NameTaken) and nothing changes.
        registry::rename(&e, &get::<Address>(&e, &Key::Registry), &name)?;
        e.storage().instance().set(&Key::Name, &name);
        events::NameChanged {
            nonce: next_nonce(&e),
            name,
        }
        .publish(&e);
        bump(&e);
        Ok(())
    }

    pub fn set_paused(e: Env, paused: bool) {
        require_owner(&e);
        e.storage().instance().set(&Key::Paused, &paused);
        events::PausedSet { paused }.publish(&e);
        bump(&e);
    }

    /// Not blocked by pause: the owner must always be able to take money out.
    pub fn withdraw(e: Env, to: Address, amount: i128, reference: u64) -> Result<(), Error> {
        require_owner(&e);
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let pulled = pull_for_payout(&e, amount)?;
        let usdc: Address = get(&e, &Key::Usdc);
        token::Client::new(&e, &usdc).transfer(&e.current_contract_address(), &to, &amount);
        events::Withdraw {
            reference,
            to,
            amount,
            pulled_from_vault: pulled,
        }
        .publish(&e);
        bump(&e);
        Ok(())
    }

    /// Return an overpayment to the original sender. Same mechanics as `withdraw`, different event.
    pub fn refund(e: Env, to: Address, amount: i128, invoice_id: u64) -> Result<(), Error> {
        require_owner(&e);
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let pulled = pull_for_payout(&e, amount)?;
        let usdc: Address = get(&e, &Key::Usdc);
        token::Client::new(&e, &usdc).transfer(&e.current_contract_address(), &to, &amount);
        events::Refund {
            invoice_id,
            to,
            amount,
            pulled_from_vault: pulled,
        }
        .publish(&e);
        bump(&e);
        Ok(())
    }

    /// Point the treasury at another DeFindex vault (same USDC). Owner only. Refused while the current vault still holds shares of this
    /// treasury (`VaultNotEmpty`: run `vault_withdraw_all` first, so no money is stranded) and unless the new vault is a single-asset USDC vault
    /// (`VaultMismatch`). Params, name, registry and owner are untouched. Not blocked by pause.
    pub fn set_vault(e: Env, new_vault: Address) -> Result<(), Error> {
        require_owner(&e);
        let old: Address = get(&e, &Key::Vault);
        if new_vault == old {
            return Err(Error::NothingToDo);
        }
        if vault::shares_of(&e, &old) > 0 {
            return Err(Error::VaultNotEmpty);
        }
        if !vault::is_usdc_vault(&e, &new_vault, &get::<Address>(&e, &Key::Usdc)) {
            return Err(Error::VaultMismatch);
        }
        e.storage().instance().set(&Key::Vault, &new_vault);
        events::VaultChanged {
            nonce: next_nonce(&e),
            old_vault: old,
            new_vault,
        }
        .publish(&e);
        bump(&e);
        Ok(())
    }

    /// Replace this contract's code (same address, same storage). Owner only. The owner has full power over the treasury's code, which is
    /// consistent with the owner owning the funds; a wrong hash can brick the treasury. The new code runs from the next invocation.
    pub fn upgrade(e: Env, new_wasm_hash: BytesN<32>) {
        require_owner(&e);
        events::Upgraded {
            nonce: next_nonce(&e),
            wasm_hash: new_wasm_hash.clone(),
        }
        .publish(&e);
        bump(&e);
        e.deployer()
            .update_current_contract(soroban_sdk::ContractExecutable::Wasm(new_wasm_hash));
    }

    /// Emergency button: burn all vault shares, funds land in this treasury (not blocked by pause).
    pub fn vault_withdraw_all(e: Env) -> Result<i128, Error> {
        require_owner(&e);
        let vault: Address = get(&e, &Key::Vault);
        let b = read_balances(&e);
        if b.vault_shares <= 0 {
            return Err(Error::NothingToDo);
        }
        let (out, shares) = vault::pull(&e, &vault, b.vault_value, b.vault_shares, b.vault_value)?;
        events::Exit {
            nonce: next_nonce(&e),
            amount: out,
            shares_burned: shares,
        }
        .publish(&e);
        bump(&e);
        Ok(out)
    }
}

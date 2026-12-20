//! Thin wrapper over the Laci name registry (contracts/registry). Interface = that crate's `Registry` contract.
use soroban_sdk::{contractclient, contracterror, Address, Env, String};

use crate::errors::Error;

/// Same codes as `registry::Error` (the registry is deployed separately; we only need to read what it answers).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum RegistryError {
    InvalidName = 1,
    NameTaken = 2,
    NotRegistered = 3,
    AlreadyRegistered = 4,
    NotFound = 5,
}

#[contractclient(name = "RegistryClient")]
#[allow(dead_code)]
pub trait NameRegistry {
    fn claim(env: Env, name: String, treasury: Address) -> Result<(), RegistryError>;
    fn rename(env: Env, treasury: Address, new_name: String) -> Result<(), RegistryError>;
}

fn map(
    r: Result<
        Result<(), soroban_sdk::ConversionError>,
        Result<RegistryError, soroban_sdk::InvokeError>,
    >,
) -> Result<(), Error> {
    match r {
        Ok(Ok(())) => Ok(()),
        Err(Ok(RegistryError::NameTaken)) => Err(Error::NameTaken),
        _ => Err(Error::InvalidName),
    }
}

/// Reserve `name` for this treasury (constructor). Needs the registry admin's auth (the deployer).
pub fn claim(e: &Env, registry: &Address, name: &String) -> Result<(), Error> {
    map(RegistryClient::new(e, registry).try_claim(name, &e.current_contract_address()))
}

/// Move this treasury's claim to `name` (set_name). The treasury is the direct caller, so its own auth is satisfied.
pub fn rename(e: &Env, registry: &Address, name: &String) -> Result<(), Error> {
    map(RegistryClient::new(e, registry).try_rename(&e.current_contract_address(), name))
}

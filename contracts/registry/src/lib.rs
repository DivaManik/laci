//! Laci name registry: store names are unique across all treasuries created with it (spec 7.12).
//! * `normalized name -> treasury` and `treasury -> normalized name`; both directions are kept in step by every write.
//! * Anti-squatting: only the registry `admin` (the testnet sponsor / operator) can `claim`, `release`, `set_admin`.
//!   A treasury can only `rename` ITSELF (`treasury.require_auth()`, satisfied by the treasury contract calling us from `set_name`).
//!   Anyone may read and `extend` TTLs. The registry holds no money and has no upgrade function.
//! * Normalization (same rules in `packages/shared/src/names.ts`, same test vectors): ASCII `A-Z` -> `a-z`, ASCII whitespace
//!   (space, tab, LF, CR) trimmed at both ends and every run collapsed to one space, compared byte for byte, 2..=64 bytes after that.
//!   Limitation: Unicode is NOT normalized (no NFKC, no case folding beyond ASCII, no homoglyph detection: Cyrillic "а" != Latin "a",
//!   NBSP is not whitespace here). Names that look alike but differ in bytes are different names.
#![no_std]

mod events;

#[cfg(test)]
mod test;

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env, String};

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = DAY_LEDGERS * 7;
const TTL_EXTEND_TO: u32 = DAY_LEDGERS * 30;
/// Normalized length limits in bytes (same as the treasury display name).
pub const NAME_MIN_BYTES: u32 = 2;
pub const NAME_MAX_BYTES: u32 = 64;
/// Longest raw input we look at (whitespace can pad a valid name); longer is rejected outright.
const RAW_MAX_BYTES: u32 = 256;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidName = 1,
    NameTaken = 2,
    /// `rename`/`name_of` for a treasury that holds no name.
    NotRegistered = 3,
    /// `claim` for a treasury that already holds a name (use `rename`, or `release` first).
    AlreadyRegistered = 4,
    /// `release` of a name nobody holds.
    NotFound = 5,
}

#[contracttype]
enum Key {
    Admin,
    /// normalized name -> treasury address (persistent)
    Name(String),
    /// treasury address -> normalized name (persistent)
    Of(Address),
}

fn is_ws(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r')
}

/// The normalization of the module docs. Pure; mirrored by `normalizeName` in packages/shared.
fn normalize_name(e: &Env, name: &String) -> Result<String, Error> {
    let len = name.len();
    if len > RAW_MAX_BYTES {
        return Err(Error::InvalidName);
    }
    let mut raw = [0u8; RAW_MAX_BYTES as usize];
    name.copy_into_slice(&mut raw[..len as usize]);
    let mut out = [0u8; NAME_MAX_BYTES as usize];
    let mut n = 0usize;
    let mut gap = false; // saw whitespace after the last kept byte
    for &b in &raw[..len as usize] {
        if is_ws(b) {
            gap = n > 0;
            continue;
        }
        let need = if gap { 2 } else { 1 };
        if n + need > NAME_MAX_BYTES as usize {
            return Err(Error::InvalidName);
        }
        if gap {
            out[n] = b' ';
            n += 1;
            gap = false;
        }
        out[n] = b.to_ascii_lowercase();
        n += 1;
    }
    if (n as u32) < NAME_MIN_BYTES {
        return Err(Error::InvalidName);
    }
    Ok(String::from_bytes(e, &out[..n]))
}

fn admin(e: &Env) -> Address {
    e.storage().instance().get(&Key::Admin).unwrap()
}

fn bump_instance(e: &Env) {
    e.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn bump_pair(e: &Env, name: &String, treasury: &Address) {
    let p = e.storage().persistent();
    p.extend_ttl(&Key::Name(name.clone()), TTL_THRESHOLD, TTL_EXTEND_TO);
    p.extend_ttl(&Key::Of(treasury.clone()), TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn holder(e: &Env, name: &String) -> Option<Address> {
    e.storage().persistent().get(&Key::Name(name.clone()))
}

fn name_of_treasury(e: &Env, treasury: &Address) -> Option<String> {
    e.storage().persistent().get(&Key::Of(treasury.clone()))
}

fn put(e: &Env, name: &String, treasury: &Address) {
    let p = e.storage().persistent();
    p.set(&Key::Name(name.clone()), treasury);
    p.set(&Key::Of(treasury.clone()), name);
    bump_pair(e, name, treasury);
}

#[contract]
pub struct Registry;

#[contractimpl]
impl Registry {
    pub fn __constructor(e: Env, admin: Address) {
        e.storage().instance().set(&Key::Admin, &admin);
        bump_instance(&e);
    }

    // ---------- views ----------
    pub fn admin(e: Env) -> Address {
        admin(&e)
    }

    /// The canonical form used as key (for display / parity checks).
    pub fn normalize(e: Env, name: String) -> Result<String, Error> {
        normalize_name(&e, &name)
    }

    pub fn is_taken(e: Env, name: String) -> Result<bool, Error> {
        let n = normalize_name(&e, &name)?;
        Ok(holder(&e, &n).is_some())
    }

    pub fn owner_of(e: Env, name: String) -> Result<Option<Address>, Error> {
        let n = normalize_name(&e, &name)?;
        Ok(holder(&e, &n))
    }

    /// Normalized name this treasury holds.
    pub fn name_of(e: Env, treasury: Address) -> Option<String> {
        name_of_treasury(&e, &treasury)
    }

    // ---------- admin ----------
    /// Reserve `name` for `treasury`. Called by the treasury constructor (admin = the deployer, whose auth covers the whole
    /// deploy transaction) and by the admin for legacy treasuries that were deployed without a registry.
    pub fn claim(e: Env, name: String, treasury: Address) -> Result<(), Error> {
        admin(&e).require_auth();
        let n = normalize_name(&e, &name)?;
        if holder(&e, &n).is_some() {
            return Err(Error::NameTaken);
        }
        if name_of_treasury(&e, &treasury).is_some() {
            return Err(Error::AlreadyRegistered);
        }
        put(&e, &n, &treasury);
        events::Claimed { name: n, treasury }.publish(&e);
        bump_instance(&e);
        Ok(())
    }

    /// Free a name (e.g. a legacy treasury that was renamed without telling us, or an abandoned deploy).
    pub fn release(e: Env, name: String) -> Result<(), Error> {
        admin(&e).require_auth();
        let n = normalize_name(&e, &name)?;
        let t = holder(&e, &n).ok_or(Error::NotFound)?;
        e.storage().persistent().remove(&Key::Name(n.clone()));
        e.storage().persistent().remove(&Key::Of(t));
        events::Released { name: n }.publish(&e);
        bump_instance(&e);
        Ok(())
    }

    pub fn set_admin(e: Env, new_admin: Address) {
        admin(&e).require_auth();
        e.storage().instance().set(&Key::Admin, &new_admin);
        bump_instance(&e);
    }

    // ---------- treasury only ----------
    /// Move `treasury`'s claim to `new_name`, atomically: the old name is free afterwards, and on error nothing changes.
    /// Auth is the TREASURY's own (the treasury contract calls this from `set_name`), so nobody can rename someone else's claim.
    /// Renaming to a spelling that normalizes to the treasury's current name (e.g. only capitalisation) is allowed.
    pub fn rename(e: Env, treasury: Address, new_name: String) -> Result<(), Error> {
        treasury.require_auth();
        let old = name_of_treasury(&e, &treasury).ok_or(Error::NotRegistered)?;
        let n = normalize_name(&e, &new_name)?;
        if n == old {
            bump_pair(&e, &n, &treasury);
            return Ok(());
        }
        if holder(&e, &n).is_some() {
            return Err(Error::NameTaken);
        }
        e.storage().persistent().remove(&Key::Name(old.clone()));
        put(&e, &n, &treasury);
        events::Renamed {
            treasury,
            old_name: old,
            name: n,
        }
        .publish(&e);
        bump_instance(&e);
        Ok(())
    }

    // ---------- anyone ----------
    /// Keep a name's entries alive (persistent entries expire without TTL bumps). Anyone may call; changes nothing else.
    pub fn extend(e: Env, name: String) -> Result<(), Error> {
        let n = normalize_name(&e, &name)?;
        let t = holder(&e, &n).ok_or(Error::NotFound)?;
        bump_pair(&e, &n, &t);
        bump_instance(&e);
        Ok(())
    }
}

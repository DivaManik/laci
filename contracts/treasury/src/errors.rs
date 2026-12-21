use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotOwner = 1,
    InvalidParams = 2,
    Paused = 3,
    NothingToDo = 4,
    Insufficient = 5,
    VaultError = 6,
    Overflow = 7,
    BadAmount = 8,
    InvalidName = 9,
    /// Another treasury already holds this name (case/whitespace-insensitive, see contracts/registry).
    NameTaken = 10,
    /// `set_vault`: the current vault still holds shares of this treasury (run `vault_withdraw_all` first so no money is stranded).
    VaultNotEmpty = 11,
    /// `set_vault`: the new vault is not a single-asset vault of this treasury's USDC.
    VaultMismatch = 12,
}

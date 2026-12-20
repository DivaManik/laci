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
}

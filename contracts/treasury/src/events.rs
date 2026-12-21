use soroban_sdk::{contractevent, Address, BytesN, String};

use crate::params::Params;

#[contractevent(topics = ["swept"])]
pub struct Swept {
    #[topic]
    pub nonce: u64,
    pub amount: i128,
    pub op_before: i128,
    pub op_after: i128,
    pub vault_value_after: i128,
}

#[contractevent(topics = ["refilled"])]
pub struct Refilled {
    #[topic]
    pub nonce: u64,
    pub amount: i128,
    pub shares_burned: i128,
    pub op_before: i128,
    pub op_after: i128,
}

#[contractevent(topics = ["exit"])]
pub struct Exit {
    #[topic]
    pub nonce: u64,
    pub amount: i128,
    pub shares_burned: i128,
}

#[contractevent(topics = ["withdraw"])]
pub struct Withdraw {
    #[topic]
    pub reference: u64,
    pub to: Address,
    pub amount: i128,
    pub pulled_from_vault: i128,
}

#[contractevent(topics = ["refund"])]
pub struct Refund {
    #[topic]
    pub invoice_id: u64,
    pub to: Address,
    pub amount: i128,
    pub pulled_from_vault: i128,
}

#[contractevent(topics = ["params"])]
pub struct ParamsSet {
    pub params: Params,
}

#[contractevent(topics = ["paused"])]
pub struct PausedSet {
    pub paused: bool,
}

#[contractevent(topics = ["vault"])]
pub struct VaultChanged {
    #[topic]
    pub nonce: u64,
    pub old_vault: Address,
    pub new_vault: Address,
}

#[contractevent(topics = ["upgraded"])]
pub struct Upgraded {
    #[topic]
    pub nonce: u64,
    pub wasm_hash: BytesN<32>,
}

#[contractevent(topics = ["name"])]
pub struct NameChanged {
    #[topic]
    pub nonce: u64,
    pub name: String,
}

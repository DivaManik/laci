use soroban_sdk::{contractevent, Address, String};

#[contractevent(topics = ["claimed"])]
pub struct Claimed {
    pub name: String,
    pub treasury: Address,
}

#[contractevent(topics = ["renamed"])]
pub struct Renamed {
    #[topic]
    pub treasury: Address,
    pub old_name: String,
    pub name: String,
}

#[contractevent(topics = ["released"])]
pub struct Released {
    pub name: String,
}

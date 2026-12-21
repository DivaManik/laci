//! Unit tests T-C-01..T-C-20 (spec 7.11). Uses the 🧪 mock-vault (unit tests only) + a real SAC from the test env.
extern crate std;

use crate::{params, Action, Balances, Config, Error, Params, Treasury, TreasuryClient};
use mock_vault::MockVault;
use registry::{Registry, RegistryClient};
use soroban_sdk::{
    testutils::{Address as _, Events as _},
    token::{StellarAssetClient, TokenClient},
    xdr, Address, Env, IntoVal, String,
};

const U: i128 = 10_000_000; // 1 USDC in stroops
fn usd(n: i128) -> i128 {
    n * U
}

/// "Seimbang", W = 500: target 500, refill < 250, sweep > 750, min_action 10 (spec 7.10).
fn balanced() -> Params {
    Params {
        target_op: usd(500),
        refill_below: usd(250),
        sweep_above: usd(750),
        min_action: usd(10),
        max_in_vault: 0,
    }
}

struct Ctx<'a> {
    env: Env,
    owner: Address,
    sac: StellarAssetClient<'a>,
    usdc: TokenClient<'a>,
    vault: Address,
    t: TreasuryClient<'a>,
    reg: RegistryClient<'a>,
}

fn setup_with<'a>(p: Params) -> Ctx<'a> {
    let env = Env::default();
    env.mock_all_auths_allowing_non_root_auth();
    let admin = Address::generate(&env);
    let owner = Address::generate(&env);
    let sac_contract = env.register_stellar_asset_contract_v2(admin);
    let usdc_addr = sac_contract.address();
    let vault = env.register(MockVault, (usdc_addr.clone(),));
    let reg_id = env.register(Registry, (Address::generate(&env),));
    let id = env.register(
        Treasury,
        (
            owner.clone(),
            usdc_addr.clone(),
            vault.clone(),
            p,
            String::from_str(&env, "Kopi Nusantara"),
            reg_id.clone(),
        ),
    );
    Ctx {
        reg: RegistryClient::new(&env, &reg_id),
        sac: StellarAssetClient::new(&env, &usdc_addr),
        usdc: TokenClient::new(&env, &usdc_addr),
        t: TreasuryClient::new(&env, &id),
        env,
        owner,
        vault,
    }
}
fn setup<'a>() -> Ctx<'a> {
    setup_with(balanced())
}

impl<'a> Ctx<'a> {
    /// Simulates an inbound payment (e.g. via a W-address): SAC credits the treasury, no treasury code runs.
    fn pay(&self, amount: i128) {
        self.sac.mint(&self.t.address, &amount);
    }
    /// Simulates vault yield: assets appear in the vault, share price rises.
    fn yield_(&self, amount: i128) {
        self.sac.mint(&self.vault, &amount);
    }
    fn bal(&self) -> Balances {
        self.t.balances()
    }
    /// Drop all mocked auths: from now on calls only succeed if the contracts authorise them for real.
    fn no_mock_auth(&self) {
        self.env.set_auths(&[]);
    }
    fn mock_auth(&self) {
        self.env.mock_all_auths_allowing_non_root_auth();
    }
}

/// (topic0 symbol, topic1 u64) of the last contract event of the last invocation.
fn last_event(env: &Env) -> (std::string::String, Option<u64>) {
    let all = env.events().all();
    let ev = all.events().last().expect("no event");
    let xdr::ContractEventBody::V0(b) = &ev.body;
    let sym = match &b.topics[0] {
        xdr::ScVal::Symbol(s) => std::string::String::from_utf8(s.0.to_vec()).unwrap(),
        other => panic!("topic0 not symbol: {other:?}"),
    };
    let id = b.topics.get(1).and_then(|t| {
        if let xdr::ScVal::U64(n) = t {
            Some(*n)
        } else {
            None
        }
    });
    (sym, id)
}

// ---------------------------------------------------------------- T-C-01 / T-C-02
#[test]
fn t_c_01_constructor_valid_params() {
    let c = setup();
    assert_eq!(
        c.t.config(),
        Config {
            owner: c.owner.clone(),
            usdc: c.usdc.address.clone(),
            vault: c.vault.clone(),
            params: balanced(),
            paused: false
        }
    );
    assert_eq!(c.t.owner(), c.owner);
    assert_eq!(
        c.bal(),
        Balances {
            op: 0,
            vault_shares: 0,
            vault_value: 0,
            total: 0
        }
    );
}

fn p(target: i128, refill: i128, sweep: i128, min: i128, max: i128) -> Params {
    Params {
        target_op: target,
        refill_below: refill,
        sweep_above: sweep,
        min_action: min,
        max_in_vault: max,
    }
}

#[test]
fn t_c_02_invalid_params_rejected() {
    let bad = [
        p(usd(500), usd(500), usd(750), usd(10), 0), // refill == target
        p(usd(500), usd(600), usd(750), usd(10), 0), // refill > target
        p(usd(500), usd(250), usd(500), usd(10), 0), // target == sweep
        p(usd(500), usd(250), usd(400), usd(10), 0), // target > sweep
        p(usd(500), usd(250), usd(750), 0, 0),       // min_action = 0
        p(usd(500), usd(250), usd(750), -1, 0),      // min_action < 0
        p(usd(500), -1, usd(750), usd(10), 0),       // negative refill_below
        p(usd(500), usd(250), usd(750), usd(10), -1), // negative max_in_vault
    ];
    let c = setup();
    for (i, b) in bad.iter().enumerate() {
        // pure validation
        assert_eq!(params::validate(b), Err(Error::InvalidParams), "case {i}");
        // constructor path
        let args = (
            c.owner.clone(),
            c.usdc.address.clone(),
            c.vault.clone(),
            b.clone(),
            String::from_str(&c.env, "Kopi Nusantara"),
            c.reg.address.clone(),
        );
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            c.env.register(Treasury, args)
        }));
        assert!(r.is_err(), "constructor accepted bad params, case {i}");
        // owner set_params path
        assert_eq!(
            c.t.try_set_params(b),
            Err(Ok(Error::InvalidParams)),
            "case {i}"
        );
    }
    // refill_below = 0 is allowed
    assert!(params::validate(&p(usd(500), 0, usd(750), usd(10), 0)).is_ok());
    // state unchanged by the failed set_params
    assert_eq!(c.t.config().params, balanced());
}

// ---------------------------------------------------------------- preview T-C-03..08
#[test]
fn t_c_03_preview_in_range_is_none() {
    let c = setup();
    c.pay(usd(500));
    assert_eq!(c.t.preview(), Action::None);
    // exact boundaries are inside the range
    let c = setup();
    c.pay(usd(750));
    assert_eq!(c.t.preview(), Action::None);
    let c = setup();
    c.pay(usd(250));
    assert_eq!(c.t.preview(), Action::None);
}

#[test]
fn t_c_04_preview_sweep_1500() {
    let c = setup();
    c.pay(usd(1500));
    assert_eq!(c.t.preview(), Action::Sweep(usd(1000)));
}

#[test]
fn t_c_05_preview_max_in_vault_caps_sweep() {
    let mut pp = balanced();
    pp.max_in_vault = usd(300);
    let c = setup_with(pp);
    c.pay(usd(600)); // > 750? no -> in range; use 800 to trigger
    assert_eq!(c.t.preview(), Action::None);
    c.pay(usd(200)); // op 800 -> Sweep(min(300, 300-0)) = 300
    assert_eq!(c.t.preview(), Action::Sweep(usd(300)));
    c.t.sweep();
    // vault holds 300 (== cap). op = 500. Add 400 -> op 900 > 750 but room = 0 -> None
    c.pay(usd(400));
    assert_eq!(c.bal().vault_value, usd(300));
    assert_eq!(c.t.preview(), Action::None);
    // raise cap to 450 via owner -> room 150, x = min(400, 150)
    let mut p2 = balanced();
    p2.max_in_vault = usd(450);
    c.t.set_params(&p2);
    assert_eq!(c.t.preview(), Action::Sweep(usd(150)));
}

#[test]
fn t_c_06_preview_refill_100_with_1000_in_vault() {
    let c = setup();
    c.pay(usd(1500));
    c.t.sweep(); // op 500, vault 1000
    c.t.withdraw(&Address::generate(&c.env), &usd(400), &1);
    assert_eq!(c.bal().op, usd(100));
    assert_eq!(c.bal().vault_value, usd(1000));
    assert_eq!(c.t.preview(), Action::Refill(usd(400)));
}

#[test]
fn t_c_07_preview_refill_but_vault_empty_is_none() {
    let c = setup();
    c.pay(usd(100));
    assert_eq!(c.t.preview(), Action::None);
}

#[test]
fn t_c_08_action_below_min_action_ignored() {
    let mut pp = balanced();
    pp.min_action = usd(300);
    let c = setup_with(pp);
    c.pay(usd(760)); // sweep x = 260 < 300
    assert_eq!(c.t.preview(), Action::None);
    // refill side: vault holds little
    let c2 = setup();
    c2.pay(usd(1500));
    c2.t.sweep(); // vault 1000, op 500
    c2.t.withdraw(&Address::generate(&c2.env), &usd(500), &2); // op 0
                                                               // refill x = min(500, 1000) = 500 >= 10 -> Refill
    assert_eq!(c2.t.preview(), Action::Refill(usd(500)));
    // tiny vault: vault 5 USDC < min_action -> None
    let c3 = setup();
    c3.pay(usd(755)); // x = 255 -> sweep 255
    c3.t.sweep();
    c3.t.withdraw(&Address::generate(&c3.env), &usd(500), &3); // op 0; vault 255 -> Refill(255)
    assert_eq!(c3.t.preview(), Action::Refill(usd(255)));
}

// ---------------------------------------------------------------- sweep / refill
#[test]
fn t_c_09_sweep_is_permissionless_and_moves_to_vault() {
    let c = setup();
    c.pay(usd(1500));
    // NO mocked auth: nobody signs. Only the contract's own authorize_as_current_contract entries may satisfy the
    // vault's nested `usdc.transfer(treasury -> vault)`; this proves the auth shape inside the unit test.
    c.no_mock_auth();
    let x = c.t.sweep();
    let ev = last_event(&c.env); // capture before any further call resets the event buffer
    assert_eq!(x, usd(1000));
    let b = c.bal();
    assert_eq!(b.op, usd(500)); // back to target
    assert!(b.vault_shares > 0);
    assert_eq!(b.vault_value, usd(1000));
    assert_eq!(b.total, usd(1500));
    assert_eq!(ev, ("swept".into(), Some(1)));
}

#[test]
fn t_c_10_sweep_nothing_to_do_leaves_state() {
    let c = setup();
    c.pay(usd(500));
    let before = c.bal();
    assert_eq!(c.t.try_sweep(), Err(Ok(Error::NothingToDo)));
    assert_eq!(c.bal(), before);
    assert_eq!(c.t.try_refill(), Err(Ok(Error::NothingToDo)));
    assert_eq!(c.bal(), before);
}

#[test]
fn t_c_11_refill_brings_op_to_target_within_tolerance() {
    let c = setup();
    c.pay(usd(1500));
    c.t.sweep();
    c.yield_(usd(100)); // price per share > 1 (vault 1100 for 1000 deposited)
    c.t.withdraw(&Address::generate(&c.env), &usd(450), &7); // op 50
    assert_eq!(c.bal().op, usd(50));
    let Action::Refill(x) = c.t.preview() else {
        panic!("expected refill")
    };
    assert_eq!(x, usd(450)); // target 500 - op 50
    c.no_mock_auth(); // permissionless
    let got = c.t.refill();
    let ev = last_event(&c.env);
    let op = c.bal().op;
    let tol = usd(500) / 1000; // 0.1%
    assert!((op - usd(500)).abs() <= tol, "op={op}");
    assert!((got - usd(450)).abs() <= tol, "got={got}");
    assert_eq!(ev, ("refilled".into(), Some(2)));
}

#[test]
fn t_c_11b_refill_limited_by_vault_takes_everything() {
    let c = setup();
    c.pay(usd(780)); // sweep 280
    c.t.sweep();
    c.t.withdraw(&Address::generate(&c.env), &usd(500), &8); // op 0, vault 280
    assert_eq!(c.t.preview(), Action::Refill(usd(280)));
    c.t.refill();
    assert_eq!(c.bal().vault_shares, 0);
    assert_eq!(c.bal().op, usd(280));
}

#[test]
fn t_c_12_sweep_refill_blocked_when_paused() {
    let c = setup();
    c.pay(usd(1500));
    c.t.set_paused(&true);
    assert!(c.t.config().paused);
    assert_eq!(c.t.try_sweep(), Err(Ok(Error::Paused)));
    assert_eq!(c.t.try_refill(), Err(Ok(Error::Paused)));
    c.t.set_paused(&false);
    assert_eq!(c.t.sweep(), usd(1000));
}

// ---------------------------------------------------------------- owner money-out
#[test]
fn t_c_13_withdraw_by_non_owner_fails() {
    let c = setup();
    c.pay(usd(500));
    let thief = Address::generate(&c.env);
    c.no_mock_auth();
    assert!(c.t.try_withdraw(&thief, &usd(100), &1).is_err());
    assert!(c.t.try_refund(&thief, &usd(100), &1).is_err());
    assert!(c.t.try_set_params(&balanced()).is_err());
    assert!(c.t.try_set_paused(&true).is_err());
    assert!(c.t.try_vault_withdraw_all().is_err());
    assert_eq!(c.usdc.balance(&thief), 0);
    assert_eq!(c.bal().op, usd(500));
}

#[test]
fn t_c_14_withdraw_more_than_op_pulls_from_vault() {
    let c = setup();
    c.pay(usd(1500));
    c.t.sweep(); // op 500, vault 1000
    c.yield_(usd(10)); // share price != 1
    let supplier = Address::generate(&c.env);
    c.t.withdraw(&supplier, &usd(1200), &42);
    let ev = last_event(&c.env);
    assert_eq!(c.usdc.balance(&supplier), usd(1200)); // exactly `amount`
    let b = c.bal();
    assert!(b.total >= usd(1510) - usd(1200) - 2, "total {}", b.total); // only dust lost
    assert_eq!(ev, ("withdraw".into(), Some(42)));
}

#[test]
fn t_c_15_withdraw_more_than_total_is_insufficient() {
    let c = setup();
    c.pay(usd(1500));
    c.t.sweep();
    let before = c.bal();
    assert_eq!(
        c.t.try_withdraw(&Address::generate(&c.env), &(before.total + 1), &1),
        Err(Ok(Error::Insufficient))
    );
    assert_eq!(c.bal(), before);
}

#[test]
fn t_c_16_withdraw_still_works_when_paused() {
    let c = setup();
    c.pay(usd(1500));
    c.t.sweep(); // op 500, vault 1000
    c.t.set_paused(&true);
    let to = Address::generate(&c.env);
    c.t.withdraw(&to, &usd(700), &1); // pulls 200 from the vault even though paused
    assert_eq!(c.usdc.balance(&to), usd(700));
    assert!(c.t.vault_withdraw_all() > 0); // emergency exit also allowed while paused
}

#[test]
fn t_c_17_refund_event_carries_invoice_id() {
    let c = setup();
    c.pay(usd(500));
    let payer = Address::generate(&c.env);
    c.t.refund(&payer, &usd(50), &1004);
    let ev = last_event(&c.env);
    assert_eq!(c.usdc.balance(&payer), usd(50));
    assert_eq!(ev, ("refund".into(), Some(1004)));
}

#[test]
fn t_c_18_non_positive_amount_is_bad_amount() {
    let c = setup();
    c.pay(usd(500));
    let to = Address::generate(&c.env);
    for a in [0i128, -1, -usd(5)] {
        assert_eq!(c.t.try_withdraw(&to, &a, &1), Err(Ok(Error::BadAmount)));
        assert_eq!(c.t.try_refund(&to, &a, &1), Err(Ok(Error::BadAmount)));
    }
}

#[test]
fn t_c_19_no_money_path_to_other_addresses() {
    // sweep()/refill() take no arguments (compile-time guarantee); additionally verify balances of bystanders stay 0
    // across a full cycle and that only treasury/vault/owner-chosen recipient ever hold funds.
    let c = setup();
    let bystander = Address::generate(&c.env);
    c.pay(usd(1500));
    c.no_mock_auth();
    c.t.sweep();
    c.mock_auth();
    c.t.withdraw(&Address::generate(&c.env), &usd(450), &1);
    c.no_mock_auth();
    c.t.refill();
    assert_eq!(c.usdc.balance(&bystander), 0);
    assert_eq!(c.usdc.balance(&c.owner), 0);
    let total_supply = c.usdc.balance(&c.t.address) + c.usdc.balance(&c.vault) + usd(450);
    assert_eq!(total_supply, usd(1500));
}

#[test]
fn extra_vault_withdraw_all_and_params_event() {
    let c = setup();
    c.pay(usd(1500));
    c.t.sweep();
    assert_eq!(c.t.vault_withdraw_all(), usd(1000));
    let ev = last_event(&c.env);
    assert_eq!(c.bal().vault_shares, 0);
    assert_eq!(c.bal().op, usd(1500));
    assert_eq!(ev.0, "exit");
    assert_eq!(c.t.try_vault_withdraw_all(), Err(Ok(Error::NothingToDo)));
    c.t.set_params(&balanced());
    assert_eq!(last_event(&c.env).0, "params");
}

// ---------------------------------------------------------------- store name (T-C-21..25)
fn nm(c: &Ctx, s: &str) -> String {
    String::from_str(&c.env, s)
}

fn try_register(c: &Ctx, name: String) -> bool {
    let args = (
        c.owner.clone(),
        c.usdc.address.clone(),
        c.vault.clone(),
        balanced(),
        name,
        c.reg.address.clone(),
    );
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        c.env.register(Treasury, args)
    }))
    .is_ok()
}

#[test]
fn t_c_21_name_stored_by_constructor_and_config_shape_unchanged() {
    let c = setup();
    assert_eq!(c.t.name(), nm(&c, "Kopi Nusantara"));
    // Config keeps its old 5-field shape (old deployed treasuries are decoded with it)
    assert_eq!(
        c.t.config(),
        Config {
            owner: c.owner.clone(),
            usdc: c.usdc.address.clone(),
            vault: c.vault.clone(),
            params: balanced(),
            paused: false
        }
    );
    // boundaries: 2 and 64 bytes accepted; multi-byte UTF-8 counts bytes
    assert!(try_register(&c, nm(&c, "ab")));
    assert!(try_register(&c, nm(&c, &"a".repeat(64))));
    assert!(try_register(&c, nm(&c, "Warung Kopi \u{2615} Nusantara")));
}

#[test]
fn t_c_22_invalid_name_length_rejected() {
    let c = setup();
    // constructor
    assert!(!try_register(&c, nm(&c, "")), "empty");
    assert!(!try_register(&c, nm(&c, "a")), "1 byte");
    assert!(!try_register(&c, nm(&c, &"a".repeat(65))), "65 bytes");
    // set_name; the last case is 66 bytes (33 two-byte chars) although only 33 characters
    for bad in ["", "a", &"a".repeat(65), &"\u{e9}".repeat(33)] {
        assert_eq!(c.t.try_set_name(&nm(&c, bad)), Err(Ok(Error::InvalidName)));
    }
    assert_eq!(
        c.t.name(),
        nm(&c, "Kopi Nusantara"),
        "failed set_name leaves state"
    );
    c.t.set_name(&nm(&c, "ab"));
    c.t.set_name(&nm(&c, &"a".repeat(64)));
}

#[test]
fn t_c_23_set_name_owner_only() {
    let c = setup();
    c.no_mock_auth();
    assert!(c.t.try_set_name(&nm(&c, "Toko Maling")).is_err());
    assert_eq!(c.t.name(), nm(&c, "Kopi Nusantara"));
    // with the owner's authorisation (and only it) the call goes through
    c.env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &c.owner,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &c.t.address,
            fn_name: "set_name",
            args: (nm(&c, "Toko Resmi"),).into_val(&c.env),
            sub_invokes: &[],
        },
    }]);
    c.t.set_name(&nm(&c, "Toko Resmi"));
    assert_eq!(c.t.name(), nm(&c, "Toko Resmi"));
}

#[test]
fn t_c_24_set_name_changes_name_and_emits_event() {
    let c = setup();
    c.pay(usd(1500));
    c.t.sweep(); // nonce 1
    c.t.set_name(&nm(&c, "Kopi Baru"));
    assert_eq!(last_event(&c.env), ("name".into(), Some(2))); // events() = last invocation only
    assert_eq!(c.t.name(), nm(&c, "Kopi Baru"));
    c.t.set_name(&nm(&c, "Kopi Terbaru"));
    assert_eq!(last_event(&c.env), ("name".into(), Some(3)));
    assert_eq!(c.t.name(), nm(&c, "Kopi Terbaru"));
}

#[test]
fn t_c_25_name_does_not_affect_sweep_refill_withdraw() {
    let run = |rename: bool| {
        let c = setup();
        c.pay(usd(1500));
        if rename {
            c.t.set_name(&nm(&c, "Nama Lain"));
        }
        let swept = c.t.sweep();
        if rename {
            c.t.set_name(&nm(&c, "Nama Ketiga"));
        }
        let to = Address::generate(&c.env);
        c.t.withdraw(&to, &usd(450), &1);
        let pre = c.t.preview();
        let refilled = c.t.refill();
        (
            swept,
            pre,
            refilled,
            c.bal(),
            c.usdc.balance(&to),
            c.t.config(),
        )
    };
    let (a, b) = (run(false), run(true));
    assert_eq!(a.0, b.0);
    assert_eq!(a.1, b.1);
    assert_eq!(a.2, b.2);
    assert_eq!(a.3, b.3);
    assert_eq!(a.4, b.4);
    assert_eq!(a.5, b.5);
}

// ---------------------------------------------------------------- T-C-20 property test
struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        self.0 >> 33
    }
}

#[test]
fn t_c_20_property_conservation_over_200_random_steps() {
    let c = setup();
    let mut rng = Lcg(0xC0FFEE);
    let mut total_in: i128 = 0;
    let mut total_out: i128 = 0;
    let mut yield_in: i128 = 0;
    for step in 0..200 {
        match rng.next() % 5 {
            0 => {
                let a = usd((rng.next() % 900 + 1) as i128);
                c.pay(a);
                total_in += a;
            }
            1 => {
                let _ = c.t.try_sweep();
            }
            2 => {
                let _ = c.t.try_refill();
            }
            3 => {
                let b = c.bal();
                if b.total > 0 {
                    let a = ((rng.next() as i128) % b.total).max(1);
                    let to = Address::generate(&c.env);
                    c.t.withdraw(&to, &a, &(step as u64));
                    assert_eq!(c.usdc.balance(&to), a, "exact payout at step {step}");
                    total_out += a;
                }
            }
            _ => {
                // yield accrues to the vault only if we hold shares (else it would be an unrelated donation)
                if c.bal().vault_shares > 0 {
                    let a = usd((rng.next() % 5 + 1) as i128);
                    c.yield_(a);
                    yield_in += a;
                }
            }
        }
        let b = c.bal();
        let expected = total_in + yield_in - total_out;
        let tol = expected / 1000 + 3; // 0.1% + dust
        assert!(
            (b.total - expected).abs() <= tol,
            "step {step}: total={} expected={expected}",
            b.total
        );
        assert!(b.op >= 0 && b.vault_value >= 0);
    }
}

// ---------------------------------------------------------------- unique names via the registry (T-NAME-01..08)
/// Deploy another treasury (same registry) with `name`; the error is the treasury's own (`Error`), not a panic.
fn try_deploy(c: &Ctx, name: &str) -> Result<Address, Error> {
    let args = (
        Address::generate(&c.env),
        c.usdc.address.clone(),
        c.vault.clone(),
        balanced(),
        nm(c, name),
        c.reg.address.clone(),
    );
    // `Env::register` panics on a failing constructor; the panic text carries the contract error code.
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        c.env.register(Treasury, args)
    }))
    .map_err(|p| {
        let msg = p
            .downcast_ref::<std::string::String>()
            .cloned()
            .or_else(|| p.downcast_ref::<&str>().map(|s| (*s).into()))
            .unwrap_or_default();
        if msg.contains("#10") {
            Error::NameTaken
        } else if msg.contains("#9") {
            Error::InvalidName
        } else {
            panic!("unexpected failure: {msg}")
        }
    })
}

#[test]
fn t_name_01_constructor_claims_the_name_in_the_registry() {
    let c = setup();
    assert_eq!(c.t.registry(), c.reg.address);
    assert!(c.reg.is_taken(&nm(&c, "Kopi Nusantara")));
    assert_eq!(
        c.reg.owner_of(&nm(&c, "kopi nusantara")),
        Some(c.t.address.clone())
    );
    assert_eq!(c.reg.name_of(&c.t.address), Some(nm(&c, "kopi nusantara")));
}

#[test]
fn t_name_02_duplicate_name_fails_the_deploy_with_name_taken() {
    let c = setup();
    for dup in [
        "Kopi Nusantara",
        "KOPI NUSANTARA",
        "  kopi   nusantara ",
        "Kopi\tNusantara",
    ] {
        assert_eq!(try_deploy(&c, dup), Err(Error::NameTaken), "{dup:?}");
    }
    assert!(try_deploy(&c, "Kopi Nusantara 2").is_ok());
}

#[test]
fn t_name_03_invalid_length_is_still_invalid_name_not_name_taken() {
    let c = setup();
    assert_eq!(try_deploy(&c, "a"), Err(Error::InvalidName));
    assert_eq!(try_deploy(&c, &"a".repeat(65)), Err(Error::InvalidName));
}

#[test]
fn t_name_04_set_name_to_a_taken_name_fails_and_changes_nothing() {
    let c = setup();
    try_deploy(&c, "Toko Lain").unwrap();
    assert_eq!(
        c.t.try_set_name(&nm(&c, "TOKO  LAIN")),
        Err(Ok(Error::NameTaken))
    );
    assert_eq!(c.t.name(), nm(&c, "Kopi Nusantara"));
    assert!(
        c.reg.is_taken(&nm(&c, "Kopi Nusantara")),
        "still holds its old claim"
    );
    assert!(c.reg.owner_of(&nm(&c, "Toko Lain")).is_some());
    assert_ne!(
        c.reg.owner_of(&nm(&c, "Toko Lain")),
        Some(c.t.address.clone())
    );
}

#[test]
fn t_name_05_set_name_moves_the_claim_old_name_is_free_for_others() {
    let c = setup();
    c.t.set_name(&nm(&c, "Kopi Baru"));
    assert!(
        !c.reg.is_taken(&nm(&c, "Kopi Nusantara")),
        "old name is free"
    );
    assert_eq!(
        c.reg.owner_of(&nm(&c, "Kopi Baru")),
        Some(c.t.address.clone())
    );
    assert!(
        try_deploy(&c, "kopi nusantara").is_ok(),
        "another shop can now take the old name"
    );
    // the first treasury cannot take it back
    assert_eq!(
        c.t.try_set_name(&nm(&c, "Kopi Nusantara")),
        Err(Ok(Error::NameTaken))
    );
}

#[test]
fn t_name_06_set_name_may_only_change_capitalisation_of_own_name() {
    let c = setup();
    c.t.set_name(&nm(&c, "KOPI NUSANTARA"));
    assert_eq!(c.t.name(), nm(&c, "KOPI NUSANTARA"));
    assert_eq!(
        c.reg.owner_of(&nm(&c, "kopi nusantara")),
        Some(c.t.address.clone())
    );
}

#[test]
fn t_name_07_deploy_without_registry_admin_auth_fails_nobody_can_squat() {
    let c = setup();
    c.no_mock_auth(); // the registry admin does not authorise this deploy
    let args = (
        Address::generate(&c.env),
        c.usdc.address.clone(),
        c.vault.clone(),
        balanced(),
        nm(&c, "Squatted"),
        c.reg.address.clone(),
    );
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| c
        .env
        .register(Treasury, args)))
    .is_err());
    c.mock_auth();
    assert!(!c.reg.is_taken(&nm(&c, "Squatted")));
}

#[test]
fn t_name_08_rename_does_not_touch_money_and_emits_name_event() {
    let c = setup();
    c.pay(usd(1500));
    c.t.sweep(); // nonce 1
    c.t.set_name(&nm(&c, "Kopi Baru"));
    assert_eq!(
        last_event(&c.env),
        ("name".into(), Some(2)),
        "treasury event shape unchanged (backend reads it)"
    );
    assert_eq!(c.bal().total, usd(1500));
}

// ---------------------------------------------------------------- T-C-26.. set_vault / upgrade (wasm v2, spec 7.13)
fn mock_vault_of(c: &Ctx, asset: &Address) -> Address {
    c.env.register(MockVault, (asset.clone(),))
}

#[test]
fn t_c_26_set_vault_owner_only() {
    let c = setup();
    let v2 = mock_vault_of(&c, &c.usdc.address);
    c.no_mock_auth();
    assert!(c.t.try_set_vault(&v2).is_err());
    assert_eq!(c.t.config().vault, c.vault);
    c.env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &c.owner,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &c.t.address,
            fn_name: "set_vault",
            args: (v2.clone(),).into_val(&c.env),
            sub_invokes: &[],
        },
    }]);
    c.t.set_vault(&v2);
    assert_eq!(c.t.config().vault, v2);
}

#[test]
fn t_c_27_set_vault_refused_while_the_old_vault_holds_shares_then_allowed_after_exit() {
    let c = setup();
    c.pay(usd(1500));
    c.t.sweep(); // 1000 into the old vault
    let v2 = mock_vault_of(&c, &c.usdc.address);
    assert_eq!(
        c.t.try_set_vault(&v2).unwrap_err().unwrap(),
        Error::VaultNotEmpty
    );
    assert_eq!(c.t.config().vault, c.vault);
    let before = c.bal().total;
    c.t.vault_withdraw_all();
    assert_eq!(c.bal().vault_shares, 0);
    c.t.set_vault(&v2);
    assert_eq!(c.t.config().vault, v2);
    // nothing was lost on the way (the vault rounds at most a few stroops)
    assert!(
        before - c.bal().total <= 2,
        "lost {}",
        before - c.bal().total
    );
}

#[test]
fn t_c_28_after_set_vault_sweep_and_refill_use_the_new_vault_only() {
    let c = setup();
    let v2 = mock_vault_of(&c, &c.usdc.address);
    c.t.set_vault(&v2);
    c.pay(usd(1500));
    assert_eq!(c.t.sweep(), usd(1000));
    assert!(mock_vault::MockVaultClient::new(&c.env, &v2).balance(&c.t.address) > 0);
    assert_eq!(c.usdc.balance(&v2), usd(1000));
    assert_eq!(
        c.usdc.balance(&c.vault),
        0,
        "the old vault is never touched again"
    );
    assert_eq!(c.bal().vault_value, usd(1000));
    // drop below the refill limit, the keeper pulls from the NEW vault
    c.t.withdraw(&Address::generate(&c.env), &usd(300), &1);
    c.t.withdraw(&Address::generate(&c.env), &usd(200), &2);
    let pre = c.t.preview();
    assert!(matches!(pre, Action::Refill(_)), "{pre:?}");
    c.t.refill();
    assert!(c.usdc.balance(&v2) < usd(1000));
    assert_eq!(c.usdc.balance(&c.vault), 0);
}

#[test]
fn t_c_29_set_vault_rejects_same_vault_other_asset_and_non_vaults() {
    let c = setup();
    assert_eq!(
        c.t.try_set_vault(&c.vault).unwrap_err().unwrap(),
        Error::NothingToDo
    );
    // a vault of ANOTHER asset must be refused: its deposit()/withdraw() would not be USDC
    let other_asset = c
        .env
        .register_stellar_asset_contract_v2(Address::generate(&c.env))
        .address();
    let wrong = mock_vault_of(&c, &other_asset);
    assert_eq!(
        c.t.try_set_vault(&wrong).unwrap_err().unwrap(),
        Error::VaultMismatch
    );
    // an address that is not a vault at all (no get_assets) fails; nothing changes
    assert!(c.t.try_set_vault(&Address::generate(&c.env)).is_err());
    assert!(c.t.try_set_vault(&c.usdc.address).is_err());
    assert_eq!(c.t.config().vault, c.vault);
}

#[test]
fn t_c_30_set_vault_emits_event_keeps_params_name_registry_and_works_while_paused() {
    let c = setup();
    c.pay(usd(1500));
    c.t.sweep(); // nonce 1
    c.t.vault_withdraw_all(); // nonce 2
    c.t.set_paused(&true);
    let cfg0 = c.t.config();
    let (name0, reg0) = (c.t.name(), c.t.registry());
    let v2 = mock_vault_of(&c, &c.usdc.address);
    c.t.set_vault(&v2);
    assert_eq!(last_event(&c.env), ("vault".into(), Some(3)));
    let cfg1 = c.t.config();
    assert_eq!(cfg1.vault, v2);
    assert_eq!(
        (cfg1.owner, cfg1.usdc, cfg1.params, cfg1.paused),
        (cfg0.owner, cfg0.usdc, cfg0.params, cfg0.paused)
    );
    assert_eq!((c.t.name(), c.t.registry()), (name0, reg0));
    // the owner's exit paths still work after the switch (withdraw is not blocked by pause)
    c.t.withdraw(&Address::generate(&c.env), &usd(100), &9);
}

#[test]
fn t_c_31_upgrade_owner_only() {
    let c = setup();
    let h = soroban_sdk::BytesN::from_array(&c.env, &[7u8; 32]);
    c.no_mock_auth();
    assert!(c.t.try_upgrade(&h).is_err());
    // with the owner's auth the call is accepted up to the host: an unknown wasm hash is refused there, never silently ignored
    c.mock_auth();
    assert!(c.t.try_upgrade(&h).is_err());
    assert_eq!(c.t.config().vault, c.vault);
}

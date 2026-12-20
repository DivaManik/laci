//! Registry tests (T-REG-01..). Treasury-side integration (constructor claims, set_name renames) is in contracts/treasury (T-NAME-*).
extern crate std;

use crate::{Error, Registry, RegistryClient, DAY_LEDGERS};
use soroban_sdk::{
    testutils::{storage::Persistent as _, Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    Address, Env, IntoVal, String,
};
use std::string::String as Std;
use std::vec::Vec;

struct Ctx<'a> {
    env: Env,
    r: RegistryClient<'a>,
}

fn setup<'a>() -> Ctx<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let id = env.register(Registry, (admin.clone(),));
    Ctx {
        r: RegistryClient::new(&env, &id),
        env,
    }
}

impl<'a> Ctx<'a> {
    fn s(&self, v: &str) -> String {
        String::from_str(&self.env, v)
    }
    fn t(&self) -> Address {
        Address::generate(&self.env)
    }
    fn claim(&self, name: &str) -> Address {
        let t = self.t();
        self.r.claim(&self.s(name), &t);
        t
    }
    fn taken(&self, name: &str) -> bool {
        self.r.is_taken(&self.s(name))
    }
}

fn unescape(s: &str) -> Std {
    let mut out = Std::new();
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match it.next().unwrap() {
            't' => out.push('\t'),
            'n' => out.push('\n'),
            'r' => out.push('\r'),
            '\\' => out.push('\\'),
            'u' => {
                assert_eq!(it.next(), Some('{'));
                let hex: Std = it.by_ref().take_while(|&c| c != '}').collect();
                out.push(char::from_u32(u32::from_str_radix(&hex, 16).unwrap()).unwrap());
            }
            other => panic!("bad escape \\{other}"),
        }
    }
    out
}

/// (input, expected) from the vector file shared with packages/shared; None = invalid name.
fn vectors() -> Vec<(Std, Option<Std>)> {
    include_str!("../../../packages/shared/test-vectors/name-normalization.txt")
        .lines()
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(|l| {
            let (i, e) = l.rsplit_once('|').expect("input|expected");
            (unescape(i), if e == "!" { None } else { Some(unescape(e)) })
        })
        .collect()
}

#[test]
fn t_reg_01_normalization_matches_shared_vectors() {
    let c = setup();
    let v = vectors();
    assert!(v.len() >= 25, "vector file loaded");
    for (input, expected) in v {
        let got = c.r.try_normalize(&c.s(&input));
        match expected {
            Some(e) => assert_eq!(got, Ok(Ok(c.s(&e))), "input {input:?}"),
            None => assert_eq!(got, Err(Ok(Error::InvalidName)), "input {input:?}"),
        }
    }
}

#[test]
fn t_reg_02_claim_then_taken_and_owner_of() {
    let c = setup();
    assert!(!c.taken("Brew & Co."));
    assert_eq!(c.r.owner_of(&c.s("Brew & Co.")), None);
    let t = c.claim("Brew & Co.");
    assert!(c.taken("Brew & Co."));
    assert_eq!(c.r.owner_of(&c.s("Brew & Co.")), Some(t.clone()));
    assert_eq!(c.r.name_of(&t), Some(c.s("brew & co.")));
    assert!(
        !c.taken("Brew & Co"),
        "different punctuation = different name"
    );
}

#[test]
fn t_reg_03_duplicate_rejected_case_and_whitespace_insensitive() {
    let c = setup();
    c.claim("Brew & Co.");
    for dup in [
        "Brew & Co.",
        "BREW & CO.",
        "brew & co.",
        "  Brew   &  Co.  ",
        "Brew\t&\nCo.",
    ] {
        assert_eq!(
            c.r.try_claim(&c.s(dup), &c.t()),
            Err(Ok(Error::NameTaken)),
            "{dup:?}"
        );
    }
    assert!(
        c.r.try_claim(&c.s("Brew & Co"), &c.t()).is_ok(),
        "a genuinely different name is fine"
    );
}

#[test]
fn t_reg_04_name_length_limits() {
    let c = setup();
    let bad = |n: &str| c.r.try_claim(&c.s(n), &c.t()) == Err(Ok(Error::InvalidName));
    assert!(bad(""));
    assert!(bad("a"));
    assert!(bad("   a   "), "length is measured after trimming");
    assert!(bad(&"a".repeat(65)));
    assert!(bad(&"b".repeat(300)));
    c.claim("ab");
    c.claim(&"a".repeat(64));
    c.claim(&std::format!(
        "{}{}{}",
        "c".repeat(32),
        " ".repeat(40),
        "d".repeat(31)
    ));
    assert!(c.taken(&std::format!("{} {}", "c".repeat(32), "d".repeat(31))));
}

#[test]
fn t_reg_05_only_admin_can_claim() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(Registry, (admin.clone(),));
    let r = RegistryClient::new(&env, &id);
    let attacker = Address::generate(&env);
    let t = Address::generate(&env);
    let name = String::from_str(&env, "Squat Me");
    // no auth at all
    assert!(r.try_claim(&name, &t).is_err());
    // some other account authorises the call
    let args = (name.clone(), t.clone()).into_val(&env);
    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "claim",
            args,
            sub_invokes: &[],
        },
    }]);
    assert!(r.try_claim(&name, &t).is_err(), "non-admin cannot claim");
    assert!(!r.is_taken(&name));
    // the admin can
    let args = (name.clone(), t.clone()).into_val(&env);
    env.mock_auths(&[MockAuth {
        address: &admin,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "claim",
            args,
            sub_invokes: &[],
        },
    }]);
    r.claim(&name, &t);
    assert!(r.is_taken(&name));
}

#[test]
fn t_reg_06_release_and_set_admin_are_admin_only() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(Registry, (admin.clone(),));
    let r = RegistryClient::new(&env, &id);
    env.mock_all_auths();
    let t = Address::generate(&env);
    r.claim(&String::from_str(&env, "Warung"), &t);
    env.set_auths(&[]);
    assert!(r.try_release(&String::from_str(&env, "Warung")).is_err());
    assert!(r.try_set_admin(&Address::generate(&env)).is_err());
    assert!(r.is_taken(&String::from_str(&env, "Warung")));
    assert_eq!(r.admin(), admin);
    env.mock_all_auths();
    r.release(&String::from_str(&env, " WARUNG "));
    assert!(!r.is_taken(&String::from_str(&env, "Warung")));
    assert_eq!(r.name_of(&t), None, "reverse entry is gone too");
    assert_eq!(
        r.try_release(&String::from_str(&env, "Warung")),
        Err(Ok(Error::NotFound))
    );
    let n = Address::generate(&env);
    r.set_admin(&n);
    assert_eq!(r.admin(), n);
}

#[test]
fn t_reg_07_one_name_per_treasury() {
    let c = setup();
    let t = c.claim("Satu");
    assert_eq!(
        c.r.try_claim(&c.s("Dua"), &t),
        Err(Ok(Error::AlreadyRegistered))
    );
    assert!(!c.taken("Dua"), "failed claim leaves no trace");
}

#[test]
fn t_reg_08_rename_moves_claim_old_name_becomes_free() {
    let c = setup();
    let t = c.claim("Kopi Lama");
    c.r.rename(&t, &c.s("Kopi  BARU"));
    assert!(!c.taken("Kopi Lama"), "old name is free");
    assert!(c.taken("kopi baru"));
    assert_eq!(c.r.owner_of(&c.s("Kopi Baru")), Some(t.clone()));
    assert_eq!(c.r.name_of(&t), Some(c.s("kopi baru")));
    // someone else can now take the old name
    c.claim("Kopi Lama");
}

#[test]
fn t_reg_09_rename_to_taken_name_fails_and_changes_nothing() {
    let c = setup();
    let a = c.claim("Alpha");
    c.claim("Beta");
    assert_eq!(c.r.try_rename(&a, &c.s("BETA")), Err(Ok(Error::NameTaken)));
    assert_eq!(c.r.try_rename(&a, &c.s("x")), Err(Ok(Error::InvalidName)));
    assert!(c.taken("Alpha"), "still holds the old name");
    assert_eq!(c.r.name_of(&a), Some(c.s("alpha")));
}

#[test]
fn t_reg_10_rename_to_own_name_in_other_case_is_allowed() {
    let c = setup();
    let t = c.claim("brew & co.");
    c.r.rename(&t, &c.s("Brew & Co."));
    assert_eq!(c.r.owner_of(&c.s("brew & co.")), Some(t));
}

#[test]
fn t_reg_11_rename_requires_registered_treasury() {
    let c = setup();
    assert_eq!(
        c.r.try_rename(&c.t(), &c.s("Whatever")),
        Err(Ok(Error::NotRegistered))
    );
    assert!(!c.taken("Whatever"));
}

#[test]
fn t_reg_12_rename_needs_the_treasurys_own_auth_not_the_admins() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(Registry, (admin.clone(),));
    let r = RegistryClient::new(&env, &id);
    env.mock_all_auths();
    let t = Address::generate(&env);
    r.claim(&String::from_str(&env, "Mine"), &t);
    let new = String::from_str(&env, "Stolen");
    // the admin (or anybody else) authorising `rename(t, ..)` is not enough
    for who in [&admin, &Address::generate(&env)] {
        env.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &id,
                fn_name: "rename",
                args: (t.clone(), new.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }]);
        assert!(r.try_rename(&t, &new).is_err());
    }
    assert!(r.is_taken(&String::from_str(&env, "Mine")));
    // only the treasury address itself
    env.mock_auths(&[MockAuth {
        address: &t,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "rename",
            args: (t.clone(), new.clone()).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    r.rename(&t, &new);
    assert!(r.is_taken(&new));
}

#[test]
fn t_reg_13_ttl_is_bumped_on_write_and_extend_keeps_names_alive() {
    let c = setup();
    let t = c.claim("Hidup Terus");
    let key_ttl = |c: &Ctx, t: &Address| {
        c.env.as_contract(&c.r.address, || {
            let p = c.env.storage().persistent();
            (
                p.get_ttl(&crate::Key::Name(c.s("hidup terus"))),
                p.get_ttl(&crate::Key::Of(t.clone())),
            )
        })
    };
    let (a, b) = key_ttl(&c, &t);
    assert!(
        a >= DAY_LEDGERS * 29 && b >= DAY_LEDGERS * 29,
        "bumped to ~30 days on claim: {a} {b}"
    );
    // 25 days later the TTL is down below the 7 day threshold ...
    c.env
        .ledger()
        .with_mut(|l| l.sequence_number += DAY_LEDGERS * 25);
    let (a2, _) = key_ttl(&c, &t);
    assert!(a2 < DAY_LEDGERS * 7, "ttl decayed: {a2}");
    // ... and anybody can top it up
    c.r.extend(&c.s("HIDUP  terus"));
    let (a3, b3) = key_ttl(&c, &t);
    assert!(
        a3 >= DAY_LEDGERS * 29 && b3 >= DAY_LEDGERS * 29,
        "extended: {a3} {b3}"
    );
    assert_eq!(c.r.try_extend(&c.s("nobody")), Err(Ok(Error::NotFound)));
    // the name is still there after the original TTL would have run out
    c.env
        .ledger()
        .with_mut(|l| l.sequence_number += DAY_LEDGERS * 25);
    assert!(c.taken("Hidup Terus"));
}

#[test]
fn t_reg_14_homoglyphs_are_not_unified_documented_limit() {
    let c = setup();
    c.claim("abc");
    // Cyrillic "а" (U+0430) is a different name from Latin "a": the registry compares bytes (see module docs).
    assert!(!c.taken("\u{0430}bc"));
    assert!(!c.taken("a\u{00a0}b"));
}

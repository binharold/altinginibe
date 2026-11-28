// Worst cases at MAX_MEMBERS = 30 (review C-08). Each heavy call is measured with
// `get_available_gas` around the single dispatcher call (Sierra gas ~ L2 gas) and must
// stay below half of the smallest `execute_max_sierra_gas` (1_000_000_000) in the
// versioned constants shipped with snforge 0.65 / starknet-devnet 0.12.
use core::testing::get_available_gas;
use savings_circle::interfaces::{ICircleVaultDispatcherTrait, PeriodKind, Phase};
use crate::common::{
    Env, WEEK, active_full, assert_conserved, cheat, closes, deadlines, forming_full, fund, m,
    opens, order, pay, pay_all, pay_all_except, release, settle, warp,
};

const BUDGET: u128 = 500_000_000;

fn check(label: ByteArray, before: u128) {
    let used = before - get_available_gas();
    println!("gas {}: {}", label, used);
    assert!(used < BUDGET, "{} uses {} gas", label, used);
}

fn active30(c: u128) -> Env {
    active_full(30, c, false)
}

#[test]
fn gas_30_set_order_confirm_and_start() {
    let e = forming_full(30, 30, 1, PeriodKind::Weekly, false);
    // Replace an existing proposal: clears 30 stale slots, then writes 30 new ones.
    cheat(@e, e.organizer);
    e.vault.set_payout_order(order(30).span(), deadlines(30, WEEK).span());
    let g = get_available_gas();
    e.vault.set_payout_order(order(30).span(), deadlines(30, WEEK).span());
    check("set_payout_order(30, replacing)", g);
    let v = e.vault.order_version();
    for i in 1..31_u32 {
        cheat(@e, m(i));
        e.vault.confirm_order(v);
    }
    cheat(@e, e.organizer);
    let g = get_available_gas();
    e.vault.start();
    check("start(30)", g);
    assert_eq!(e.vault.size(), 30);
    assert_eq!(e.vault.required_payers(30), 29);
}

#[test]
fn gas_30_full_schedule_of_870_contributions() {
    let e = active30(1);
    let mut r = 1_u16;
    while r <= 30 {
        warp(opens(r));
        pay_all_except(@e, r, array![30].span());
        if r == 30 {
            break;
        }
        // The 29th payer closes the round in the same call.
        let g = get_available_gas();
        pay(@e, m(30), r);
        if r == 1 {
            check("contribute closing a 29-payer round", g);
        }
        release(@e, r);
        r += 1;
    }
    pay_all(@e, 30);
    release(@e, 30);
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_conserved(@e);
}

#[test]
fn gas_30_netting_of_29_debts_in_one_settlement() {
    // m(30) never pays rounds 1-29; the last contribution to round 30 nets 29 debts.
    let e = active30(1);
    let mut r = 1_u16;
    while r <= 29 {
        pay_all_except(@e, r, array![30].span());
        warp(closes(r));
        settle(@e, r);
        r += 1;
    }
    pay_all_except(@e, 30, array![29].span());
    let g = get_available_gas();
    pay(@e, m(29), 30);
    check("contribute + 29 netted debts + Completed", g);
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_eq!(e.vault.payout_owed(30), 0);
    assert_eq!(e.vault.payout_owed(1), 29);
    assert_conserved(@e);
}

#[test]
fn gas_30_exits_and_28_skips_in_one_transaction() {
    let e = active30(1);
    // Slots 3..30 leave during round 1; the first exit recomputes 28 future counts.
    cheat(@e, m(3));
    let g = get_available_gas();
    e.vault.leave();
    check("leave recomputing 28 future rounds", g);
    for i in 4..31_u32 {
        cheat(@e, m(i));
        e.vault.leave();
    }
    pay_all(@e, 1);
    warp(opens(2));
    // Round 2 fills with one payer and the 28 forfeited rounds are skipped in the same call.
    let g = get_available_gas();
    pay(@e, m(1), 2);
    check("contribute + 28 skips + Completed", g);
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_conserved(@e);
}

#[test]
fn rounding_max_u128_times_29_payers() {
    let max: u128 = 0xffffffffffffffffffffffffffffffff;
    let e = active30(max);
    for i in 2..31_u32 {
        fund(@e, m(i), max.into());
    }
    pay_all(@e, 1);
    let expected: u256 = max.into() * 29;
    assert_eq!(e.vault.payout_owed(1), expected);
    let g = get_available_gas();
    release(@e, 1);
    check("release_payout(29 x max u128)", g);
    assert_conserved(@e);
}

// Token paths with a misbehaving or issuer-controlled ERC-20 (reviews C-04, C-11).
// snforge's event spy also records events emitted inside reverted calls, so atomic
// rollback is asserted on balances and state here; on-chain a revert drops its events.
use savings_circle::interfaces::{ICircleVaultDispatcherTrait, ICircleVaultSafeDispatcherTrait};
use savings_circle::mocks::test_token::{
    ITestTokenControlDispatcherTrait, MODE_EXTRA, MODE_NOOP_TRUE, MODE_NORMAL, MODE_RETURN_FALSE,
    MODE_SHORT,
};
use crate::common::{
    C, Env, FUNDS, active_full, assert_conserved, bal, cheat, closes, control, err, m, opens, pay,
    pay_all, release, settle, warp,
};

const REENTRANT: felt252 = 'ReentrancyGuard: reentrant call';

fn c256() -> u256 {
    C.into()
}

fn env() -> Env {
    active_full(3, C, true)
}

// Round 1 settled with only m(2) paying, so m(3) owes arrears to m(1).
fn with_arrears() -> Env {
    let e = env();
    pay(@e, m(2), 1);
    warp(closes(1));
    settle(@e, 1);
    e
}

#[derive(Drop, PartialEq, Debug)]
struct Snapshot {
    vault: u256,
    m1: u256,
    m2: u256,
    m3: u256,
    payers1: u16,
    owed1: u256,
    paid2: bool,
    paid3: bool,
    round: u16,
}

fn snap(e: @Env) -> Snapshot {
    let info = (*e.vault).round_info(1);
    Snapshot {
        vault: bal(e, *e.vault.contract_address),
        m1: bal(e, m(1)),
        m2: bal(e, m(2)),
        m3: bal(e, m(3)),
        payers1: info.payers,
        owed1: info.payout_owed,
        paid2: (*e.vault).has_paid(1, m(2)),
        paid3: (*e.vault).has_paid(1, m(3)),
        round: (*e.vault).current_round(),
    }
}

#[test]
#[feature("safe_dispatcher")]
fn false_return_raises_token_failed_on_every_path() {
    let e = with_arrears();
    control(@e).set_mode(MODE_RETURN_FALSE);
    let before = snap(@e);
    cheat(@e, m(1));
    assert_eq!(err(e.safe.contribute(2)), 'TOKEN_FAILED');
    assert_eq!(err(e.safe.release_payout(1)), 'TOKEN_FAILED');
    cheat(@e, m(3));
    assert_eq!(err(e.safe.pay_arrears(1)), 'TOKEN_FAILED');
    assert_eq!(snap(@e), before);
    assert!(!e.vault.has_paid(2, m(1)));
    assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn wrong_deltas_raise_bad_amount_on_every_path() {
    let e = with_arrears();
    let before = snap(@e);
    for mode in array![MODE_SHORT, MODE_NOOP_TRUE, MODE_EXTRA] {
        control(@e).set_mode(mode);
        cheat(@e, m(1));
        assert_eq!(err(e.safe.contribute(2)), 'BAD_AMOUNT');
        assert_eq!(err(e.safe.release_payout(1)), 'BAD_AMOUNT');
        cheat(@e, m(3));
        assert_eq!(err(e.safe.pay_arrears(1)), 'BAD_AMOUNT');
    }
    assert_eq!(snap(@e), before);
    // Back to normal, every path works.
    control(@e).set_mode(MODE_NORMAL);
    cheat(@e, m(3));
    e.vault.pay_arrears(1);
    release(@e, 1);
    assert_eq!(bal(@e, m(1)), FUNDS + 2 * c256());
    assert_conserved(@e);
}

fn arm(e: @Env, selector: felt252, round: felt252) {
    control(e).set_reentry(*e.vault.contract_address, selector, array![round]);
}

#[test]
#[feature("safe_dispatcher")]
fn reentry_from_transfer_from_during_contribute_is_blocked() {
    let calls = array![
        (selector!("contribute"), array![1]), (selector!("settle_round"), array![1]),
        (selector!("release_payout"), array![1]), (selector!("pay_arrears"), array![1]),
        (selector!("leave"), array![]),
    ];
    for call in calls {
        let (sel, calldata) = call;
        let e = env();
        let before = snap(@e);
        control(@e).set_reentry(e.vault.contract_address, sel, calldata);
        cheat(@e, m(2));
        assert_eq!(err(e.safe.contribute(1)), REENTRANT);
        assert_eq!(snap(@e), before);
        assert_conserved(@e);
    }
}

#[test]
#[feature("safe_dispatcher")]
fn reentry_from_transfer_during_release_is_blocked() {
    let e = env();
    pay_all(@e, 1);
    let before = snap(@e);
    arm(@e, selector!("release_payout"), 1);
    cheat(@e, m(1));
    assert_eq!(err(e.safe.release_payout(1)), REENTRANT);
    assert_eq!(snap(@e), before);
    // The revert also rolled back the token's own state, so re-arm with a harmless call.
    control(@e).set_reentry(e.token, selector!("total_supply"), array![]);
    release(@e, 1);
    assert_eq!(bal(@e, m(1)), FUNDS + 2 * c256());
    assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn reentry_during_arrears_is_blocked() {
    let e = with_arrears();
    let before = snap(@e);
    arm(@e, selector!("pay_arrears"), 1);
    cheat(@e, m(3));
    assert_eq!(err(e.safe.pay_arrears(1)), REENTRANT);
    assert_eq!(snap(@e), before);
    assert_conserved(@e);
}

// Source: ai-panel/5dc90be5-1-4 (MODE_REENTER_IN_BALANCE_OF). The vault reads balances
// before moving tokens; a token that re-enters from that first balance_of read must hit
// the guard on every money path, and the whole call must roll back.
#[test]
#[feature("safe_dispatcher")]
fn reentry_from_balance_of_snapshot_is_blocked_on_every_path() {
    let e = with_arrears();
    let before = snap(@e);
    let calls = array![
        (m(1), selector!("contribute"), 2_u16), (m(1), selector!("release_payout"), 1),
        (m(3), selector!("pay_arrears"), 1),
    ];
    for call in calls {
        let (who, sel, round) = call;
        control(@e).set_balance_of_reentry(e.vault.contract_address, sel, array![round.into()]);
        cheat(@e, who);
        let result = if sel == selector!("contribute") {
            e.safe.contribute(round)
        } else if sel == selector!("release_payout") {
            e.safe.release_payout(round)
        } else {
            e.safe.pay_arrears(round)
        };
        assert_eq!(err(result), REENTRANT);
        control(@e).clear_balance_of_reentry();
        assert_eq!(snap(@e), before);
        assert!(!e.vault.has_paid(2, m(1)));
        assert_eq!(e.vault.round_info(2).total, 0);
        assert_conserved(@e);
    }
    // Disarmed, every path works again.
    pay(@e, m(1), 2);
    release(@e, 1);
    cheat(@e, m(3));
    e.vault.pay_arrears(1);
    assert_eq!(bal(@e, m(1)), FUNDS - c256() + 2 * c256());
    assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn pause_only_delays_and_settlement_needs_no_token() {
    let e = env();
    pay_all(@e, 1);
    control(@e).set_paused(true);
    cheat(@e, m(1));
    assert_eq!(err(e.safe.release_payout(1)), 'PAUSED');
    warp(opens(2));
    cheat(@e, m(1));
    assert_eq!(err(e.safe.contribute(2)), 'PAUSED');
    // Round 2 passes while paused: it still settles (zero token calls), at zero.
    warp(closes(2));
    settle(@e, 2);
    assert!(e.vault.round_info(2).settled);
    assert!(e.vault.owes(2, m(1)));
    assert_eq!(e.vault.payout_owed(1), 2 * c256());
    // After unpause: release retries succeed and arrears reach the round-2 recipient.
    control(@e).set_paused(false);
    release(@e, 1);
    cheat(@e, m(1));
    e.vault.pay_arrears(2);
    assert_eq!(bal(@e, m(2)), FUNDS - c256() + c256());
    assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn blocked_recipient_keeps_credit_and_others_progress() {
    let e = env();
    pay(@e, m(2), 1); // m(3) owes round 1
    warp(closes(1));
    settle(@e, 1);
    control(@e).set_blocked(m(1), true);
    cheat(@e, m(2));
    assert_eq!(err(e.safe.release_payout(1)), 'BLOCKED');
    assert_eq!(e.vault.payout_owed(1), c256()); // credit stays, no redirect
    cheat(@e, m(3));
    assert_eq!(err(e.safe.pay_arrears(1)), 'BLOCKED');
    assert!(e.vault.owes(1, m(3)));
    // Later rounds still progress; the blocked member cannot pay round 2.
    pay(@e, m(3), 2);
    cheat(@e, m(1));
    assert_eq!(err(e.safe.contribute(2)), 'BLOCKED');
    warp(closes(2));
    settle(@e, 2);
    release(@e, 2);
    assert_eq!(bal(@e, m(2)), FUNDS - c256() + c256());
    assert_eq!(bal(@e, e.vault.contract_address), c256());
    assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn blocked_vault_freezes_everything() {
    let e = env();
    pay_all(@e, 1);
    control(@e).set_blocked(e.vault.contract_address, true);
    cheat(@e, m(1));
    assert_eq!(err(e.safe.release_payout(1)), 'BLOCKED');
    warp(opens(2));
    assert_eq!(err(e.safe.contribute(2)), 'BLOCKED');
    assert_eq!(bal(@e, e.vault.contract_address), 2 * c256());
    assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn blocked_later_recipient_still_nets_earlier_debts() {
    // m(3) skips round 1 and is later blocklisted on the token. Round 3 still settles
    // (zero token calls), C-01 nets c to unblocked m(1), and m(1) can release it while
    // m(3)'s remaining credit stays locked in the vault.
    let e = env();
    pay(@e, m(2), 1); // m(3) owes round 1
    warp(closes(1));
    settle(@e, 1);
    release(@e, 1);
    assert_eq!(e.vault.payout_owed(1), 0);
    pay_all(@e, 2);
    release(@e, 2);
    control(@e).set_blocked(m(3), true);
    warp(opens(3));
    pay_all(@e, 3); // m(1) and m(2) pay; round 3 closes and nets c to round 1
    assert_eq!(e.vault.payout_owed(1), c256());
    assert_eq!(e.vault.payout_owed(3), c256());
    assert!(!e.vault.owes(1, m(3)));
    release(@e, 1); // unblocked m(1) receives their netted arrears
    assert_eq!(bal(@e, m(1)), FUNDS);
    cheat(@e, m(2));
    assert_eq!(err(e.safe.release_payout(3)), 'BLOCKED'); // m(3)'s credit remains locked
    assert_eq!(e.vault.payout_owed(3), c256());
    assert_eq!(bal(@e, e.vault.contract_address), c256());
    assert_conserved(@e);
}

// Savings vault token paths with a misbehaving or issuer-controlled ERC-20.
// snforge's event spy also records events emitted inside reverted calls, so atomic
// rollback is asserted on balances and state here; on-chain a revert drops its events.
use savings_circle::interfaces::{ISavingsVaultDispatcherTrait, ISavingsVaultSafeDispatcherTrait};
use savings_circle::mocks::test_token::{
    ITestTokenControlDispatcherTrait, MODE_EXTRA, MODE_NOOP_TRUE, MODE_NORMAL, MODE_RETURN_FALSE,
    MODE_SHORT,
};
use crate::common::{C, FUNDS, err, m, outsider, warp};
use crate::savings_common::{
    SEnv, s_active_full, s_approve_exact, s_assert_conserved, s_assert_conserved_with_surplus,
    s_bal, s_cheat, s_control, s_pay, s_release, s_transfer_direct, s_unlock,
};

const REENTRANT: felt252 = 'ReentrancyGuard: reentrant call';

fn c256() -> u256 {
    C.into()
}

fn env() -> SEnv {
    s_active_full(3, 3, C, true)
}

// m(1) has paid round 1, so m(1) has savings to release later.
fn with_savings() -> SEnv {
    let e = env();
    s_pay(@e, m(1), 1);
    e
}

#[derive(Drop, PartialEq, Debug)]
struct Snapshot {
    vault: u256,
    m1: u256,
    m2: u256,
    m3: u256,
    saved1: u256,
    saved2: u256,
    total_saved: u256,
    payers1: u16,
    paid12: bool,
    exit2: u16,
}

fn snap(e: @SEnv) -> Snapshot {
    Snapshot {
        vault: s_bal(e, *e.vault.contract_address),
        m1: s_bal(e, m(1)),
        m2: s_bal(e, m(2)),
        m3: s_bal(e, m(3)),
        saved1: (*e.vault).saved_of(m(1)),
        saved2: (*e.vault).saved_of(m(2)),
        total_saved: (*e.vault).total_saved(),
        payers1: (*e.vault).round_info(1).payers,
        paid12: (*e.vault).has_paid(1, m(2)),
        exit2: (*e.vault).exit_round(m(2)),
    }
}

#[test]
#[feature("safe_dispatcher")]
fn false_return_raises_token_failed_on_both_paths() {
    let e = with_savings();
    s_control(@e).set_mode(MODE_RETURN_FALSE);
    let before = snap(@e);
    s_cheat(@e, m(2));
    assert_eq!(err(e.safe.contribute(1)), 'TOKEN_FAILED');
    assert_eq!(snap(@e), before);
    warp(s_unlock(@e));
    s_cheat(@e, outsider());
    assert_eq!(err(e.safe.release_savings(m(1))), 'TOKEN_FAILED');
    assert_eq!(snap(@e), before);
    s_assert_conserved(@e);
    s_control(@e).set_mode(MODE_NORMAL);
    s_release(@e, m(1));
    assert_eq!(s_bal(@e, m(1)), FUNDS);
    s_assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn wrong_deltas_raise_bad_amount_on_both_paths() {
    let e = with_savings();
    let before = snap(@e);
    let modes = array![MODE_SHORT, MODE_EXTRA, MODE_NOOP_TRUE];
    for mode in modes.span() {
        s_control(@e).set_mode(*mode);
        s_cheat(@e, m(2));
        assert_eq!(err(e.safe.contribute(1)), 'BAD_AMOUNT');
        assert_eq!(snap(@e), before);
    }
    warp(s_unlock(@e));
    for mode in modes.span() {
        s_control(@e).set_mode(*mode);
        s_cheat(@e, outsider());
        assert_eq!(err(e.safe.release_savings(m(1))), 'BAD_AMOUNT');
        assert_eq!(snap(@e), before);
    }
    s_control(@e).set_mode(MODE_NORMAL);
    s_release(@e, m(1));
    assert_eq!(s_bal(@e, m(1)), FUNDS);
    s_assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn insufficient_allowance_or_balance_reverts_without_state_change() {
    let e = with_savings();
    s_approve_exact(@e, m(2), c256() - 1);
    let before = snap(@e);
    s_cheat(@e, m(2));
    assert_eq!(err(e.safe.contribute(1)), 'INSUFFICIENT_ALLOWANCE');
    assert_eq!(snap(@e), before);
    // m(3) keeps a full allowance but moves most of its balance away (untracked).
    let surplus = FUNDS - c256() + 1;
    s_transfer_direct(@e, m(3), surplus);
    s_cheat(@e, m(3));
    assert_eq!(err(e.safe.contribute(1)), 'INSUFFICIENT_BALANCE');
    assert!(!e.vault.has_paid(1, m(3)));
    assert_eq!(e.vault.saved_of(m(3)), 0);
    s_assert_conserved_with_surplus(@e, surplus);
}

#[test]
#[feature("safe_dispatcher")]
fn reentry_from_transfer_from_during_contribute_is_blocked() {
    let calls = array![
        (selector!("contribute"), array![1]), (selector!("release_savings"), array![m(1).into()]),
        (selector!("leave"), array![]), (selector!("confirm_schedule"), array![1]),
        (selector!("request_join"), array![]), (selector!("cancel"), array![]),
        (selector!("start"), array![]),
    ];
    for call in calls {
        let (sel, calldata) = call;
        let e = with_savings();
        let before = snap(@e);
        s_control(@e).set_reentry(e.vault.contract_address, sel, calldata);
        s_cheat(@e, m(2));
        assert_eq!(err(e.safe.contribute(1)), REENTRANT);
        assert_eq!(snap(@e), before);
        s_assert_conserved(@e);
    }
}

#[test]
#[feature("safe_dispatcher")]
fn reentry_from_transfer_during_release_is_blocked() {
    let calls = array![
        (selector!("release_savings"), array![m(1).into()]), (selector!("contribute"), array![1]),
        (selector!("leave"), array![]),
    ];
    for call in calls {
        let (sel, calldata) = call;
        let e = with_savings();
        warp(s_unlock(@e));
        let before = snap(@e);
        s_control(@e).set_reentry(e.vault.contract_address, sel, calldata);
        s_cheat(@e, outsider());
        assert_eq!(err(e.safe.release_savings(m(1))), REENTRANT);
        assert_eq!(snap(@e), before);
        // The revert also rolled back the token's own state, so re-arm with a harmless call.
        s_control(@e).set_reentry(e.token, selector!("total_supply"), array![]);
        s_release(@e, m(1));
        assert_eq!(s_bal(@e, m(1)), FUNDS);
        s_assert_conserved(@e);
    }
}

// The vault reads balances before moving tokens; a token that re-enters from that first
// balance_of read must hit the guard on both money paths, and the whole call must roll back.
#[test]
#[feature("safe_dispatcher")]
fn reentry_from_balance_of_snapshot_is_blocked_on_both_paths() {
    let e = with_savings();
    let before = snap(@e);
    s_control(@e).set_balance_of_reentry(e.vault.contract_address, selector!("leave"), array![]);
    s_cheat(@e, m(2));
    let result = e.safe.contribute(1);
    s_control(@e).clear_balance_of_reentry();
    assert_eq!(err(result), REENTRANT);
    assert_eq!(snap(@e), before);
    warp(s_unlock(@e));
    s_control(@e)
        .set_balance_of_reentry(
            e.vault.contract_address, selector!("release_savings"), array![m(1).into()],
        );
    s_cheat(@e, outsider());
    let result = e.safe.release_savings(m(1));
    s_control(@e).clear_balance_of_reentry();
    assert_eq!(err(result), REENTRANT);
    assert_eq!(snap(@e), before);
    // Disarmed, the release works.
    s_release(@e, m(1));
    assert_eq!(s_bal(@e, m(1)), FUNDS);
    s_assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn pause_only_delays() {
    let e = with_savings();
    s_control(@e).set_paused(true);
    let before = snap(@e);
    s_cheat(@e, m(2));
    assert_eq!(err(e.safe.contribute(1)), 'PAUSED');
    assert_eq!(snap(@e), before);
    s_control(@e).set_paused(false);
    s_pay(@e, m(2), 1);
    warp(s_unlock(@e));
    s_control(@e).set_paused(true);
    s_cheat(@e, outsider());
    assert_eq!(err(e.safe.release_savings(m(1))), 'PAUSED');
    assert_eq!(e.vault.saved_of(m(1)), c256());
    s_control(@e).set_paused(false);
    s_release(@e, m(1));
    s_release(@e, m(2));
    assert_eq!(s_bal(@e, m(1)), FUNDS);
    assert_eq!(s_bal(@e, m(2)), FUNDS);
    s_assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn blocked_member_keeps_savings_and_others_release() {
    let e = env();
    s_pay(@e, m(1), 1);
    s_pay(@e, m(2), 1);
    s_pay(@e, m(3), 1);
    warp(s_unlock(@e));
    s_control(@e).set_blocked(m(2), true);
    s_cheat(@e, outsider());
    assert_eq!(err(e.safe.release_savings(m(2))), 'BLOCKED');
    assert_eq!(e.vault.saved_of(m(2)), c256());
    // Nobody else is held up, and there is no way to redirect m(2)'s savings.
    s_release(@e, m(1));
    s_release(@e, m(3));
    assert_eq!(s_bal(@e, e.vault.contract_address), c256());
    s_assert_conserved(@e);
    // If the issuer lifts the block, the same release can be retried.
    s_control(@e).set_blocked(m(2), false);
    s_release(@e, m(2));
    assert_eq!(s_bal(@e, m(2)), FUNDS);
    s_assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn blocked_vault_freezes_everything() {
    let e = with_savings();
    s_control(@e).set_blocked(e.vault.contract_address, true);
    let before = snap(@e);
    s_cheat(@e, m(2));
    assert_eq!(err(e.safe.contribute(1)), 'BLOCKED');
    warp(s_unlock(@e));
    s_cheat(@e, outsider());
    assert_eq!(err(e.safe.release_savings(m(1))), 'BLOCKED');
    assert_eq!(snap(@e), before);
    s_assert_conserved(@e);
}

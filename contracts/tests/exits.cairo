// Exits: Forming departures, Active exits, forfeited slots, retained debts, no refunds.
use savings_circle::circle_vault::CircleVault;
use savings_circle::interfaces::{
    ICircleVaultDispatcherTrait, ICircleVaultSafeDispatcherTrait, Phase,
};
use snforge_std::{EventSpyAssertionsTrait, EventSpyTrait, spy_events};
use crate::common::{
    C, FUNDS, active, addr, assert_conserved, bal, cheat, closes, deadline, err, forming, m, opens,
    outsider, pay, pay_all, release, settle, warp,
};

fn c256() -> u256 {
    C.into()
}

#[test]
fn forming_pending_withdrawal_emits_request_withdrawn() {
    let e = forming(2);
    cheat(@e, addr(70));
    e.vault.request_join();
    let version = e.vault.order_version();
    let mut spy = spy_events();
    e.vault.leave();
    assert_eq!(e.vault.order_version(), version);
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::RequestWithdrawn(
                        CircleVault::RequestWithdrawn { member: addr(70) },
                    ),
                ),
            ],
        );
}

#[test]
#[feature("safe_dispatcher")]
fn exit_forfeits_future_slot_without_refund() {
    let e = active(4);
    pay(@e, m(3), 1); // m(3) pays round 1, then leaves: no refund
    let mut spy = spy_events();
    cheat(@e, m(3));
    e.vault.leave();
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::MemberLeft(
                        CircleVault::MemberLeft { member: m(3), effective_round: 2 },
                    ),
                ),
            ],
        );
    assert_eq!(e.vault.exit_round(m(3)), 2);
    assert!(e.vault.is_member(m(3))); // roster frozen after start
    assert_eq!(e.vault.members().len(), 4);
    assert!(e.vault.round_info(3).forfeited);
    assert_eq!(e.vault.required_payers(1), 3); // round 1 debts and collections kept
    assert_eq!(e.vault.required_payers(2), 2);
    assert_eq!(e.vault.required_payers(3), 0);
    assert_eq!(e.vault.required_payers(4), 2);
    assert_eq!(bal(@e, e.vault.contract_address), c256());
    assert!(!e.vault.owes(2, m(3)));
    assert_eq!(err(e.safe.leave()), 'BAD_MEMBER'); // only one exit
    pay(@e, m(2), 1);
    pay(@e, m(4), 1);
    assert!(e.vault.round_info(1).settled);
    // Round 2 fills; forfeited round 3 is skipped in the same transaction.
    warp(opens(2));
    cheat(@e, m(3));
    assert_eq!(err(e.safe.contribute(2)), 'BAD_MEMBER');
    let mut spy = spy_events();
    pay_all(@e, 2);
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::RoundSkipped(CircleVault::RoundSkipped { round: 3 }),
                ),
            ],
        );
    assert_eq!(e.vault.current_round(), 4);
    cheat(@e, m(3));
    assert_eq!(err(e.safe.release_payout(3)), 'WRONG_ROUND');
    assert_eq!(err(e.safe.pay_arrears(3)), 'WRONG_ROUND');
    warp(opens(4));
    pay_all(@e, 4);
    assert_eq!(e.vault.phase(), Phase::Completed);
    for r in array![1_u16, 2, 4] {
        release(@e, r);
    }
    assert_eq!(bal(@e, m(3)), FUNDS - c256()); // paid one round, received nothing
    assert_eq!(bal(@e, e.vault.contract_address), 0);
}

#[test]
#[feature("safe_dispatcher")]
fn exit_is_locked_for_current_and_past_slots() {
    let e = active(3);
    cheat(@e, m(1));
    assert_eq!(err(e.safe.leave()), 'EXIT_LOCKED'); // own round already open
    // At deadline(1) round 2 is open, so slot 2 is locked.
    warp(deadline(1));
    cheat(@e, m(2));
    assert_eq!(err(e.safe.leave()), 'EXIT_LOCKED');
    // One second earlier, round 2 has not opened yet.
    let e2 = active(3);
    warp(deadline(1) - 1);
    cheat(@e2, m(2));
    e2.vault.leave();
    assert_eq!(e2.vault.exit_round(m(2)), 2);
    // A recipient who already received their pot cannot leave.
    let e3 = active(3);
    pay_all(@e3, 1);
    release(@e3, 1);
    cheat(@e3, m(1));
    assert_eq!(err(e3.safe.leave()), 'EXIT_LOCKED');
    cheat(@e3, addr(5));
    assert_eq!(err(e3.safe.leave()), 'BAD_MEMBER');
}

#[test]
fn exit_of_the_head_slot_skips_it_at_once() {
    let e = active(3);
    pay_all(@e, 1);
    assert_eq!(e.vault.current_round(), 2);
    cheat(@e, m(2));
    e.vault.leave(); // k = 1, slot 2 is the unopened head
    assert!(e.vault.round_info(2).settled);
    assert_eq!(e.vault.current_round(), 3);
    assert_eq!(e.vault.required_payers(3), 1);
    assert_conserved(@e);
    warp(opens(3));
    pay(@e, m(1), 3);
    assert_eq!(e.vault.phase(), Phase::Completed);
    release(@e, 1);
    release(@e, 3);
    assert_conserved(@e);
}

#[test]
fn two_overlapping_exits_keep_never_paid_debts() {
    let e = active(5);
    pay(@e, m(2), 1);
    pay(@e, m(5), 1);
    // m(3) and m(4) never pay round 1 and both leave while round 1 is open.
    cheat(@e, m(3));
    e.vault.leave();
    cheat(@e, m(4));
    e.vault.leave();
    assert_eq!(e.vault.required_payers(2), 2);
    assert_eq!(e.vault.required_payers(5), 2);
    assert_eq!(e.vault.required_payers(1), 4);
    warp(closes(1));
    settle(@e, 1);
    assert_eq!(e.vault.payout_owed(1), 2 * c256());
    assert!(e.vault.owes(1, m(3)));
    assert!(e.vault.owes(1, m(4)));
    // Round 2 fills; consecutive forfeited rounds 3 and 4 are skipped together.
    let mut spy = spy_events();
    pay_all(@e, 2);
    let mut skipped = 0;
    for ev in spy.get_events().events {
        let (_, ev) = ev;
        if *ev.keys.at(0) == selector!("RoundSkipped") {
            skipped += 1;
        }
    }
    assert_eq!(skipped, 2);
    assert_eq!(e.vault.current_round(), 5);
    warp(opens(5));
    pay_all(@e, 5);
    assert_eq!(e.vault.phase(), Phase::Completed);
    // Retained debt: m(3) pays round 1 arrears after completion; m(4) still owes.
    cheat(@e, m(3));
    e.vault.pay_arrears(1);
    assert!(!e.vault.owes(1, m(3)));
    assert!(e.vault.owes(1, m(4)));
    for r in array![1_u16, 2, 5] {
        release(@e, r);
    }
    assert_eq!(bal(@e, m(1)), FUNDS + 3 * c256() - 2 * c256());
    assert_eq!(bal(@e, e.vault.contract_address), 0);
}

#[test]
fn exited_member_netting_never_targets_forfeited_rounds() {
    // m(2) leaves before paying anything; the round-3 recipient owes nothing to round 2.
    let e = active(3);
    cheat(@e, m(2));
    e.vault.leave();
    pay(@e, m(3), 1);
    // Round 1 needs m(2) as well (exit is effective at round 2): settle partial at close.
    warp(closes(1));
    settle(@e, 1);
    assert_eq!(e.vault.current_round(), 3); // round 2 skipped
    warp(opens(3));
    pay(@e, m(1), 3);
    assert_eq!(e.vault.payout_owed(3), c256());
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_conserved(@e);
}

// Source: ai-panel/5dc90be5-1-5. Draining a forfeited head must stop at the next round
// when that round has not opened yet, even though it is payable and needs one payer.
#[test]
#[feature("safe_dispatcher")]
fn active_exit_drains_forfeited_head_without_closing_unopened_payable_round() {
    let e = active(3);
    pay_all(@e, 1); // settles at T0; cursor moves to round 2, which opens at deadline(1)
    assert_eq!(e.vault.current_round(), 2);
    cheat(@e, m(2));
    e.vault.leave();
    let r2 = e.vault.round_info(2);
    assert!(r2.forfeited);
    assert!(r2.settled);
    assert_eq!(r2.payout_owed, 0);
    assert_eq!(e.vault.current_round(), 3);
    assert_eq!(e.vault.phase(), Phase::Active);
    let r3 = e.vault.round_info(3);
    assert!(!r3.settled);
    assert_eq!(r3.required_payers, 1);
    assert_eq!(r3.payers, 0);
    // Round 3 is still closed for payments and for settlement.
    cheat(@e, m(1));
    assert_eq!(err(e.safe.contribute(3)), 'TOO_EARLY');
    cheat(@e, outsider());
    assert_eq!(err(e.safe.settle_round(3)), 'TOO_EARLY');
    assert_conserved(@e);
    warp(opens(3));
    pay(@e, m(1), 3);
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_eq!(e.vault.payout_owed(3), c256());
    assert_conserved(@e);
}

// Source: ai-panel/5dc90be5-1-3. Leaving while round 2 is already open keeps the debts
// for rounds 1 and 2; only rounds from 3 on stop needing the leaver.
#[test]
#[feature("safe_dispatcher")]
fn exit_keeps_debts_for_already_open_rounds() {
    let e = active(4);
    warp(opens(2) + 1); // round 1 in grace, round 2 open
    pay(@e, m(1), 2);
    cheat(@e, m(4));
    e.vault.leave();
    assert_eq!(e.vault.exit_round(m(4)), 3);
    assert!(e.vault.owes(1, m(4)));
    assert!(e.vault.owes(2, m(4)));
    assert!(!e.vault.owes(3, m(4)));
    assert_eq!(e.vault.required_payers(1), 3);
    assert_eq!(e.vault.required_payers(2), 3);
    assert_eq!(e.vault.required_payers(3), 2);
    assert!(e.vault.round_info(4).forfeited);
    // The leaver can still pay round 2 while it is open...
    pay(@e, m(4), 2);
    assert_conserved(@e); // round 2 holds 2c while unsettled
    // ...but not round 3, which no longer counts them.
    warp(opens(3));
    cheat(@e, m(4));
    assert_eq!(err(e.safe.contribute(3)), 'BAD_MEMBER');
    // Round 1 settles empty; the leaver pays its arrears straight to the recipient.
    settle(@e, 1);
    assert!(e.vault.owes(1, m(4)));
    cheat(@e, m(4));
    e.vault.pay_arrears(1);
    assert!(!e.vault.owes(1, m(4)));
    assert_eq!(bal(@e, m(1)), FUNDS - c256() + c256());
    assert_conserved(@e);
}

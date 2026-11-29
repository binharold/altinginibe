// Active phase: contributions, windows, settlement, release, arrears and C-01 netting.
use savings_circle::circle_vault::CircleVault;
use savings_circle::interfaces::{
    ICircleVaultDispatcherTrait, ICircleVaultSafeDispatcherTrait, Phase,
};
use snforge_std::{EventSpyAssertionsTrait, EventSpyTrait, spy_events};
use crate::common::{
    C, FUNDS, active, active_full, approve_exact, assert_conserved, assert_conserved_with_surplus,
    bal, cheat, closes, deadline, err, fund, m, opens, outsider, pay, pay_all, pay_all_except,
    release, settle, sum_owed, transfer_direct, warp,
};

fn c256() -> u256 {
    C.into()
}

#[test]
fn three_member_happy_path_completes_once() {
    let e = active(3);
    let mut spy = spy_events();
    let mut expected_round = 1_u16;
    while expected_round <= 3 {
        let r = expected_round;
        warp(opens(r));
        assert_eq!(e.vault.current_round(), r);
        pay_all(@e, r);
        let info = e.vault.round_info(r);
        assert!(info.settled);
        assert_eq!(info.payers, 2);
        assert_eq!(info.total, 2 * c256());
        assert_eq!(info.payout_owed, 2 * c256());
        assert_conserved(@e);
        release(@e, r);
        assert_eq!(e.vault.payout_owed(r), 0);
        expected_round += 1;
    }
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_eq!(e.vault.current_round(), 0);
    // Each member paid 2c and received 2c: no fee, no interest, no rounding.
    for i in 1..4_u32 {
        assert_eq!(bal(@e, m(i)), FUNDS);
    }
    assert_eq!(bal(@e, e.vault.contract_address), 0);
    let mut completed = 0;
    for ev in spy.get_events().events {
        let (_, ev) = ev;
        if *ev.keys.at(0) == selector!("Completed") {
            completed += 1;
        }
    }
    assert_eq!(completed, 1);
}

#[test]
#[feature("safe_dispatcher")]
fn contribution_window_boundaries_and_late_flag() {
    let e = active(3);
    // Round 2 is not open before deadline(1).
    warp(opens(2) - 1);
    cheat(@e, m(1));
    assert_eq!(err(e.safe.contribute(2)), 'TOO_EARLY');
    // Round 1 at its opening, at the deadline (on time), deadline+1 (late), close-1.
    let mut spy = spy_events();
    warp(opens(1));
    pay(@e, m(2), 1);
    warp(deadline(1));
    pay(@e, m(3), 2); // both neighbouring rounds accept at the deadline
    warp(deadline(1) + 1);
    assert!(e.vault.owes(1, m(3)));
    warp(closes(1) - 1);
    pay(@e, m(3), 1);
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::Contributed(
                        CircleVault::Contributed { round: 1, member: m(2), amount: C, late: false },
                    ),
                ),
                (
                    e.vault.contract_address,
                    CircleVault::Event::Contributed(
                        CircleVault::Contributed { round: 1, member: m(3), amount: C, late: true },
                    ),
                ),
            ],
        );
    // At close a partial round accepts no contribution.
    warp(closes(2));
    cheat(@e, m(1));
    assert_eq!(err(e.safe.contribute(2)), 'WRONG_ROUND');
    // Round range is checked.
    assert_eq!(err(e.safe.contribute(0)), 'WRONG_ROUND');
    assert_eq!(err(e.safe.contribute(4)), 'WRONG_ROUND');
}

#[test]
#[feature("safe_dispatcher")]
fn late_payment_on_deadline_plus_one_is_accepted() {
    let e = active(3);
    warp(deadline(1) + 1);
    pay(@e, m(2), 1);
    pay(@e, m(3), 1);
    assert!(e.vault.round_info(1).settled);
}

#[test]
#[feature("safe_dispatcher")]
fn double_payment_and_ineligible_payers() {
    let e = active(3);
    pay(@e, m(2), 1);
    cheat(@e, m(2));
    assert_eq!(err(e.safe.contribute(1)), 'ALREADY_PAID');
    // The recipient never pays their own round.
    cheat(@e, m(1));
    assert_eq!(err(e.safe.contribute(1)), 'BAD_MEMBER');
    cheat(@e, outsider());
    assert_eq!(err(e.safe.contribute(1)), 'BAD_MEMBER');
    assert_eq!(e.vault.round_info(1).payers, 1);
    // Paying the last share settles; a further payment to the settled round fails.
    pay(@e, m(3), 1);
    cheat(@e, m(3));
    assert_eq!(err(e.safe.contribute(1)), 'WRONG_ROUND');
    assert_eq!(bal(@e, e.vault.contract_address), 2 * c256());
}

#[test]
#[feature("safe_dispatcher")]
fn wrong_amount_is_impossible_and_shortfalls_revert_atomically() {
    let e = active(3);
    // The caller cannot pick an amount; an allowance below c reverts in the token.
    approve_exact(@e, m(2), c256() - 1);
    let before = bal(@e, m(2));
    cheat(@e, m(2));
    assert!(e.safe.contribute(1).is_err());
    assert_eq!(bal(@e, m(2)), before);
    assert!(!e.vault.has_paid(1, m(2)));
    assert_eq!(e.vault.round_info(1).payers, 0);
    // Exactly c approved succeeds and moves exactly c.
    approve_exact(@e, m(2), c256());
    e.vault.contribute(1);
    assert_eq!(bal(@e, m(2)), before - c256());
    assert_eq!(bal(@e, e.vault.contract_address), c256());
}

#[test]
#[feature("safe_dispatcher")]
fn insufficient_balance_reverts_without_state_change() {
    let e = active(3);
    // Drain m(2)'s balance by sending it to m(1) through the token.
    let token = openzeppelin::interfaces::erc20::IERC20Dispatcher { contract_address: e.token };
    snforge_std::start_cheat_caller_address(e.token, m(2));
    openzeppelin::interfaces::erc20::IERC20DispatcherTrait::transfer(token, m(1), FUNDS);
    snforge_std::stop_cheat_caller_address(e.token);
    cheat(@e, m(2));
    assert!(e.safe.contribute(1).is_err());
    assert!(e.vault.owes(1, m(2)));
    assert_eq!(bal(@e, e.vault.contract_address), 0);
}

#[test]
#[feature("safe_dispatcher")]
fn next_round_paid_during_grace_waits_for_the_head() {
    let e = active(3);
    pay(@e, m(2), 1); // round 1 one short
    warp(deadline(1) + 10); // round 1 in grace, round 2 open
    pay_all(@e, 2);
    let r2 = e.vault.round_info(2);
    assert_eq!(r2.payers, r2.required_payers);
    assert!(!r2.settled); // waits fully funded behind round 1
    assert_eq!(e.vault.current_round(), 1);
    // Round 1 can only be settled partially after close.
    assert_eq!(err(e.safe.settle_round(1)), 'TOO_EARLY');
    cheat(@e, outsider());
    assert_eq!(err(e.safe.settle_round(2)), 'WRONG_ROUND');
    assert_eq!(err(e.safe.release_payout(2)), 'WRONG_ROUND');
    warp(closes(1));
    settle(@e, 1); // closes 1 partial and 2 full in the same transaction
    assert!(e.vault.round_info(1).settled);
    assert!(e.vault.round_info(2).settled);
    assert_eq!(e.vault.current_round(), 3);
    assert_eq!(e.vault.payout_owed(1), c256());
    assert_eq!(e.vault.payout_owed(2), 2 * c256()); // m(2) paid round 1: nothing to net
    assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn delayed_settlement_across_several_openings() {
    let e = active(4);
    pay_all_except(@e, 1, array![4].span()); // round 1 short by m(4)
    // Nobody settles round 1 for three weeks; rounds 2 and 3 keep collecting while open.
    warp(deadline(1) + 1);
    pay_all(@e, 2);
    warp(deadline(2) + 1);
    pay_all(@e, 3);
    warp(deadline(3));
    assert_eq!(e.vault.current_round(), 1);
    assert!(!e.vault.round_info(3).settled);
    settle(@e, 1);
    assert_eq!(e.vault.current_round(), 4);
    for r in 1..4_u16 {
        assert!(e.vault.round_info(r).settled);
    }
    assert_conserved(@e);
}

// Source: ai-panel/5dc90be5-1-4. Rounds 1 and 2 are never settled on time, round 3 is
// fully paid while the cursor is still at 1, and a stranger sends tokens to the vault
// directly. The untracked transfer must not touch totals, payers, payouts or settlement.
#[test]
#[feature("safe_dispatcher")]
fn delayed_settlement_across_openings_and_unsolicited_direct_transfer() {
    let e = active(3);
    let surplus = 5 * c256();
    fund(@e, outsider(), surplus);
    transfer_direct(@e, outsider(), surplus);
    assert_eq!(bal(@e, e.vault.contract_address), surplus);
    for r in 1..4_u16 {
        let info = e.vault.round_info(r);
        assert_eq!(info.total, 0);
        assert_eq!(info.payers, 0);
        assert_eq!(info.payout_owed, 0);
        assert!(!info.settled);
    }
    assert_conserved_with_surplus(@e, surplus);
    // Round 3 opens at deadline(2); m(1) and m(2) fill it while round 1 is still the head.
    warp(deadline(2) + 10);
    pay(@e, m(1), 3);
    pay(@e, m(2), 3);
    assert_eq!(e.vault.current_round(), 1);
    let r3 = e.vault.round_info(3);
    assert_eq!(r3.payers, r3.required_payers);
    assert_eq!(r3.total, 2 * c256());
    assert!(!r3.settled);
    assert_conserved_with_surplus(@e, surplus);
    // Round 1 settles empty; round 2 (unpaid) blocks the cursor.
    warp(closes(2));
    settle(@e, 1);
    assert_eq!(e.vault.current_round(), 2);
    assert_eq!(e.vault.payout_owed(1), 0);
    assert!(!e.vault.round_info(3).settled);
    assert_conserved_with_surplus(@e, surplus);
    // Round 2 settles empty and the already-funded round 3 closes in the same call.
    settle(@e, 2);
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_eq!(e.vault.current_round(), 0);
    // m(3) owed rounds 1 and 2: C-01 nets c to each from the round-3 pot.
    assert_eq!(e.vault.payout_owed(3), 0);
    assert_eq!(e.vault.payout_owed(1), c256());
    assert_eq!(e.vault.payout_owed(2), c256());
    assert_eq!(e.vault.round_info(3).total, 2 * c256()); // surplus never counted
    assert_conserved_with_surplus(@e, surplus);
    release(@e, 1);
    release(@e, 2);
    cheat(@e, outsider());
    assert_eq!(err(e.safe.release_payout(3)), 'NOTHING_OWED');
    assert_eq!(bal(@e, m(1)), FUNDS);
    assert_eq!(bal(@e, m(2)), FUNDS);
    // The surplus stays in the vault: no sweep, no payout inflation.
    assert_eq!(bal(@e, e.vault.contract_address), surplus);
    assert_conserved_with_surplus(@e, surplus);
}

#[test]
#[feature("safe_dispatcher")]
fn settle_rules_empty_partial_and_out_of_order() {
    let e = active(3);
    cheat(@e, outsider());
    assert_eq!(err(e.safe.settle_round(1)), 'TOO_EARLY');
    assert_eq!(err(e.safe.settle_round(2)), 'WRONG_ROUND');
    assert_eq!(err(e.safe.release_payout(1)), 'WRONG_ROUND'); // not settled yet
    warp(closes(1) - 1);
    assert_eq!(err(e.safe.settle_round(1)), 'TOO_EARLY');
    warp(closes(1));
    let mut spy = spy_events();
    e.vault.settle_round(1); // nobody paid: closes with zero
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::RoundSettled(
                        CircleVault::RoundSettled { round: 1, recipient: m(1), amount: 0 },
                    ),
                ),
            ],
        );
    assert_eq!(err(e.safe.release_payout(1)), 'NOTHING_OWED');
    assert_eq!(err(e.safe.settle_round(1)), 'WRONG_ROUND');
    assert_eq!(e.vault.current_round(), 2);
    assert_eq!(e.vault.round_info(1).total, 0);
    // Round 2 opened at deadline(1) and is partial until closes(2).
    assert_eq!(err(e.safe.settle_round(2)), 'TOO_EARLY');
    // Round 2 is still payable after the empty round 1 (from 1-3 empty_round_settles_at_zero).
    pay(@e, m(1), 2);
    assert_eq!(e.vault.round_info(2).payers, 1);
    assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn release_goes_to_the_fixed_recipient_and_cannot_repeat() {
    let e = active(3);
    pay_all(@e, 1);
    let mut spy = spy_events();
    cheat(@e, m(3)); // anyone may trigger; the money still goes to m(1)
    e.vault.release_payout(1);
    assert_eq!(bal(@e, m(1)), FUNDS + 2 * c256());
    assert_eq!(bal(@e, e.vault.contract_address), 0);
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::PayoutReleased(
                        CircleVault::PayoutReleased {
                            round: 1, recipient: m(1), amount: 2 * c256()
                        },
                    ),
                ),
            ],
        );
    assert_eq!(err(e.safe.release_payout(1)), 'NOTHING_OWED');
    assert_eq!(err(e.safe.release_payout(2)), 'WRONG_ROUND');
}

#[test]
#[feature("safe_dispatcher")]
fn non_payment_then_arrears_go_directly_to_the_recipient() {
    let e = active(3);
    pay(@e, m(2), 1);
    cheat(@e, m(3));
    assert_eq!(err(e.safe.pay_arrears(1)), 'WRONG_ROUND'); // round not settled yet
    warp(closes(1));
    settle(@e, 1);
    release(@e, 1);
    assert_eq!(bal(@e, m(1)), FUNDS + c256());
    assert!(e.vault.owes(1, m(3)));
    let vault_before = bal(@e, e.vault.contract_address);
    cheat(@e, m(3));
    e.vault.pay_arrears(1);
    assert_eq!(bal(@e, m(1)), FUNDS + 2 * c256());
    assert_eq!(bal(@e, e.vault.contract_address), vault_before);
    let info = e.vault.round_info(1);
    assert_eq!(info.payers, 1); // collected count and total unchanged
    assert_eq!(info.total, c256());
    assert_eq!(info.payout_owed, 0);
    assert!(!e.vault.owes(1, m(3)));
    assert_eq!(err(e.safe.pay_arrears(1)), 'ALREADY_PAID');
    cheat(@e, m(2));
    assert_eq!(err(e.safe.pay_arrears(1)), 'ALREADY_PAID');
    cheat(@e, m(1));
    assert_eq!(err(e.safe.pay_arrears(1)), 'BAD_MEMBER'); // never owes themselves
    cheat(@e, outsider());
    assert_eq!(err(e.safe.pay_arrears(1)), 'BAD_MEMBER');
    assert_conserved(@e);
}

#[test]
fn recipient_stops_paying_after_payout() {
    // m(1) takes the round-1 pot and never pays again: later recipients get less,
    // and m(1)'s debt stays visible and payable (social trust, no debt or interest).
    let e = active(3);
    pay_all(@e, 1);
    release(@e, 1);
    warp(opens(2));
    pay_all_except(@e, 2, array![1].span());
    warp(opens(3));
    pay_all_except(@e, 3, array![1].span());
    assert_conserved(@e); // rounds 2 and 3 hold collections while unsettled
    warp(closes(3));
    settle(@e, 2);
    assert_eq!(e.vault.phase(), Phase::Active);
    settle(@e, 3);
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_eq!(e.vault.payout_owed(2), c256());
    assert_eq!(e.vault.payout_owed(3), c256());
    assert!(e.vault.owes(2, m(1)));
    assert!(e.vault.owes(3, m(1)));
    release(@e, 2);
    release(@e, 3);
    // Voluntary arrears after completion still reach the original recipients.
    cheat(@e, m(1));
    e.vault.pay_arrears(2);
    e.vault.pay_arrears(3);
    assert_eq!(bal(@e, m(2)), FUNDS);
    assert_eq!(bal(@e, m(3)), FUNDS);
    assert_eq!(bal(@e, m(1)), FUNDS);
    assert_eq!(bal(@e, e.vault.contract_address), 0);
}

#[test]
fn c01_defaulter_pot_is_reduced_by_their_unpaid_rounds() {
    // Five members, m(4) never pays rounds 1-3, then rounds 4's pot nets those debts.
    let e = active(5);
    // Each round is paid inside its window, then settled at close (round r + 1 is open).
    let mut r = 1_u16;
    while r <= 3 {
        pay_all_except(@e, r, array![4].span());
        warp(closes(r));
        settle(@e, r);
        r += 1;
    }
    for j in 1..4_u16 {
        assert_eq!(e.vault.payout_owed(j), 3 * c256());
        assert!(e.vault.owes(j, m(4)));
    }
    let before_total = sum_owed(@e);
    let mut spy = spy_events();
    pay_all(@e, 4); // full: 4 payers
    // Payout drops by exactly 3c, earlier rounds rise by c each, totals conserved.
    assert_eq!(e.vault.payout_owed(4), 4 * c256() - 3 * c256());
    for j in 1..4_u16 {
        assert_eq!(e.vault.payout_owed(j), 4 * c256());
        assert!(!e.vault.owes(j, m(4)));
        assert!(e.vault.has_paid(j, m(4)));
        assert_eq!(e.vault.round_info(j).total, 3 * c256()); // collections unchanged
    }
    assert_eq!(sum_owed(@e), before_total + 4 * c256());
    assert_conserved(@e);
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::ArrearsPaid(
                        CircleVault::ArrearsPaid {
                            round: 1, member: m(4), recipient: m(1), amount: C
                        },
                    ),
                ),
                (
                    e.vault.contract_address,
                    CircleVault::Event::RoundSettled(
                        CircleVault::RoundSettled { round: 4, recipient: m(4), amount: c256() },
                    ),
                ),
            ],
        );
    for j in 1..5_u16 {
        release(@e, j);
    }
    assert_eq!(bal(@e, m(4)), FUNDS + c256());
    // m(1) paid rounds 2-4 and received 3 collections plus m(4)'s netted share.
    assert_eq!(bal(@e, m(1)), FUNDS + c256());
    assert_eq!(bal(@e, e.vault.contract_address), 0);
}

#[test]
fn c01_netting_is_capped_by_the_pot() {
    // m(3) skips rounds 1 and 2; round 3 settles partially with one payer, so only one
    // debt (round 1) is netted and round 2 stays owed as voluntary arrears.
    let e = active(3);
    warp(opens(1));
    pay(@e, m(2), 1);
    warp(closes(1));
    settle(@e, 1);
    pay(@e, m(1), 2);
    warp(closes(2));
    settle(@e, 2);
    pay(@e, m(1), 3);
    warp(closes(3));
    settle(@e, 3);
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_eq!(e.vault.payout_owed(3), 0);
    assert_eq!(e.vault.payout_owed(1), 2 * c256());
    assert!(!e.vault.owes(1, m(3)));
    assert!(e.vault.owes(2, m(3)));
    assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn release_can_repeat_after_netting_grows_an_earlier_round() {
    let e = active(3);
    pay(@e, m(2), 1); // m(3) skips round 1
    warp(closes(1));
    settle(@e, 1);
    release(@e, 1);
    assert_eq!(e.vault.payout_owed(1), 0);
    warp(opens(3));
    pay_all(@e, 2);
    release(@e, 2);
    pay_all(@e, 3); // round 3 recipient m(3) nets the round-1 debt
    assert_eq!(e.vault.payout_owed(1), c256());
    release(@e, 1); // second release of round 1
    // m(1): +c (first release), -c (round 2), -c (round 3), +c (netted second release).
    assert_eq!(bal(@e, m(1)), FUNDS);
    cheat(@e, outsider());
    assert_eq!(err(e.safe.release_payout(1)), 'NOTHING_OWED');
    release(@e, 3);
    assert_eq!(bal(@e, e.vault.contract_address), 0);
}

#[test]
fn rounding_one_base_unit() {
    let e = active_full(3, 1, false);
    let mut r = 1_u16;
    while r <= 3 {
        warp(opens(r));
        pay_all(@e, r);
        release(@e, r);
        r += 1;
    }
    for i in 1..4_u32 {
        assert_eq!(bal(@e, m(i)), FUNDS);
    }
    assert_eq!(e.vault.phase(), Phase::Completed);
}

#[test]
fn rounding_max_u128_contribution() {
    let max: u128 = 0xffffffffffffffffffffffffffffffff;
    let e = active_full(3, max, false);
    // Fund each member with two contributions of max u128.
    for i in 1..4_u32 {
        crate::common::fund(@e, m(i), max.into() * 2);
    }
    pay_all(@e, 1);
    assert_eq!(e.vault.payout_owed(1), max.into() * 2);
    release(@e, 1);
    assert_eq!(e.vault.payout_owed(1), 0);
    assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn final_round_close_and_post_completion_calls() {
    let e = active(2);
    pay_all(@e, 1);
    warp(opens(2));
    pay_all(@e, 2);
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_eq!(e.vault.current_round(), 0);
    cheat(@e, m(1));
    assert_eq!(err(e.safe.contribute(2)), 'WRONG_PHASE');
    assert_eq!(err(e.safe.settle_round(2)), 'WRONG_PHASE');
    assert_eq!(err(e.safe.leave()), 'WRONG_PHASE');
    // A fully paid round has no arrears (from 1-3 full_three_member_circle_pays_everyone_exactly).
    assert_eq!(err(e.safe.pay_arrears(2)), 'ALREADY_PAID');
    assert_conserved(@e);
    // Release still works after completion.
    release(@e, 1);
    release(@e, 2);
    assert_eq!(bal(@e, m(1)), FUNDS);
    assert_eq!(bal(@e, m(2)), FUNDS);
    assert_conserved(@e);
}

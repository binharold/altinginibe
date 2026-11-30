// Savings vault, Active and after unlock: on-time, late and catch-up payments, double
// payment, non-payment, exits, release timing and destination, final round, limits.
use savings_circle::interfaces::{
    ISavingsVaultDispatcherTrait, ISavingsVaultSafeDispatcherTrait, Phase,
};
use savings_circle::savings_vault::SavingsVault;
use snforge_std::{EventSpyAssertionsTrait, spy_events};
use crate::common::{C, DAY, FUNDS, T0, WEEK, addr, err, m, outsider, warp};
use crate::savings_common::{
    SEnv, s_active, s_active_full, s_approve_exact, s_assert_conserved,
    s_assert_conserved_with_surplus, s_bal, s_c256, s_cheat, s_deadline, s_forming_full, s_fund,
    s_pay, s_pay_all, s_propose_and_confirm, s_release, s_start_now, s_transfer_direct, s_unlock,
};

fn contributed(
    e: @SEnv, round: u16, member: starknet::ContractAddress, late: bool,
) -> (starknet::ContractAddress, SavingsVault::Event) {
    (
        *e.vault.contract_address,
        SavingsVault::Event::Contributed(
            SavingsVault::Contributed { round, member, amount: *e.c, late },
        ),
    )
}

#[test]
#[feature("safe_dispatcher")]
fn on_time_late_and_catch_up_payments() {
    let e = s_active(3, 3);
    let mut spy = spy_events();
    s_pay(@e, m(1), 1);
    // Nobody can pay a round before it opens.
    assert_eq!(err(e.safe.contribute(2)), 'TOO_EARLY');
    assert_eq!(err(e.safe.contribute(3)), 'TOO_EARLY');
    // At the deadline the round is still on time and the next one opens.
    warp(s_deadline(1));
    s_pay(@e, m(2), 1);
    s_pay(@e, m(2), 2);
    // One second later it is late, but still accepted.
    warp(s_deadline(1) + 1);
    s_pay(@e, m(3), 1);
    // Catch-up long after the deadline, up to the last second before unlock.
    warp(s_deadline(3));
    s_pay(@e, m(3), 2);
    s_pay(@e, m(3), 3);
    warp(s_unlock(@e) - 1);
    s_pay(@e, m(1), 2);
    s_pay(@e, m(1), 3);
    spy
        .assert_emitted(
            @array![
                contributed(@e, 1, m(1), false), contributed(@e, 1, m(2), false),
                contributed(@e, 2, m(2), false), contributed(@e, 1, m(3), true),
                contributed(@e, 2, m(3), true), contributed(@e, 3, m(3), false),
                contributed(@e, 2, m(1), true), contributed(@e, 3, m(1), true),
            ],
        );
    // From the unlock date on, nothing more can be paid.
    warp(s_unlock(@e));
    s_cheat(@e, m(2));
    assert_eq!(err(e.safe.contribute(3)), 'WRONG_PHASE');
    let c = s_c256(@e);
    assert_eq!(e.vault.saved_of(m(1)), 3 * c);
    assert_eq!(e.vault.saved_of(m(2)), 2 * c);
    assert_eq!(e.vault.saved_of(m(3)), 3 * c);
    assert_eq!(e.vault.total_saved(), 8 * c);
    let r1 = e.vault.round_info(1);
    assert_eq!((r1.payers, r1.total), (3, 3 * c));
    let r3 = e.vault.round_info(3);
    assert_eq!((r3.payers, r3.total), (2, 2 * c));
    assert!(!e.vault.has_paid(3, m(2)));
    s_assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn double_payment_and_ineligible_payers_change_nothing() {
    let e = s_active(2, 2);
    s_pay(@e, m(1), 1);
    let c = s_c256(@e);
    assert_eq!(err(e.safe.contribute(1)), 'ALREADY_PAID');
    assert_eq!(err(e.safe.contribute(0)), 'WRONG_ROUND');
    assert_eq!(err(e.safe.contribute(3)), 'WRONG_ROUND');
    s_cheat(@e, outsider());
    assert_eq!(err(e.safe.contribute(1)), 'BAD_MEMBER');
    s_cheat(@e, addr(0));
    assert_eq!(err(e.safe.contribute(1)), 'BAD_MEMBER');
    assert_eq!(e.vault.saved_of(m(1)), c);
    assert_eq!(e.vault.round_info(1).payers, 1);
    assert_eq!(s_bal(@e, m(1)), FUNDS - c);
    assert_eq!(s_bal(@e, outsider()), 0);
    s_assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn non_payment_and_a_member_who_stops_paying() {
    let e = s_active(3, 4);
    let c = s_c256(@e);
    // m(1) pays every round, m(2) stops after round 2, m(3) never pays.
    for r in 1..5_u16 {
        warp(if r == 1 {
            T0
        } else {
            s_deadline(r - 1)
        });
        s_pay(@e, m(1), r);
        if r <= 2 {
            s_pay(@e, m(2), r);
        }
        s_assert_conserved(@e);
    }
    // Each balance depends only on that member's own payments.
    assert_eq!(e.vault.saved_of(m(1)), 4 * c);
    assert_eq!(e.vault.saved_of(m(2)), 2 * c);
    assert_eq!(e.vault.saved_of(m(3)), 0);
    warp(s_unlock(@e));
    assert_eq!(e.vault.phase(), Phase::Completed);
    s_release(@e, m(1));
    s_release(@e, m(2));
    s_cheat(@e, outsider());
    assert_eq!(err(e.safe.release_savings(m(3))), 'NOTHING_OWED');
    // Everyone ends with exactly what they started with; the vault is empty.
    assert_eq!(s_bal(@e, m(1)), FUNDS);
    assert_eq!(s_bal(@e, m(2)), FUNDS);
    assert_eq!(s_bal(@e, m(3)), FUNDS);
    assert_eq!(s_bal(@e, e.vault.contract_address), 0);
    assert_eq!(e.vault.total_saved(), 0);
    s_assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn exit_rules_and_locked_savings() {
    let e = s_active(3, 4);
    let c = s_c256(@e);
    s_pay(@e, m(2), 1);
    // Round 2 is open: m(2) leaves, effective from round 3. No token moves.
    warp(s_deadline(1) + 10);
    let vault_before = s_bal(@e, e.vault.contract_address);
    let m2_before = s_bal(@e, m(2));
    let mut spy = spy_events();
    s_cheat(@e, m(2));
    e.vault.leave();
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    SavingsVault::Event::MemberLeft(
                        SavingsVault::MemberLeft { member: m(2), effective_round: 3 },
                    ),
                ),
            ],
        );
    assert_eq!(e.vault.exit_round(m(2)), 3);
    assert!(e.vault.is_member(m(2)));
    assert_eq!(s_bal(@e, e.vault.contract_address), vault_before);
    assert_eq!(s_bal(@e, m(2)), m2_before);
    assert_eq!(e.vault.saved_of(m(2)), c);
    // Exiting twice, or as an outsider, is rejected.
    assert_eq!(err(e.safe.leave()), 'BAD_MEMBER');
    s_cheat(@e, outsider());
    assert_eq!(err(e.safe.leave()), 'BAD_MEMBER');
    // Rounds before the exit can still be paid (late); later rounds cannot.
    assert!(e.vault.is_eligible(2, m(2)));
    assert!(!e.vault.is_eligible(3, m(2)));
    s_pay(@e, m(2), 2);
    warp(s_deadline(2) + 1);
    s_cheat(@e, m(2));
    assert_eq!(err(e.safe.contribute(3)), 'BAD_MEMBER');
    // Savings stay locked until unlock_at: no early release.
    s_cheat(@e, outsider());
    assert_eq!(err(e.safe.release_savings(m(2))), 'TOO_EARLY');
    // Leaving while the last round has not opened exempts only that round.
    s_cheat(@e, m(1));
    e.vault.leave();
    assert_eq!(e.vault.exit_round(m(1)), 4);
    // Once every round has opened there is nothing left to leave.
    warp(s_deadline(3));
    s_cheat(@e, m(3));
    assert_eq!(err(e.safe.leave()), 'EXIT_LOCKED');
    // At unlock the leaver gets exactly what they saved, like everyone else.
    warp(s_unlock(@e));
    s_cheat(@e, m(3));
    assert_eq!(err(e.safe.leave()), 'WRONG_PHASE');
    s_release(@e, m(2));
    assert_eq!(s_bal(@e, m(2)), FUNDS);
    assert_eq!(e.vault.saved_of(m(2)), 0);
    s_assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn release_timing_and_destination() {
    let e = s_active(2, 2);
    let c = s_c256(@e);
    s_pay_all(@e, 1);
    warp(s_deadline(1));
    s_pay_all(@e, 2);
    let unlock = s_unlock(@e);
    warp(unlock - 1);
    assert_eq!(e.vault.phase(), Phase::Active);
    assert_eq!(e.vault.current_round(), 2);
    s_cheat(@e, outsider());
    assert_eq!(err(e.safe.release_savings(m(1))), 'TOO_EARLY');
    warp(unlock);
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_eq!(e.vault.current_round(), 0);
    // Anyone may trigger a release, but the money goes only to the member.
    let mut spy = spy_events();
    s_cheat(@e, outsider());
    e.vault.release_savings(m(1));
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    SavingsVault::Event::SavingsReleased(
                        SavingsVault::SavingsReleased { member: m(1), amount: 2 * c },
                    ),
                ),
            ],
        );
    assert_eq!(s_bal(@e, m(1)), FUNDS);
    assert_eq!(s_bal(@e, outsider()), 0);
    assert_eq!(e.vault.saved_of(m(1)), 0);
    assert_eq!(e.vault.total_saved(), 2 * c);
    s_assert_conserved(@e);
    // A second release, an outsider or the zero address have nothing to release.
    assert_eq!(err(e.safe.release_savings(m(1))), 'NOTHING_OWED');
    assert_eq!(err(e.safe.release_savings(outsider())), 'NOTHING_OWED');
    assert_eq!(err(e.safe.release_savings(addr(0))), 'NOTHING_OWED');
    // The member can also release their own savings.
    s_cheat(@e, m(2));
    e.vault.release_savings(m(2));
    assert_eq!(s_bal(@e, m(2)), FUNDS);
    assert_eq!(s_bal(@e, e.vault.contract_address), 0);
    assert_eq!(e.vault.total_saved(), 0);
    // Completed stays Completed; nothing can be paid or released any more.
    warp(unlock + 100 * WEEK);
    assert_eq!(e.vault.phase(), Phase::Completed);
    assert_eq!(err(e.safe.contribute(2)), 'WRONG_PHASE');
    assert_eq!(err(e.safe.release_savings(m(2))), 'NOTHING_OWED');
    s_assert_conserved(@e);
}

#[test]
fn current_round_follows_the_schedule() {
    let e = s_active(2, 3);
    assert_eq!(e.vault.current_round(), 1);
    warp(s_deadline(1) - 1);
    assert_eq!(e.vault.current_round(), 1);
    warp(s_deadline(1));
    assert_eq!(e.vault.current_round(), 2);
    warp(s_deadline(2));
    assert_eq!(e.vault.current_round(), 3);
    warp(s_deadline(3) + DAY);
    assert_eq!(e.vault.current_round(), 3);
    warp(s_unlock(@e));
    assert_eq!(e.vault.current_round(), 0);
    assert_eq!(e.vault.round_info(1).opens_at, T0);
    assert_eq!(e.vault.round_info(2).opens_at, s_deadline(1));
}

#[test]
#[feature("safe_dispatcher")]
fn direct_transfers_stay_untracked() {
    let e = s_active(2, 2);
    s_pay(@e, m(1), 1);
    s_transfer_direct(@e, m(2), 5);
    s_assert_conserved_with_surplus(@e, 5);
    assert_eq!(e.vault.saved_of(m(2)), 0);
    warp(s_unlock(@e));
    s_release(@e, m(1));
    s_cheat(@e, outsider());
    assert_eq!(err(e.safe.release_savings(m(2))), 'NOTHING_OWED');
    // The surplus is never credited and never leaves (no sweep).
    assert_eq!(s_bal(@e, e.vault.contract_address), 5);
    s_assert_conserved_with_surplus(@e, 5);
}

#[test]
fn one_base_unit_and_max_u128_contributions() {
    // One base unit: no rounding anywhere.
    let e = s_active_full(2, 3, 1, false);
    for r in 1..4_u16 {
        warp(if r == 1 {
            T0
        } else {
            s_deadline(r - 1)
        });
        s_pay_all(@e, r);
    }
    warp(s_unlock(@e));
    assert_eq!(e.vault.saved_of(m(1)), 3);
    s_release(@e, m(1));
    s_release(@e, m(2));
    assert_eq!(s_bal(@e, m(1)), FUNDS);
    s_assert_conserved(@e);

    // u128::MAX per round accumulates exactly in u256.
    let max: u128 = 0xffffffffffffffffffffffffffffffff;
    let big: u256 = max.into();
    let e = s_active_full(2, 3, max, false);
    for i in 1..3_u32 {
        s_fund(@e, m(i), 3 * big);
        s_approve_exact(@e, m(i), 3 * big);
    }
    for r in 1..4_u16 {
        warp(if r == 1 {
            T0
        } else {
            s_deadline(r - 1)
        });
        s_pay_all(@e, r);
        s_assert_conserved(@e);
    }
    assert_eq!(e.vault.saved_of(m(1)), 3 * big);
    assert_eq!(e.vault.total_saved(), 6 * big);
    assert_eq!(e.vault.round_info(3).total, 2 * big);
    warp(s_unlock(@e));
    s_release(@e, m(1));
    s_release(@e, m(2));
    assert_eq!(s_bal(@e, m(1)), FUNDS + 3 * big);
    assert_eq!(s_bal(@e, e.vault.contract_address), 0);
    s_assert_conserved(@e);
}

#[test]
#[feature("safe_dispatcher")]
fn thirty_members_and_sixty_rounds() {
    let e = s_forming_full(30, 30, 60, C, savings_circle::interfaces::PeriodKind::Weekly, false);
    s_propose_and_confirm(@e, WEEK);
    s_start_now(@e);
    assert_eq!(e.vault.round_count(), 60);
    s_pay_all(@e, 1);
    // m(6) leaves while round 59 is the latest opened one: exempt from round 60 only.
    warp(s_deadline(58) + 1);
    s_cheat(@e, m(6));
    e.vault.leave();
    assert_eq!(e.vault.exit_round(m(6)), 60);
    warp(s_deadline(59));
    assert_eq!(e.vault.current_round(), 60);
    s_cheat(@e, m(5));
    assert_eq!(err(e.safe.leave()), 'EXIT_LOCKED');
    s_pay_all(@e, 60);
    assert_eq!(e.vault.round_info(60).payers, 29);
    assert!(!e.vault.has_paid(60, m(6)));
    s_assert_conserved(@e);
    warp(s_unlock(@e));
    let c: u256 = C.into();
    for i in 1..31_u32 {
        let expected = if i == 6 {
            c
        } else {
            2 * c
        };
        assert_eq!(e.vault.saved_of(m(i)), expected);
        s_release(@e, m(i));
        assert_eq!(s_bal(@e, m(i)), FUNDS);
    }
    assert_eq!(e.vault.total_saved(), 0);
    assert_eq!(s_bal(@e, e.vault.contract_address), 0);
}

// Forming phase: invitations, roster, consent versions, start and cancel.
use core::poseidon::poseidon_hash_span;
use savings_circle::circle_vault::CircleVault;
use savings_circle::interfaces::{
    ICircleVaultDispatcherTrait, ICircleVaultSafeDispatcherTrait, PeriodKind, Phase,
};
use snforge_std::{EventSpyAssertionsTrait, EventSpyTrait, spy_events};
use crate::common::{
    C, Env, T0, WEEK, addr, cheat, deadlines, err, forming, forming_full, m, order, outsider,
    propose_and_confirm, start_now,
};

fn propose(e: @Env) {
    cheat(e, *e.organizer);
    (*e.vault).set_payout_order(order(*e.n).span(), deadlines(*e.n, WEEK).span());
}

#[test]
#[feature("safe_dispatcher")]
fn request_join_marks_pending_and_rejects_duplicates() {
    let e = forming(2);
    let a = addr(777);
    cheat(@e, a);
    let mut spy = spy_events();
    e.vault.request_join();
    assert!(e.vault.is_pending(a));
    assert!(!e.vault.is_member(a));
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::JoinRequested(CircleVault::JoinRequested { member: a }),
                ),
            ],
        );
    // Pending again, or already a member.
    assert_eq!(err(e.safe.request_join()), 'BAD_MEMBER');
    cheat(@e, m(1));
    assert_eq!(err(e.safe.request_join()), 'BAD_MEMBER');
    // The zero address cannot join.
    cheat(@e, addr(0));
    assert_eq!(err(e.safe.request_join()), 'BAD_MEMBER');
}

#[test]
#[feature("safe_dispatcher")]
fn organizer_only_calls_reject_members() {
    let e = forming(3);
    propose_and_confirm(@e, WEEK);
    cheat(@e, m(2));
    assert_eq!(err(e.safe.approve_member(m(3))), 'ORGANIZER_ONLY');
    assert_eq!(err(e.safe.reject_request(m(3))), 'ORGANIZER_ONLY');
    assert_eq!(err(e.safe.remove_member(m(3))), 'ORGANIZER_ONLY');
    assert_eq!(
        err(e.safe.set_payout_order(order(3).span(), deadlines(3, WEEK).span())), 'ORGANIZER_ONLY',
    );
    assert_eq!(err(e.safe.start()), 'ORGANIZER_ONLY');
    assert_eq!(err(e.safe.cancel()), 'ORGANIZER_ONLY');
    assert_eq!(e.vault.phase(), Phase::Forming);
}

#[test]
#[feature("safe_dispatcher")]
fn approve_requires_pending_and_space() {
    let e = forming_full(2, 3, C, PeriodKind::Weekly, false);
    cheat(@e, e.organizer);
    assert_eq!(err(e.safe.approve_member(addr(50))), 'BAD_MEMBER');
    cheat(@e, addr(50));
    e.vault.request_join();
    cheat(@e, addr(51));
    e.vault.request_join();
    cheat(@e, e.organizer);
    e.vault.approve_member(addr(50));
    assert_eq!(e.vault.approved_count(), 3);
    assert_eq!(err(e.safe.approve_member(addr(51))), 'FULL');
    assert!(e.vault.is_pending(addr(51)));
}

#[test]
#[feature("safe_dispatcher")]
fn reject_and_pending_spam_keep_consent() {
    let e = forming(3);
    propose_and_confirm(@e, WEEK);
    let version = e.vault.order_version();
    // 50 pending requests (review C-09) change neither the version nor any consent.
    for i in 0..50_u32 {
        cheat(@e, addr((5000 + i).into()));
        e.vault.request_join();
    }
    cheat(@e, e.organizer);
    e.vault.reject_request(addr(5000));
    assert!(!e.vault.is_pending(addr(5000)));
    assert_eq!(err(e.safe.reject_request(addr(5000))), 'BAD_MEMBER');
    assert_eq!(err(e.safe.reject_request(m(2))), 'BAD_MEMBER');
    assert_eq!(e.vault.order_version(), version);
    for i in 1..4_u32 {
        assert!(e.vault.is_confirmed(m(i)));
    }
    // A pending withdrawal does not invalidate consent either.
    cheat(@e, addr(5001));
    e.vault.leave();
    assert!(!e.vault.is_pending(addr(5001)));
    assert_eq!(e.vault.order_version(), version);
    start_now(@e);
    assert_eq!(e.vault.size(), 3);
}

#[test]
#[feature("safe_dispatcher")]
fn remove_uses_swap_and_pop() {
    let e = forming(4);
    cheat(@e, e.organizer);
    e.vault.remove_member(m(2));
    assert_eq!(e.vault.members(), array![m(1), m(4), m(3)]);
    assert!(!e.vault.is_member(m(2)));
    assert_eq!(e.vault.approved_count(), 3);
    e.vault.remove_member(m(3));
    assert_eq!(e.vault.members(), array![m(1), m(4)]);
    assert_eq!(err(e.safe.remove_member(m(3))), 'BAD_MEMBER');
    // A removed member can be invited again.
    cheat(@e, m(2));
    e.vault.request_join();
    cheat(@e, e.organizer);
    e.vault.approve_member(m(2));
    assert_eq!(e.vault.members(), array![m(1), m(4), m(2)]);
}

#[test]
fn every_roster_change_bumps_version_and_clears_order() {
    let e = forming_full(3, 5, C, PeriodKind::Weekly, false);
    let mut version = e.vault.order_version();
    assert_eq!(version, 3); // three approvals
    // set order -> bump
    propose_and_confirm(@e, WEEK);
    version += 1;
    assert_eq!(e.vault.order_version(), version);
    assert_eq!(e.vault.slot_of(m(3)), 3);
    assert!(e.vault.order_hash() != 0);
    // approval -> bump, order and consent cleared
    cheat(@e, addr(60));
    e.vault.request_join();
    cheat(@e, e.organizer);
    e.vault.approve_member(addr(60));
    version += 1;
    assert_eq!(e.vault.order_version(), version);
    assert_eq!(e.vault.slot_of(m(3)), 0);
    assert_eq!(e.vault.order_hash(), 0);
    let (o, d) = e.vault.proposed_schedule();
    assert_eq!(o.len(), 0);
    assert_eq!(d.len(), 0);
    assert!(!e.vault.is_confirmed(m(1)));
    // removal -> bump
    e.vault.remove_member(addr(60));
    version += 1;
    assert_eq!(e.vault.order_version(), version);
    // approved departure -> bump, MemberLeft with zero
    propose_and_confirm(@e, WEEK);
    version += 1;
    let mut spy = spy_events();
    cheat(@e, m(3));
    e.vault.leave();
    version += 1;
    assert_eq!(e.vault.order_version(), version);
    assert_eq!(e.vault.slot_of(m(1)), 0);
    assert!(!e.vault.is_member(m(3)));
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::MemberLeft(
                        CircleVault::MemberLeft { member: m(3), effective_round: 0 },
                    ),
                ),
            ],
        );
}

#[test]
#[feature("safe_dispatcher")]
fn set_payout_order_requires_a_roster_permutation() {
    let e = forming(3);
    cheat(@e, e.organizer);
    let d = deadlines(3, WEEK).span();
    assert_eq!(err(e.safe.set_payout_order(array![m(1), m(2)].span(), d)), 'BAD_ORDER');
    assert_eq!(
        err(e.safe.set_payout_order(array![m(1), m(2), m(3), m(1)].span(), d)), 'BAD_ORDER',
    );
    assert_eq!(err(e.safe.set_payout_order(array![m(1), m(2), m(2)].span(), d)), 'BAD_ORDER');
    assert_eq!(
        err(e.safe.set_payout_order(array![m(1), m(2), outsider()].span(), d)), 'BAD_ORDER',
    );
    assert_eq!(e.vault.order_version(), 3);
    // A roster of one cannot get an order.
    let solo = forming_full(1, 5, C, PeriodKind::Weekly, false);
    cheat(@solo, solo.organizer);
    assert_eq!(
        err(solo.safe.set_payout_order(array![m(1)].span(), array![T0 + WEEK].span())), 'BAD_ORDER',
    );
}

#[test]
fn order_is_readable_on_chain_and_hash_matches() {
    let e = forming(3);
    let o = array![m(3), m(1), m(2)];
    let d = deadlines(3, WEEK);
    cheat(@e, e.organizer);
    let mut spy = spy_events();
    e.vault.set_payout_order(o.span(), d.span());
    let mut preimage = array![];
    o.span().serialize(ref preimage);
    d.span().serialize(ref preimage);
    let hash = poseidon_hash_span(preimage.span());
    assert_eq!(e.vault.order_hash(), hash);
    let (ro, rd) = e.vault.proposed_schedule();
    assert_eq!(ro, o);
    assert_eq!(rd, d);
    assert_eq!(e.vault.slot_of(m(3)), 1);
    assert_eq!(e.vault.slot_of(m(2)), 3);
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::OrderSet(
                        CircleVault::OrderSet { order_version: 4, order_hash: hash },
                    ),
                ),
            ],
        );
    // Replacing the order replaces the reverse lookup.
    e.vault.set_payout_order(order(3).span(), d.span());
    assert_eq!(e.vault.slot_of(m(3)), 3);
    assert_eq!(e.vault.slot_of(m(1)), 1);
}

#[test]
#[feature("safe_dispatcher")]
fn confirm_checks_member_order_and_version() {
    let e = forming(3);
    cheat(@e, m(2));
    assert_eq!(err(e.safe.confirm_order(3)), 'BAD_ORDER');
    propose(@e);
    let version = e.vault.order_version();
    cheat(@e, outsider());
    assert_eq!(err(e.safe.confirm_order(version)), 'BAD_MEMBER');
    cheat(@e, m(2));
    assert_eq!(err(e.safe.confirm_order(version - 1)), 'STALE_VERSION');
    assert_eq!(err(e.safe.confirm_order(version + 1)), 'STALE_VERSION');
    let mut spy = spy_events();
    e.vault.confirm_order(version);
    e.vault.confirm_order(version); // idempotent
    assert!(e.vault.is_confirmed(m(2)));
    assert_eq!(spy.get_events().events.len(), 1);
}

#[test]
#[feature("safe_dispatcher")]
fn start_requires_every_confirmation() {
    let e = forming(3);
    cheat(@e, e.organizer);
    assert_eq!(err(e.safe.start()), 'BAD_ORDER');
    propose(@e);
    let version = e.vault.order_version();
    cheat(@e, m(1));
    e.vault.confirm_order(version);
    cheat(@e, m(2));
    e.vault.confirm_order(version);
    cheat(@e, e.organizer);
    assert_eq!(err(e.safe.start()), 'UNCONFIRMED');
    cheat(@e, m(3));
    e.vault.confirm_order(version);
    // A new proposal makes every earlier confirmation stale.
    propose(@e);
    cheat(@e, e.organizer);
    assert_eq!(err(e.safe.start()), 'UNCONFIRMED');
    propose_and_confirm(@e, WEEK);
    let mut spy = spy_events();
    start_now(@e);
    assert_eq!(e.vault.phase(), Phase::Active);
    assert_eq!(e.vault.current_round(), 1);
    assert_eq!(e.vault.started_at(), T0);
    assert_eq!(e.vault.required_payers(1), 2);
    assert_eq!(e.vault.required_payers(3), 2);
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::Started(CircleVault::Started { started_at: T0 }),
                ),
            ],
        );
    // Forming-only calls are closed after start.
    cheat(@e, addr(80));
    assert_eq!(err(e.safe.request_join()), 'WRONG_PHASE');
    cheat(@e, e.organizer);
    assert_eq!(err(e.safe.start()), 'WRONG_PHASE');
    assert_eq!(err(e.safe.cancel()), 'WRONG_PHASE');
    assert_eq!(err(e.safe.confirm_order(version)), 'WRONG_PHASE');
}

#[test]
fn partial_capacity_start_freezes_size() {
    let e = forming_full(3, 10, C, PeriodKind::Weekly, false);
    propose_and_confirm(@e, WEEK);
    start_now(@e);
    assert_eq!(e.vault.size(), 3);
    assert_eq!(e.vault.members(), order(3));
    assert_eq!(e.vault.round_info(3).deadline, T0 + 3 * WEEK);
}

#[test]
#[feature("safe_dispatcher")]
fn cancel_is_terminal() {
    let e = forming(3);
    cheat(@e, e.organizer);
    let mut spy = spy_events();
    e.vault.cancel();
    assert_eq!(e.vault.phase(), Phase::Cancelled);
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    CircleVault::Event::Cancelled(CircleVault::Cancelled {}),
                ),
            ],
        );
    assert_eq!(err(e.safe.cancel()), 'WRONG_PHASE');
    assert_eq!(err(e.safe.start()), 'WRONG_PHASE');
    cheat(@e, m(2));
    assert_eq!(err(e.safe.leave()), 'WRONG_PHASE');
    assert_eq!(err(e.safe.contribute(1)), 'WRONG_PHASE');
    assert_eq!(err(e.safe.release_payout(1)), 'WRONG_PHASE');
    assert_eq!(err(e.safe.pay_arrears(1)), 'WRONG_PHASE');
}

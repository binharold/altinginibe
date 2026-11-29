// Deadline validation: spacing bounds, month lengths, DST, start window, overflow.
use savings_circle::interfaces::{
    ICircleVaultDispatcherTrait, ICircleVaultSafeDispatcherTrait, PeriodKind, Phase,
};
use crate::common::{C, DAY, Env, HOUR, T0, WEEK, cheat, err, forming_full, m, order, warp};

const MAX_U64: u64 = 0xffffffffffffffff;

fn env(kind: PeriodKind) -> Env {
    forming_full(3, 3, C, kind, false)
}

// Deadlines: first, first + g1, first + g1 + g2.
#[feature("safe_dispatcher")]
fn try_set(e: @Env, first: u64, g1: u64, g2: u64) -> Result<(), Array<felt252>> {
    cheat(e, *e.organizer);
    (*e.safe).set_payout_order(order(3).span(), array![first, first + g1, first + g1 + g2].span())
}

#[test]
#[feature("safe_dispatcher")]
fn weekly_spacing_bounds_are_inclusive() {
    let e = env(PeriodKind::Weekly);
    let f = T0 + WEEK;
    assert_eq!(err(try_set(@e, f, WEEK - HOUR - 1, WEEK)), 'BAD_SCHEDULE');
    assert_eq!(err(try_set(@e, f, WEEK, WEEK + HOUR + 1)), 'BAD_SCHEDULE');
    // A DST change shifts a local-midnight weekly deadline by one hour either way.
    assert!(try_set(@e, f, WEEK - HOUR, WEEK + HOUR).is_ok());
    assert!(try_set(@e, f, WEEK, WEEK).is_ok());
}

#[test]
#[feature("safe_dispatcher")]
fn monthly_spacing_covers_every_month_length() {
    let e = env(PeriodKind::Monthly);
    let f = T0 + 30 * DAY;
    // February (28 days) and a 31-day month, each with a DST hour.
    assert!(try_set(@e, f, 28 * DAY - HOUR, 31 * DAY + HOUR).is_ok());
    assert!(try_set(@e, f, 29 * DAY, 30 * DAY).is_ok());
    assert_eq!(err(try_set(@e, f, 28 * DAY - HOUR - 1, 30 * DAY)), 'BAD_SCHEDULE');
    assert_eq!(err(try_set(@e, f, 30 * DAY, 31 * DAY + HOUR + 1)), 'BAD_SCHEDULE');
    // Weekly spacing is not a valid monthly schedule.
    assert_eq!(err(try_set(@e, f, WEEK, WEEK)), 'BAD_SCHEDULE');
}

#[test]
#[feature("safe_dispatcher")]
fn deadlines_must_strictly_increase_and_match_length() {
    let e = env(PeriodKind::Weekly);
    cheat(@e, e.organizer);
    let f = T0 + WEEK;
    assert_eq!(
        err(e.safe.set_payout_order(order(3).span(), array![f, f + WEEK].span())), 'BAD_SCHEDULE',
    );
    assert_eq!(
        err(e.safe.set_payout_order(order(3).span(), array![f, f, f + WEEK].span())),
        'BAD_SCHEDULE',
    );
    assert_eq!(
        err(e.safe.set_payout_order(order(3).span(), array![f + WEEK, f, f + WEEK].span())),
        'BAD_SCHEDULE',
    );
    // Wrong order is reported before wrong dates.
    assert_eq!(
        err(e.safe.set_payout_order(array![m(1), m(1), m(2)].span(), array![f].span())),
        'BAD_ORDER',
    );
}

#[test]
#[feature("safe_dispatcher")]
fn deadline_overflow_is_rejected() {
    let e = env(PeriodKind::Weekly);
    let last_ok = MAX_U64 - DAY;
    assert!(try_set(@e, last_ok - 2 * WEEK, WEEK, WEEK).is_ok());
    assert_eq!(err(try_set(@e, last_ok + 1 - 2 * WEEK, WEEK, WEEK)), 'BAD_SCHEDULE');
}

#[feature("safe_dispatcher")]
fn try_start_with_first(
    kind: PeriodKind, gap: u64, first_offset: u64,
) -> Result<(), Array<felt252>> {
    let e = env(kind);
    let first = T0 + first_offset;
    cheat(@e, e.organizer);
    e.vault.set_payout_order(order(3).span(), array![first, first + gap, first + 2 * gap].span());
    let v = e.vault.order_version();
    for i in 1..4_u32 {
        cheat(@e, m(i));
        e.vault.confirm_order(v);
    }
    cheat(@e, e.organizer);
    let result = e.safe.start();
    if result.is_ok() {
        assert_eq!(e.vault.phase(), Phase::Active);
    } else {
        assert_eq!(e.vault.phase(), Phase::Forming);
    }
    result
}

#[test]
#[feature("safe_dispatcher")]
fn start_window_boundaries_weekly() {
    assert_eq!(err(try_start_with_first(PeriodKind::Weekly, WEEK, DAY - 1)), 'BAD_SCHEDULE');
    assert!(try_start_with_first(PeriodKind::Weekly, WEEK, DAY).is_ok());
    assert!(try_start_with_first(PeriodKind::Weekly, WEEK, WEEK + HOUR).is_ok());
    assert_eq!(
        err(try_start_with_first(PeriodKind::Weekly, WEEK, WEEK + HOUR + 1)), 'BAD_SCHEDULE',
    );
}

#[test]
#[feature("safe_dispatcher")]
fn start_window_boundaries_monthly() {
    let month = 30 * DAY;
    assert!(try_start_with_first(PeriodKind::Monthly, month, 31 * DAY + HOUR).is_ok());
    assert_eq!(
        err(try_start_with_first(PeriodKind::Monthly, month, 31 * DAY + HOUR + 1)), 'BAD_SCHEDULE',
    );
}

#[test]
#[feature("safe_dispatcher")]
fn start_rejects_a_first_deadline_in_the_past() {
    // Confirmations took too long (review C-10): the proposal must be redone.
    let e = env(PeriodKind::Weekly);
    cheat(@e, e.organizer);
    let f = T0 + 2 * DAY;
    e.vault.set_payout_order(order(3).span(), array![f, f + WEEK, f + 2 * WEEK].span());
    let v = e.vault.order_version();
    for i in 1..4_u32 {
        cheat(@e, m(i));
        e.vault.confirm_order(v);
    }
    cheat(@e, e.organizer);
    warp(f + 1);
    assert_eq!(err(e.safe.start()), 'BAD_SCHEDULE');
    warp(f - DAY + 1);
    assert_eq!(err(e.safe.start()), 'BAD_SCHEDULE');
    warp(f - DAY);
    e.vault.start();
    assert_eq!(e.vault.started_at(), f - DAY);
}

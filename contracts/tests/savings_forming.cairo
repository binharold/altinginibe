// Savings vault, Forming phase: deployment through the unchanged factory, roster,
// schedule proposal and validation, consent versions, start and cancel.
use core::poseidon::poseidon_hash_span;
use savings_circle::interfaces::{
    Config, ICircleFactoryDispatcher, ICircleFactoryDispatcherTrait, ICircleFactorySafeDispatcher,
    ICircleFactorySafeDispatcherTrait, ISavingsVaultDispatcher, ISavingsVaultDispatcherTrait,
    ISavingsVaultSafeDispatcherTrait, PeriodKind, Phase,
};
use savings_circle::savings_vault::SavingsVault;
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, EventSpyAssertionsTrait, EventSpyTrait, declare,
    spy_events, start_cheat_caller_address,
};
use crate::common::{C, DAY, HOUR, MONTH, T0, WEEK, addr, err, m, outsider, warp};
use crate::savings_common::{
    SEnv, s_cheat, s_deadlines, s_forming, s_forming_full, s_propose, s_propose_and_confirm,
    s_start_now, s_unlock_for, savings_class, savings_factory,
};

fn config() -> Config {
    Config {
        organizer: addr(27),
        token: addr(42),
        member_capacity: 10,
        contribution: 100_000_000,
        period_kind: PeriodKind::Monthly,
    }
}

fn deploy_direct(cfg: Config) -> Result<ISavingsVaultDispatcher, felt252> {
    let mut calldata = array![];
    cfg.serialize(ref calldata);
    match declare("SavingsVault").unwrap().contract_class().deploy(@calldata) {
        Result::Ok((
            contract_address, _,
        )) => Result::Ok(ISavingsVaultDispatcher { contract_address }),
        Result::Err(data) => Result::Err(*data.at(0)),
    }
}

fn set(e: @SEnv, deadlines: Array<u64>, unlock_at: u64) {
    s_cheat(e, *e.organizer);
    (*e.vault).set_schedule(deadlines.span(), unlock_at);
}

#[feature("safe_dispatcher")]
fn set_err(e: @SEnv, deadlines: Array<u64>, unlock_at: u64) -> felt252 {
    s_cheat(e, *e.organizer);
    err((*e.safe).set_schedule(deadlines.span(), unlock_at))
}

#[test]
#[feature("safe_dispatcher")]
fn unchanged_factory_deploys_and_registers_savings_vaults() {
    warp(T0);
    let cfg = config();
    let class_hash = savings_class();
    let factory_address = savings_factory(class_hash, cfg.token);
    let factory = ICircleFactoryDispatcher { contract_address: factory_address };
    assert_eq!(factory.vault_class_hash(), class_hash);
    assert_eq!(factory.token(), cfg.token);
    let mut deployed = array![];
    for organizer in array![cfg.organizer, addr(28)] {
        start_cheat_caller_address(factory_address, organizer);
        let mut spy = spy_events();
        let vault = factory.create_circle(cfg.member_capacity, cfg.contribution, cfg.period_kind);
        let events = spy.get_events().events;
        assert_eq!(events.len(), 1);
        let (emitter, event) = events.at(0);
        assert_eq!(*emitter, factory_address);
        assert_eq!(event.keys, @array![selector!("CircleCreated"), organizer.into(), vault.into()]);
        assert!(factory.is_circle(vault));
        let instance = ISavingsVaultDispatcher { contract_address: vault };
        assert_eq!(instance.factory(), factory_address);
        assert_eq!(instance.config(), Config { organizer, ..cfg });
        assert_eq!(instance.organizer(), organizer);
        assert_eq!(instance.token(), cfg.token);
        assert_eq!(instance.phase(), Phase::Forming);
        deployed.append(vault);
    }
    assert_ne!(deployed.at(0), deployed.at(1));
    // The factory keeps its own constructor checks.
    let safe = ICircleFactorySafeDispatcher { contract_address: factory_address };
    assert_eq!(err(safe.create_circle(1, C, PeriodKind::Weekly)), 'INVALID_CONFIG');
    assert_eq!(err(safe.create_circle(31, C, PeriodKind::Weekly)), 'INVALID_CONFIG');
    assert_eq!(err(safe.create_circle(2, 0, PeriodKind::Weekly)), 'INVALID_CONFIG');
    // A direct deployment works but is not registered.
    let direct = deploy_direct(cfg).unwrap();
    assert!(!factory.is_circle(direct.contract_address));
}

#[test]
fn constructor_rejects_invalid_config() {
    let cfg = config();
    assert_eq!(deploy_direct(Config { organizer: addr(0), ..cfg }).unwrap_err(), 'INVALID_CONFIG');
    assert_eq!(deploy_direct(Config { token: addr(0), ..cfg }).unwrap_err(), 'INVALID_CONFIG');
    assert_eq!(deploy_direct(Config { member_capacity: 1, ..cfg }).unwrap_err(), 'INVALID_CONFIG');
    assert_eq!(deploy_direct(Config { member_capacity: 31, ..cfg }).unwrap_err(), 'INVALID_CONFIG');
    assert_eq!(deploy_direct(Config { contribution: 0, ..cfg }).unwrap_err(), 'INVALID_CONFIG');
    // Inclusive capacity endpoints and one base unit are valid.
    deploy_direct(Config { member_capacity: 2, contribution: 1, ..cfg }).unwrap();
    deploy_direct(Config { member_capacity: 30, ..cfg }).unwrap();
}

#[test]
#[feature("safe_dispatcher")]
fn forming_defaults_and_bounded_round_views() {
    let e = s_forming(2, 3);
    assert_eq!(e.vault.phase(), Phase::Forming);
    assert_eq!(e.vault.approved_count(), 2);
    assert_eq!(e.vault.members(), array![m(1), m(2)]);
    assert_eq!(e.vault.schedule_version(), 0);
    assert_eq!(e.vault.schedule_hash(), 0);
    assert_eq!(e.vault.round_count(), 0);
    assert_eq!(e.vault.unlock_at(), 0);
    assert_eq!(e.vault.proposed_schedule(), (array![], 0));
    assert_eq!(e.vault.started_at(), 0);
    assert_eq!(e.vault.current_round(), 0);
    assert_eq!(e.vault.total_saved(), 0);
    assert_eq!(e.vault.saved_of(m(1)), 0);
    assert_eq!(e.vault.exit_round(m(1)), 0);
    assert!(!e.vault.is_confirmed(m(1)));
    // Without a proposal every round view is out of range.
    assert_eq!(err(e.safe.round_info(1)), 'WRONG_ROUND');
    assert_eq!(err(e.safe.has_paid(1, m(1))), 'WRONG_ROUND');
    assert_eq!(err(e.safe.is_eligible(1, m(1))), 'WRONG_ROUND');
    s_propose(@e, WEEK);
    assert_eq!(err(e.safe.round_info(0)), 'WRONG_ROUND');
    assert_eq!(err(e.safe.round_info(4)), 'WRONG_ROUND');
    let info = e.vault.round_info(3);
    assert_eq!(info.deadline, T0 + 3 * WEEK);
    assert_eq!(info.opens_at, T0 + 2 * WEEK);
    assert_eq!(info.payers, 0);
    assert_eq!(info.total, 0);
    // Before start there is nothing to pay or release.
    s_cheat(@e, m(1));
    assert_eq!(err(e.safe.contribute(1)), 'WRONG_PHASE');
    assert_eq!(err(e.safe.release_savings(m(1))), 'WRONG_PHASE');
}

#[test]
#[feature("safe_dispatcher")]
fn organizer_only_calls_reject_members() {
    let e = s_forming(3, 2);
    s_propose_and_confirm(@e, WEEK);
    s_cheat(@e, m(2));
    assert_eq!(err(e.safe.approve_member(m(3))), 'ORGANIZER_ONLY');
    assert_eq!(err(e.safe.reject_request(m(3))), 'ORGANIZER_ONLY');
    assert_eq!(err(e.safe.remove_member(m(3))), 'ORGANIZER_ONLY');
    assert_eq!(
        err(e.safe.set_schedule(s_deadlines(2, WEEK).span(), s_unlock_for(2, WEEK))),
        'ORGANIZER_ONLY',
    );
    assert_eq!(err(e.safe.start()), 'ORGANIZER_ONLY');
    assert_eq!(err(e.safe.cancel()), 'ORGANIZER_ONLY');
    assert_eq!(e.vault.phase(), Phase::Forming);
    assert_eq!(e.vault.schedule_version(), 1);
}

#[test]
#[feature("safe_dispatcher")]
fn join_approve_reject_remove_and_capacity() {
    let e = s_forming_full(2, 3, 2, C, PeriodKind::Weekly, false);
    let a = addr(777);
    let b = addr(778);
    s_cheat(@e, a);
    let mut spy = spy_events();
    e.vault.request_join();
    assert!(e.vault.is_pending(a));
    assert_eq!(err(e.safe.request_join()), 'BAD_MEMBER');
    s_cheat(@e, m(1));
    assert_eq!(err(e.safe.request_join()), 'BAD_MEMBER');
    s_cheat(@e, addr(0));
    assert_eq!(err(e.safe.request_join()), 'BAD_MEMBER');
    s_cheat(@e, b);
    e.vault.request_join();
    s_cheat(@e, e.organizer);
    assert_eq!(err(e.safe.approve_member(addr(779))), 'BAD_MEMBER');
    e.vault.approve_member(a);
    assert_eq!(err(e.safe.approve_member(b)), 'FULL');
    e.vault.reject_request(b);
    assert!(!e.vault.is_pending(b));
    assert_eq!(err(e.safe.reject_request(b)), 'BAD_MEMBER');
    e.vault.remove_member(m(1));
    assert_eq!(e.vault.members(), array![a, m(2)]);
    assert_eq!(err(e.safe.remove_member(m(1))), 'BAD_MEMBER');
    let v = e.vault.contract_address;
    spy
        .assert_emitted(
            @array![
                (v, SavingsVault::Event::JoinRequested(SavingsVault::JoinRequested { member: a })),
                (
                    v,
                    SavingsVault::Event::MemberApproved(SavingsVault::MemberApproved { member: a })
                ),
                (
                    v,
                    SavingsVault::Event::RequestRejected(
                        SavingsVault::RequestRejected { member: b }
                    ),
                ),
                (
                    v,
                    SavingsVault::Event::MemberRemoved(
                        SavingsVault::MemberRemoved { member: m(1) }
                    ),
                ),
            ],
        );
}

#[test]
#[feature("safe_dispatcher")]
fn weekly_schedule_validation_at_every_bound() {
    let e = s_forming(2, 3);
    let base = T0 + WEEK;
    // Length: 1..=60.
    assert_eq!(set_err(@e, array![], base + DAY), 'BAD_SCHEDULE');
    let mut long = array![];
    for i in 0..61_u64 {
        long.append(base + i * WEEK);
    }
    assert_eq!(set_err(@e, long, base + 61 * WEEK), 'BAD_SCHEDULE');
    let mut sixty = array![];
    for i in 0..60_u64 {
        sixty.append(base + i * WEEK);
    }
    set(@e, sixty, base + 59 * WEEK + DAY);
    assert_eq!(e.vault.round_count(), 60);
    // Strictly increasing.
    assert_eq!(set_err(@e, array![base, base], base + DAY), 'BAD_SCHEDULE');
    assert_eq!(set_err(@e, array![base + WEEK, base], base + 2 * WEEK), 'BAD_SCHEDULE');
    // Inclusive weekly spacing [7d - 1h, 7d + 1h].
    set(@e, array![base, base + WEEK - HOUR], base + WEEK - HOUR + DAY);
    set(@e, array![base, base + WEEK + HOUR], base + WEEK + HOUR + DAY);
    let short = base + WEEK - HOUR - 1;
    assert_eq!(set_err(@e, array![base, short], short + DAY), 'BAD_SCHEDULE');
    let long_gap = base + WEEK + HOUR + 1;
    assert_eq!(set_err(@e, array![base, long_gap], long_gap + DAY), 'BAD_SCHEDULE');
    // Unlock: [last + 1 day, last + max weekly spacing], inclusive.
    let last = base + WEEK;
    assert_eq!(set_err(@e, array![base, last], last), 'BAD_SCHEDULE');
    assert_eq!(set_err(@e, array![base, last], last - 1), 'BAD_SCHEDULE');
    assert_eq!(set_err(@e, array![base, last], last + DAY - 1), 'BAD_SCHEDULE');
    set(@e, array![base, last], last + DAY);
    set(@e, array![base, last], last + WEEK + HOUR);
    assert_eq!(set_err(@e, array![base, last], last + WEEK + HOUR + 1), 'BAD_SCHEDULE');
    // A single deadline is a valid schedule.
    set(@e, array![base], base + DAY);
    assert_eq!(e.vault.round_count(), 1);
}

#[test]
#[feature("safe_dispatcher")]
fn monthly_schedule_validation_and_overflow() {
    let e = s_forming_full(2, 2, 2, C, PeriodKind::Monthly, false);
    let base = T0 + MONTH;
    set(@e, array![base, base + 28 * DAY - HOUR], base + 28 * DAY - HOUR + DAY);
    set(@e, array![base, base + 31 * DAY + HOUR], base + 31 * DAY + HOUR + 31 * DAY + HOUR);
    let short = base + 28 * DAY - HOUR - 1;
    assert_eq!(set_err(@e, array![base, short], short + DAY), 'BAD_SCHEDULE');
    let long_gap = base + 31 * DAY + HOUR + 1;
    assert_eq!(set_err(@e, array![base, long_gap], long_gap + DAY), 'BAD_SCHEDULE');
    let last = base + MONTH;
    assert_eq!(set_err(@e, array![base, last], last + 31 * DAY + HOUR + 1), 'BAD_SCHEDULE',);
    // Deadlines above u64::MAX - 86400 are rejected; the unlock math never overflows.
    let max: u64 = 0xffffffffffffffff;
    let top = max - DAY;
    assert_eq!(set_err(@e, array![top + 1], max), 'BAD_SCHEDULE');
    set(@e, array![top], max);
    assert_eq!(e.vault.unlock_at(), max);
    assert_eq!(set_err(@e, array![top - MONTH, top], max - 1), 'BAD_SCHEDULE');
}

#[test]
#[feature("safe_dispatcher")]
fn set_schedule_stores_hashes_and_replaces_the_proposal() {
    let e = s_forming(2, 3);
    let deadlines = s_deadlines(3, WEEK);
    let unlock = s_unlock_for(3, WEEK);
    let mut spy = spy_events();
    set(@e, deadlines.clone(), unlock);
    let mut preimage = array![];
    deadlines.span().serialize(ref preimage);
    unlock.serialize(ref preimage);
    let hash = poseidon_hash_span(preimage.span());
    assert_eq!(e.vault.schedule_hash(), hash);
    assert_eq!(e.vault.schedule_version(), 1);
    assert_eq!(e.vault.round_count(), 3);
    assert_eq!(e.vault.unlock_at(), unlock);
    assert_eq!(e.vault.proposed_schedule(), (deadlines.clone(), unlock));
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    SavingsVault::Event::ScheduleSet(
                        SavingsVault::ScheduleSet { schedule_version: 1, schedule_hash: hash },
                    ),
                ),
            ],
        );
    // A shorter proposal replaces the whole old one.
    set(@e, array![T0 + 2 * WEEK], T0 + 2 * WEEK + DAY);
    assert_eq!(e.vault.schedule_version(), 2);
    assert_eq!(e.vault.round_count(), 1);
    assert_eq!(e.vault.proposed_schedule(), (array![T0 + 2 * WEEK], T0 + 2 * WEEK + DAY));
    assert_eq!(err(e.safe.round_info(2)), 'WRONG_ROUND');
    assert_ne!(e.vault.schedule_hash(), hash);
    // A rejected proposal changes nothing.
    assert_eq!(set_err(@e, array![], T0), 'BAD_SCHEDULE');
    assert_eq!(e.vault.schedule_version(), 2);
    assert_eq!(e.vault.round_count(), 1);
}

#[test]
#[feature("safe_dispatcher")]
fn confirm_schedule_rules() {
    let e = s_forming(2, 2);
    s_cheat(@e, m(1));
    assert_eq!(err(e.safe.confirm_schedule(0)), 'BAD_SCHEDULE');
    s_propose(@e, WEEK);
    s_cheat(@e, outsider());
    assert_eq!(err(e.safe.confirm_schedule(1)), 'BAD_MEMBER');
    let pending = addr(555);
    s_cheat(@e, pending);
    e.vault.request_join();
    assert_eq!(err(e.safe.confirm_schedule(1)), 'BAD_MEMBER');
    s_cheat(@e, m(2));
    assert_eq!(err(e.safe.confirm_schedule(0)), 'STALE_VERSION');
    assert_eq!(err(e.safe.confirm_schedule(2)), 'STALE_VERSION');
    let mut spy = spy_events();
    e.vault.confirm_schedule(1);
    e.vault.confirm_schedule(1);
    assert!(e.vault.is_confirmed(m(2)));
    assert!(!e.vault.is_confirmed(m(1)));
    let events = spy.get_events().events;
    assert_eq!(events.len(), 1, "reconfirming is idempotent");
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    SavingsVault::Event::ScheduleConfirmed(
                        SavingsVault::ScheduleConfirmed { member: m(2), schedule_version: 1 },
                    ),
                ),
            ],
        );
    // A new proposal voids every earlier confirmation.
    s_propose(@e, WEEK);
    assert!(!e.vault.is_confirmed(m(2)));
    s_cheat(@e, m(2));
    assert_eq!(err(e.safe.confirm_schedule(1)), 'STALE_VERSION');
}

#[test]
#[feature("safe_dispatcher")]
fn roster_changes_keep_schedule_and_consent() {
    let e = s_forming_full(2, 4, 2, C, PeriodKind::Weekly, false);
    s_propose_and_confirm(@e, WEEK);
    let hash = e.vault.schedule_hash();
    // Approving a newcomer keeps the proposal and everyone's consent.
    let a = addr(600);
    s_cheat(@e, a);
    e.vault.request_join();
    s_cheat(@e, e.organizer);
    e.vault.approve_member(a);
    assert_eq!(e.vault.schedule_version(), 1);
    assert_eq!(e.vault.schedule_hash(), hash);
    assert!(e.vault.is_confirmed(m(1)) && e.vault.is_confirmed(m(2)));
    // ...but the newcomer must confirm before start.
    assert_eq!(err(e.safe.start()), 'UNCONFIRMED');
    s_cheat(@e, a);
    e.vault.confirm_schedule(1);
    // Removing a member clears only that member's consent.
    s_cheat(@e, e.organizer);
    e.vault.remove_member(a);
    assert!(!e.vault.is_confirmed(a));
    assert!(e.vault.is_confirmed(m(1)) && e.vault.is_confirmed(m(2)));
    assert_eq!(e.vault.schedule_version(), 1);
    // Re-approved, the same account has to confirm again.
    s_cheat(@e, a);
    e.vault.request_join();
    s_cheat(@e, e.organizer);
    e.vault.approve_member(a);
    assert!(!e.vault.is_confirmed(a));
    assert_eq!(err(e.safe.start()), 'UNCONFIRMED');
    // An approved member who leaves in Forming also loses consent; the schedule stays.
    s_cheat(@e, a);
    e.vault.leave();
    assert!(!e.vault.is_member(a));
    assert_eq!(e.vault.round_count(), 2);
    s_start_now(@e);
    assert_eq!(e.vault.phase(), Phase::Active);
    assert_eq!(e.vault.members(), array![m(1), m(2)]);
}

#[test]
#[feature("safe_dispatcher")]
fn start_requirements_in_order() {
    // Fewer than two approved members.
    let e = s_forming_full(1, 2, 2, C, PeriodKind::Weekly, false);
    s_propose_and_confirm(@e, WEEK);
    s_cheat(@e, e.organizer);
    assert_eq!(err(e.safe.start()), 'BAD_MEMBER');
    // No proposal.
    let e = s_forming(2, 2);
    s_cheat(@e, e.organizer);
    assert_eq!(err(e.safe.start()), 'BAD_SCHEDULE');
    // Missing consent.
    s_propose(@e, WEEK);
    s_cheat(@e, m(1));
    e.vault.confirm_schedule(1);
    s_cheat(@e, e.organizer);
    assert_eq!(err(e.safe.start()), 'UNCONFIRMED');
    s_cheat(@e, m(2));
    e.vault.confirm_schedule(1);
    // First deadline must be in [now + 1 day, now + max spacing].
    warp(T0 + WEEK - DAY + 1);
    s_cheat(@e, e.organizer);
    assert_eq!(err(e.safe.start()), 'BAD_SCHEDULE');
    warp(T0 + WEEK + 1);
    assert_eq!(err(e.safe.start()), 'BAD_SCHEDULE');
    warp(T0 - HOUR - 1);
    assert_eq!(err(e.safe.start()), 'BAD_SCHEDULE');
    warp(T0 - HOUR);
    let mut spy = spy_events();
    e.vault.start();
    assert_eq!(e.vault.phase(), Phase::Active);
    assert_eq!(e.vault.started_at(), T0 - HOUR);
    assert_eq!(e.vault.current_round(), 1);
    spy
        .assert_emitted(
            @array![
                (
                    e.vault.contract_address,
                    SavingsVault::Event::Started(SavingsVault::Started { started_at: T0 - HOUR }),
                ),
            ],
        );
    // Forming-only calls are closed now; roster and schedule are frozen.
    assert_eq!(err(e.safe.start()), 'WRONG_PHASE');
    assert_eq!(err(e.safe.cancel()), 'WRONG_PHASE');
    assert_eq!(
        err(e.safe.set_schedule(s_deadlines(2, WEEK).span(), s_unlock_for(2, WEEK))), 'WRONG_PHASE',
    );
    assert_eq!(err(e.safe.remove_member(m(2))), 'WRONG_PHASE');
    s_cheat(@e, addr(900));
    assert_eq!(err(e.safe.request_join()), 'WRONG_PHASE');
    s_cheat(@e, m(2));
    assert_eq!(err(e.safe.confirm_schedule(1)), 'WRONG_PHASE');
    assert_eq!(e.vault.round_count(), 2);
    assert_eq!(e.vault.approved_count(), 2);
}

#[test]
#[feature("safe_dispatcher")]
fn forming_leave_and_cancel() {
    let e = s_forming(3, 2);
    s_propose_and_confirm(@e, WEEK);
    let pending = addr(700);
    s_cheat(@e, pending);
    e.vault.request_join();
    let mut spy = spy_events();
    e.vault.leave();
    assert!(!e.vault.is_pending(pending));
    assert_eq!(err(e.safe.leave()), 'BAD_MEMBER');
    s_cheat(@e, m(3));
    e.vault.leave();
    assert!(!e.vault.is_member(m(3)));
    assert_eq!(e.vault.schedule_version(), 1);
    let v = e.vault.contract_address;
    spy
        .assert_emitted(
            @array![
                (
                    v,
                    SavingsVault::Event::RequestWithdrawn(
                        SavingsVault::RequestWithdrawn { member: pending },
                    ),
                ),
                (
                    v,
                    SavingsVault::Event::MemberLeft(
                        SavingsVault::MemberLeft { member: m(3), effective_round: 0 },
                    ),
                ),
            ],
        );
    s_cheat(@e, e.organizer);
    e.vault.cancel();
    assert_eq!(e.vault.phase(), Phase::Cancelled);
    // Cancelled is terminal.
    assert_eq!(err(e.safe.cancel()), 'WRONG_PHASE');
    assert_eq!(err(e.safe.start()), 'WRONG_PHASE');
    s_cheat(@e, m(1));
    assert_eq!(err(e.safe.leave()), 'WRONG_PHASE');
    assert_eq!(err(e.safe.contribute(1)), 'WRONG_PHASE');
    assert_eq!(err(e.safe.release_savings(m(1))), 'WRONG_PHASE');
    s_cheat(@e, addr(901));
    assert_eq!(err(e.safe.request_join()), 'WRONG_PHASE');
    warp(T0 + 100 * WEEK);
    assert_eq!(e.vault.phase(), Phase::Cancelled);
    assert_eq!(e.vault.current_round(), 0);
}

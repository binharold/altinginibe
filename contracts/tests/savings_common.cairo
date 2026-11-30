// Shared fixtures for the date-locked savings vault.
// Spec: docs/CONTRACT_INTERFACE.md, "Date-locked savings vault".
// The vault is deployed through the unchanged CircleFactory constructed with the
// SavingsVault class hash.
use openzeppelin::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use savings_circle::interfaces::{
    ICircleFactoryDispatcher, ICircleFactoryDispatcherTrait, ISavingsVaultDispatcher,
    ISavingsVaultDispatcherTrait, ISavingsVaultSafeDispatcher, PeriodKind, Phase,
};
use savings_circle::mocks::mock_usdc::{ITestMintDispatcher, ITestMintDispatcherTrait};
use savings_circle::mocks::test_token::ITestTokenControlDispatcher;
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, declare, start_cheat_caller_address,
    stop_cheat_caller_address,
};
use starknet::{ClassHash, ContractAddress};
use crate::common::{DAY, FUNDS, MONTH, T0, WEEK, deploy_token, m, outsider, warp};

#[derive(Drop, Copy)]
pub struct SEnv {
    pub vault: ISavingsVaultDispatcher,
    pub safe: ISavingsVaultSafeDispatcher,
    pub token: ContractAddress,
    pub factory: ContractAddress,
    pub class_hash: ClassHash,
    pub organizer: ContractAddress,
    pub n: u32,
    pub rounds: u32,
    pub c: u128,
}

pub fn s_cheat(e: @SEnv, who: ContractAddress) {
    start_cheat_caller_address(*e.vault.contract_address, who);
}

pub fn s_control(e: @SEnv) -> ITestTokenControlDispatcher {
    ITestTokenControlDispatcher { contract_address: *e.token }
}

pub fn s_bal(e: @SEnv, who: ContractAddress) -> u256 {
    IERC20Dispatcher { contract_address: *e.token }.balance_of(who)
}

pub fn s_fund(e: @SEnv, who: ContractAddress, amount: u256) {
    ITestMintDispatcher { contract_address: *e.token }.mint(who, amount);
    start_cheat_caller_address(*e.token, who);
    IERC20Dispatcher { contract_address: *e.token }
        .approve(*e.vault.contract_address, 0xffffffffffffffffffffffffffffffff_u256 * 2);
    stop_cheat_caller_address(*e.token);
}

pub fn s_approve_exact(e: @SEnv, who: ContractAddress, amount: u256) {
    start_cheat_caller_address(*e.token, who);
    IERC20Dispatcher { contract_address: *e.token }.approve(*e.vault.contract_address, amount);
    stop_cheat_caller_address(*e.token);
}

// A plain ERC-20 transfer to the vault that bypasses every vault entrypoint.
pub fn s_transfer_direct(e: @SEnv, from: ContractAddress, amount: u256) {
    start_cheat_caller_address(*e.token, from);
    IERC20Dispatcher { contract_address: *e.token }.transfer(*e.vault.contract_address, amount);
    stop_cheat_caller_address(*e.token);
}

pub fn savings_class() -> ClassHash {
    *declare("SavingsVault").unwrap().contract_class().class_hash
}

// The unchanged CircleFactory, constructed with the SavingsVault class hash.
pub fn savings_factory(class_hash: ClassHash, token: ContractAddress) -> ContractAddress {
    let (factory, _) = declare("CircleFactory")
        .unwrap()
        .contract_class()
        .deploy(@array![class_hash.into(), token.into()])
        .unwrap();
    factory
}

// A Forming savings circle created through the factory with n approved, funded members.
// `rounds` is only recorded here; the schedule is proposed by the caller.
pub fn s_forming_full(
    n: u32, capacity: u16, rounds: u32, c: u128, kind: PeriodKind, controlled: bool,
) -> SEnv {
    warp(T0);
    let token = deploy_token(controlled);
    let class_hash = savings_class();
    let factory = savings_factory(class_hash, token);
    let organizer = m(1);
    start_cheat_caller_address(factory, organizer);
    let vault_address = ICircleFactoryDispatcher { contract_address: factory }
        .create_circle(capacity, c, kind);
    stop_cheat_caller_address(factory);
    let e = SEnv {
        vault: ISavingsVaultDispatcher { contract_address: vault_address },
        safe: ISavingsVaultSafeDispatcher { contract_address: vault_address },
        token,
        factory,
        class_hash,
        organizer,
        n,
        rounds,
        c,
    };
    for i in 1..n + 1 {
        s_cheat(@e, m(i));
        e.vault.request_join();
        s_cheat(@e, organizer);
        e.vault.approve_member(m(i));
        s_fund(@e, m(i), FUNDS);
    }
    e
}

pub fn s_forming(n: u32, rounds: u32) -> SEnv {
    s_forming_full(n, n.try_into().unwrap(), rounds, crate::common::C, PeriodKind::Weekly, false)
}

pub fn s_step_of(kind: PeriodKind) -> u64 {
    match kind {
        PeriodKind::Weekly => WEEK,
        PeriodKind::Monthly => MONTH,
    }
}

// Deadlines spaced exactly `step` apart, first one `step` after T0.
pub fn s_deadlines(rounds: u32, step: u64) -> Array<u64> {
    let mut out = array![];
    for i in 1..rounds + 1 {
        let i: u64 = i.into();
        out.append(T0 + step * i);
    }
    out
}

// Unlock two days after the last deadline (inside [1 day, max spacing]).
pub fn s_unlock_for(rounds: u32, step: u64) -> u64 {
    let r: u64 = rounds.into();
    T0 + step * r + 2 * DAY
}

pub fn s_propose(e: @SEnv, step: u64) {
    s_cheat(e, *e.organizer);
    (*e.vault).set_schedule(s_deadlines(*e.rounds, step).span(), s_unlock_for(*e.rounds, step));
}

pub fn s_propose_and_confirm(e: @SEnv, step: u64) {
    s_propose(e, step);
    let version = (*e.vault).schedule_version();
    for i in 1..*e.n + 1 {
        s_cheat(e, m(i));
        (*e.vault).confirm_schedule(version);
    }
}

pub fn s_start_now(e: @SEnv) {
    s_cheat(e, *e.organizer);
    (*e.vault).start();
}

// Active weekly savings circle at T0: n members, `rounds` deadlines T0 + i weeks,
// unlock two days after the last deadline.
pub fn s_active_full(n: u32, rounds: u32, c: u128, controlled: bool) -> SEnv {
    let e = s_forming_full(n, n.try_into().unwrap(), rounds, c, PeriodKind::Weekly, controlled);
    s_propose_and_confirm(@e, WEEK);
    s_start_now(@e);
    assert_eq!(e.vault.phase(), Phase::Active);
    e
}

pub fn s_active(n: u32, rounds: u32) -> SEnv {
    s_active_full(n, rounds, crate::common::C, false)
}

pub fn s_deadline(r: u16) -> u64 {
    T0 + WEEK * r.into()
}

pub fn s_opens(r: u16) -> u64 {
    if r == 1 {
        T0
    } else {
        s_deadline(r - 1)
    }
}

pub fn s_unlock(e: @SEnv) -> u64 {
    s_unlock_for(*e.rounds, WEEK)
}

pub fn s_pay(e: @SEnv, who: ContractAddress, round: u16) {
    s_cheat(e, who);
    (*e.vault).contribute(round);
}

// Every eligible, unpaid member except those in `skip` pays `round`.
pub fn s_pay_all_except(e: @SEnv, round: u16, skip: Span<u32>) {
    for i in 1..*e.n + 1 {
        let who = m(i);
        let mut skipped = false;
        for s in skip {
            if *s == i {
                skipped = true;
            }
        }
        if !skipped && (*e.vault).is_eligible(round, who) && !(*e.vault).has_paid(round, who) {
            s_pay(e, who, round);
        }
    }
}

pub fn s_pay_all(e: @SEnv, round: u16) {
    s_pay_all_except(e, round, array![].span());
}

pub fn s_release(e: @SEnv, who: ContractAddress) {
    s_cheat(e, outsider());
    (*e.vault).release_savings(who);
}

pub fn s_c256(e: @SEnv) -> u256 {
    (*e.c).into()
}

// Conservation invariant: the vault holds exactly the unreleased savings (plus untracked
// direct transfers), and the per-member balances add up to total_saved.
pub fn s_assert_conserved(e: @SEnv) {
    s_assert_conserved_with_surplus(e, 0);
}

pub fn s_assert_conserved_with_surplus(e: @SEnv, surplus: u256) {
    let mut sum = 0;
    for i in 1..*e.n + 1 {
        sum += (*e.vault).saved_of(m(i));
    }
    assert_eq!(sum, (*e.vault).total_saved());
    assert_eq!(s_bal(e, *e.vault.contract_address), (*e.vault).total_saved() + surplus);
}

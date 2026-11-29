// Shared fixtures for the lifecycle tests. Spec: docs/CONTRACT_INTERFACE.md.
use openzeppelin::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use savings_circle::interfaces::{
    ICircleFactoryDispatcher, ICircleFactoryDispatcherTrait, ICircleVaultDispatcher,
    ICircleVaultDispatcherTrait, ICircleVaultSafeDispatcher, PeriodKind, Phase,
};
use savings_circle::mocks::mock_usdc::{ITestMintDispatcher, ITestMintDispatcherTrait};
use savings_circle::mocks::test_token::ITestTokenControlDispatcher;
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, declare, start_cheat_block_timestamp_global,
    start_cheat_caller_address, stop_cheat_caller_address,
};
use starknet::ContractAddress;

pub const C: u128 = 100_000_000; // 100 USDC in six-decimal base units
pub const T0: u64 = 1_700_000_000;
pub const HOUR: u64 = 3600;
pub const DAY: u64 = 86400;
pub const WEEK: u64 = 604800;
pub const MONTH: u64 = 30 * 86400;
pub const FUNDS: u256 = 1_000_000_000_000; // per member

#[derive(Drop, Copy)]
pub struct Env {
    pub vault: ICircleVaultDispatcher,
    pub safe: ICircleVaultSafeDispatcher,
    pub token: ContractAddress,
    pub factory: ContractAddress,
    pub organizer: ContractAddress,
    pub n: u32,
    pub c: u128,
}

pub fn addr(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}

// Members are m(1)..m(n). m(1) is the organizer, who joins like everyone else.
pub fn m(i: u32) -> ContractAddress {
    addr(1000 + i.into())
}

pub fn outsider() -> ContractAddress {
    addr(999)
}

pub fn warp(ts: u64) {
    start_cheat_block_timestamp_global(ts);
}

pub fn cheat(e: @Env, who: ContractAddress) {
    start_cheat_caller_address(*e.vault.contract_address, who);
}

pub fn err<T, +Drop<T>>(result: Result<T, Array<felt252>>) -> felt252 {
    match result {
        Result::Ok(_) => panic!("expected revert"),
        Result::Err(data) => *data.at(0),
    }
}

pub fn deploy_token(controlled: bool) -> ContractAddress {
    let name = if controlled {
        "TestToken"
    } else {
        "MockUSDC"
    };
    let (address, _) = declare(name).unwrap().contract_class().deploy(@array![]).unwrap();
    address
}

pub fn control(e: @Env) -> ITestTokenControlDispatcher {
    ITestTokenControlDispatcher { contract_address: *e.token }
}

pub fn bal(e: @Env, who: ContractAddress) -> u256 {
    IERC20Dispatcher { contract_address: *e.token }.balance_of(who)
}

pub fn fund(e: @Env, who: ContractAddress, amount: u256) {
    ITestMintDispatcher { contract_address: *e.token }.mint(who, amount);
    start_cheat_caller_address(*e.token, who);
    IERC20Dispatcher { contract_address: *e.token }
        .approve(*e.vault.contract_address, 0xffffffffffffffffffffffffffffffff_u256 * 2);
    stop_cheat_caller_address(*e.token);
}

// A plain ERC-20 transfer to the vault that bypasses every vault entrypoint.
pub fn transfer_direct(e: @Env, from: ContractAddress, amount: u256) {
    start_cheat_caller_address(*e.token, from);
    IERC20Dispatcher { contract_address: *e.token }.transfer(*e.vault.contract_address, amount);
    stop_cheat_caller_address(*e.token);
}

pub fn approve_exact(e: @Env, who: ContractAddress, amount: u256) {
    start_cheat_caller_address(*e.token, who);
    IERC20Dispatcher { contract_address: *e.token }.approve(*e.vault.contract_address, amount);
    stop_cheat_caller_address(*e.token);
}

// A Forming circle created through the factory with n approved, funded members.
pub fn forming_full(n: u32, capacity: u16, c: u128, kind: PeriodKind, controlled: bool) -> Env {
    warp(T0);
    let token = deploy_token(controlled);
    let vault_class = declare("CircleVault").unwrap().contract_class();
    let (factory, _) = declare("CircleFactory")
        .unwrap()
        .contract_class()
        .deploy(@array![(*vault_class.class_hash).into(), token.into()])
        .unwrap();
    let organizer = m(1);
    start_cheat_caller_address(factory, organizer);
    let vault_address = ICircleFactoryDispatcher { contract_address: factory }
        .create_circle(capacity, c, kind);
    stop_cheat_caller_address(factory);
    let e = Env {
        vault: ICircleVaultDispatcher { contract_address: vault_address },
        safe: ICircleVaultSafeDispatcher { contract_address: vault_address },
        token,
        factory,
        organizer,
        n,
        c,
    };
    for i in 1..n + 1 {
        cheat(@e, m(i));
        e.vault.request_join();
        cheat(@e, organizer);
        e.vault.approve_member(m(i));
        fund(@e, m(i), FUNDS);
    }
    e
}

pub fn forming(n: u32) -> Env {
    forming_full(n, n.try_into().unwrap(), C, PeriodKind::Weekly, false)
}

pub fn order(n: u32) -> Array<ContractAddress> {
    let mut out = array![];
    for i in 1..n + 1 {
        out.append(m(i));
    }
    out
}

// Deadlines spaced exactly `step` apart, first one `step` after T0.
pub fn deadlines(n: u32, step: u64) -> Array<u64> {
    let mut out = array![];
    for i in 1..n + 1 {
        let i: u64 = i.into();
        out.append(T0 + step * i);
    }
    out
}

pub fn step_of(kind: PeriodKind) -> u64 {
    match kind {
        PeriodKind::Weekly => WEEK,
        PeriodKind::Monthly => MONTH,
    }
}

pub fn propose_and_confirm(e: @Env, step: u64) {
    cheat(e, *e.organizer);
    (*e.vault).set_payout_order(order(*e.n).span(), deadlines(*e.n, step).span());
    let version = (*e.vault).order_version();
    for i in 1..*e.n + 1 {
        cheat(e, m(i));
        (*e.vault).confirm_order(version);
    }
}

pub fn start_now(e: @Env) {
    cheat(e, *e.organizer);
    (*e.vault).start();
}

// Active circle at T0: n members, slot i = m(i), weekly deadlines T0 + i weeks.
pub fn active_full(n: u32, c: u128, controlled: bool) -> Env {
    let e = forming_full(n, n.try_into().unwrap(), c, PeriodKind::Weekly, controlled);
    propose_and_confirm(@e, WEEK);
    start_now(@e);
    assert_eq!(e.vault.phase(), Phase::Active);
    e
}

pub fn active(n: u32) -> Env {
    active_full(n, C, false)
}

pub fn deadline(r: u16) -> u64 {
    T0 + WEEK * r.into()
}

pub fn opens(r: u16) -> u64 {
    if r == 1 {
        T0
    } else {
        deadline(r - 1)
    }
}

pub fn closes(r: u16) -> u64 {
    deadline(r) + DAY
}

pub fn pay(e: @Env, who: ContractAddress, round: u16) {
    cheat(e, who);
    (*e.vault).contribute(round);
}

// Every eligible member except those in `skip` pays `round`.
pub fn pay_all_except(e: @Env, round: u16, skip: Span<u32>) {
    for i in 1..*e.n + 1 {
        let who = m(i);
        let mut skipped = false;
        for s in skip {
            if *s == i {
                skipped = true;
            }
        }
        if !skipped && (*e.vault).owes(round, who) {
            pay(e, who, round);
        }
    }
}

pub fn pay_all(e: @Env, round: u16) {
    pay_all_except(e, round, array![].span());
}

pub fn settle(e: @Env, round: u16) {
    cheat(e, outsider());
    (*e.vault).settle_round(round);
}

pub fn release(e: @Env, round: u16) {
    cheat(e, outsider());
    (*e.vault).release_payout(round);
}

pub fn sum_owed(e: @Env) -> u256 {
    let mut sum = 0;
    for r in 1..(*e.vault).size() + 1 {
        sum += (*e.vault).payout_owed(r);
    }
    sum
}

// Conservation invariant: the vault holds exactly the collections of rounds that are
// not settled yet plus the outstanding payouts of settled rounds. Holds at every
// point, including while open rounds carry funds.
pub fn tracked_funds(e: @Env) -> u256 {
    let mut sum = 0;
    for r in 1..(*e.vault).size() + 1 {
        let info = (*e.vault).round_info(r);
        sum += if info.settled {
            info.payout_owed
        } else {
            info.total
        };
    }
    sum
}

pub fn assert_conserved(e: @Env) {
    assert_conserved_with_surplus(e, 0);
}

// Same invariant when `surplus` tokens were sent to the vault directly (untracked).
// Such tokens never enter any round and stay in the vault forever (no sweep).
pub fn assert_conserved_with_surplus(e: @Env, surplus: u256) {
    assert_eq!(bal(e, *e.vault.contract_address), tracked_funds(e) + surplus);
}

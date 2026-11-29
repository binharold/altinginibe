use openzeppelin::interfaces::erc20::{
    IERC20Dispatcher, IERC20DispatcherTrait, IERC20MetadataDispatcher,
    IERC20MetadataDispatcherTrait,
};
use openzeppelin::utils::deployments::calculate_contract_address_from_deploy_syscall;
use savings_circle::interfaces::{
    Config, ICircleFactoryDispatcher, ICircleFactoryDispatcherTrait, ICircleFactorySafeDispatcher,
    ICircleFactorySafeDispatcherTrait, ICircleVaultDispatcher, ICircleVaultDispatcherTrait,
    ICircleVaultSafeDispatcher, ICircleVaultSafeDispatcherTrait, PeriodKind, Phase,
};
use savings_circle::mocks::mock_usdc::{ITestMintDispatcher, ITestMintDispatcherTrait};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, EventSpyTrait, declare, spy_events,
    start_cheat_caller_address,
};
use starknet::ContractAddress;

fn address(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}
fn config() -> Config {
    Config {
        organizer: address(27),
        token: address(42),
        member_capacity: 10,
        contribution: 100_000_000,
        period_kind: PeriodKind::Monthly,
    }
}

fn direct_vault(cfg: Config) -> ICircleVaultDispatcher {
    let mut calldata = array![];
    cfg.serialize(ref calldata);
    let (contract_address, _) = declare("CircleVault")
        .unwrap()
        .contract_class()
        .deploy(@calldata)
        .unwrap();
    ICircleVaultDispatcher { contract_address }
}

fn assert_forming(vault: ICircleVaultDispatcher, cfg: Config) {
    assert_eq!(vault.config(), cfg);
    assert_eq!(vault.organizer(), cfg.organizer);
    assert_eq!(vault.token(), cfg.token);
    assert_eq!(vault.phase(), Phase::Forming);
    assert_eq!(vault.current_round(), 0);
    assert_eq!(vault.size(), 0);
    assert_eq!(vault.approved_count(), 0);
    assert_eq!(vault.members().len(), 0);
    assert_eq!(vault.order_version(), 0);
    assert!(!vault.is_confirmed(cfg.organizer));
    assert!(!vault.is_pending(cfg.organizer));
    assert!(!vault.is_member(cfg.organizer));
    assert_eq!(vault.slot_of(cfg.organizer), 0);
    assert_eq!(vault.exit_round(cfg.organizer), 0);
    assert_eq!(vault.started_at(), 0);
    assert_eq!(vault.grace_seconds(), 86400);
}

#[test]
fn factory_registry_config_and_indexed_creation_events() {
    let cfg = config();
    let class = declare("CircleVault").unwrap().contract_class();
    let factory_class = declare("CircleFactory").unwrap().contract_class();
    let (contract_address, _) = factory_class
        .deploy(@array![(*class.class_hash).into(), cfg.token.into()])
        .unwrap();
    let factory = ICircleFactoryDispatcher { contract_address };
    assert_eq!(factory.vault_class_hash(), *class.class_hash);
    let mut deployed = array![];
    for organizer in array![cfg.organizer, address(28)] {
        start_cheat_caller_address(contract_address, organizer);
        let mut spy = spy_events();
        let vault = factory.create_circle(cfg.member_capacity, cfg.contribution, cfg.period_kind);
        let events = spy.get_events().events;
        assert_eq!(events.len(), 1);
        let (emitter, event) = events.at(0);
        assert_eq!(*emitter, contract_address);
        assert_eq!(event.keys, @array![selector!("CircleCreated"), organizer.into(), vault.into()]);
        assert_eq!(event.data.len(), 0);
        assert!(factory.is_circle(vault));
        let instance = ICircleVaultDispatcher { contract_address: vault };
        assert_eq!(instance.factory(), contract_address);
        assert_forming(instance, Config { organizer, ..cfg });
        assert_eq!(factory.token(), instance.token());
        deployed.append(vault);
    }
    assert_ne!(deployed.at(0), deployed.at(1));
    assert!(!factory.is_circle(direct_vault(cfg).contract_address));
    assert!(!factory.is_circle(address(0)));
}

fn assert_invalid_deployment(name: ByteArray, calldata: Array<felt252>) {
    let error = declare(name).unwrap().contract_class().deploy(@calldata).unwrap_err();
    assert_eq!(*error.at(0), 'INVALID_CONFIG');
}

#[test]
fn factory_rejects_zero_class_hash() {
    assert_invalid_deployment("CircleFactory", array![0, 42]);
}

#[test]
fn factory_rejects_zero_token() {
    assert_invalid_deployment("CircleFactory", array![123, 0]);
}

#[test]
fn vault_rejects_zero_organizer() {
    let mut calldata = array![];
    Config { organizer: address(0), ..config() }.serialize(ref calldata);
    assert_invalid_deployment("CircleVault", calldata);
}

#[test]
fn vault_rejects_zero_token() {
    let mut calldata = array![];
    Config { token: address(0), ..config() }.serialize(ref calldata);
    assert_invalid_deployment("CircleVault", calldata);
}

#[test]
fn vault_rejects_below_minimum() {
    let mut calldata = array![];
    Config { member_capacity: 1, ..config() }.serialize(ref calldata);
    assert_invalid_deployment("CircleVault", calldata);
}

#[test]
fn vault_rejects_above_maximum() {
    let mut calldata = array![];
    Config { member_capacity: 31, ..config() }.serialize(ref calldata);
    assert_invalid_deployment("CircleVault", calldata);
}

#[test]
fn vault_rejects_zero_contribution() {
    let mut calldata = array![];
    Config { contribution: 0, ..config() }.serialize(ref calldata);
    assert_invalid_deployment("CircleVault", calldata);
}

#[test]
fn capacity_endpoints_are_valid() {
    for member_capacity in array![2, 30] {
        let cfg = Config { member_capacity, ..config() };
        assert_forming(direct_vault(cfg), cfg);
    }
}

#[test]
#[feature("safe_dispatcher")]
fn forming_writes_reject_unauthorized_callers_without_state_change() {
    let cfg = config();
    let vault = direct_vault(cfg);
    let safe = ICircleVaultSafeDispatcher { contract_address: vault.contract_address };
    let stranger = address(555);
    start_cheat_caller_address(vault.contract_address, stranger);
    let mut spy = spy_events();
    let only = array!['ORGANIZER_ONLY', 'ENTRYPOINT_FAILED'];
    let phase = array!['WRONG_PHASE', 'ENTRYPOINT_FAILED'];
    let member = array!['BAD_MEMBER', 'ENTRYPOINT_FAILED'];
    assert_eq!(safe.approve_member(stranger).unwrap_err(), only);
    assert_eq!(safe.reject_request(stranger).unwrap_err(), only);
    assert_eq!(safe.remove_member(stranger).unwrap_err(), only);
    assert_eq!(
        safe.set_payout_order(array![stranger].span(), array![86400].span()).unwrap_err(), only,
    );
    assert_eq!(safe.start().unwrap_err(), only);
    assert_eq!(safe.cancel().unwrap_err(), only);
    assert_eq!(safe.confirm_order(1).unwrap_err(), member);
    assert_eq!(safe.leave().unwrap_err(), member);
    assert_eq!(safe.contribute(1).unwrap_err(), phase);
    assert_eq!(safe.settle_round(1).unwrap_err(), phase);
    assert_eq!(safe.release_payout(1).unwrap_err(), phase);
    assert_eq!(safe.pay_arrears(1).unwrap_err(), phase);
    assert_forming(vault, cfg);
    assert_eq!(spy.get_events().events.len(), 0);
}

#[test]
#[feature("safe_dispatcher")]
fn round_views_validate_bounds_before_arithmetic() {
    let cfg = config();
    let vault = direct_vault(cfg);
    let safe = ICircleVaultSafeDispatcher { contract_address: vault.contract_address };
    for round in array![0, 1, 65535] {
        assert_eq!(safe.round_info(round).unwrap_err(), array!['WRONG_ROUND', 'ENTRYPOINT_FAILED']);
        assert_eq!(
            safe.required_payers(round).unwrap_err(), array!['WRONG_ROUND', 'ENTRYPOINT_FAILED']
        );
        assert_eq!(
            safe.payout_owed(round).unwrap_err(), array!['WRONG_ROUND', 'ENTRYPOINT_FAILED']
        );
        assert_eq!(
            safe.has_paid(round, cfg.organizer).unwrap_err(),
            array!['WRONG_ROUND', 'ENTRYPOINT_FAILED']
        );
        assert_eq!(
            safe.owes(round, cfg.organizer).unwrap_err(), array!['WRONG_ROUND', 'ENTRYPOINT_FAILED']
        );
    }
}

#[test]
fn public_mint_uses_six_decimal_base_units() {
    let token = declare("MockUSDC").unwrap().contract_class();
    let (contract_address, _) = token.deploy(@array![]).unwrap();
    let member = address(987);
    ITestMintDispatcher { contract_address }.mint(member, 1_000_001);
    let token = IERC20Dispatcher { contract_address };
    assert_eq!(token.balance_of(member), 1_000_001);
    assert_eq!(token.total_supply(), 1_000_001);
    assert_eq!(IERC20MetadataDispatcher { contract_address }.decimals(), 6);
}

#[test]
#[feature("safe_dispatcher")]
fn factory_create_circle_rejects_invalid_config_without_side_effects() {
    let cfg = config();
    let class = declare("CircleVault").unwrap().contract_class();
    let factory_class = declare("CircleFactory").unwrap().contract_class();
    let (contract_address, _) = factory_class
        .deploy(@array![(*class.class_hash).into(), cfg.token.into()])
        .unwrap();
    let factory = ICircleFactoryDispatcher { contract_address };
    let safe = ICircleFactorySafeDispatcher { contract_address };
    let invalid = array!['INVALID_CONFIG', 'ENTRYPOINT_FAILED'];
    let mut spy = spy_events();
    start_cheat_caller_address(contract_address, address(0));
    assert_eq!(
        safe.create_circle(cfg.member_capacity, cfg.contribution, cfg.period_kind).unwrap_err(),
        invalid
    );
    start_cheat_caller_address(contract_address, cfg.organizer);
    assert_eq!(safe.create_circle(1, cfg.contribution, cfg.period_kind).unwrap_err(), invalid);
    assert_eq!(safe.create_circle(31, cfg.contribution, cfg.period_kind).unwrap_err(), invalid);
    assert_eq!(safe.create_circle(cfg.member_capacity, 0, cfg.period_kind).unwrap_err(), invalid);
    assert_eq!(spy.get_events().events.len(), 0);

    let mut calldata = array![];
    cfg.serialize(ref calldata);
    let expected = calculate_contract_address_from_deploy_syscall(
        0, *class.class_hash, calldata.span(), contract_address,
    );
    assert!(!factory.is_circle(expected));
    let vault = factory.create_circle(cfg.member_capacity, cfg.contribution, cfg.period_kind);
    assert_eq!(vault, expected);
    assert!(factory.is_circle(expected));
    assert_forming(ICircleVaultDispatcher { contract_address: vault }, cfg);
}

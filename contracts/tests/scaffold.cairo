use openzeppelin::interfaces::erc20::{
    IERC20Dispatcher, IERC20DispatcherTrait, IERC20MetadataDispatcher,
    IERC20MetadataDispatcherTrait,
};
use savings_circle::interfaces::{
    Config, ICircleFactoryDispatcher, ICircleFactoryDispatcherTrait, ICircleVaultDispatcher,
    ICircleVaultDispatcherTrait, PeriodKind, Phase,
};
use savings_circle::mocks::mock_usdc::{ITestMintDispatcher, ITestMintDispatcherTrait};
use snforge_std::{ContractClassTrait, DeclareResultTrait, declare, start_cheat_caller_address};
use starknet::ContractAddress;

fn address(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}
fn config() -> Config {
    Config {
        organizer: address(27),
        token: address(42),
        member_count: 10,
        contribution: 100_000_000,
        period_kind: PeriodKind::Monthly,
    }
}

#[test]
fn factory_deploys_distinct_configured_vaults() {
    let cfg = config();
    let vault = declare("CircleVault").unwrap().contract_class();
    let factory = declare("CircleFactory").unwrap().contract_class();
    let (contract_address, _) = factory.deploy(@array![(*vault.class_hash).into()]).unwrap();
    let factory = ICircleFactoryDispatcher { contract_address };
    assert_eq!(factory.vault_class_hash(), *vault.class_hash);
    start_cheat_caller_address(contract_address, cfg.organizer);
    let first = factory
        .create_circle(cfg.token, cfg.member_count, cfg.contribution, cfg.period_kind);
    let second = factory
        .create_circle(cfg.token, cfg.member_count, cfg.contribution, cfg.period_kind);
    assert_ne!(first, second);
    assert_eq!(ICircleVaultDispatcher { contract_address: first }.config(), cfg);
}

#[test]
fn vault_getters_return_constructor_and_empty_state() {
    let mut calldata = array![];
    let cfg = config();
    cfg.serialize(ref calldata);
    let vault = declare("CircleVault").unwrap().contract_class();
    let (contract_address, _) = vault.deploy(@calldata).unwrap();
    let vault = ICircleVaultDispatcher { contract_address };
    assert_eq!(vault.config(), cfg);
    assert_eq!(vault.phase(), Phase::Forming);
    assert_eq!(vault.current_round(), 0);
    assert_eq!(vault.started_at(), 0);
    assert_eq!(vault.recipient(1), address(0));
    assert!(!vault.paid(1, cfg.organizer));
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

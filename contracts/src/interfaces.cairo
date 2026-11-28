use starknet::{ClassHash, ContractAddress};

#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub enum PeriodKind {
    #[default]
    Weekly,
    Monthly,
}

#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub enum Phase {
    #[default]
    Forming,
    Active,
    Completed,
    Cancelled,
}

#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct Config {
    pub organizer: ContractAddress,
    pub token: ContractAddress,
    pub member_count: u16,
    pub contribution: u128,
    pub period_kind: PeriodKind,
}

#[starknet::interface]
pub trait ICircleFactory<T> {
    fn vault_class_hash(self: @T) -> ClassHash;
    fn create_circle(
        ref self: T,
        token: ContractAddress,
        member_count: u16,
        contribution: u128,
        period_kind: PeriodKind,
    ) -> ContractAddress;
}

#[starknet::interface]
pub trait ICircleVault<T> {
    fn config(self: @T) -> Config;
    fn phase(self: @T) -> Phase;
    fn current_round(self: @T) -> u16;
    fn started_at(self: @T) -> u64;
    fn recipient(self: @T, round: u16) -> ContractAddress;
    fn paid(self: @T, round: u16, member: ContractAddress) -> bool;
    fn request_join(ref self: T);
    fn approve_member(ref self: T, member: ContractAddress);
    fn set_payout_order(ref self: T, order: Span<ContractAddress>);
    fn start(ref self: T);
    fn leave(ref self: T);
    fn cancel(ref self: T);
    fn contribute(ref self: T, round: u16);
    fn settle_round(ref self: T, round: u16);
    fn pay_arrears(ref self: T, round: u16);
}

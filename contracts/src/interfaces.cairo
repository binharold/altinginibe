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
    pub member_capacity: u16,
    pub contribution: u128,
    pub period_kind: PeriodKind,
}

pub const MAX_MEMBERS: u16 = 30;
pub const GRACE_SECONDS: u64 = 86400;

#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct RoundInfo {
    pub opens_at: u64,
    pub deadline: u64,
    pub closes_at: u64,
    pub recipient: ContractAddress,
    pub required_payers: u16,
    pub payers: u16,
    pub total: u256,
    pub settled: bool,
    pub forfeited: bool,
    pub payout_owed: u256,
}

#[starknet::interface]
pub trait ICircleFactory<T> {
    fn vault_class_hash(self: @T) -> ClassHash;
    fn token(self: @T) -> ContractAddress;
    fn is_circle(self: @T, vault: ContractAddress) -> bool;
    fn create_circle(
        ref self: T, member_capacity: u16, contribution: u128, period_kind: PeriodKind,
    ) -> ContractAddress;
}

#[starknet::interface]
pub trait ICircleVault<T> {
    fn config(self: @T) -> Config;
    fn organizer(self: @T) -> ContractAddress;
    fn factory(self: @T) -> ContractAddress;
    fn token(self: @T) -> ContractAddress;
    fn phase(self: @T) -> Phase;
    fn size(self: @T) -> u16;
    fn approved_count(self: @T) -> u16;
    fn current_round(self: @T) -> u16;
    fn started_at(self: @T) -> u64;
    fn grace_seconds(self: @T) -> u64;
    fn members(self: @T) -> Array<ContractAddress>;
    fn order_version(self: @T) -> u32;
    fn order_hash(self: @T) -> felt252;
    fn proposed_schedule(self: @T) -> (Array<ContractAddress>, Array<u64>);
    fn is_pending(self: @T, member: ContractAddress) -> bool;
    fn is_member(self: @T, member: ContractAddress) -> bool;
    fn is_confirmed(self: @T, member: ContractAddress) -> bool;
    fn slot_of(self: @T, member: ContractAddress) -> u16;
    fn exit_round(self: @T, member: ContractAddress) -> u16;
    fn required_payers(self: @T, round: u16) -> u16;
    fn payout_owed(self: @T, round: u16) -> u256;
    fn round_info(self: @T, round: u16) -> RoundInfo;
    fn has_paid(self: @T, round: u16, member: ContractAddress) -> bool;
    fn owes(self: @T, round: u16, member: ContractAddress) -> bool;
    fn request_join(ref self: T);
    fn approve_member(ref self: T, member: ContractAddress);
    fn reject_request(ref self: T, member: ContractAddress);
    fn remove_member(ref self: T, member: ContractAddress);
    fn set_payout_order(ref self: T, order: Span<ContractAddress>, deadlines: Span<u64>);
    fn confirm_order(ref self: T, order_version: u32);
    fn start(ref self: T);
    fn leave(ref self: T);
    fn cancel(ref self: T);
    fn contribute(ref self: T, round: u16);
    fn settle_round(ref self: T, round: u16);
    fn release_payout(ref self: T, round: u16);
    fn pay_arrears(ref self: T, round: u16);
}

// ------------------------------------------------------------ V2 invites (proposal)
// Spec: docs/CONTRACT_INTERFACE.md, "Proposed V2". CircleVaultV2 embeds ICircleVault (with
// request_join limited to the organizer) and IInvites.

/// Longest signature the vault forwards to the organizer's account (felts).
pub const MAX_INVITE_SIGNATURE_LEN: u32 = 128;

/// An invite signed by the organizer (SNIP-12 revision 1).
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct InviteTicket {
    pub vault: ContractAddress,
    pub applicant: ContractAddress,
    pub epoch: u32,
    pub expires_at: u64,
}

#[starknet::interface]
pub trait IInvites<T> {
    fn invite_epoch(self: @T) -> u32;
    fn is_rejected(self: @T, member: ContractAddress) -> bool;
    fn invite_hash(self: @T, ticket: InviteTicket) -> felt252;
    fn request_join_with_ticket(ref self: T, ticket: InviteTicket, signature: Span<felt252>);
    fn revoke_invites(ref self: T);
}

// ------------------------------------------------------------ date-locked savings mode
// Spec: docs/CONTRACT_INTERFACE.md, "Date-locked savings vault". Deployed through the
// unchanged CircleFactory (constructed with the SavingsVault class hash).

pub const MAX_SAVINGS_ROUNDS: u16 = 60;

#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct SavingsRoundInfo {
    pub opens_at: u64,
    pub deadline: u64,
    pub payers: u16,
    pub total: u256,
}

#[starknet::interface]
pub trait ISavingsVault<T> {
    fn config(self: @T) -> Config;
    fn organizer(self: @T) -> ContractAddress;
    fn factory(self: @T) -> ContractAddress;
    fn token(self: @T) -> ContractAddress;
    fn phase(self: @T) -> Phase;
    fn approved_count(self: @T) -> u16;
    fn members(self: @T) -> Array<ContractAddress>;
    fn is_pending(self: @T, member: ContractAddress) -> bool;
    fn is_member(self: @T, member: ContractAddress) -> bool;
    fn schedule_version(self: @T) -> u32;
    fn schedule_hash(self: @T) -> felt252;
    fn proposed_schedule(self: @T) -> (Array<u64>, u64);
    fn is_confirmed(self: @T, member: ContractAddress) -> bool;
    fn round_count(self: @T) -> u16;
    fn unlock_at(self: @T) -> u64;
    fn started_at(self: @T) -> u64;
    fn current_round(self: @T) -> u16;
    fn exit_round(self: @T, member: ContractAddress) -> u16;
    fn round_info(self: @T, round: u16) -> SavingsRoundInfo;
    fn has_paid(self: @T, round: u16, member: ContractAddress) -> bool;
    fn is_eligible(self: @T, round: u16, member: ContractAddress) -> bool;
    fn saved_of(self: @T, member: ContractAddress) -> u256;
    fn total_saved(self: @T) -> u256;
    fn request_join(ref self: T);
    fn approve_member(ref self: T, member: ContractAddress);
    fn reject_request(ref self: T, member: ContractAddress);
    fn remove_member(ref self: T, member: ContractAddress);
    fn set_schedule(ref self: T, deadlines: Span<u64>, unlock_at: u64);
    fn confirm_schedule(ref self: T, schedule_version: u32);
    fn start(ref self: T);
    fn leave(ref self: T);
    fn cancel(ref self: T);
    fn contribute(ref self: T, round: u16);
    fn release_savings(ref self: T, member: ContractAddress);
}

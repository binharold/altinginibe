#[starknet::contract]
pub mod CircleVault {
    use core::num::traits::Zero;
    use openzeppelin::security::reentrancyguard::ReentrancyGuardComponent;
    use starknet::ContractAddress;
    use starknet::storage::{
        Map, StorageMapReadAccess, StoragePointerReadAccess, StoragePointerWriteAccess,
    };
    use crate::errors::{INVALID_CONFIG, NOT_IMPLEMENTED, WRONG_ROUND};
    use crate::interfaces::{Config, GRACE_SECONDS, ICircleVault, MAX_MEMBERS, Phase, RoundInfo};

    component!(path: ReentrancyGuardComponent, storage: guard, event: GuardEvent);
    impl GuardInternal = ReentrancyGuardComponent::InternalImpl<ContractState>;

    #[storage]
    struct Storage {
        config: Config,
        phase: Phase,
        current_round: u16,
        started_at: u64,
        requests: Map<ContractAddress, bool>,
        approved: Map<ContractAddress, bool>,
        approved_count: u16,
        factory: ContractAddress,
        size: u16,
        roster: Map<u16, ContractAddress>,
        order_version: u32,
        confirmed_version: Map<ContractAddress, u32>,
        deadlines: Map<u16, u64>,
        recipients: Map<u16, ContractAddress>,
        slot_of: Map<ContractAddress, u16>,
        exit_round: Map<ContractAddress, u16>,
        paid: Map<(u16, ContractAddress), bool>,
        total: Map<u16, u256>,
        payers: Map<u16, u16>,
        required_payers: Map<u16, u16>,
        settled: Map<u16, bool>,
        forfeited: Map<u16, bool>,
        payout_owed: Map<u16, u256>,
        #[substorage(v0)]
        guard: ReentrancyGuardComponent::Storage,
    }
    #[constructor]
    fn constructor(ref self: ContractState, config: Config) {
        assert(
            !config.organizer.is_zero()
                && !config.token.is_zero()
                && config.member_capacity >= 2
                && config.member_capacity <= MAX_MEMBERS
                && config.contribution > 0,
            INVALID_CONFIG,
        );
        self.factory.write(starknet::get_caller_address());
        self.config.write(config);
        self.phase.write(Phase::Forming);
    }
    #[event]
    #[derive(Drop, starknet::Event)]
    enum Event {
        #[flat]
        GuardEvent: ReentrancyGuardComponent::Event,
        JoinRequested: JoinRequested,
        RequestRejected: RequestRejected,
        MemberRemoved: MemberRemoved,
        MemberApproved: MemberApproved,
        OrderConfirmed: OrderConfirmed,
        OrderSet: OrderSet,
        Started: Started,
        MemberLeft: MemberLeft,
        Cancelled: Cancelled,
        Contributed: Contributed,
        PayoutReleased: PayoutReleased,
        RoundSettled: RoundSettled,
        ArrearsPaid: ArrearsPaid,
        RoundSkipped: RoundSkipped,
        Completed: Completed,
    }
    #[derive(Drop, starknet::Event)]
    struct JoinRequested {
        #[key]
        member: ContractAddress,
    }
    #[derive(Drop, starknet::Event)]
    struct RequestRejected {
        #[key]
        member: ContractAddress,
    }
    #[derive(Drop, starknet::Event)]
    struct MemberRemoved {
        #[key]
        member: ContractAddress,
    }
    #[derive(Drop, starknet::Event)]
    struct MemberApproved {
        #[key]
        member: ContractAddress,
    }
    #[derive(Drop, starknet::Event)]
    struct OrderConfirmed {
        #[key]
        member: ContractAddress,
        order_version: u32,
    }
    #[derive(Drop, starknet::Event)]
    struct OrderSet {
        order_version: u32,
        order_hash: felt252,
    }
    #[derive(Drop, starknet::Event)]
    struct Started {
        started_at: u64,
    }
    #[derive(Drop, starknet::Event)]
    struct MemberLeft {
        #[key]
        member: ContractAddress,
        effective_round: u16,
    }
    #[derive(Drop, starknet::Event)]
    struct Cancelled {}
    #[derive(Drop, starknet::Event)]
    struct Contributed {
        #[key]
        round: u16,
        #[key]
        member: ContractAddress,
        amount: u128,
        late: bool,
    }
    #[derive(Drop, starknet::Event)]
    struct PayoutReleased {
        #[key]
        round: u16,
        recipient: ContractAddress,
        amount: u256,
    }
    #[derive(Drop, starknet::Event)]
    struct RoundSettled {
        #[key]
        round: u16,
        recipient: ContractAddress,
        amount: u256,
    }
    #[derive(Drop, starknet::Event)]
    struct ArrearsPaid {
        #[key]
        round: u16,
        #[key]
        member: ContractAddress,
        recipient: ContractAddress,
        amount: u128,
    }
    #[derive(Drop, starknet::Event)]
    struct RoundSkipped {
        #[key]
        round: u16,
    }
    #[derive(Drop, starknet::Event)]
    struct Completed {}
    fn validate_round(self: @ContractState, round: u16) {
        assert(round != 0 && round <= self.size.read(), WRONG_ROUND);
    }

    #[abi(embed_v0)]
    impl Vault of ICircleVault<ContractState> {
        fn config(self: @ContractState) -> Config {
            self.config.read()
        }
        fn organizer(self: @ContractState) -> ContractAddress {
            self.config.read().organizer
        }
        fn factory(self: @ContractState) -> ContractAddress {
            self.factory.read()
        }
        fn token(self: @ContractState) -> ContractAddress {
            self.config.read().token
        }
        fn phase(self: @ContractState) -> Phase {
            self.phase.read()
        }
        fn size(self: @ContractState) -> u16 {
            self.size.read()
        }
        fn approved_count(self: @ContractState) -> u16 {
            self.approved_count.read()
        }
        fn current_round(self: @ContractState) -> u16 {
            self.current_round.read()
        }
        fn started_at(self: @ContractState) -> u64 {
            self.started_at.read()
        }
        fn grace_seconds(self: @ContractState) -> u64 {
            GRACE_SECONDS
        }
        fn members(self: @ContractState) -> Array<ContractAddress> {
            let mut result = array![];
            for i in 0..self.approved_count.read() {
                result.append(self.roster.read(i));
            }
            result
        }
        fn order_version(self: @ContractState) -> u32 {
            self.order_version.read()
        }
        fn is_pending(self: @ContractState, member: ContractAddress) -> bool {
            self.requests.read(member)
        }
        fn is_member(self: @ContractState, member: ContractAddress) -> bool {
            self.approved.read(member)
        }
        fn is_confirmed(self: @ContractState, member: ContractAddress) -> bool {
            self.order_version.read() != 0
                && self.confirmed_version.read(member) == self.order_version.read()
        }
        fn slot_of(self: @ContractState, member: ContractAddress) -> u16 {
            self.slot_of.read(member)
        }
        fn exit_round(self: @ContractState, member: ContractAddress) -> u16 {
            self.exit_round.read(member)
        }
        fn required_payers(self: @ContractState, round: u16) -> u16 {
            validate_round(self, round);
            self.required_payers.read(round)
        }
        fn payout_owed(self: @ContractState, round: u16) -> u256 {
            validate_round(self, round);
            self.payout_owed.read(round)
        }
        fn round_info(self: @ContractState, round: u16) -> RoundInfo {
            validate_round(self, round);
            let deadline = self.deadlines.read(round);
            RoundInfo {
                opens_at: if round == 1 {
                    self.started_at.read()
                } else {
                    self.deadlines.read(round - 1)
                },
                deadline,
                closes_at: deadline + GRACE_SECONDS,
                recipient: self.recipients.read(round),
                required_payers: self.required_payers.read(round),
                payers: self.payers.read(round),
                total: self.total.read(round),
                settled: self.settled.read(round),
                forfeited: self.forfeited.read(round),
                payout_owed: self.payout_owed.read(round),
            }
        }
        fn has_paid(self: @ContractState, round: u16, member: ContractAddress) -> bool {
            validate_round(self, round);
            self.paid.read((round, member))
        }
        fn owes(self: @ContractState, round: u16, member: ContractAddress) -> bool {
            validate_round(self, round);
            let info = self.round_info(round);
            let exit = self.exit_round(member);
            self.is_member(member)
                && !info.forfeited
                && member != info.recipient
                && (exit == 0 || round < exit)
                && !self.has_paid(round, member)
        }
        fn request_join(ref self: ContractState) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn approve_member(ref self: ContractState, member: ContractAddress) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn reject_request(ref self: ContractState, member: ContractAddress) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn remove_member(ref self: ContractState, member: ContractAddress) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn set_payout_order(
            ref self: ContractState, order: Span<ContractAddress>, deadlines: Span<u64>,
        ) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn confirm_order(ref self: ContractState, order_version: u32) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn start(ref self: ContractState) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn leave(ref self: ContractState) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn cancel(ref self: ContractState) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn contribute(ref self: ContractState, round: u16) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn settle_round(ref self: ContractState, round: u16) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn release_payout(ref self: ContractState, round: u16) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn pay_arrears(ref self: ContractState, round: u16) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
    }
}

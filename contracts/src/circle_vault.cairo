#[starknet::contract]
pub mod CircleVault {
    use core::num::traits::Zero;
    use openzeppelin::security::reentrancyguard::ReentrancyGuardComponent;
    use starknet::ContractAddress;
    use starknet::storage::{
        Map, StorageMapReadAccess, StoragePointerReadAccess, StoragePointerWriteAccess,
    };
    use crate::errors::{INVALID_CONFIG, NOT_IMPLEMENTED};
    use crate::interfaces::{Config, ICircleVault, Phase};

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
        order_valid: bool,
        recipients: Map<u16, ContractAddress>,
        slot: Map<ContractAddress, u16>,
        exit_effective_round: Map<ContractAddress, u32>,
        paid: Map<(u16, ContractAddress), bool>,
        round_total: u256,
        round_payers: u16,
        required_payers: u16,
        settled: Map<u16, bool>,
        #[substorage(v0)]
        guard: ReentrancyGuardComponent::Storage,
    }
    #[constructor]
    fn constructor(ref self: ContractState, config: Config) {
        assert(
            !config.organizer.is_zero()
                && !config.token.is_zero()
                && config.member_count >= 2
                && config.contribution > 0,
            INVALID_CONFIG,
        );
        self.config.write(config);
        self.phase.write(Phase::Forming);
    }
    #[event]
    #[derive(Drop, starknet::Event)]
    enum Event {
        #[flat]
        GuardEvent: ReentrancyGuardComponent::Event,
        JoinRequested: JoinRequested,
        MemberApproved: MemberApproved,
        OrderSet: OrderSet,
        Started: Started,
        MemberLeft: MemberLeft,
        Cancelled: Cancelled,
        Contributed: Contributed,
        RoundSettled: RoundSettled,
        ArrearsPaid: ArrearsPaid,
        RoundSkipped: RoundSkipped,
        Completed: Completed,
    }
    #[derive(Drop, starknet::Event)]
    struct JoinRequested {
        member: ContractAddress,
    }
    #[derive(Drop, starknet::Event)]
    struct MemberApproved {
        member: ContractAddress,
    }
    #[derive(Drop, starknet::Event)]
    struct OrderSet {
        order: Span<ContractAddress>,
    }
    #[derive(Drop, starknet::Event)]
    struct Started {
        started_at: u64,
    }
    #[derive(Drop, starknet::Event)]
    struct MemberLeft {
        member: ContractAddress,
        effective_round: u32,
    }
    #[derive(Drop, starknet::Event)]
    struct Cancelled {}
    #[derive(Drop, starknet::Event)]
    struct Contributed {
        round: u16,
        member: ContractAddress,
        amount: u128,
        late: bool,
    }
    #[derive(Drop, starknet::Event)]
    struct RoundSettled {
        round: u16,
        recipient: ContractAddress,
        amount: u256,
    }
    #[derive(Drop, starknet::Event)]
    struct ArrearsPaid {
        round: u16,
        member: ContractAddress,
        recipient: ContractAddress,
        amount: u128,
    }
    #[derive(Drop, starknet::Event)]
    struct RoundSkipped {
        round: u16,
    }
    #[derive(Drop, starknet::Event)]
    struct Completed {}
    #[abi(embed_v0)]
    impl Vault of ICircleVault<ContractState> {
        fn config(self: @ContractState) -> Config {
            self.config.read()
        }
        fn phase(self: @ContractState) -> Phase {
            self.phase.read()
        }
        fn current_round(self: @ContractState) -> u16 {
            self.current_round.read()
        }
        fn started_at(self: @ContractState) -> u64 {
            self.started_at.read()
        }
        fn recipient(self: @ContractState, round: u16) -> ContractAddress {
            self.recipients.read(round)
        }
        fn paid(self: @ContractState, round: u16, member: ContractAddress) -> bool {
            self.paid.read((round, member))
        }
        fn request_join(ref self: ContractState) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn approve_member(ref self: ContractState, member: ContractAddress) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
        fn set_payout_order(ref self: ContractState, order: Span<ContractAddress>) {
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
        fn pay_arrears(ref self: ContractState, round: u16) {
            core::panic_with_felt252(NOT_IMPLEMENTED)
        }
    }
}

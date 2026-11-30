// One date-locked savings circle (second mode). No owner, admin, upgrade, pause, sweep,
// rescue, early-withdrawal or redirect path exists. Tokens leave only through
// release_savings(member): to that member, their own unreleased total, from the unlock
// date every member confirmed. Nobody ever receives another member's money.
// Deployed through the unchanged CircleFactory constructed with this class hash.
// Spec: docs/CONTRACT_INTERFACE.md, "Date-locked savings vault" (single source of truth).
#[starknet::contract]
pub mod SavingsVault {
    use core::num::traits::Zero;
    use core::poseidon::poseidon_hash_span;
    use openzeppelin::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
    use openzeppelin::security::reentrancyguard::ReentrancyGuardComponent;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_contract_address};
    use crate::errors::{
        ALREADY_PAID, BAD_AMOUNT, BAD_MEMBER, BAD_SCHEDULE, EXIT_LOCKED, FULL, INVALID_CONFIG,
        NOTHING_OWED, ORGANIZER_ONLY, STALE_VERSION, TOKEN_FAILED, TOO_EARLY, UNCONFIRMED,
        WRONG_PHASE, WRONG_ROUND,
    };
    use crate::interfaces::{
        Config, GRACE_SECONDS, ISavingsVault, MAX_MEMBERS, MAX_SAVINGS_ROUNDS, PeriodKind, Phase,
        SavingsRoundInfo,
    };

    component!(path: ReentrancyGuardComponent, storage: guard, event: GuardEvent);
    impl GuardInternal = ReentrancyGuardComponent::InternalImpl<ContractState>;

    const HOUR: u64 = 3600;
    const DAY: u64 = 86400;
    const MAX_DEADLINE: u64 = 0xffffffffffffffff - GRACE_SECONDS;

    #[storage]
    struct Storage {
        config: Config,
        // Stored phase. phase() reports Completed once Active and now >= unlock_at.
        phase: Phase,
        started_at: u64,
        factory: ContractAddress,
        requests: Map<ContractAddress, bool>,
        approved: Map<ContractAddress, bool>,
        approved_count: u16,
        // Roster index (0-based) -> member, and member -> index + 1 (0 = absent).
        roster: Map<u16, ContractAddress>,
        roster_index: Map<ContractAddress, u16>,
        schedule_version: u32,
        schedule_hash: felt252,
        round_count: u16,
        deadlines: Map<u16, u64>,
        unlock_at: u64,
        confirmed_version: Map<ContractAddress, u32>,
        exit_round: Map<ContractAddress, u16>,
        paid: Map<(u16, ContractAddress), bool>,
        payers: Map<u16, u16>,
        total: Map<u16, u256>,
        saved: Map<ContractAddress, u256>,
        total_saved: u256,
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
        self.factory.write(get_caller_address());
        self.config.write(config);
        self.phase.write(Phase::Forming);
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        #[flat]
        GuardEvent: ReentrancyGuardComponent::Event,
        JoinRequested: JoinRequested,
        RequestRejected: RequestRejected,
        RequestWithdrawn: RequestWithdrawn,
        MemberRemoved: MemberRemoved,
        MemberApproved: MemberApproved,
        ScheduleSet: ScheduleSet,
        ScheduleConfirmed: ScheduleConfirmed,
        Started: Started,
        MemberLeft: MemberLeft,
        Cancelled: Cancelled,
        Contributed: Contributed,
        SavingsReleased: SavingsReleased,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct JoinRequested {
        #[key]
        pub member: ContractAddress,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct RequestRejected {
        #[key]
        pub member: ContractAddress,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct RequestWithdrawn {
        #[key]
        pub member: ContractAddress,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct MemberRemoved {
        #[key]
        pub member: ContractAddress,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct MemberApproved {
        #[key]
        pub member: ContractAddress,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct ScheduleSet {
        pub schedule_version: u32,
        pub schedule_hash: felt252,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct ScheduleConfirmed {
        #[key]
        pub member: ContractAddress,
        pub schedule_version: u32,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct Started {
        pub started_at: u64,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct MemberLeft {
        #[key]
        pub member: ContractAddress,
        pub effective_round: u16,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct Cancelled {}
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct Contributed {
        #[key]
        pub round: u16,
        #[key]
        pub member: ContractAddress,
        pub amount: u128,
        pub late: bool,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct SavingsReleased {
        #[key]
        pub member: ContractAddress,
        pub amount: u256,
    }

    // ------------------------------------------------------------------ helpers

    // Stored Active reads as Completed from the unlock date on (no transaction needed).
    fn current_phase(self: @ContractState) -> Phase {
        let phase = self.phase.read();
        if phase == Phase::Active && get_block_timestamp() >= self.unlock_at.read() {
            Phase::Completed
        } else {
            phase
        }
    }

    fn assert_phase(self: @ContractState, phase: Phase) {
        assert(current_phase(self) == phase, WRONG_PHASE);
    }

    fn assert_organizer(self: @ContractState) {
        assert(get_caller_address() == self.config.read().organizer, ORGANIZER_ONLY);
    }

    fn validate_round(self: @ContractState, round: u16) {
        assert(round != 0 && round <= self.round_count.read(), WRONG_ROUND);
    }

    fn opens_at(self: @ContractState, round: u16) -> u64 {
        if round == 1 {
            self.started_at.read()
        } else {
            self.deadlines.read(round - 1)
        }
    }

    // Greatest round whose scheduled opening is <= now (>= 1). Bounded by 60.
    fn latest_opened_round(self: @ContractState) -> u16 {
        let count = self.round_count.read();
        let now = get_block_timestamp();
        let mut k: u16 = 1;
        while k < count && self.deadlines.read(k) <= now {
            k += 1;
        }
        k
    }

    fn spacing_bounds(kind: PeriodKind) -> (u64, u64) {
        match kind {
            PeriodKind::Weekly => (7 * DAY - HOUR, 7 * DAY + HOUR),
            PeriodKind::Monthly => (28 * DAY - HOUR, 31 * DAY + HOUR),
        }
    }

    fn is_eligible_internal(self: @ContractState, round: u16, member: ContractAddress) -> bool {
        if !self.approved.read(member) {
            return false;
        }
        let exit = self.exit_round.read(member);
        exit == 0 || round < exit
    }

    fn add_to_roster(ref self: ContractState, member: ContractAddress) {
        let count = self.approved_count.read();
        self.roster.write(count, member);
        self.roster_index.write(member, count + 1);
        self.approved.write(member, true);
        self.approved_count.write(count + 1);
    }

    // Swap-and-pop removal. Caller guarantees `member` is approved. Clears consent.
    fn remove_from_roster(ref self: ContractState, member: ContractAddress) {
        let index = self.roster_index.read(member) - 1;
        let last = self.approved_count.read() - 1;
        if index != last {
            let moved = self.roster.read(last);
            self.roster.write(index, moved);
            self.roster_index.write(moved, index + 1);
        }
        self.roster.write(last, Zero::zero());
        self.roster_index.write(member, 0);
        self.approved.write(member, false);
        self.confirmed_version.write(member, 0);
        self.approved_count.write(last);
    }

    // Clears the proposed deadlines (bounded by 60), unlock date and hash.
    fn clear_schedule(ref self: ContractState) {
        let count = self.round_count.read();
        for round in 1..count + 1 {
            self.deadlines.write(round, 0);
        }
        self.round_count.write(0);
        self.unlock_at.write(0);
        self.schedule_hash.write(0);
    }

    fn validate_schedule(self: @ContractState, deadlines: Span<u64>, unlock_at: u64) {
        let max_rounds: u32 = MAX_SAVINGS_ROUNDS.into();
        assert(deadlines.len() >= 1 && deadlines.len() <= max_rounds, BAD_SCHEDULE);
        let (min_gap, max_gap) = spacing_bounds(self.config.read().period_kind);
        let mut previous: u64 = 0;
        let mut first = true;
        for d in deadlines {
            let d = *d;
            assert(d <= MAX_DEADLINE, BAD_SCHEDULE);
            if !first {
                assert(d > previous, BAD_SCHEDULE);
                let gap = d - previous;
                assert(gap >= min_gap && gap <= max_gap, BAD_SCHEDULE);
            }
            previous = d;
            first = false;
        }
        // previous is the last deadline. No addition, so no overflow.
        assert(unlock_at > previous, BAD_SCHEDULE);
        let tail = unlock_at - previous;
        assert(tail >= DAY && tail <= max_gap, BAD_SCHEDULE);
    }

    // Moves exactly `amount` with balance-delta checks on both sides.
    fn move_tokens(
        self: @ContractState, from: ContractAddress, to: ContractAddress, amount: u256, pull: bool,
    ) {
        let token = IERC20Dispatcher { contract_address: self.config.read().token };
        let from_before = token.balance_of(from);
        let to_before = token.balance_of(to);
        let ok = if pull {
            token.transfer_from(from, to, amount)
        } else {
            token.transfer(to, amount)
        };
        assert(ok, TOKEN_FAILED);
        let from_after = token.balance_of(from);
        let to_after = token.balance_of(to);
        assert(
            from_before >= from_after && from_before
                - from_after == amount && to_after >= to_before && to_after
                - to_before == amount,
            BAD_AMOUNT,
        );
    }

    // ------------------------------------------------------------------ ABI

    #[abi(embed_v0)]
    impl Vault of ISavingsVault<ContractState> {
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
            current_phase(self)
        }
        fn approved_count(self: @ContractState) -> u16 {
            self.approved_count.read()
        }
        fn members(self: @ContractState) -> Array<ContractAddress> {
            let mut result = array![];
            for i in 0..self.approved_count.read() {
                result.append(self.roster.read(i));
            }
            result
        }
        fn is_pending(self: @ContractState, member: ContractAddress) -> bool {
            self.requests.read(member)
        }
        fn is_member(self: @ContractState, member: ContractAddress) -> bool {
            self.approved.read(member)
        }
        fn schedule_version(self: @ContractState) -> u32 {
            self.schedule_version.read()
        }
        fn schedule_hash(self: @ContractState) -> felt252 {
            self.schedule_hash.read()
        }
        fn proposed_schedule(self: @ContractState) -> (Array<u64>, u64) {
            let mut deadlines = array![];
            for round in 1..self.round_count.read() + 1 {
                deadlines.append(self.deadlines.read(round));
            }
            (deadlines, self.unlock_at.read())
        }
        fn is_confirmed(self: @ContractState, member: ContractAddress) -> bool {
            let version = self.schedule_version.read();
            version != 0 && self.confirmed_version.read(member) == version
        }
        fn round_count(self: @ContractState) -> u16 {
            self.round_count.read()
        }
        fn unlock_at(self: @ContractState) -> u64 {
            self.unlock_at.read()
        }
        fn started_at(self: @ContractState) -> u64 {
            self.started_at.read()
        }
        fn current_round(self: @ContractState) -> u16 {
            if current_phase(self) != Phase::Active {
                return 0;
            }
            latest_opened_round(self)
        }
        fn exit_round(self: @ContractState, member: ContractAddress) -> u16 {
            self.exit_round.read(member)
        }
        fn round_info(self: @ContractState, round: u16) -> SavingsRoundInfo {
            validate_round(self, round);
            SavingsRoundInfo {
                opens_at: opens_at(self, round),
                deadline: self.deadlines.read(round),
                payers: self.payers.read(round),
                total: self.total.read(round),
            }
        }
        fn has_paid(self: @ContractState, round: u16, member: ContractAddress) -> bool {
            validate_round(self, round);
            self.paid.read((round, member))
        }
        fn is_eligible(self: @ContractState, round: u16, member: ContractAddress) -> bool {
            validate_round(self, round);
            is_eligible_internal(self, round, member)
        }
        fn saved_of(self: @ContractState, member: ContractAddress) -> u256 {
            self.saved.read(member)
        }
        fn total_saved(self: @ContractState) -> u256 {
            self.total_saved.read()
        }

        // -------------------------------------------------------------- Forming

        fn request_join(ref self: ContractState) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            let member = get_caller_address();
            assert(
                !member.is_zero() && !self.requests.read(member) && !self.approved.read(member),
                BAD_MEMBER,
            );
            self.requests.write(member, true);
            self.emit(JoinRequested { member });
            self.guard.end();
        }

        fn approve_member(ref self: ContractState, member: ContractAddress) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            assert_organizer(@self);
            assert(self.requests.read(member), BAD_MEMBER);
            assert(self.approved_count.read() < self.config.read().member_capacity, FULL);
            self.requests.write(member, false);
            add_to_roster(ref self, member);
            self.emit(MemberApproved { member });
            self.guard.end();
        }

        fn reject_request(ref self: ContractState, member: ContractAddress) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            assert_organizer(@self);
            assert(self.requests.read(member), BAD_MEMBER);
            self.requests.write(member, false);
            self.emit(RequestRejected { member });
            self.guard.end();
        }

        fn remove_member(ref self: ContractState, member: ContractAddress) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            assert_organizer(@self);
            assert(self.approved.read(member), BAD_MEMBER);
            remove_from_roster(ref self, member);
            self.emit(MemberRemoved { member });
            self.guard.end();
        }

        fn set_schedule(ref self: ContractState, deadlines: Span<u64>, unlock_at: u64) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            assert_organizer(@self);
            validate_schedule(@self, deadlines, unlock_at);
            clear_schedule(ref self);
            let mut round: u16 = 0;
            for d in deadlines {
                round += 1;
                self.deadlines.write(round, *d);
            }
            let mut preimage = array![];
            deadlines.serialize(ref preimage);
            unlock_at.serialize(ref preimage);
            let hash = poseidon_hash_span(preimage.span());
            self.round_count.write(round);
            self.unlock_at.write(unlock_at);
            self.schedule_hash.write(hash);
            // Panics on u32 overflow: no wraparound.
            let version = self.schedule_version.read() + 1;
            self.schedule_version.write(version);
            self.emit(ScheduleSet { schedule_version: version, schedule_hash: hash });
            self.guard.end();
        }

        fn confirm_schedule(ref self: ContractState, schedule_version: u32) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            let member = get_caller_address();
            assert(self.approved.read(member), BAD_MEMBER);
            assert(self.round_count.read() != 0, BAD_SCHEDULE);
            assert(schedule_version == self.schedule_version.read(), STALE_VERSION);
            if self.confirmed_version.read(member) != schedule_version {
                self.confirmed_version.write(member, schedule_version);
                self.emit(ScheduleConfirmed { member, schedule_version });
            }
            self.guard.end();
        }

        fn start(ref self: ContractState) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            assert_organizer(@self);
            let n = self.approved_count.read();
            assert(n >= 2, BAD_MEMBER);
            assert(self.round_count.read() != 0, BAD_SCHEDULE);
            let version = self.schedule_version.read();
            for i in 0..n {
                assert(self.confirmed_version.read(self.roster.read(i)) == version, UNCONFIRMED);
            }
            let now = get_block_timestamp();
            let first = self.deadlines.read(1);
            let (_, max_gap) = spacing_bounds(self.config.read().period_kind);
            assert(first >= now && first - now >= DAY && first - now <= max_gap, BAD_SCHEDULE);
            self.started_at.write(now);
            self.phase.write(Phase::Active);
            self.emit(Started { started_at: now });
            self.guard.end();
        }

        fn leave(ref self: ContractState) {
            self.guard.start();
            let member = get_caller_address();
            let phase = current_phase(@self);
            if phase == Phase::Forming {
                if self.requests.read(member) {
                    self.requests.write(member, false);
                    self.emit(RequestWithdrawn { member });
                } else {
                    assert(self.approved.read(member), BAD_MEMBER);
                    remove_from_roster(ref self, member);
                    self.emit(MemberLeft { member, effective_round: 0 });
                }
            } else {
                assert(phase == Phase::Active, WRONG_PHASE);
                assert(self.approved.read(member) && self.exit_round.read(member) == 0, BAD_MEMBER);
                let k = latest_opened_round(@self);
                assert(k < self.round_count.read(), EXIT_LOCKED);
                let effective = k + 1;
                self.exit_round.write(member, effective);
                // No refund here: savings stay locked until unlock_at (release_savings).
                self.emit(MemberLeft { member, effective_round: effective });
            }
            self.guard.end();
        }

        fn cancel(ref self: ContractState) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            assert_organizer(@self);
            self.phase.write(Phase::Cancelled);
            self.emit(Cancelled {});
            self.guard.end();
        }

        // -------------------------------------------------------------- Active

        fn contribute(ref self: ContractState, round: u16) {
            self.guard.start();
            assert_phase(@self, Phase::Active);
            validate_round(@self, round);
            let now = get_block_timestamp();
            assert(now >= opens_at(@self, round), TOO_EARLY);
            let member = get_caller_address();
            assert(is_eligible_internal(@self, round, member), BAD_MEMBER);
            assert(!self.paid.read((round, member)), ALREADY_PAID);
            let c = self.config.read().contribution;
            let amount: u256 = c.into();
            self.paid.write((round, member), true);
            self.payers.write(round, self.payers.read(round) + 1);
            self.total.write(round, self.total.read(round) + amount);
            self.saved.write(member, self.saved.read(member) + amount);
            self.total_saved.write(self.total_saved.read() + amount);
            self
                .emit(
                    Contributed {
                        round, member, amount: c, late: now > self.deadlines.read(round),
                    },
                );
            move_tokens(@self, member, get_contract_address(), amount, true);
            self.guard.end();
        }

        // ------------------------------------------------------ from unlock on

        fn release_savings(ref self: ContractState, member: ContractAddress) {
            self.guard.start();
            let phase = current_phase(@self);
            assert(phase == Phase::Active || phase == Phase::Completed, WRONG_PHASE);
            assert(get_block_timestamp() >= self.unlock_at.read(), TOO_EARLY);
            let amount = self.saved.read(member);
            assert(amount > 0, NOTHING_OWED);
            self.saved.write(member, 0);
            self.total_saved.write(self.total_saved.read() - amount);
            self.emit(SavingsReleased { member, amount });
            move_tokens(@self, get_contract_address(), member, amount, false);
            self.guard.end();
        }
    }
}

// V2 of CircleVault (docs/CONTRACT_INTERFACE.md, "Proposed V2"; under review, not deployed).
// Identical to CircleVault except for the join path: members request with an invite ticket
// that the organizer signed (expiry + revocation epoch), and a rejected address stays rejected.
// One savings circle. No owner, admin, upgrade, pause, sweep or rescue path exists.
// Funds leave only to the fixed recipient of a settled round (release_payout) or
// directly from a member to an earlier recipient (pay_arrears).
// Spec: docs/CONTRACT_INTERFACE.md (single source of truth).
#[starknet::contract]
pub mod CircleVaultV2 {
    use core::num::traits::Zero;
    use core::poseidon::poseidon_hash_span;
    use openzeppelin::interfaces::accounts::{ISRC6Dispatcher, ISRC6DispatcherTrait};
    use openzeppelin::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
    use openzeppelin::security::reentrancyguard::ReentrancyGuardComponent;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{
        ContractAddress, VALIDATED, get_block_timestamp, get_caller_address, get_contract_address,
        get_tx_info,
    };
    use crate::errors::{
        ALREADY_PAID, BAD_AMOUNT, BAD_MEMBER, BAD_ORDER, BAD_SCHEDULE, BAD_TICKET, EXIT_LOCKED,
        FULL, INVALID_CONFIG, NOTHING_OWED, ORGANIZER_ONLY, REJECTED, STALE_VERSION, TOKEN_FAILED,
        TOO_EARLY, UNCONFIRMED, WRONG_PHASE, WRONG_ROUND,
    };
    use crate::interfaces::{
        Config, GRACE_SECONDS, ICircleVault, IInvites, InviteTicket, MAX_INVITE_SIGNATURE_LEN,
        MAX_MEMBERS, PeriodKind, Phase, RoundInfo,
    };

    component!(path: ReentrancyGuardComponent, storage: guard, event: GuardEvent);
    impl GuardInternal = ReentrancyGuardComponent::InternalImpl<ContractState>;

    const HOUR: u64 = 3600;
    const DAY: u64 = 86400;
    const MAX_DEADLINE: u64 = 0xffffffffffffffff - GRACE_SECONDS;
    // SNIP-12 revision 1 (docs/CONTRACT_INTERFACE.md, V2). Never change these after deployment.
    // selector!("\"StarknetDomain\"(\"name\":\"shortstring\",\"version\":\"shortstring\",\"chainId\":\"shortstring\",\"revision\":\"shortstring\")")
    const STARKNET_DOMAIN_TYPE_HASH: felt252 =
        0x1ff2f602e42168014d405a94f75e8a93d640751d71d16311266e140d8b0a210;
    const INVITE_TICKET_TYPE_HASH: felt252 = selector!(
        "\"InviteTicket\"(\"vault\":\"ContractAddress\",\"applicant\":\"ContractAddress\",\"epoch\":\"u128\",\"expires_at\":\"timestamp\")",
    );
    const INVITE_DOMAIN_NAME: felt252 = 'Circle Invite';
    // 'v1', not '1': some SNIP-12 libraries read a numeric-looking shortstring as a number.
    const INVITE_DOMAIN_VERSION: felt252 = 'v1';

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
        // Roster index (0-based) -> member, and member -> index + 1 (0 = absent).
        roster: Map<u16, ContractAddress>,
        roster_index: Map<ContractAddress, u16>,
        order_version: u32,
        order_len: u16,
        order_hash: felt252,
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
        // Tickets of an older epoch stop working; rejected addresses stay rejected.
        invite_epoch: u32,
        rejected: Map<ContractAddress, bool>,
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
        InvitesRevoked: InvitesRevoked,
        RequestWithdrawn: RequestWithdrawn,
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

    #[derive(Drop, starknet::Event)]
    pub struct InvitesRevoked {
        pub epoch: u32,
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
    pub struct OrderConfirmed {
        #[key]
        pub member: ContractAddress,
        pub order_version: u32,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct OrderSet {
        pub order_version: u32,
        pub order_hash: felt252,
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
    pub struct PayoutReleased {
        #[key]
        pub round: u16,
        pub recipient: ContractAddress,
        pub amount: u256,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct RoundSettled {
        #[key]
        pub round: u16,
        pub recipient: ContractAddress,
        pub amount: u256,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct ArrearsPaid {
        #[key]
        pub round: u16,
        #[key]
        pub member: ContractAddress,
        pub recipient: ContractAddress,
        pub amount: u128,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct RoundSkipped {
        #[key]
        pub round: u16,
    }
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct Completed {}

    // ------------------------------------------------------------------ helpers

    // SNIP-12 revision 1 message hash of a ticket, as signed by the organizer.
    fn ticket_message_hash(self: @ContractState, ticket: InviteTicket) -> felt252 {
        let chain_id = get_tx_info().unbox().chain_id;
        let domain = poseidon_hash_span(
            array![
                STARKNET_DOMAIN_TYPE_HASH, INVITE_DOMAIN_NAME, INVITE_DOMAIN_VERSION, chain_id, 1,
            ]
                .span(),
        );
        let ticket_hash = poseidon_hash_span(
            array![
                INVITE_TICKET_TYPE_HASH, ticket.vault.into(), ticket.applicant.into(),
                ticket.epoch.into(), ticket.expires_at.into(),
            ]
                .span(),
        );
        let organizer = self.config.read().organizer;
        poseidon_hash_span(array!['StarkNet Message', domain, organizer.into(), ticket_hash].span())
    }

    // The organizer's account must accept the signature over this vault's current ticket.
    fn assert_valid_ticket(self: @ContractState, ticket: InviteTicket, signature: Span<felt252>) {
        assert(ticket.vault == get_contract_address(), BAD_TICKET);
        assert(ticket.applicant == get_caller_address(), BAD_TICKET);
        assert(ticket.epoch == self.invite_epoch.read(), BAD_TICKET);
        assert(get_block_timestamp() <= ticket.expires_at, BAD_TICKET);
        let len = signature.len();
        assert(len > 0 && len <= MAX_INVITE_SIGNATURE_LEN, BAD_TICKET);
        let mut owned: Array<felt252> = array![];
        for felt in signature {
            owned.append(*felt);
        }
        let account = ISRC6Dispatcher { contract_address: self.config.read().organizer };
        let verdict = account.is_valid_signature(ticket_message_hash(self, ticket), owned);
        assert(verdict == VALIDATED, BAD_TICKET);
    }

    // Shared by both join entry points once the ticket rule is settled.
    fn add_request(ref self: ContractState, member: ContractAddress) {
        self.requests.write(member, true);
        self.emit(JoinRequested { member });
    }

    fn assert_can_request(self: @ContractState, member: ContractAddress) {
        assert_phase(self, Phase::Forming);
        assert(
            !member.is_zero() && !self.requests.read(member) && !self.approved.read(member),
            BAD_MEMBER,
        );
        assert(!self.rejected.read(member), REJECTED);
    }

    fn validate_round(self: @ContractState, round: u16) {
        assert(round != 0 && round <= self.size.read(), WRONG_ROUND);
    }

    fn assert_phase(self: @ContractState, phase: Phase) {
        assert(self.phase.read() == phase, WRONG_PHASE);
    }

    fn assert_paying_phase(self: @ContractState) {
        let phase = self.phase.read();
        assert(phase == Phase::Active || phase == Phase::Completed, WRONG_PHASE);
    }

    fn assert_organizer(self: @ContractState) {
        assert(get_caller_address() == self.config.read().organizer, ORGANIZER_ONLY);
    }

    fn opens_at(self: @ContractState, round: u16) -> u64 {
        if round == 1 {
            self.started_at.read()
        } else {
            self.deadlines.read(round - 1)
        }
    }

    // Deadlines are validated to be <= u64::MAX - GRACE, so this cannot overflow.
    fn closes_at(self: @ContractState, round: u16) -> u64 {
        self.deadlines.read(round) + GRACE_SECONDS
    }

    fn spacing_bounds(kind: PeriodKind) -> (u64, u64) {
        match kind {
            PeriodKind::Weekly => (7 * DAY - HOUR, 7 * DAY + HOUR),
            PeriodKind::Monthly => (28 * DAY - HOUR, 31 * DAY + HOUR),
        }
    }

    // eligible(r): active(r) minus recipient(r); empty for a forfeited round.
    fn is_eligible(self: @ContractState, round: u16, member: ContractAddress) -> bool {
        if !self.approved.read(member) || self.forfeited.read(round) {
            return false;
        }
        if member == self.recipients.read(round) {
            return false;
        }
        let exit = self.exit_round.read(member);
        exit == 0 || round < exit
    }

    // owes(r, m): m is eligible(r) and has not paid. Round must be in range.
    fn owes_internal(self: @ContractState, round: u16, member: ContractAddress) -> bool {
        is_eligible(self, round, member) && !self.paid.read((round, member))
    }

    fn bump_version(ref self: ContractState) {
        // Panics on u32 overflow: no wraparound.
        self.order_version.write(self.order_version.read() + 1);
    }

    // Clears the proposed order, deadlines and reverse lookup (bounded by 30).
    fn clear_order(ref self: ContractState) {
        let len = self.order_len.read();
        for slot in 1..len + 1 {
            let member = self.recipients.read(slot);
            self.slot_of.write(member, 0);
            self.recipients.write(slot, Zero::zero());
            self.deadlines.write(slot, 0);
        }
        self.order_len.write(0);
        self.order_hash.write(0);
    }

    fn invalidate_order(ref self: ContractState) {
        clear_order(ref self);
        bump_version(ref self);
    }

    fn add_to_roster(ref self: ContractState, member: ContractAddress) {
        let count = self.approved_count.read();
        self.roster.write(count, member);
        self.roster_index.write(member, count + 1);
        self.approved.write(member, true);
        self.approved_count.write(count + 1);
    }

    // Swap-and-pop removal. Caller guarantees `member` is approved.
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

    // Closes payable round `round` with its actual collections and applies the C-01
    // arrears netting. Makes no token call.
    fn close_round(ref self: ContractState, round: u16) {
        let recipient = self.recipients.read(round);
        let total = self.total.read(round);
        let contribution = self.config.read().contribution;
        let c: u256 = contribution.into();
        let mut owed = total;
        for j in 1..round {
            if owed < c {
                break;
            }
            if owes_internal(@self, j, recipient) {
                owed -= c;
                self.payout_owed.write(j, self.payout_owed.read(j) + c);
                self.paid.write((j, recipient), true);
                self
                    .emit(
                        ArrearsPaid {
                            round: j,
                            member: recipient,
                            recipient: self.recipients.read(j),
                            amount: contribution,
                        },
                    );
            }
        }
        self.settled.write(round, true);
        self.payout_owed.write(round, owed);
        self.emit(RoundSettled { round, recipient, amount: owed });
    }

    // Advances the cursor over consecutive forfeited rounds and opened, fully funded
    // rounds (bounded by size). Enters Completed after the last round.
    fn drain(ref self: ContractState) {
        let size = self.size.read();
        let now = get_block_timestamp();
        let mut head = self.current_round.read();
        while head <= size {
            if self.forfeited.read(head) {
                self.settled.write(head, true);
                self.payout_owed.write(head, 0);
                self.emit(RoundSkipped { round: head });
            } else if opens_at(@self, head) <= now
                && self.payers.read(head) == self.required_payers.read(head) {
                close_round(ref self, head);
            } else {
                break;
            }
            head += 1;
        }
        if head > size {
            self.current_round.write(0);
            self.phase.write(Phase::Completed);
            self.emit(Completed {});
        } else {
            self.current_round.write(head);
        }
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

    fn validate_schedule(self: @ContractState, deadlines: Span<u64>, n: u32) {
        assert(deadlines.len() == n, BAD_SCHEDULE);
        let (min_gap, max_gap) = spacing_bounds(self.config.read().period_kind);
        let mut previous: u64 = 0;
        let mut i: u32 = 0;
        for d in deadlines {
            let d = *d;
            assert(d <= MAX_DEADLINE, BAD_SCHEDULE);
            if i > 0 {
                assert(d > previous, BAD_SCHEDULE);
                let gap = d - previous;
                assert(gap >= min_gap && gap <= max_gap, BAD_SCHEDULE);
            }
            previous = d;
            i += 1;
        }
    }

    // ------------------------------------------------------------------ ABI

    #[abi(embed_v0)]
    impl InvitesImpl of IInvites<ContractState> {
        fn invite_epoch(self: @ContractState) -> u32 {
            self.invite_epoch.read()
        }

        fn is_rejected(self: @ContractState, member: ContractAddress) -> bool {
            self.rejected.read(member)
        }

        fn invite_hash(self: @ContractState, ticket: InviteTicket) -> felt252 {
            ticket_message_hash(self, ticket)
        }

        fn request_join_with_ticket(
            ref self: ContractState, ticket: InviteTicket, signature: Span<felt252>,
        ) {
            self.guard.start();
            let member = get_caller_address();
            assert_can_request(@self, member);
            if member != self.config.read().organizer {
                assert_valid_ticket(@self, ticket, signature);
            }
            add_request(ref self, member);
            self.guard.end();
        }

        fn revoke_invites(ref self: ContractState) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            assert_organizer(@self);
            let epoch = self.invite_epoch.read() + 1;
            self.invite_epoch.write(epoch);
            self.emit(InvitesRevoked { epoch });
            self.guard.end();
        }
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
        fn order_hash(self: @ContractState) -> felt252 {
            self.order_hash.read()
        }
        fn proposed_schedule(self: @ContractState) -> (Array<ContractAddress>, Array<u64>) {
            let mut order = array![];
            let mut deadlines = array![];
            for slot in 1..self.order_len.read() + 1 {
                order.append(self.recipients.read(slot));
                deadlines.append(self.deadlines.read(slot));
            }
            (order, deadlines)
        }
        fn is_pending(self: @ContractState, member: ContractAddress) -> bool {
            self.requests.read(member)
        }
        fn is_member(self: @ContractState, member: ContractAddress) -> bool {
            self.approved.read(member)
        }
        fn is_confirmed(self: @ContractState, member: ContractAddress) -> bool {
            let version = self.order_version.read();
            version != 0 && self.confirmed_version.read(member) == version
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
            RoundInfo {
                opens_at: opens_at(self, round),
                deadline: self.deadlines.read(round),
                closes_at: closes_at(self, round),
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
            owes_internal(self, round, member)
        }

        // -------------------------------------------------------------- Forming

        // V2: only the organizer joins without a ticket (they sign the tickets).
        fn request_join(ref self: ContractState) {
            self.guard.start();
            let member = get_caller_address();
            assert_can_request(@self, member);
            assert(member == self.config.read().organizer, BAD_TICKET);
            add_request(ref self, member);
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
            invalidate_order(ref self);
            self.emit(MemberApproved { member });
            self.guard.end();
        }

        fn reject_request(ref self: ContractState, member: ContractAddress) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            assert_organizer(@self);
            assert(self.requests.read(member), BAD_MEMBER);
            self.requests.write(member, false);
            self.rejected.write(member, true);
            self.emit(RequestRejected { member });
            self.guard.end();
        }

        fn remove_member(ref self: ContractState, member: ContractAddress) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            assert_organizer(@self);
            assert(self.approved.read(member), BAD_MEMBER);
            remove_from_roster(ref self, member);
            invalidate_order(ref self);
            self.emit(MemberRemoved { member });
            self.guard.end();
        }

        fn set_payout_order(
            ref self: ContractState, order: Span<ContractAddress>, deadlines: Span<u64>,
        ) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            assert_organizer(@self);
            let n = self.approved_count.read();
            assert(n >= 2 && order.len() == n.into(), BAD_ORDER);
            clear_order(ref self);
            // Each entry approved and unique => permutation of the roster.
            let mut slot: u16 = 1;
            for member in order {
                let member = *member;
                assert(self.approved.read(member) && self.slot_of.read(member) == 0, BAD_ORDER);
                self.slot_of.write(member, slot);
                self.recipients.write(slot, member);
                slot += 1;
            }
            validate_schedule(@self, deadlines, n.into());
            let mut slot: u16 = 1;
            for d in deadlines {
                self.deadlines.write(slot, *d);
                slot += 1;
            }
            let mut preimage = array![];
            order.serialize(ref preimage);
            deadlines.serialize(ref preimage);
            let hash = poseidon_hash_span(preimage.span());
            self.order_len.write(n);
            self.order_hash.write(hash);
            bump_version(ref self);
            self.emit(OrderSet { order_version: self.order_version.read(), order_hash: hash });
            self.guard.end();
        }

        fn confirm_order(ref self: ContractState, order_version: u32) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            let member = get_caller_address();
            assert(self.approved.read(member), BAD_MEMBER);
            assert(self.order_len.read() != 0, BAD_ORDER);
            assert(order_version == self.order_version.read(), STALE_VERSION);
            if self.confirmed_version.read(member) != order_version {
                self.confirmed_version.write(member, order_version);
                self.emit(OrderConfirmed { member, order_version });
            }
            self.guard.end();
        }

        fn start(ref self: ContractState) {
            self.guard.start();
            assert_phase(@self, Phase::Forming);
            assert_organizer(@self);
            let n = self.approved_count.read();
            assert(n >= 2 && self.order_len.read() == n, BAD_ORDER);
            let version = self.order_version.read();
            for i in 0..n {
                assert(self.confirmed_version.read(self.roster.read(i)) == version, UNCONFIRMED);
            }
            let now = get_block_timestamp();
            let first = self.deadlines.read(1);
            let (_, max_gap) = spacing_bounds(self.config.read().period_kind);
            assert(first >= now && first - now >= DAY && first - now <= max_gap, BAD_SCHEDULE);
            self.size.write(n);
            self.started_at.write(now);
            for r in 1..n + 1 {
                self.required_payers.write(r, n - 1);
            }
            self.phase.write(Phase::Active);
            self.current_round.write(1);
            self.emit(Started { started_at: now });
            self.guard.end();
        }

        fn leave(ref self: ContractState) {
            self.guard.start();
            let member = get_caller_address();
            let phase = self.phase.read();
            if phase == Phase::Forming {
                if self.requests.read(member) {
                    self.requests.write(member, false);
                    self.emit(RequestWithdrawn { member });
                } else {
                    assert(self.approved.read(member), BAD_MEMBER);
                    remove_from_roster(ref self, member);
                    invalidate_order(ref self);
                    self.emit(MemberLeft { member, effective_round: 0 });
                }
            } else {
                assert(phase == Phase::Active, WRONG_PHASE);
                assert(self.approved.read(member) && self.exit_round.read(member) == 0, BAD_MEMBER);
                let size = self.size.read();
                let now = get_block_timestamp();
                // k = greatest round whose scheduled opening is <= now (>= 1).
                let mut k: u16 = 1;
                while k < size && self.deadlines.read(k) <= now {
                    k += 1;
                }
                let slot = self.slot_of.read(member);
                assert(slot > k && !self.settled.read(slot), EXIT_LOCKED);
                let effective = k + 1;
                self.exit_round.write(member, effective);
                self.forfeited.write(slot, true);
                self.required_payers.write(slot, 0);
                for r in effective..size + 1 {
                    if r != slot && !self.forfeited.read(r) {
                        self.required_payers.write(r, self.required_payers.read(r) - 1);
                    }
                }
                self.emit(MemberLeft { member, effective_round: effective });
                drain(ref self);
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
            assert(
                !self.settled.read(round)
                    && !self.forfeited.read(round)
                    && now < closes_at(@self, round),
                WRONG_ROUND,
            );
            let member = get_caller_address();
            assert(is_eligible(@self, round, member), BAD_MEMBER);
            assert(!self.paid.read((round, member)), ALREADY_PAID);
            let c = self.config.read().contribution;
            self.paid.write((round, member), true);
            self.payers.write(round, self.payers.read(round) + 1);
            self.total.write(round, self.total.read(round) + c.into());
            self
                .emit(
                    Contributed {
                        round, member, amount: c, late: now > self.deadlines.read(round),
                    },
                );
            drain(ref self);
            move_tokens(@self, member, get_contract_address(), c.into(), true);
            self.guard.end();
        }

        fn settle_round(ref self: ContractState, round: u16) {
            self.guard.start();
            assert_phase(@self, Phase::Active);
            validate_round(@self, round);
            assert(
                round == self.current_round.read()
                    && !self.settled.read(round)
                    && !self.forfeited.read(round),
                WRONG_ROUND,
            );
            let now = get_block_timestamp();
            assert(now >= opens_at(@self, round), TOO_EARLY);
            if self.payers.read(round) < self.required_payers.read(round) {
                assert(now >= closes_at(@self, round), TOO_EARLY);
            }
            close_round(ref self, round);
            self.current_round.write(round + 1);
            drain(ref self);
            self.guard.end();
        }

        fn release_payout(ref self: ContractState, round: u16) {
            self.guard.start();
            assert_paying_phase(@self);
            validate_round(@self, round);
            assert(self.settled.read(round) && !self.forfeited.read(round), WRONG_ROUND);
            let amount = self.payout_owed.read(round);
            assert(amount > 0, NOTHING_OWED);
            let recipient = self.recipients.read(round);
            self.payout_owed.write(round, 0);
            self.emit(PayoutReleased { round, recipient, amount });
            move_tokens(@self, get_contract_address(), recipient, amount, false);
            self.guard.end();
        }

        fn pay_arrears(ref self: ContractState, round: u16) {
            self.guard.start();
            assert_paying_phase(@self);
            validate_round(@self, round);
            assert(self.settled.read(round) && !self.forfeited.read(round), WRONG_ROUND);
            let member = get_caller_address();
            let recipient = self.recipients.read(round);
            assert(is_eligible(@self, round, member), BAD_MEMBER);
            assert(!self.paid.read((round, member)), ALREADY_PAID);
            self.paid.write((round, member), true);
            let c = self.config.read().contribution;
            self.emit(ArrearsPaid { round, member, recipient, amount: c });
            move_tokens(@self, member, recipient, c.into(), true);
            self.guard.end();
        }
    }
}

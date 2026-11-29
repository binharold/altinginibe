// Test-only ERC-20 with issuer controls and misbehaviour switches (review C-04, C-11).
// Deployed directly in tests; never registered as a factory token.
use starknet::ContractAddress;

pub const MODE_NORMAL: u8 = 0;
pub const MODE_RETURN_FALSE: u8 = 1; // returns false and moves nothing
pub const MODE_SHORT: u8 = 2; // destination receives amount - 1
pub const MODE_NOOP_TRUE: u8 = 3; // returns true and moves nothing
pub const MODE_EXTRA: u8 = 4; // destination receives amount + 1

#[starknet::interface]
pub trait ITestTokenControl<T> {
    fn mint(ref self: T, recipient: ContractAddress, amount: u256);
    fn set_paused(ref self: T, paused: bool);
    fn set_blocked(ref self: T, account: ContractAddress, blocked: bool);
    fn set_mode(ref self: T, mode: u8);
    // On the next transfer/transfer_from, call `target.selector(calldata)` first (once).
    fn set_reentry(
        ref self: T, target: ContractAddress, selector: felt252, calldata: Array<felt252>,
    );
    // While armed, every balance_of call first calls `target.selector(calldata)`. A view
    // cannot disarm itself, so tests disarm with `clear_balance_of_reentry`.
    fn set_balance_of_reentry(
        ref self: T, target: ContractAddress, selector: felt252, calldata: Array<felt252>,
    );
    fn clear_balance_of_reentry(ref self: T);
}

#[starknet::contract]
pub mod TestToken {
    use core::num::traits::Zero;
    use openzeppelin::interfaces::erc20::IERC20;
    use starknet::storage::{
        Map, MutableVecTrait, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess, Vec, VecTrait,
    };
    use starknet::syscalls::call_contract_syscall;
    use starknet::{ContractAddress, SyscallResultTrait, get_caller_address};
    use super::{MODE_EXTRA, MODE_NOOP_TRUE, MODE_RETURN_FALSE, MODE_SHORT};

    #[storage]
    struct Storage {
        balances: Map<ContractAddress, u256>,
        allowances: Map<(ContractAddress, ContractAddress), u256>,
        supply: u256,
        paused: bool,
        blocked: Map<ContractAddress, bool>,
        mode: u8,
        reenter_armed: bool,
        reenter_in_balance_of: bool,
        reenter_target: ContractAddress,
        reenter_selector: felt252,
        reenter_calldata: Vec<felt252>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    enum Event {}

    fn maybe_reenter(ref self: ContractState) {
        if !self.reenter_armed.read() {
            return;
        }
        self.reenter_armed.write(false);
        reenter(@self);
    }

    fn reenter(self: @ContractState) {
        let mut calldata = array![];
        for i in 0..self.reenter_calldata.len() {
            calldata.append(self.reenter_calldata.at(i).read());
        }
        call_contract_syscall(
            self.reenter_target.read(), self.reenter_selector.read(), calldata.span(),
        )
            .unwrap_syscall();
    }

    fn store_call(
        ref self: ContractState,
        target: ContractAddress,
        selector: felt252,
        calldata: Array<felt252>,
    ) {
        self.reenter_target.write(target);
        self.reenter_selector.write(selector);
        while self.reenter_calldata.pop().is_some() {}
        for felt in calldata {
            self.reenter_calldata.push(felt);
        }
    }

    fn move_balance(
        ref self: ContractState, from: ContractAddress, to: ContractAddress, amount: u256,
    ) -> bool {
        assert(!self.paused.read(), 'PAUSED');
        assert(!self.blocked.read(from) && !self.blocked.read(to), 'BLOCKED');
        maybe_reenter(ref self);
        let mode = self.mode.read();
        if mode == MODE_RETURN_FALSE {
            return false;
        }
        if mode == MODE_NOOP_TRUE {
            return true;
        }
        let balance = self.balances.read(from);
        assert(balance >= amount, 'INSUFFICIENT_BALANCE');
        self.balances.write(from, balance - amount);
        let credited = if mode == MODE_SHORT {
            amount - 1
        } else if mode == MODE_EXTRA {
            amount + 1
        } else {
            amount
        };
        self.balances.write(to, self.balances.read(to) + credited);
        true
    }

    #[abi(embed_v0)]
    impl ERC20 of IERC20<ContractState> {
        fn total_supply(self: @ContractState) -> u256 {
            self.supply.read()
        }
        fn balance_of(self: @ContractState, account: ContractAddress) -> u256 {
            if self.reenter_in_balance_of.read() {
                reenter(self);
            }
            self.balances.read(account)
        }
        fn allowance(
            self: @ContractState, owner: ContractAddress, spender: ContractAddress,
        ) -> u256 {
            self.allowances.read((owner, spender))
        }
        fn transfer(ref self: ContractState, recipient: ContractAddress, amount: u256) -> bool {
            move_balance(ref self, get_caller_address(), recipient, amount)
        }
        fn transfer_from(
            ref self: ContractState,
            sender: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) -> bool {
            let spender = get_caller_address();
            let allowed = self.allowances.read((sender, spender));
            assert(allowed >= amount, 'INSUFFICIENT_ALLOWANCE');
            self.allowances.write((sender, spender), allowed - amount);
            move_balance(ref self, sender, recipient, amount)
        }
        fn approve(ref self: ContractState, spender: ContractAddress, amount: u256) -> bool {
            self.allowances.write((get_caller_address(), spender), amount);
            true
        }
    }

    #[abi(embed_v0)]
    impl Control of super::ITestTokenControl<ContractState> {
        fn mint(ref self: ContractState, recipient: ContractAddress, amount: u256) {
            assert(!recipient.is_zero(), 'ZERO');
            self.balances.write(recipient, self.balances.read(recipient) + amount);
            self.supply.write(self.supply.read() + amount);
        }
        fn set_paused(ref self: ContractState, paused: bool) {
            self.paused.write(paused);
        }
        fn set_blocked(ref self: ContractState, account: ContractAddress, blocked: bool) {
            self.blocked.write(account, blocked);
        }
        fn set_mode(ref self: ContractState, mode: u8) {
            self.mode.write(mode);
        }
        fn set_reentry(
            ref self: ContractState,
            target: ContractAddress,
            selector: felt252,
            calldata: Array<felt252>,
        ) {
            self.reenter_armed.write(true);
            store_call(ref self, target, selector, calldata);
        }
        fn set_balance_of_reentry(
            ref self: ContractState,
            target: ContractAddress,
            selector: felt252,
            calldata: Array<felt252>,
        ) {
            self.reenter_in_balance_of.write(true);
            store_call(ref self, target, selector, calldata);
        }
        fn clear_balance_of_reentry(ref self: ContractState) {
            self.reenter_in_balance_of.write(false);
        }
    }
}

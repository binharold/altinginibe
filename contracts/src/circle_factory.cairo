#[starknet::contract]
pub mod CircleFactory {
    use core::num::traits::Zero;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::syscalls::deploy_syscall;
    use starknet::{ClassHash, ContractAddress, SyscallResultTrait, get_caller_address};
    use crate::errors::INVALID_CONFIG;
    use crate::interfaces::{Config, ICircleFactory, MAX_MEMBERS, PeriodKind};
    #[storage]
    struct Storage {
        vault_class: ClassHash,
        token: ContractAddress,
        circles: Map<ContractAddress, bool>,
        next_salt: u64,
    }
    #[event]
    #[derive(Drop, starknet::Event)]
    enum Event {
        CircleCreated: CircleCreated,
    }
    #[derive(Drop, starknet::Event)]
    struct CircleCreated {
        #[key]
        organizer: ContractAddress,
        #[key]
        vault: ContractAddress,
    }
    #[constructor]
    fn constructor(ref self: ContractState, vault_class_hash: ClassHash, token: ContractAddress) {
        assert(!vault_class_hash.is_zero() && !token.is_zero(), INVALID_CONFIG);
        self.vault_class.write(vault_class_hash);
        self.token.write(token);
    }
    #[abi(embed_v0)]
    impl Factory of ICircleFactory<ContractState> {
        fn vault_class_hash(self: @ContractState) -> ClassHash {
            self.vault_class.read()
        }
        fn token(self: @ContractState) -> ContractAddress {
            self.token.read()
        }
        fn is_circle(self: @ContractState, vault: ContractAddress) -> bool {
            self.circles.read(vault)
        }
        fn create_circle(
            ref self: ContractState,
            member_capacity: u16,
            contribution: u128,
            period_kind: PeriodKind,
        ) -> ContractAddress {
            let organizer = get_caller_address();
            assert(
                !organizer.is_zero()
                    && member_capacity >= 2
                    && member_capacity <= MAX_MEMBERS
                    && contribution > 0,
                INVALID_CONFIG,
            );
            let mut calldata = array![];
            Config {
                organizer, token: self.token.read(), member_capacity, contribution, period_kind,
            }
                .serialize(ref calldata);
            let salt = self.next_salt.read();
            self.next_salt.write(salt + 1);
            let (vault, _) = deploy_syscall(
                self.vault_class.read(), salt.into(), calldata.span(), false,
            )
                .unwrap_syscall();
            self.circles.write(vault, true);
            self.emit(CircleCreated { organizer, vault });
            vault
        }
    }
}

// Test-only signer: exposes the SRC-6 `is_valid_signature` view and accepts a Stark-curve ECDSA
// signature [r, s] by the public key given at deployment. The vault's ISRC6Dispatcher reaches it
// by selector, like a real account. Used as the organizer in the V2 invite tests.
#[starknet::interface]
pub trait IValidSignature<T> {
    fn is_valid_signature(self: @T, hash: felt252, signature: Array<felt252>) -> felt252;
}

#[starknet::contract]
pub mod MockAccount {
    use core::ecdsa::check_ecdsa_signature;
    use starknet::VALIDATED;
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};

    #[storage]
    struct Storage {
        public_key: felt252,
    }

    #[constructor]
    fn constructor(ref self: ContractState, public_key: felt252) {
        self.public_key.write(public_key);
    }

    #[abi(embed_v0)]
    impl ValidSignatureImpl of super::IValidSignature<ContractState> {
        fn is_valid_signature(
            self: @ContractState, hash: felt252, signature: Array<felt252>,
        ) -> felt252 {
            if signature.len() == 2
                && check_ecdsa_signature(
                    hash, self.public_key.read(), *signature.at(0), *signature.at(1),
                ) {
                VALIDATED
            } else {
                0
            }
        }
    }
}

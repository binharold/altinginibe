// Test-only token. Anyone can mint arbitrary units.
#[starknet::interface]
pub trait ITestMint<T> {
    fn mint(ref self: T, recipient: starknet::ContractAddress, amount: u256);
}

#[starknet::contract]
pub mod MockUSDC {
    use openzeppelin::token::erc20::{ERC20Component, ERC20HooksEmptyImpl};
    use starknet::ContractAddress;
    component!(path: ERC20Component, storage: erc20, event: ERC20Event);
    impl Config of ERC20Component::ImmutableConfig {
        const DECIMALS: u8 = 6;
    }
    #[abi(embed_v0)]
    impl ERC20 = ERC20Component::ERC20MixinImpl<ContractState>;
    impl Internal = ERC20Component::InternalImpl<ContractState>;
    #[storage]
    struct Storage {
        #[substorage(v0)]
        erc20: ERC20Component::Storage,
    }
    #[event]
    #[derive(Drop, starknet::Event)]
    enum Event {
        #[flat]
        ERC20Event: ERC20Component::Event,
    }
    #[constructor]
    fn constructor(ref self: ContractState) {
        self.erc20.initializer("Mock USDC", "mUSDC");
    }
    #[abi(embed_v0)]
    impl TestMint of super::ITestMint<ContractState> {
        fn mint(ref self: ContractState, recipient: ContractAddress, amount: u256) {
            self.erc20.mint(recipient, amount);
        }
    }
}

# Research Notes (F0-RESEARCH-R3: Signer Model, Paymasters, USDC Controls & Starknet Limits)

## Proposed One-Line Entries for `docs/DECISIONS.md`

- Use **Cartridge Controller (Passkey / WebAuthn)** as the primary Starkzap signer mode (with optional external wallet fallback and devnet `StarkSigner` in tests) because it guarantees the app operator can never sign for users; do not use Privy server-managed wallets (custodial) and defer Privy user-owned email wallets pending counsel review and Tier 2+ Starknet transaction-decoding support (`docs/research/AUTH_PAYMASTER.md`).
- Implement gas sponsorship against the **SNIP-29** `PaymasterRpc` interface: use Cartridge's policy-based paymaster for Cartridge Passkey sessions and AVNU Paymaster behind a server-side proxy (`app/api/paymaster/route.ts`) that strictly allowlists our factory, deployed vaults, and USDC `approve` selectors (`docs/research/AUTH_PAYMASTER.md`).
- Design vault payout settlement with a **`SafeDispatcher`** (`#[feature("safe_dispatcher")]`, catchable since Starknet v0.13.4 / live `0.14.4` where `enable_reverts = true`) and a **claimable-payout fallback** so a Circle native USDC `blocklist` or `pause` event on one recipient cannot brick or stall the circle for other members (`docs/research/STARKNET_FACTS.md`).
- Cap `max_members` per circle (e.g., `<= 50`) so `create_circle` calldata and emitted events stay well under Starknet `0.14.4` protocol limits (`gateway.max_calldata_length = 5000`, `tx_event_limits.max_data_length = 300`, `max_keys_length = 50`) (`docs/research/STARKNET_FACTS.md`).
- Target `snake_case` ERC-20 entrypoints (`transfer_from`, `balance_of`, `total_supply`, `decimals = 6`) in Cairo vault interfaces; Circle's native USDC on Starknet Mainnet and Sepolia (`class_hash` `0x78a357382d29a07ab7e32c5ce3ffae20021abee67c353b8885737b1d643eac9`) exposes both `snake_case` and `camelCase` (`docs/research/STARKNET_FACTS.md`).

## Unverified Items / Morning Todo

1. **Starknet Sepolia Faucet interactive gate (`UNVERIFIED`):** Test `https://starknet-faucet.vercel.app/` (or `https://faucet.starknet.io/`) in a browser to confirm whether GitHub OAuth / captcha is required and fund the Sepolia deployer account (`~/.altinginibe-secrets/`).
2. **AVNU Portal API key & allowlist UI (`UNVERIFIED`):** Create an AVNU Portal account at `https://portal.avnu.fi` using a deployed wallet, generate a Sepolia/Mainnet `x-paymaster-api-key` (free unlimited on Sepolia), and check whether the Portal dashboard offers built-in contract/selector allowlisting (our server-side proxy will enforce it either way).
3. **Cartridge Paymaster production quota (`UNVERIFIED`):** Confirm with Cartridge whether non-gaming consumer apps have mainnet free-tier limits or require a sponsorship funding agreement before mainnet launch.
4. **Counsel review of added legal questions:** Send updated `docs/LEGAL_QUESTIONS.md` (now including email-provider account custody, forfeiture on exit, permissionless operator keeper, gas sponsorship as service fee, and flat vs % fee across `UK`, `PK`, `GCC`, and `PH`) to qualified local counsel.

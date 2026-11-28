# Starknet Protocol Facts, Circle Native USDC Controls & Sepolia Faucets

> **Scope:** Primary-source verification of Circle native USDC controls on Starknet (Q3), current Starknet protocol version, resource limits, and inner-call revert behavior (Q4), and official Starknet Sepolia faucet URLs (Q5).
> **Access date for all sources:** `2026-11-29`.
> **Policy:** Primary sources only (official docs, official GitHub repositories, live Starknet JSON-RPC queries against verified on-chain classes). Anything unconfirmed is marked `UNVERIFIED`. No numbers are invented.

---

## 1. Circle Native USDC on Starknet (Q3)

### 1.1 Official Contract Addresses & Verified On-Chain Class

Verified on `2026-11-29` against [Circle USDC Contract Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), [circlefin/stablecoin-starknet](https://github.com/circlefin/stablecoin-starknet), and direct JSON-RPC `starknet_getClassHashAt` / `starknet_getClassAt` / `starknet_call` queries against Starknet Mainnet (`https://starknet-rpc.publicnode.com`) and Starknet Sepolia (`https://starknet-sepolia.drpc.org`):

| Network | Contract Address | On-Chain Class Hash | `decimals()` | Source | Checked Date |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Starknet Mainnet** | `0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb` | `0x78a357382d29a07ab7e32c5ce3ffae20021abee67c353b8885737b1d643eac9` | `6` (`0x6`) | [Circle USDC Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), live Mainnet RPC (`starknet-rpc.publicnode.com`, block `18695507`) | `2026-11-29` |
| **Starknet Sepolia** | `0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343` | `0x78a357382d29a07ab7e32c5ce3ffae20021abee67c353b8885737b1d643eac9` | `6` (`0x6`) | [Circle USDC Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), live Sepolia RPC (`starknet-sepolia.drpc.org`, block `18855330`) | `2026-11-29` |

*(Note: Per project rules, testnet/devnet MVP deployments use a local mock USDC token rather than real or Circle Sepolia USDC, though the official Circle Sepolia address above is available for integration testing.)*

### 1.2 Admin / Control Functions Confirmed in On-Chain ABI

Both Mainnet and Sepolia native USDC contracts share the exact same 47-function ABI (`class_hash` `0x78a357382d29a07ab7e32c5ce3ffae20021abee67c353b8885737b1d643eac9`, verified via `starknet_getClassAt` on `2026-11-29`; source repo [circlefin/stablecoin-starknet](https://github.com/circlefin/stablecoin-starknet)):

| Control Capability | Present? | Verified Interface & Functions |
| :--- | :--- | :--- |
| **Blacklist / Freeze** | **YES** | `components::blocklistable::interface::IBlocklistable`: `blocklist`, `unblocklist`, `is_blocklisted`, `blocklister`, `update_blocklister` |
| **Pause** | **YES** | `components::pausable::interface::IPausable`: `pause`, `unpause`, `paused`, `pauser`, `update_pauser` |
| **Upgrade** | **YES** | `components::upgradeable::interface::IUpgradeable`: `upgrade` |
| **Mint / Burn / Ownership** | **YES** | `IMinterManagement`, `IOwnable`, `IManageable`, `IMetadata` |

### 1.3 Entrypoint Naming & Decimals

- **Entrypoint naming:** Circle's native USDC exposes **both** `snake_case` and `camelCase` ERC-20 entrypoints in `stablecoin::fiat_token::interface::IFiatToken`:
  - `transfer`, `transfer_from`, `transferFrom`
  - `balance_of`, `balanceOf`
  - `total_supply`, `totalSupply`
  - `approve`, `allowance`
- **Decimals:** **`6`** (`0x6`), confirmed by calling `decimals()` (`0x004c4fb1ab068f6039d5780c68dd0fa2f8742cceb3426d19667778ca7f3518a9`) on both Mainnet and Sepolia.
- **Vault design implication:** Because Circle can **blocklist** a specific address or **pause** transfers globally, a vault that relies solely on an uncaught push `transfer(recipient, pot)` during period settlement could be permanently blocked if a single recipient is blocklisted. Using a `SafeDispatcher` (see Section 2.3) or a **claimable-payout fallback** (if push transfer fails, credit `claimable_payout[recipient]` and advance the period) prevents one blocklisted address from stalling the circle for all other members.

---

## 2. Starknet Protocol Facts for Current Version (Q4)

### 2.1 Current Starknet Version (Mainnet & Sepolia)

Verified on `2026-11-29` via `starknet_getBlockWithTxHashes(["latest"])`:

| Network | Live `starknet_version` | Verified Block Number | RPC Source | Checked Date |
| :--- | :--- | :--- | :--- | :--- |
| **Starknet Mainnet** | **`0.14.4`** | `18695507` | `https://starknet-rpc.publicnode.com` | `2026-11-29` |
| **Starknet Sepolia** | **`0.14.4`** | `18855330` | `https://starknet-sepolia.drpc.org` | `2026-11-29` |

*(Note: Official [Starknet Version Notes](https://docs.starknet.io/learn/cheatsheets/version-notes.md) currently publish prose notes up through `v0.14.1`, while `starkware-libs/sequencer` already publishes `blockifier_versioned_constants_0_14_4.json` matching the live `0.14.4` network version.)*

### 2.2 Transaction, Calldata, Event & Gas/Step Limits (`v0.14.4`)

All values below are extracted verbatim from StarkWare's official versioned constants file for `0.14.4`:
**Source:** [`starkware-libs/sequencer` — `crates/blockifier/resources/blockifier_versioned_constants_0_14_4.json`](https://github.com/starkware-libs/sequencer/blob/main/crates/blockifier/resources/blockifier_versioned_constants_0_14_4.json) (accessed `2026-11-29`).

| Constant Path | Value (`v0.14.4`) | Meaning |
| :--- | :--- | :--- |
| `gateway.max_calldata_length` | **`5,000`** felts | Maximum calldata length accepted by the gateway per transaction |
| `gateway.max_contract_bytecode_size` | **`81,920`** felts | Maximum contract bytecode size |
| `tx_event_limits.max_keys_length` | **`50`** felts | Maximum number of key felts per emitted event |
| `tx_event_limits.max_data_length` | **`300`** felts | Maximum number of data felts per emitted event |
| `tx_event_limits.max_n_emitted_events` | **`3,000`** events | Maximum total events emitted in a single transaction |
| `invoke_tx_max_n_steps` | **`10,000,000`** steps | Maximum Cairo VM steps for an `INVOKE` transaction |
| `validate_max_n_steps` | **`1,000,000`** steps | Maximum Cairo VM steps for `__validate__` |
| `os_constants.execute_max_sierra_gas` | **`1,110,000,000`** | Maximum Sierra gas (L2 gas) for execution |
| `os_constants.validate_max_sierra_gas` | **`100,000,000`** | Maximum Sierra gas (L2 gas) for validation |
| `max_recursion_depth` | **`50`** | Maximum nested internal call depth |
| `enable_reverts` | **`true`** | Whether catchable inner-call reverts are enabled in blockifier/OS |

**Vault design implication:** `gateway.max_calldata_length = 5,000` felts and `tx_event_limits.max_data_length = 300` felts easily accommodate realistic ROSCA circle sizes (e.g., capping `max_members` at `50` or `100` in the factory keeps `create_circle` calldata and emitted events well within protocol bounds).

### 2.3 Can a Failed Inner Contract Call Be Caught in Cairo (`v0.14.4`)?

- **Answer: YES (for Cairo 1 inner contract panics via `SafeDispatcher`).**
- **Primary sources:**
  - [Starknet Version Notes — v0.13.4](https://docs.starknet.io/learn/cheatsheets/version-notes.md) (`2026-11-29`): *"Improved Error Handling: Contract panics no longer abort execution and instead return control to the caller."*
  - [`blockifier_versioned_constants_0_13_4.json`](https://github.com/starkware-libs/sequencer/blob/main/crates/blockifier/resources/blockifier_versioned_constants_0_13_4.json) through [`blockifier_versioned_constants_0_14_4.json`](https://github.com/starkware-libs/sequencer/blob/main/crates/blockifier/resources/blockifier_versioned_constants_0_14_4.json) (`2026-11-29`): `enable_reverts` changed from `false` (`0.13.3`) to **`true`** (`0.13.4` through `0.14.4`).
  - [`starkware-libs/sequencer` — `crates/blockifier/src/execution/syscalls/syscall_tests/call_contract.rs`](https://github.com/starkware-libs/sequencer/blob/main/crates/blockifier/src/execution/syscalls/syscall_tests/call_contract.rs) (`2026-11-29`): `test_nested_call_storage_revert` verifies that when an outer contract catches a panicking inner call, the outer call succeeds (`!call_info.execution.failed`) while all storage writes, emitted events, and L1 messages from the failed inner call hierarchy are rolled back.
- **How to use it in Cairo:** Use a generated **`SafeDispatcher`** (`#[feature("safe_dispatcher")]`, returning `Result<T, Array<felt252>>`). Standard (non-safe) dispatchers automatically unwrap and re-panic, reverting the whole transaction.
- **Uncatchable exceptions (still revert the entire transaction):** Calling a non-existent contract address, calling a non-existent class hash, failures inside legacy Cairo 0 contracts, `deploy`/`replace_class` syscall failures, or exhausting transaction gas/steps.

---

## 3. Official Starknet Sepolia Faucet URLs (Q5)

Recorded only (no login, signup, or form submission performed):

| Faucet | Token | URL | Login / Captcha Requirement | Source | Checked Date |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Starknet Foundation Sepolia Faucet (official quickstart link)** | Testnet `STRK` | `https://starknet-faucet.vercel.app/` | Page HTML (`Testnet Faucet - Sepolia Faucet by the Starknet Foundation`) references `github` and `strk`. Exact interactive login/GitHub OAuth or captcha gate: `UNVERIFIED` (requires live browser check). | [Starknet Sepolia Deployment Docs](https://docs.starknet.io/build/quickstart/sepolia.md) | `2026-11-29` |
| **Starknet Foundation Sepolia Faucet (canonical domain)** | Testnet `STRK` | `https://faucet.starknet.io/` | Serves the same `"Testnet Faucet - Sepolia Faucet by the Starknet Foundation"` page referencing `github` and `strk`. Exact interactive login/captcha gate: `UNVERIFIED`. | Direct HTTP check (`200 OK`) | `2026-11-29` |
| **Circle Testnet Faucet** *(reference only; MVP uses mock USDC)* | Testnet `USDC` (Sepolia) | `https://faucet.circle.com/` | Page HTML references `recaptcha` / `captcha`. Exact login requirement: `UNVERIFIED`. | Direct HTTP check (`200 OK`), [Circle USDC Addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) | `2026-11-29` |

---

## 4. Unverified Items (`UNVERIFIED`)

1. **Live interactive login / captcha behavior of `https://starknet-faucet.vercel.app/` and `https://faucet.starknet.io/`:** HTML confirms `github` and `strk` references, but because we do not log in or submit forms, whether GitHub OAuth or captcha is strictly mandatory to claim Sepolia STRK is `UNVERIFIED` pending human browser verification.
2. **Release notes prose for `v0.14.2`–`v0.14.4`:** Live Mainnet and Sepolia RPCs and `starkware-libs/sequencer` confirm `0.14.4` and its exact `blockifier_versioned_constants_0_14_4.json`, while `docs.starknet.io/learn/cheatsheets/version-notes.md` only lists prose notes up to `v0.14.1`.

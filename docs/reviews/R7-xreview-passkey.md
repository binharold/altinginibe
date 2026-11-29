# R7 Cross-Review: Passkey Session Coverage (U-1) & Sepolia Test USDC (8b)

- **Reviewer account:** `antigravity-72b08f97` (independent from author `antigravit 1`)
- **Reviewed branch:** `ai-panel/e95d89ce-1-3`
- **Reviewed commit:** `5a9cb689d047d26b9e39ad64013eab92c877688c` (`5a9cb68`)
- **Base after merge:** Octopus merge of `ai-panel/e95d89ce-1-1` through `1-5` onto `main` (`901ef0c`)
- **Installed SDKs verified in `app/node_modules`:**
  - `starkzap@4.0.1` (`app/node_modules/starkzap/dist/src/wallet/cartridge.d.ts:79`, `app/node_modules/starkzap/dist/src/wallet/cartridge.js`)
  - `@cartridge/controller@0.13.16` (`app/node_modules/@cartridge/controller/dist/index.d.ts:215,843-848`, `app/node_modules/@cartridge/controller/dist/index.js`)

## Owner Requirements Matrix

| Owner Requirement | Status | Evidence (`file:line`) |
|---|---|---|
| `connectCartridge` opens everywhere with every vault the device knows (network + factory scoped) | **Met** | `app/src/lib/wallets/session.ts:79-85,211-242`, `app/src/lib/chain/keyring.ts:8-19,80-89,146-152`, `app/src/components/WalletBar.tsx:121`, `app/src/components/HomeDashboard.tsx:284`, `app/src/app/join/[id]/page.tsx:149` (`autoConnectWallet` does not call `connectCartridge` because Cartridge requires a user gesture, `session.ts:310-326`) |
| Session refreshes with new vault on circle creation and join, with user-gesture retry button and no infinite loop | **Met** (hardened in this review) | `app/src/lib/wallets/session.ts:251-289`, `app/src/lib/chain/starknetCircleService.ts:763-774,837-1105`, `app/src/app/create/page.tsx:197-233,533-565`, `app/src/app/join/[id]/page.tsx:143-181` |
| `ensureSessionCovers` runs before every vault write in `StarknetCircleService` | **Met** (fixed in this review — was only in `createCircle`) | `app/src/lib/chain/starknetCircleService.ts:766,843,864,900,916,1057,1098` |
| Installed `@cartridge/controller` `updateSession` API & disconnect+reconnect fallback verified | **Met** (fallback state bug fixed in this review) | `app/node_modules/@cartridge/controller/dist/index.d.ts:215,843-848` (`ControllerProvider.updateSession(options?: UpdateSessionOptions): Promise<ConnectReply \| undefined>`), `app/node_modules/starkzap/dist/src/wallet/cartridge.d.ts:79` (`getController()`), `app/src/lib/wallets/starkzapWallet.ts:205-225`, `app/src/lib/wallets/session.ts:264-288` |
| `MAX_SESSION_VAULTS = 4` URL-length reasoning verified; with 5+ vaults, active vault comes first | **Met** | Verified against `@cartridge/controller@0.13.16` `KeychainIFrame` (`searchParams.set("policies", encodeURIComponent(JSON.stringify(r)))`): 1 vault = 2,182 chars, 4 vaults = 6,817 chars (~7.1 KB total), 5 vaults = 8,362 chars (>8.6 KB). Active/target vault is always first via `mergeSessionVaults(config, [normVault])` (`session.ts:79-85,263`) |
| Policy allowlist contains only `factory.create_circle`, `token.approve`, 13 vault writes from `docs/CONTRACT_INTERFACE.md`, and Sepolia `MockUSDC.mint` (no `transfer`, `transfer_from`, or wildcards) | **Met** | `app/src/lib/wallets/starkzapWallet.ts:81-101`, `app/src/lib/contract/names.ts:8-49`; verified 1-to-1 against `docs/CONTRACT_INTERFACE.md:68-115` |
| Sepolia "Get test USDC" button matches `MockUSDC.mint(recipient, u256)` (6 decimals, 1,000 mUSDC) and never appears on mainnet / `SN_MAIN` / forbidden USDC / non-configured token | **Met** (hardened in this review) | `contracts/src/mocks/mock_usdc.cairo:4,13,35`, `app/src/lib/contract/callBuilder.ts:89-111`, `app/src/lib/wallets/starkzapWallet.ts:39-84`, `app/src/components/WalletBar.tsx:17-32`, `app/src/lib/chain/starknetCircleService.ts:782-798` |
| Join page uses `MetadataError.code === "NAME_TAKEN"` directly (no unnecessary cast) | **Met** (fixed in this review) | `app/src/app/join/[id]/page.tsx:169`, `app/src/lib/metadata/types.ts:94-104` |
| Client re-claims display name with a verified signature once the account is deployed (e.g. after `request_join`) so it survives the 1-hour unverified claim TTL | **Met** (verified + regression test added) | `app/src/lib/chain/starknetCircleService.ts:844-853`, `app/src/lib/__tests__/r7Session.test.ts` |
| `docs/notes/r7-passkey-session.md` contains no personal paths or file-scheme links | **Met** | Verified clean (`grep` found 0 matches) |

## Findings

### XR-P1 (High) — `ensureSessionCovers` was missing from 12 of 13 vault write paths in `StarknetCircleService`
- **Location:** `app/src/lib/chain/starknetCircleService.ts:837-1103` (originally only called at line 766 inside `createCircle`)
- **Detail:** Because `MAX_SESSION_VAULTS = 4`, any user participating in 5 or more circles (or an organizer who created a circle with `organizerIsMember: false`) could attempt `requestJoin`, `approveMember`, `rejectRequest`, `removeMember`, `setPayoutOrder`, `confirmOrder`, `startCircle`, `cancelCircle`, `leaveCircle`, `settleRound`, `releasePayout`, `payContribution`, or `payArrears` on a vault not covered by the active Cartridge session. Without `ensureSessionCovers(vault)` before every vault write, those calls would fail gasless sponsorship.
- **Status:** **Fixed** in this review commit. Added `await this.ensureSessionCovers?.(vault)` before every vault write (`requestJoin`, `organizerAction`, `confirmOrder`, `leaveCircle`, `payContribution`, `payArrears`) and added an exhaustive unit test covering all 13 write methods in `app/src/lib/__tests__/r7Session.test.ts`.

### XR-P2 (Medium) — Disconnect+reconnect fallback in `ensureSessionCovers` left stale connected state on reconnect failure
- **Location:** `app/src/lib/wallets/session.ts:269-286`
- **Detail:** When `Controller.updateSession` was unavailable (`status === "unsupported"`), `ensureSessionCovers` disconnected the existing `cartridgeConn` and then called `connectStarkzapCartridge`. If the reconnect threw (e.g. user cancelled), `cartridgeConn`, `signer`, and `snapshot` were never cleared, leaving the store reporting `status: "connected"` with a dead connection.
- **Status:** **Fixed** in this review commit. Cleared `cartridgeConn`, `signer`, and reset `snapshot` to `idle` immediately after `disconnect()` before attempting reconnect. Added a unit test in `app/src/lib/__tests__/r7Session.test.ts`.

### XR-P3 (Medium) — `canMintTestUsdc` and `mintTestUsdc` did not guard against `chainId === SN_MAIN`, fixture/zero tokens, or non-configured target tokens
- **Location:** `app/src/lib/wallets/starkzapWallet.ts:39-47`, `app/src/components/WalletBar.tsx:17-28`, `app/src/lib/chain/starknetCircleService.ts:782-793`
- **Detail:** `canMintTestUsdc` only checked `config.network` and `isForbiddenMainnetToken(config.tokenAddress)`. It did not check an RPC-reported `chainId` (`SN_MAIN` / `0x534e5f4d41494e`), did not reject `FIXTURE_MOCK_USDC_ADDRESS` (`0x...dead`) or zero/invalid addresses, and did not support verifying a target token against the configured testnet MockUSDC. `StarknetCircleService.mintTestUsdc` also did not verify `await this.chainId()` before submitting `mint`.
- **Status:** **Fixed** in this review commit. Hardened `canMintTestUsdc`, `shouldShowTestUsdcButton`, `buildSessionPolicies`, and `StarknetCircleService.mintTestUsdc` with explicit tests for `SN_MAIN`, `mainnet`, `FORBIDDEN_MAINNET_USDC_ADDRESS`, `FIXTURE_MOCK_USDC_ADDRESS`, zero address, non-configured token addresses, and RPC `SN_MAIN_CHAIN_ID`.

### XR-P4 (Low) — Unnecessary type cast for `MetadataError.code` in `join/[id]/page.tsx`
- **Location:** `app/src/app/join/[id]/page.tsx:169`
- **Detail:** `(err as { code?: string }).code === "NAME_TAKEN"` was a temporary workaround before branch `1-2` added `public readonly code?: MetadataErrorCode` directly to `MetadataError`.
- **Status:** **Fixed** in this review commit. Replaced with `err instanceof MetadataError && err.code === "NAME_TAKEN"` and updated the test in `app/src/lib/__tests__/r7Session.test.ts`.

### XR-P5 (Low) — `create/page.tsx` submit button remained enabled while `pendingSessionVault` retry UI was shown
- **Location:** `app/src/app/create/page.tsx:559-565`
- **Detail:** If `create_circle` succeeded on-chain and `ensureSessionCovers` threw `SessionRefreshError`, the form's submit button stayed clickable alongside the "Approve session & join circle" button, risking accidental creation of a duplicate circle.
- **Status:** **Fixed** in this review commit (`disabled={submitting || Boolean(pendingSessionVault)}`).

### XR-P6 (Low) — `keyringNamespace` did not normalize `factoryAddress`
- **Location:** `app/src/lib/chain/keyring.ts:8-12`
- **Detail:** Callers passing `0x029f...` vs `0x29f...` could address different `localStorage` namespaces.
- **Status:** **Fixed** in this review commit by normalizing `factoryAddress` with `normalizeFelt` (with raw fallback for non-hex test fixtures).

### XR-P7 (Info) — Counterfactual name re-claim after `request_join`
- **Location:** `app/src/lib/chain/starknetCircleService.ts:844-853`
- **Detail:** `StarknetCircleService.requestJoin` already re-invokes `claimName` when `!first.verified` after `request_join` deploys the counterfactual account, using monotonic `issuedAt` per replay slot so the server accepts the upgrade in the same wall-clock second.
- **Status:** **Not an issue** (verified working against the new 1-hour `UNVERIFIED_CLAIM_TTL_SECONDS` from branch `1-2`; regression test added in `app/src/lib/__tests__/r7Session.test.ts`).

## Changes Needed Outside My Files

- **`app/src/components/HomeDashboard.tsx`** (read-only for this review): When a user is viewing an active circle on `HomeDashboard` and clicks a vault action (`payContribution`, `payArrears`, `confirmOrder`, `leaveCircle`, `settleRound`, `releasePayout`) that triggers `ensureSessionCovers` and throws `SessionRefreshError` (e.g. mobile Safari popup/gesture block on a 5th circle), `runTx` maps unknown errors to a generic failure banner. Catching `SessionRefreshError` specifically in `HomeDashboard.tsx` to display `join.sessionApprovalRequired` would give a clearer retry prompt on 5+ circle devices.
- **`app/src/lib/contract/network.ts`** (read-only for this review): Per audit item D-4, adding Starknet mainnet's native USDC address alongside `FORBIDDEN_MAINNET_USDC_ADDRESS` in `isForbiddenMainnetToken` will automatically extend `canMintTestUsdc` and `buildSessionPolicies` too.

## DECISIONS Lines

- `R7-XR-P1`: Run `ensureSessionCovers(vault)` before every vault write in `StarknetCircleService` (not only `createCircle`) so users with more than `MAX_SESSION_VAULTS` (4) circles rotate the active vault into the Cartridge session before submitting transactions.
- `R7-XR-P3`: Gate `canMintTestUsdc` and `StarknetCircleService.mintTestUsdc` on both `network` and RPC `chainId` (`!== SN_MAIN`, `=== SN_SEPOLIA` on Sepolia), rejecting `FIXTURE_MOCK_USDC_ADDRESS`, zero addresses, and any token not matching the configured testnet MockUSDC.

## Needs a Real Phone Test (Owner Checklist)

1. **Passkey sign-in with existing vaults on Sepolia:** Open the deployed Sepolia app on a real phone (iOS Safari and Android Chrome), sign in with Cartridge passkey via `WalletBar` and `HomeDashboard`, and confirm the Cartridge approval sheet lists all known vaults (up to 4) plus `factory.create_circle`, `token.approve`, and `MockUSDC.mint`.
2. **Create circle + session refresh on mobile:** Create a new circle on Sepolia with "Organizer joins" checked. Verify whether `Controller.updateSession` succeeds automatically after `create_circle` confirms or if iOS Safari WebAuthn requires tapping the "Approve session & join circle" retry button; confirm `request_join` and `approve_member` execute gaslessly without STRK.
3. **Join circle when already signed in + counterfactual re-claim:** Open an invite link (`#t=...`) on a second phone/account, join a Forming circle, and verify (a) `ensureSessionCovers` prompts cleanly when already signed in, (b) `request_join` executes gaslessly, and (c) the member's display name upgrades to the **verified** badge in the organizer's list after `request_join`.
4. **Get test USDC button on Sepolia:** Click "Get test USDC" in `WalletBar`, verify 1,000 mUSDC is minted gaslessly to the passkey account, and then pay a round contribution using those test tokens.
5. **5+ circle rotation:** Join or create a 5th circle on the same device and confirm that acting on the oldest (1st) circle triggers `ensureSessionCovers` to rotate it back into the 4-vault session window.

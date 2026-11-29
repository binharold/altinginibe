# F2-A: app wired to the Phase 1 contracts

Branch `ai-panel/16786e4e-1-1`, from `main` at `b85b80e`. Scope: `app/**`, the root `.gitignore`, `docs/DECISIONS.md` (appended lines) and this note. Contracts, scripts, the interface spec, STATUS, MORNING and DEPLOY were not edited.

## Step 0: Phase 1 on main

- `contracts/src/circle_vault.cairo` contains no `NOT_IMPLEMENTED` (`grep -c` printed `0`).
- `scripts/verify.sh contracts` printed `PASS` for `scarb fmt --check`, `scarb build` and `snforge test` (`Tests: 74 passed, 0 failed, 0 ignored, 0 filtered out`), then `RESULT: OK`.

## What changed

### Chain service (`app/src/lib/chain/`)

- `StarknetCircleService implements CircleService`, built on starknet.js `10.8.0` (`npm view starknet version` on 2026-11-29). Reads use `RpcProvider` with JSON-RPC batching. Writes go through the connected account's `execute(calls)`. Amounts are bigint base units.
- `create_circle` takes the vault from exactly one factory `CircleCreated(organizer, vault)` event in the receipt. The new vault must pass the pin check before metadata is registered. The organizer can then join through `request_join` plus `approve_member(self)`. This is on by default and can be switched off.
- Invite pin check (`vaultPin.ts`): `getClassHashAt(vault) == NEXT_PUBLIC_VAULT_CLASS_HASH`, `factory.is_circle(vault)`, `vault.factory()` equals the configured factory and `vault.token()` equals the configured token. Each failure has its own reason.
- Contributions reuse `callBuilder`, so the approve always equals one contribution exactly. `release_payout(r)` is added only when all of these hold:
  - r is the head round (`current_round`);
  - this payment is the last one required;
  - the predicted net payout after C-01 netting is above zero (the recipient's debts are read with `owes(j, recipient)`).
  If that bundle fails, the app retries once with only approve and contribute (see the findings). The arrears, settle, release, leave, cancel, approve, reject, remove, order, confirm and start paths are all implemented.
- `errors.ts` maps every contract error felt to an i18n key under `txErrors`, from either its text or its hex short-string form. It also maps user rejection, insufficient balance, network failure and wrong account.
- `getCircleService()` (`lib/services.ts`) picks the service by wallet mode. Mock stays the default. A chain mode with missing config throws, so the UI shows a configuration error and never falls back to mock silently.
- `CircleService` gained `getChainTime()`. `getDefaultCircle()` can now return `null`: the chain service remembers circles only on the device (`InviteKeyring` in localStorage) because there is no listing.

### Wallets (`app/src/lib/wallets/`)

- **Devnet local test wallet** (`devnetWallet.ts`). It is enabled only when `NEXT_PUBLIC_STARKNET_NETWORK=devnet` and the RPC answers `devnet_getConfig`. It fetches accounts with `devnet_getPredeployedAccounts` at runtime and keeps the keys in memory. The header has a persona switcher labelled "Local test wallet (devnet)". The prefunded account pays fees, so the user sees no gas step. This is the only file allowed to build an `Account` from a key. Test 8 in `securityBoundaries.test.ts` allowlists exactly this file and asserts its guards.
- **Starkzap** (`starkzapWallet.ts`): `starkzap@4.0.1` with `@cartridge/controller@0.13.16`, loaded with a dynamic import only in the browser. The build passes.
  - Sign-in is Cartridge Controller passkey through `sdk.connectCartridge({ policies, feeMode: { type: "paymaster" } })`.
  - Session policies: `factory.create_circle`, token `approve`, and the 13 vault writes for vaults this device already knows. A new vault is added by reconnecting, with the user approving again. No wildcard policy is used.
  - The SDK's AVNU paymaster `nodeUrl` points only at our `/api/paymaster` proxy.
  - Fallback: on devnet, starkzap mode uses the local test wallet. On Sepolia without Cartridge, the app is read-only with a message.
- **`NEXT_PUBLIC_STARKZAP_APP_ID` removed.** The validation and `app/.env.example` were updated. Neither starkzap 4.0.1 `SDKConfig` nor the Starkzap Cartridge docs have an app ID or API key.
- **Email**: disabled "Email sign-in (coming soon)" button (i18n). Privy is forbidden. For Cartridge social login, the Starkzap docs do not state who holds the key, so no email or social signer was confirmed that neither we nor our backend could use to sign. Mock mode keeps the "Simulated" labels.

### Paymaster

- In non-mock modes, `getDefaultPolicyDeps()` reads the chain through `createChainPolicyDeps`:
  - a vault qualifies only if it passes the full pin check, including the class hash;
  - the approve amount must equal `vault.config().contribution`;
  - a chain mode without config sponsors nothing.
- The policy now accepts the final payer's `[approve, contribute(r), release_payout(r)]` for the same vault and round. It also accepts hex selectors (SNIP-29 requests) by mapping known selectors back to entrypoint names. One existing test case changed: the matching-round 3-call bundle used to be rejected and is now allowed. The mismatched-round and 4-call variants are still rejected.

### Off-chain metadata (`app/src/lib/metadata/`, `app/src/app/api/circles/**`)

- Routes:
  - `POST /api/circles`: organizer registers or updates.
  - `POST /api/circles/[vault]/view`: read, with the invite code in the body.
  - `POST /api/circles/[vault]/claims`: member join claim.
  - `GET` on any of them returns 405. There is no list or search.
- Stored data: name, home timezone, deadline time, the SHA-256 of the invite code, and display names. A wrong code and an unknown vault return the same 404.
- Signatures: SNIP-12 revision 1 `CircleAction {action, vault, payload, issued_at}`. The payload is a starknet_keccak of the canonical field list. The server verifies each signature with the account's own `is_valid_signature` and accepts it for 10 minutes. Organizer writes must also come from `vault.organizer()`.
- Undeployed accounts: their claims are stored as "unverified" and can never replace a verified name. There is a cap of 64 claims per circle.
- Stores: a JSON file (`app/.data/circles.json`, mode 600, gitignored) or memory. `OFFCHAIN_SEED_FILE` seeds the scripts worker's demo manifest only on devnet. Unknown fields are ignored and seeded names are tagged "demo", never "verified".
- Organizer UI: pending requests with a matching claim show by name. Other requests collapse under "N request(s) from unknown addresses", where they can still be rejected.

### UI

- **Home**: reads the chain for phase, current round, who paid (`has_paid` plus the late flag from `Contributed`), and the pot. The pot is the gross amount (`required_payers × c`, so C-12 exits are reflected) and becomes `payout_owed` after settlement (C-01). The payout month and date show in the circle's home timezone. The home screen also has a "Close round" button once grace is over, arrears through `pay_arrears`, and an empty state.
- **F1-03**: pending requests are read (`is_pending`) only when `phase() == Forming`. The unit test asserts that `is_pending` is never called in Active.
- **Order proposal** uses the latest block time. The first deadline is the first home-timezone deadline time that is at least 2 days away.
- **Transaction states**: toasts show pending, confirmed and failed, with the mapped error. Inline errors appear on the home, forming, create and join screens.
- `NOT_IMPLEMENTED` was removed from `names.ts` and from the drift test. The drift test now also compares `CONTRACT_ERRORS` with `contracts/src/errors.cairo`.
- **Country gate**: behaviour is unchanged. A new test discovers every `page.tsx` and `route.ts`, including `/api/circles/**` and `/api/paymaster`. It checks that the proxy matcher covers each one and that IN, GH and ZA are blocked (451 for the API, redirect for pages).

## Env vars

| Name | Side | Notes |
|---|---|---|
| `NEXT_PUBLIC_WALLET_MODE` | public | `mock` (default), `devnet` (needs network devnet) or `starkzap` |
| `NEXT_PUBLIC_STARKNET_NETWORK` | public | `devnet` or `sepolia`; mainnet throws |
| `NEXT_PUBLIC_STARKNET_RPC_URL` | public | devnet default `http://127.0.0.1:5050/rpc` |
| `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS`, `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` | public | mainnet USDC rejected |
| `NEXT_PUBLIC_VAULT_CLASS_HASH` | public | new: pinned vault class |
| `OFFCHAIN_SEED_FILE` | server | devnet only, optional demo manifest path |
| `METADATA_STORE`, `METADATA_FILE` | server | `memory` or the JSON file (default `app/.data/circles.json`) |
| `PAYMASTER_API_KEY`, `PAYMASTER_URL` | server | unchanged, never `NEXT_PUBLIC_` |
| `APP_BASE_URL` | test only | lets `test:devnet` also hit a running app over HTTP |

## Decisions

The ten `F2-A` lines appended to [DECISIONS.md](../../DECISIONS.md) on 2026-11-29.

## Commands and real results (2026-11-29)

Own devnet on port 5071:

```sh
starknet-devnet --host 127.0.0.1 --port 5071 --chain-id TESTNET --seed 42 --accounts 10 >/dev/null 2>&1 &
DEVNET_PORT=5071 scripts/deploy-testnet.sh
```

The deploy printed `Verified factory.token()=0x0679…01c1af and factory.is_circle(0x2055…24cf6)=true`. Vault class hash: `0x0353f7297aeb9ed6995e346f0d5404a8b214d67ee78bf751ce5be4216ef0828d` (Phase 2; superseded in Phase 3 by `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f`). The existing `~/.altinginibe-secrets/devnet-accounts.json` already held the seed-42 account 0, so it was read and not rewritten. No secret file was created or changed.

| Command | Result copied from output |
|---|---|
| `scripts/verify.sh` | `PASS` for contracts fmt, build and snforge (`Tests: 74 passed, 0 failed, 0 ignored, 0 filtered out`) and for app lint, typecheck, `npm test` and build; `RESULT: OK` |
| `cd app && npm test` | `Test Files 13 passed (13)`, `Tests 110 passed (110)` (the 64 earlier tests plus 46 new) |
| `cd app && npm run test:devnet` with the devnet `NEXT_PUBLIC_*` vars (port 5071) | `Test Files 1 passed \| 1 skipped (2)`, `Tests 3 passed \| 1 skipped (4)`, exit 0 (the skipped test is the HTTP one, which needs `APP_BASE_URL`) |
| same plus `APP_BASE_URL=http://127.0.0.1:3071` against `next start` | `Test Files 2 passed (2)`, `Tests 4 passed (4)` |
| `npm run test:devnet` without the vars | `SKIP test:devnet: missing NEXT_PUBLIC_STARKNET_NETWORK=devnet, NEXT_PUBLIC_STARKNET_RPC_URL, …`, exit 0 |

The devnet test creates its own circles with personas 1–6 and does not use demo data. Steps:

1. mint MockUSDC;
2. create a 3-member weekly circle (vault from `CircleCreated`);
3. refuse a non-vault invite;
4. wrong code, then right code;
5. `request_join` ×2 with verified claims;
6. approve, `set_payout_order`, confirm ×3, start;
7. round 1: the second payer's bundle is `approve, contribute, release_payout`, and the recipient's balance delta equals 2 × contribution;
8. `devnet_increaseTime`: a late round-2 payment (`late == true`), a double payment that maps to `ALREADY_PAID`, an early settle that is refused, then settle after close (`payout_owed == c`) and release;
9. `pay_arrears` straight to the recipient;
10. round 3 releases 2 × contribution and the phase is `Completed`;
11. a second circle covers `leave` of a pending request, `ORGANIZER_ONLY` on cancel by a non-organizer, then `Cancelled`.

The run was repeated on the same node and passed again.

Smoke run: `npm run build` with the devnet env, then `GEO_MISSING_POLICY=allow METADATA_FILE=<tmp> next start -p 3071`. Without `GEO_MISSING_POLICY=allow`, production fails closed and `/` returned 307 to `/blocked`, as designed.

| Request | HTTP |
|---|---|
| `GET /` | 200 |
| `GET /create` | 200 |
| `GET /invite` | 200 |
| `GET /join/<vault>?code=…` | 200 |
| `GET /blocked` | 200 |
| `GET /api/circles` | 405 |
| `POST /api/circles/<vault>/view` (wrong code) | 404 |
| `GET /api/paymaster` | `{"sponsored":false}` |

The server log had 0 lines containing "error". The file store held only the code hash and two `verified: true` names.

Secret scan of `git diff main` (staged):

- The only flagged file names are `app/.env.example` (an empty template) and `app/src/lib/chain/keyring.ts` (the invite keyring, which holds no keys).
- The only long hex is the public mainnet USDC address used in a rejection test.
- Test keys are toy values (`0x1234`, `0x5eed`) used only in fake-chain tests.
- No `.env`, account or key files.

## Findings (not changed; for the spec owner)

1. **Spec tension on bundled release.** CONTRACT_INTERFACE predicate 6 says to "keep release in an independent transaction so a reverting recipient cannot undo contribution". AGENTS.md, PLAN 3.4 and this task ask for the final payer's bundle to release the pot. The app bundles, but only when the release cannot revert for netting reasons, and retries without the release if the bundle fails. The spec should say which rule wins.
2. **Outdated docs I may not edit.** `docs/MORNING.md:67` still lists `NEXT_PUBLIC_STARKZAP_APP_ID` as required. `docs/DECISIONS.md:78` names it too; a new line supersedes it.
3. **Starkzap docs gaps.** The four Starkzap pages do not document `wallet.address`, `signMessage` or Cartridge on devnet or custom chains. The first two were confirmed from the `starkzap@4.0.1` type definitions (`WalletInterface`). Devnet therefore uses the local wallet.
4. **Peer range.** `starkzap@4.0.1` declares `@cartridge/controller ^0.13.13`, but the latest controller is `0.14.2`. Pinned `0.13.16` to stay inside the declared range.
5. **No on-chain invite binding (C-05/C-09, still open).** Anyone can `request_join`. The app only names requests that match a signed claim made with the invite code.
6. **Invite codes live on one device.** An organizer on a second device cannot share the invite or see names until the code is re-entered. A later fix could be organizer-signed code rotation, which the register route already allows as an update.

## Open and morning items

1. **Cartridge passkey on Sepolia** has not been tried in a real browser: it needs a person, a passkey and a funded Sepolia deployment, which the other worker is checking. Steps:
   1. Deploy to Sepolia once it is funded.
   2. Set `NEXT_PUBLIC_WALLET_MODE=starkzap`, `NEXT_PUBLIC_STARKNET_NETWORK=sepolia`, `NEXT_PUBLIC_STARKNET_RPC_URL=https://api.cartridge.gg/x/starknet/sepolia`, plus the factory, token and vault class from the Sepolia manifest.
   3. Run `npm run build && npm start`.
   4. Press "Sign in with passkey" and create a circle.

   Docs: https://docs.starknet.io/build/starkzap/integrations/cartridge-controller and https://docs.cartridge.gg/controller/overview
2. **AVNU sponsored mode (optional).** This needs an AVNU Portal key, which only the owner can create: https://portal.avnu.fi. Put it only in server env as `PAYMASTER_API_KEY`, with `PAYMASTER_URL=https://sepolia.paymaster.avnu.fi`. The Cartridge path does not need it.
3. **Email sign-in.** Ask Cartridge, or check https://docs.cartridge.gg/controller/signer-management, who holds the key behind social login and whether Cartridge can sign. Only then enable email. The legal angle is in `docs/LEGAL_QUESTIONS.md`.
4. **Persistent metadata store for Vercel.** The JSON file does not survive serverless deploys. Pick a free persistent store before the Vercel deploy. No paid services.
5. **Browser end-to-end tests (Playwright)** are Phase 3. Today's UI checks are the curl smoke run plus service-level devnet tests.
6. **Event scans start at block 0** unless metadata has `fromBlock`. Fine on devnet; record the creation block before running on Sepolia at scale.

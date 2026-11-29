# R7 client leftovers: X-7, D-8, X-3 (round 3, worker 3-2)

Base: `main` 901ef0c plus the round 2 branches `ai-panel/e95d89ce-2-1` … `-2-5`.

**Merge note.** The requested octopus merge stopped on `app/messages/en.json`. Git aborted it
and left a clean tree. The five round 2 branches each contain a different merge commit of
round 1. All five commits have the identical tree `7a2c8d3c`, but octopus uses 901ef0c as
the base for every branch, so the shared round 1 changes to `en.json` looked like a conflict.
Merging the branches one at a time (`git merge` with the ort strategy, which finds the
real common base) had no conflicts. Every file each branch changed after its round 1 merge
is byte-identical to that branch's tip in the result. Nothing was resolved by hand.

No `contracts/` changes. No new UI strings.

## X-7: verified display-name re-claim

| Change | Evidence |
| --- | --- |
| After `request_join`, the verified re-claim is now retried instead of tried once with `.catch(() => undefined)`. | `app/src/lib/chain/starknetCircleService.ts:979` |
| `reclaimVerifiedName(vault, name, delays)` makes up to 3 attempts and waits about 1 s, 3 s and 9 s before each (`VERIFIED_RECLAIM_DELAYS_MS`). The first wait also gives the node time to see the account that `request_join` just deployed. Waits use the injectable `sleep` dependency. | `:175`, `:990` |
| Retries happen only on network errors (fetch `TypeError`), HTTP 429, 5xx, and a 200 answer with `verified: false` (the server's RPC still saw an undeployed account). It stops at once on any other 4xx, a rejected signature or a missing invite code. It never throws and returns a `VerifiedReclaimOutcome`. | `:190` `isRetryableClaimError` |
| A failure logs one `console.warn` (injectable `warn`). The line holds only a short vault address, the attempt count, a reason and the HTTP status. It contains no invite code, no code hash, no name and no server error text. | `logReclaimFailure` |
| On circle load (`getCircle`, which also covers `getDefaultCircle`, and `getCircleByInvite`) a background check runs. If the connected account is in the member list, its claim is missing or `verified: false`, metadata is available, the device has the invite code, and `getClassHashAt` succeeds (the account is deployed), it re-claims **once** with no backoff. Not deployed, or an RPC error: skipped. | `:671`, `:694`, `:1040` |
| At most once per circle and account per page load (a `Set` on the service singleton). It is marked before the network call, so a failure does not loop. Page load never waits on it. | `reclaimOnLoad` |
| Which name to use: the name was not stored anywhere on the device before. `claimName` now saves the cleaned name to `DisplayNameStore` (`localStorage` key `savings-circle-display-names-v1:<network>:<factory>`, at most 100 entries; memory on the server). It saves the **name only**: the invite code stays in the `InviteKeyring`. If no name is stored, the server's own unverified claim name is used. If there is none, nothing happens. | `:927`, `:137` |

Note: on a passkey (Cartridge) account, the load-time re-claim asks for a typed-data
signature. That can show the keychain prompt once, and only when the name is missing or
unverified. This is rare (failed join re-claim, or an expired claim) and happens at most
once per page load.

## D-8: real helpers out of `mock.ts`

| Change | Evidence |
| --- | --- |
| New module `app/src/lib/circleRules.ts`. It now holds `MAX_CIRCLE_NAME_LENGTH`, `generateInviteCode`, `extractInviteCodeFromHash`, `validateCircleName`, `sameAddr` and the pure domain helpers (`getMemberSlot` … `canStartCircle`). The code was moved unchanged. | `circleRules.ts` |
| `mock.ts` imports these helpers and re-exports them, so existing imports keep working (it is the same function object; tested). | `mock.ts:19`, `:49-67` |
| `starknetCircleService.ts` imports from `../circleRules`. | `:28` |
| `paymasterHandler.ts` has no top-level mock import. The mock-mode policy deps load `./mock` with a lazy `import()` only when a mock-mode check runs. The module cache gives the same singleton, so behaviour is unchanged (tested). This is not done through `services.ts`, because that would pull client wallet code into the server route. | `paymasterHandler.ts:33` |
| `generateInviteCode` uses `crypto.getRandomValues` (16 bytes). It throws when crypto is missing and never uses `Math.random`. | `circleRules.ts:16`, tests |

## X-3: paymaster per-instance limiter

The per-instance limiter is now keyed by `clientBucketId(getPaymasterClientKey(...))`, the
same id as the shared limiter: IPv6 per /64, and `::ffff:a.b.c.d` counted as the IPv4
address. Evidence: `paymasterHandler.ts:278`. With the old key, the mutation check makes
3 tests fail.

## Tests

New file `app/src/lib/__tests__/r7ClientFixes.test.ts` (35 tests):

- **X-7 retry:**
  - 1/3/9 s delays
  - succeeds on the 2nd try after 503, a network `TypeError`, 429, and `verified:false`
  - gives up after 3 tries with one warning
  - no retry on 400/401/403/409/413
  - no retry on a rejected signature or a missing invite code
  - `requestJoin` still returns when every re-claim fails
  - the invite code and its hash never appear in our log or in `console.warn`, even when the server error text contains the code
- **X-7 on load:**
  - re-claims when the claim is missing (stored name) or unverified (server name)
  - no re-claim when the claim is verified, the account is not deployed, or the RPC fails
  - skips a non-member, no signer, no metadata, no invite code, or no name
  - at most once per page load, even after a failure
  - the name store never receives the invite code
  - end to end with `FakeChain` and the in-process server: an unverified claim becomes `verified/signature` after `getCircle`, and a second load does not sign again
- **D-8:**
  - a source scan of `app/src` (excluding `__tests__`, `mock.ts`, `services.ts`) that fails on a static import, re-export or `require` of `./mock`, `../mock`, `../../mock` or `@/lib/mock`
  - dynamic `import()` of mock is allowed only in `paymasterHandler.ts`
  - the pending list (below) must still import mock, so the list can only shrink
  - a test that the regex catches every form
  - re-export identity
  - lazy mock-mode deps still work
  - crypto randomness: `getRandomValues` spy, no `Math.random`, throws without crypto, source has no `Math.random`
- **X-3:**
  - /64 bucket keys
  - `::ffff:` mapped to IPv4
  - a shared 429 inside one /64, with a separate budget for another /64

No existing test file was changed. The helpers are still re-exported from `mock.ts`, so no
import paths needed updating.

## Changes needed outside my files

These files still import from `mock.ts`. They are listed in `PENDING_IMPORTERS` in the
scan test, which fails once a file no longer imports mock, so remove it from the list then:

1. `app/src/lib/metadata/handlers.ts:5`: `validateCircleName` → import from `../circleRules`.
2. `app/src/app/join/[id]/page.tsx:11`: `extractInviteCodeFromHash` → `@/lib/circleRules`.
3. `app/src/app/create/page.tsx:13`: `MAX_CIRCLE_NAME_LENGTH` → `@/lib/circleRules`.
4. `app/src/components/FormingConfirmationPanel.tsx:7`: `canStartCircle` → `@/lib/circleRules`.
5. `app/src/components/HomeDashboard.tsx:28`: the domain helpers → `@/lib/circleRules`. It may still need `DEFAULT_*` from mock; if so, go through `services.ts` or a constant.
6. `app/src/components/InviteView.tsx:7`: `DEFAULT_CIRCLE_ID` is a mock-only constant. Move it out of mock, or get it through `services.ts`.

## Proposed DECISIONS lines

- `R7-X7: after request_join the verified name re-claim retries up to 3 times (wait ~1 s/3 s/9 s) on network errors, 429, 5xx and a still-unverified answer; other 4xx stop at once; failure is logged without the invite code and never fails the join.`
- `R7-X7: on circle load, a member whose name claim is missing or unverified and whose account is deployed re-claims once per circle per page load (background, no loop), using the name stored on the device (names only, never the invite code; localStorage, max 100).`
- `R7-D8: real circle helpers live in app/src/lib/circleRules.ts; mock.ts re-exports them; a source-scan test forbids production imports of mock.ts (only services.ts, and a lazy import in paymasterHandler's mock-mode path).`
- `R7-X3: the paymaster per-instance limiter uses clientBucketId (IPv6 per /64, ::ffff:IPv4 as IPv4), the same key as the shared limiter.`

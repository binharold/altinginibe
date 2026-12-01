# Sepolia: passkey wallet RPC and real-browser read check (2026-11-29)

Branch `ai-panel/934f4013-2-2` (on top of `sepolia-deploy-e2e` / `532e363`). No Sepolia write
transaction was sent in this task; only read-only RPC calls and page loads.

## 1. Which RPC does the passkey wallet (Cartridge Controller via Starkzap) use on Sepolia?

Installed versions: `starkzap` 4.0.1, `@cartridge/controller` 0.13.16.

Measured on 2026-11-29 (`starknet_chainId`, read-only):

| Endpoint | Result |
| --- | --- |
| `https://api.cartridge.gg/x/starknet/sepolia` | HTTP 410 `starknet sepolia is discontinued and no longer served` |
| `https://api.cartridge.gg/x/starknet/sepolia/rpc/v0_9` | HTTP 410, same text |
| `https://api.cartridge.gg/x/starknet/sepolia/rpc/v0_10` | HTTP 410, same text |
| `https://api.zan.top/public/starknet-sepolia/rpc/v0_10` | HTTP 200, `0x534e5f5345504f4c4941` (SN_SEPOLIA); CORS preflight from `http://localhost:3000` allowed |

What the installed code does:

- **Starkzap** preset `sepolia.rpcUrl` = `https://api.cartridge.gg/x/starknet/sepolia` (dead), but an
  explicit `rpcUrl` overrides the preset (`dist/src/sdk.js` `resolveConfig`; also documented at
  <https://docs.starknet.io/build/starkzap/configuration>). `connectCartridge()` passes
  `rpcUrl: this.config.rpcUrl` to `CartridgeWallet.create()`, which sets
  `controllerOptions.chains = [{ rpcUrl }]` and builds its own `RpcProvider` from the same URL
  (`dist/src/wallet/cartridge.js`).
- **Cartridge Controller** always starts with its built-in chains
  (`api.cartridge.gg/x/starknet/sepolia/rpc/v0_9` and mainnet), then appends `options.chains`.
  `initializeChains()` keys them by chain ID in a `Map`, so a custom Sepolia URL replaces the
  dead default. For a non-Cartridge host it learns the chain ID with a synchronous
  `starknet_chainId` XHR from the browser (works with ZAN: CORS allowed). Cartridge's docs say
  custom chains "take precedence over the default Cartridge chains if they specify the same
  network" (<https://docs.cartridge.gg/controller/configuration>).
- **The app** already passed `NEXT_PUBLIC_STARKNET_RPC_URL` as Starkzap's `rpcUrl`. This task adds
  `controllerRpcUrl()` in `app/src/lib/wallets/starkzapWallet.ts`: it returns the configured URL and
  refuses (before loading the SDK) Cartridge's discontinued Sepolia RPC, non-https Sepolia URLs and
  invalid URLs, with a clear message.

So: the default *is* a dead endpoint, and it *is* configurable; the app configures it.

Tests (`app/src/lib/wallets/__tests__/starkzapRpc.test.ts`, 4 tests, pass):
the ZAN URL reaches `new StarkZap({ rpcUrl })` and no `api.cartridge.gg` URL does; the three dead
Cartridge Sepolia URL forms are refused before the SDK loads; a drift guard reads the installed
Starkzap sources and fails if a future upgrade stops forwarding `rpcUrl` as `chains: [{ rpcUrl }]`.

Real-browser probe (one-off, not committed; headless Chromium, app built with the Sepolia config
below, `Sign in with passkey` clicked, nothing typed in the Cartridge modal, nothing signed):

- The Cartridge keychain iframe was loaded as
  `https://x.cartridge.gg/?v=0.13.16&rpc_url=https://api.zan.top/public/starknet-sepolia/rpc/v0_10&chains=[{"rpcUrl":"https://api.zan.top/public/starknet-sepolia/rpc/v0_10"}]&policies=…`
  (URL-decoded).
- Requests seen: `POST api.zan.top/...` (chain ID), `x.cartridge.gg` assets, `api.cartridge.gg/query`
  (Cartridge's account API, not an RPC). **No request to `api.cartridge.gg/x/starknet/sepolia`.**
- The "Connect Controller" modal (username field + LOG IN) opened. The keychain console logged
  `rpc error: code = Unauthenticated desc = access denied` twice; with no logged-in user this is
  probably the "not signed in" check, but that was not proven.

Not verified (needs a human with a real passkey): that Cartridge's backend still lets you create or
use a Controller account on Sepolia, that the session policies are accepted, and that Cartridge
sponsors (pays gas for) Sepolia calls. The Starkzap and Cartridge docs neither confirm nor rule out
Sepolia sponsorship. If Cartridge has dropped Sepolia server-side, the owner would see an error
inside the Cartridge modal or after it; the app then stays read-only (it never signs for anyone).

## 2. Real-browser read check (Playwright Chromium, 390x844)

Run (opt-in, read-only; builds the app with the values below and starts it on 127.0.0.1:3217):

```bash
cd app && npx playwright test -c playwright.sepolia.config.ts
```

Files: `app/playwright.sepolia.config.ts`, `app/e2e/sepolia-read.sepolia.ts`. The default
`app/playwright.config.ts` lists only `circle.spec.ts` (checked with `--list`: 1 test), and vitest
only includes `src/**/*.test.ts`, so neither picks the Sepolia spec up. Failure artifacts go to the OS
temp dir, not the repo. Metadata store is in-memory, so no off-chain names: circles show as
`Circle 0x…` and the home zone as UTC.

Result of the last run: **8 tests, 7 passed, 1 flaky** (E2E circle in Istanbul failed once with the
app's "Could not reach the Starknet network" message, then passed on retry). An earlier run without
retry had the same message once on the forming circle in Mexico City. Cause not proven; most likely
the free public ZAN RPC refusing a burst of reads. The config therefore allows 1 retry.

What the screen showed (identical facts in both zones):

| Circle | Members · amount · period | Who has paid | Payout dates (Istanbul / Mexico City) |
| --- | --- | --- | --- |
| Forming `0x5619…3096` | 1 member · 50 USDC/month, 1 of 4 capacity, Forming, 0 of 1 confirmed | – | order not set yet |
| Active `0x602e…8c8a` | 2 members · 25 USDC/week, round 1 of 2, recipient `0x37b8…ac30` | 0 of 1 payers paid; `0x149a…aae9` Unpaid | #1 Dec 1 / Nov 30, #2 Dec 8 / Dec 7 |
| E2E `0x57d2…ef55` | 2 members · 10 USDC/week, round 2 of 2, recipient `0x149a…aae9` | 0 of 1 payers paid; `0x37b8…ac30` Unpaid | #1 Nov 30 / Nov 29, #2 Dec 7 / Dec 6 |

Time zones: the browser zone was confirmed via `Intl` in each run. "Due in your local time" for the
E2E circle: `Dec 7, 2026, 8:42 AM GMT+3` (Istanbul) and `Dec 6, 2026, 11:42 PM CST` (Mexico City),
both for `Circle time: Dec 7, 2026, 5:42 AM UTC` (deadline `1796622121`). The spec checks that the
local line is the same instant as the UTC line in the browser's zone, and that the E2E payout dates
match the recorded deadlines in that zone (round 1 = Nov 30 in Istanbul, Nov 29 in Mexico City).

Screenshots (all under 300 KB):

- `docs/assets/sepolia/home-forming-istanbul.png` (72 KB, viewport)
- `docs/assets/sepolia/home-active-istanbul.png` (82 KB, full page)
- `docs/assets/sepolia/home-e2e-mexico-city.png` (82 KB, full page)

UI observations from that run, **all fixed** on branch `ai-panel/934f4013-3-2` (2026-11-29):

- ~~Without a signed-in wallet the home screen still shows "Pay 25 USDC" and "Invite members".~~
  **Fixed.** Pay shows only for a connected, approved, non-exited member who is not the round's
  recipient and has not paid. A visitor sees "Sign in to pay" (passkey sign-in button in starkzap
  mode), a connected non-member a read-only notice. Invite members shows only to the connected
  organizer; Release payout and Close round need a connected wallet. Rules live in
  `app/src/lib/homeActions.ts` (`getHomeActions`) with unit tests in
  `app/src/lib/__tests__/homeActions.test.ts`.
- ~~The fixed bottom navigation covers part of the "You can only leave…" line.~~ **Fixed.** Main
  content now has bottom padding = nav height (`--bottom-nav-height`, 3.5rem) +
  `env(safe-area-inset-bottom)` + 1rem; the nav adds the safe-area inset itself. The old overlap was
  mostly a Playwright `fullPage` artifact (fixed elements stay at the first viewport's bottom), so
  the check now grows the viewport to the page height before capturing. The "You can only leave…"
  line is no longer shown to visitors at all.
- ~~The E2E circle's "Round 2 of 2 … Pay 10 USDC" is shown before round 2 opens.~~ **Fixed.** When
  the chain time is before the round's `opensAt`, no Pay button is shown (the contract would reject
  with TOO_EARLY); the screen says "Payments open {date}" in the viewer's local time plus the circle
  home-zone time.

Re-run after the fix (2026-11-29, read-only, no transaction): **8 tests, 6 passed, 2 flaky**. Both
flaky runs were the E2E circle (Istanbul and Mexico City) showing the app's "Could not reach the
Starknet network" message on the first try and passing on retry: the same free-RPC burst issue as
above. The spec now also checks: no Pay / Release / Close / Invite controls without a wallet on all
three circles, "Sign in to pay" on the active circle, and on the E2E circle (before round 2 opens)
`Payments open Nov 30, 2026, 8:42 AM GMT+3` (Istanbul) / `Nov 29, 2026, 11:42 PM CST`
(Mexico City) with `Circle time: Nov 30, 2026, 5:42 AM UTC`.

New screenshots (replace the earlier ones):

- `home-forming-istanbul.png`: forming circle, no wallet; no Pay, no Invite.
- `home-active-istanbul.png`: active circle round 1, no wallet; "Sign in to pay" instead of Pay,
  no Invite; bottom nav below the fee footer, nothing covered.
- `home-e2e-mexico-city.png`: E2E circle round 2, no wallet; "Payments open Nov 29, 2026, 11:42 PM
  CST · Circle time: Nov 30, 2026, 5:42 AM UTC" instead of Pay; no Invite; nav below the footer.

## 3. Owner's passkey test on Sepolia — exact env lines

Put these in `app/.env.local` (gitignored; contains no secret), then `cd app && npm run build && npm start`
and open `http://localhost:3000/?circle=0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a`:

```dotenv
NEXT_PUBLIC_WALLET_MODE=starkzap
NEXT_PUBLIC_STARKNET_NETWORK=sepolia
NEXT_PUBLIC_STARKNET_RPC_URL=https://api.zan.top/public/starknet-sepolia/rpc/v0_10
NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83
NEXT_PUBLIC_USDC_TOKEN_ADDRESS=0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0
NEXT_PUBLIC_VAULT_CLASS_HASH=0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f
NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511
GEO_MISSING_POLICY=allow
```

Then click **Sign in with passkey**, pick a Cartridge username and create the passkey on your own
device. The passkey and key stay on your device; the app and server never sign for you. Write down
what the Cartridge modal shows. Creating a new circle from the passkey account is a Sepolia write
(sponsored by Cartridge if it still sponsors Sepolia); do it only when you want to.

## iOS safe area (branch `ai-panel/934f4013-4-3`, 2026-11-29)

- The root `viewport` export now sets `viewportFit: "cover"` (unit test:
  `app/src/app/__tests__/viewport.test.ts`).
- `globals.css` defines `--safe-top/right/bottom/left` from `env(safe-area-inset-*, 0px)`. The sticky
  header (with the Simulated banner and wallet bar) gets `padding-top: var(--safe-top)`; header rows,
  banner and main content use `max(1rem, inset)` side padding; the bottom nav adds the bottom and side
  insets; main's bottom padding and the tx toast already include the bottom inset. With insets 0
  (desktop, Android) the layout is unchanged; the e2e check asserts 0px padding before emulating.
- Browser check (`app/e2e/safeArea.ts`, called at the end of `app/e2e/circle.spec.ts`, run by
  `scripts/verify.sh browser`): at 390×844 it emulates a 47 px top / 34 px bottom inset through
  Chromium's CDP `Emulation.setSafeAreaInsetsOverride` (real `env()` values, not a CSS stub), then
  checks the header brand is below the notch, nav links are above the home indicator, and after
  scrolling to the end both the last home-screen control and the last content block end above the
  nav. A negative run with the inset removed from main's bottom padding failed (758.5 > 753 px), so
  the check catches that regression.
- Screenshot: `docs/assets/safe-area-iphone-390x844.png` (emulated, organizer in round 2 on devnet).
- **Emulation only.** Not tested on a real iPhone or iOS Safari/home-screen PWA; landscape notch
  padding is untested.

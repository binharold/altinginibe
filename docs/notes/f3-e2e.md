# Browser verification on Starknet devnet

Run `scripts/setup.sh` once, then `scripts/verify.sh browser` from the repository root. The browser target starts a loopback devnet, deploys the factory and MockUSDC, and launches Next.js and headless Chromium on the Mac. Devnet and Next.js each request a free port from the OS. The test mints 1,000 MockUSDC to each of its three local accounts if funding is needed.

The full `scripts/verify.sh e2e` target additionally runs the contract smoke test, seeds demo circles and runs the existing Vitest integration suite before Playwright. Vitest and Playwright share the same deployment and manifests. The ordinary `scripts/verify.sh` command runs contract and app checks.

## What the test proves

1. Amina creates a weekly circle for three people at 2 USDC per period. Each share button carries the displayed private invite URL, including its fragment. The test inspects the WhatsApp, Telegram and SMS destinations locally.
2. Ben and Cora each open the invite in an independent browser context, select their own test account and submit their names. Amina approves both requests from the dashboard.
3. Amina proposes order and dates. The start button is disabled at this point. All three members confirm through the UI. Starknet RPC views verify each confirmation, the proposed order and the three increasing deadlines.
4. Amina starts the circle. The dashboard identifies her as the first recipient and displays a 4 USDC pot. After Ben pays, the dashboard shows Ben as paid and Cora as unpaid. Amina's token balance is still at its starting value.
5. Cora pays and her dashboard advances to round two. The test reads the settled round, both payment flags and the MockUSDC balances. Amina has gained exactly 4 USDC and the vault balance is zero. The final contribution and payout release events share a transaction hash.

The runner sets the public network configuration before starting Next.js. Metadata lives in a temporary file so separate HTTP routes see the same claims. The verify script removes the file, local account file and deployment manifests on exit. Playwright owns the Next.js process group. Its failure diagnostics retain screenshots and a trace with DOM and network snapshots disabled because the devnet wallet fetches local fixture keys over RPC.

If the Chromium binary is missing, run `cd app && npx playwright install --only-shell chromium`. If devnet is missing, run `scripts/setup.sh`. Either missing tool produces a SKIP with its install command.

## Suggested decision entries

- Run the opt-in browser path on a fresh loopback deployment with isolated browser contexts and server-side temporary metadata.
- Use Next.js dev mode for repeated local runs and supply devnet configuration through the process environment.
- Keep Playwright DOM/network snapshots disabled so local wallet fixture responses stay out of failure traces.

## Suggested AGENTS.md command

```bash
scripts/verify.sh browser  # Run the three-member Chromium payout flow on a fresh local devnet
```

## Measurements

Measured on the development Mac (arm64, Node 26.13.1, Playwright 1.65.1). Each invocation used a fresh deployment and a new Next.js server. The Playwright column includes starting the app. The total includes deploying contracts and cleanup.

| Consecutive browser run | Playwright output | Verify total | Result |
| --- | --- | --- | --- |
| 1 | `1 passed (21.7s)` | 25 s | `RESULT: OK` |
| 2 | `1 passed (22.8s)` | 26 s | `RESULT: OK` |
| 3 | `1 passed (21.8s)` | 25 s | `RESULT: OK` |

During server selection the first dev run took 25.1 s in Playwright. Building with the deployment environment and running Next.js in production took 22.5 s including the build. Repeated dev runs had a 21.8 s median and use the separate Next.js development cache.

## Verification output

`scripts/verify.sh`

```text
================ verify summary (19s) ================
PASS  contracts: scarb fmt --check
PASS  contracts: scarb build
PASS  contracts: snforge test
PASS  app: npm run lint
PASS  app: npm run typecheck
PASS  app: npm test
PASS  app: npm run build
RESULT: OK
```

`scripts/verify.sh e2e`

```text
================ verify summary (49s) ================
PASS  e2e: scripts/devnet-smoke.sh
PASS  e2e: deploy-testnet.sh
PASS  e2e: scripts/demo-seed.sh
PASS  e2e: app devnet integration
PASS  e2e: Playwright Chromium
RESULT: OK
```

The default run passed 74 contract tests and 136 app tests. The full devnet run reported `1 passed (19.4s)` for Chromium and `3 passed | 1 skipped (4)` for Vitest. The existing standalone HTTP Vitest smoke requires an already-running app at `APP_BASE_URL` and skips before Playwright starts Next.js. The browser flow exercises the HTTP metadata routes through the UI. Late and missed contributions are covered by the existing devnet integration suite.

`shellcheck scripts/*.sh` exited 0 with no diagnostics.

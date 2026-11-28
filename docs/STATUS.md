# STATUS

Last updated: 2026-11-29 (Phase 0 merged to `main`). Update this file when a workstream finishes.

## Phase 0 on `main` (2026-11-29)

Task type: split (each worker had a different task), so every finished branch goes to `main`. `ai-panel/eae63fec-5-1` already contains every other `ai-panel/*` branch (checked with `git merge-base --is-ancestor`; round-1 `eae63fec-1-*` refs point at the initial commit, their work came in through `f0-b/c/d/e-*`). The one exception, `ai-panel/f0-a-tooling` (`1bd4d1d`), is superseded on purpose: its files are in `main`, but the CI workflow lives at `scripts/ci/github-ci.yml` because the token has no `workflow` scope, and `docs/notes/tooling.md` was folded into `AGENTS.md` and `docs/DECISIONS.md`. `main` was fast-forwarded from `89254e3` to `ai-panel/eae63fec-5-1` (no conflicts, no rewritten history).

Checks run on `main` after the merge:

| Command | Result |
|---|---|
| `npm ci` (in `app/`) | exit 0 |
| `scripts/verify.sh all` | RESULT: OK (14 s). `scarb fmt --check`, `scarb build`, `snforge test` (12 passed, 0 failed) PASS; `npm run lint`, `npm run typecheck`, `npm test -- --run` (10 files, 64 tests passed), `npm run build` PASS |
| `scripts/verify.sh e2e` (local starknet-devnet 0.12.0) | RESULT: OK, 8/8 smoke steps PASS |
| Sepolia deployer STRK balance (read-only `balanceOf` call) | `0` → **not deployed to Sepolia** |
| Secret scan | only `app/.env.example` (empty values) is env-like; neither private key in `~/.altinginibe-secrets/` appears in any commit |

Phase 1 starts from this `main`. Still open: contract finding C-01 (high), Phase 1 MUSTs C-03, C-04, C-11, app findings A-08, A-09, the vault lifecycle (contribute, payout, exit), CI activation, Sepolia funding.

## Phase 0 final — branch `ai-panel/eae63fec-5-1` (now merged to `main`)

Merged in this order, each without a conflict: `ai-panel/eae63fec-4-1` (fast-forward; rounds 1-3 integration), `-4-2` (app fixes A-01..A-07, local only), `-4-3` (contract review r3), `-4-4` (deploy script + DEPLOY.md), `-4-5` (R4 fact checks). `git ls-files` tracks no secrets: the only env-like file is `app/.env.example` (empty values); no account JSON, keystore, `.pem`/`.key` or `contracts/target` file.

| Item | Status | Files |
|---|---|---|
| A. Agent rules, tooling, CI | Done. CI staged, not active (token lacks `workflow` scope). | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.gitignore`, `scripts/setup.sh`, `scripts/verify.sh`, `scripts/devnet-smoke.sh`, `scripts/deploy-testnet.sh`, `scripts/ci/github-ci.yml` |
| B. Plan and docs | Done | `docs/PLAN.md`, `docs/DECISIONS.md`, `docs/STATUS.md`, `docs/MORNING.md`, `docs/DEPLOY.md` |
| C. Toolchain + contracts skeleton + interface | Done for Phase 0: factory, vault constructor, views, events ABI, MockUSDC; lifecycle writes revert `NOT_IMPLEMENTED` until Phase 1. Independent review r3 done. | `contracts/`, `docs/CONTRACT_INTERFACE.md`, `docs/reviews/F0-contract-review-r3.md` |
| D. App PWA skeleton (mock data, create, invite, home) | Done, app findings A-01..A-07 fixed | `app/`, `docs/reviews/F0-app-review.md` |
| E. Ramps + legal questions | Done (UNVERIFIED items marked) | `docs/RAMPS.md`, `docs/LEGAL_QUESTIONS.md`, `docs/research/` |

### Test results (2026-11-29, this branch)

| Command | Result |
|---|---|
| `npm ci` (in `app/`, fresh worktree) | exit 0 |
| `scripts/verify.sh` (all) | RESULT: OK. `scarb fmt --check` PASS, `scarb build` PASS, `snforge test` PASS: 12 passed, 0 failed, 0 ignored, 0 filtered out. `npm run lint` PASS, `npm run typecheck` PASS, `npm test -- --run` PASS: 10 files, 64 tests passed. `npm run build` PASS. |
| `scripts/devnet-smoke.sh` | exit 0, 8/8 steps PASS |
| `DEVNET_PORT=49795 ./scripts/deploy-testnet.sh` (local devnet, seed 42, chain id TESTNET) | exit 0; declared MockUSDC, CircleVault, CircleFactory; deployed token and factory; created a 3-member circle; verified `factory.token()` and `factory.is_circle(vault) == true` |
| `./scripts/deploy-testnet.sh --sepolia` (balance check only) | exit 0; "has 0 fri ... Unfunded. No transactions submitted." |
| `shellcheck scripts/*.sh` (0.11.0) | no findings |

Devnet deployment (throwaway node, gone after the run; manifest in gitignored `contracts/target/deployments/devnet.json`): factory `0x005dba2ee78a8d7f75e0471b6c9115e4a68407cf8e8754254994f877914dcdda`, MockUSDC `0x05881434c51fd03cccd4e3c8f9fa2e240ddd0133dd310e9f393032e692213ece`, circle vault `0x724d4853d643f108f6bf33e85e5648f4af87a282b7eee8d8544cc6107ab405e`.

**Sepolia:** deployer `circle-f0` `0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30`, balance 0, **not deployed**. The faucet needs a Cloudflare Turnstile CAPTCHA (see MORNING.md).

### App spot-checks (2026-11-29)

| Check | Result |
|---|---|
| A-02: mainnet `USDC.e` `0x053c9125…ecf368a8` (RAMPS.md) in `app/` | Only in `app/src/lib/contract/network.ts` as `FORBIDDEN_MAINNET_USDC_ADDRESS` (deny-list; configuring it throws). Mock token fallback is `0x…dead`. PASS |
| A-01: mock-wallet mode labelled | `AppShell.tsx` shows a "Simulated" badge and the banner "Simulated mode — no real on-chain transactions." when `isMockMode`; pay button and confirmation say "Simulated"; production refuses mock without `ALLOW_MOCK_IN_PRODUCTION=1`. PASS |
| `app/src/proxy.ts` vs R4_CHECKS section 3 | Exports `proxy()`, keeps `config.matcher`, no `runtime` config, `middleware.ts` removed; Next 16.4.6. PASS. (R4 also suggests `geolocation()` from `@vercel/functions`; the app reads `x-vercel-ip-country` only when `VERCEL=1`, which R4 section 2 confirms Vercel overwrites. Not a red line.) |
| Red-line words in `app/messages`, `app/src` | No yield, interest, bidding/auction, lottery, public listing/search or %-of-pot fee. Hits read in context: `feeHint` "never a percentage of the pot"; `useSearchParams`/`URLSearchParams` (URL parsing); `crypto.getRandomValues` (invite token, not payout order). PASS, no fix needed |

### Open contract findings (review r3, [F0-contract-review-r3.md](reviews/F0-contract-review-r3.md))

| ID | Severity | Summary | State |
|---|---|---|---|
| C-01 | high | A member who never paid can still collect a full pot | accepted for Phase 1 (rule in CONTRACT_INTERFACE.md "Accepted review findings") |
| C-02 | medium | DECISIONS.md contradicts the spec | **closed** (superseding lines added 2026-11-29) |
| C-03 | medium | Proposed order and deadlines not readable on-chain before start | Phase 1 MUST |
| C-04 | medium | USDC pause / blacklist behaviour incomplete | Phase 1 MUST |
| C-05 | low | Invite-only enforced only off-chain; `request_join` spam | open |
| C-06 | low | No roster index; `members()` counter after start | open |
| C-07 | low | Event gaps for rebuilding state | open |
| C-08 | low | Gas and steps at 30 members unmeasured | open |
| C-09 | low | Join/leave/reset griefing loops in Forming | open |
| C-10 | low | Start window can expire while members confirm | open |
| C-11 | medium | No placeholder tests for lifecycle scenarios | Phase 1 MUST |
| C-12 | info | Exits shrink later pots (UI must disclose) | open |
| C-13 | info | Factory events let anyone list circles | open |
| C-14 | info | Devnet smoke not in default verify; CI not active | open (`verify.sh e2e` exists; CI waits on owner) |

### App findings ([F0-app-review.md](reviews/F0-app-review.md))

| ID | State | Tests (`app/src/lib/__tests__/`) |
|---|---|---|
| A-01 mock wallet silently in production | closed | `paymaster.test.ts` |
| A-02 mainnet `USDC.e` as mock token | closed | `paymaster.test.ts` |
| A-03 paymaster proxy allowlist | closed | `paymaster.test.ts` |
| A-04 join flow vs request/approve | closed | `mockService.test.ts` |
| A-05 invite secret / privacy before approval | closed | `mockService.test.ts`, `securityBoundaries.test.ts` |
| A-06 country gate fail-open / spoofable | closed | `countryBlock.test.ts` |
| A-07 monthly payout label | closed | `dates.test.ts` |
| A-08 organizer row bound to index; A-09 security headers; lower | open, app backlog | — |

`contractInterfaceDrift.test.ts` also checks that app call names match CONTRACT_INTERFACE.md.

### R4_CHECKS summary ([research/R4_CHECKS.md](research/R4_CHECKS.md))

1. `0x053c9125…ecf368a8` is mainnet bridged `USDC.e`; production must use Circle native USDC, never `USDC.e`. Vercel overwrites `x-vercel-ip-country`, so the header is trustworthy only on Vercel.
2. Next.js 16 renames `middleware` to `proxy` (Node.js runtime only, no edge config); the app follows this.
3. Brand screen (informal, not legal advice): Turnwise is cleanest, Rondo and Kinloop medium, Orbita high and Sava very high conflict; no official trademark search was done. The Sepolia faucet needs a Turnstile CAPTCHA.

### Other open items

| Item | State |
|---|---|
| Email login vs non-custodial signer | open decision: passkey first; email pending counsel |
| Phase 1 lifecycle implementation + independent review | not started |
| CI on GitHub, Vercel, paymaster keys, Sepolia funding | owner actions in MORNING.md |

## History

### Round-4 integration (`ai-panel/eae63fec-4-1`), kept for history

Round 4 integration (F0-INT3) merged all round-3 branches in this order. No merge produced a conflict.

| Branch | Content | Merge | Notes |
|---|---|---|---|
| `ai-panel/eae63fec-3-1` | Round-2 integration + opt-in `verify.sh e2e` | fast-forward | base of this branch |
| `ai-panel/eae63fec-3-2` | Contract decisions D1–D12 applied to the spec, CONTRACT_INTERFACE.md, vault skeleton + tests, devnet smoke update, review response | merge commit, clean | independent contract review: **in progress** |
| `ai-panel/eae63fec-3-3` | App security / red-line review (`docs/reviews/F0-app-review.md`) | merge commit, clean | findings A-01..A-07 being fixed in round 4 |
| `ai-panel/eae63fec-3-5` | App aligned with the new decisions (tip `a27c5ad`, local branch only; not on origin) | merge commit, clean | app/ is owned by the round-4 app worker; not edited here |
| `ai-panel/eae63fec-3-4` | Research: AUTH_PAYMASTER, STARKNET_FACTS, notes, LEGAL_QUESTIONS update | merge commit, clean | based on round-2 docs, so no add/add conflict; RAMPS.md unchanged by 3-4 |

| Workstream | State |
|---|---|
| A. Tooling / CI | Done. CI staged at `scripts/ci/github-ci.yml` (token lacks `workflow` scope); not run on GitHub yet. |
| B. Docs | Done. DECISIONS.md has D1–D12, round-3 refinements and research decisions (signer, paymaster, USDC controls, network limits). |
| C. Contracts | Skeleton done: factory, vault constructor, views, events ABI and mock USDC run; all lifecycle writes revert by design until Phase 1. 12 snforge tests pass. |
| D. App | Mock PWA aligned with D1–D12 (Forming confirmation panel, explicit schedule, call builder). 36 Vitest tests (8 files), lint, typecheck and build pass. Mock wallet and data only. |
| E. Ramps / legal | Done. RAMPS.md (sourced, UNVERIFIED marked) + issuer-control note; LEGAL_QUESTIONS.md with round-3 questions (account custody, exit forfeiture, keeper, gas sponsorship). |
| Devnet smoke | `verify.sh e2e`: 8/8 steps pass on a throwaway starknet-devnet. |

Phase 0 exit criteria: `scripts/verify.sh` passes locally (met) and in CI on main (pending: CI not enabled, see MORNING.md).

Toolchain (user-local, `~/.local/bin`): Scarb/Cairo 2.22.0, snforge/sncast 0.65.0, universal-sierra-compiler 2.11.0, starknet-devnet 0.12.0, Node v26.13.1, shellcheck 0.11.0.

### Open findings

| Item | Source | State |
|---|---|---|
| Independent review of the 3-2 contract/spec changes | AGENTS.md security rule | **in progress** (different account than the author) |
| A-01 mock wallet can run silently in production | [F0-app-review.md](reviews/F0-app-review.md) | being fixed in round 4 (app only) |
| A-02 `MOCK_USDC_ADDRESS` = mainnet bridged `USDC.e` (`0x053c9125…ecf368a8`, confirmed in RAMPS.md) | F0-app-review.md | being fixed in round 4 (app only) |
| A-03 paymaster proxy needs a strict allowlist before forwarding | F0-app-review.md | being fixed in round 4 (app only); blocker for the forwarding phase |
| A-04 join flow vs request/approve | F0-app-review.md | being fixed in round 4 (app only) |
| A-05 invite secret / privacy before approval | F0-app-review.md | being fixed in round 4 (app only) |
| A-06 country gate fail-open / spoofable off Vercel | F0-app-review.md | being fixed in round 4 (app only) |
| A-07 monthly payout label (duplicate month names) | F0-app-review.md | being fixed in round 4 (app only) |
| A-08, A-09 and lower | F0-app-review.md | open, app backlog |
| Email login vs non-custodial signer | DECISIONS.md signer line | open: passkey first; email option pending counsel |
| Circle USDC blocklist/pause and `SafeDispatcher` hardening | research/STARKNET_FACTS.md | open, Phase 1 contract author + reviewer |

### Later phases

| Phase | Status |
|---|---|
| 1. Contracts + independent review | spec revised per D1–D12 (3-2); independent review of 3-2 in progress; lifecycle not implemented |
| 2. App + Starkzap | not started |
| 3. Devnet e2e | Phase 0 smoke test only (`verify.sh e2e`) |
| 4. Sepolia + PWA polish | not started |
| 5. Grant application | not started |

### Accounts and deployments

Sepolia deployer account `circle-f0`: `0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30`.
Created locally with sncast; **unfunded** (faucet needs GitHub sign-in), **no deployments**. Key file only under `~/.altinginibe-secrets/`.

| Network | Contract | Address |
|---|---|---|
| starknet-devnet | — | (local, changes per run) |
| Sepolia | CircleFactory | _pending (account unfunded)_ |
| Sepolia | Mock USDC | _pending (account unfunded)_ |
| Mainnet | — | never (forbidden) |

### Contract review round 2: findings (applied to the spec in round 3, branch 3-2)

Review: [docs/reviews/F0-contracts-review.md](reviews/F0-contracts-review.md) — blocker 1, high 3, medium 7, low 9, info 4. Manager decisions D1–D12 in [DECISIONS.md](DECISIONS.md) map them onto the interface. 3-2 applied them to CONTRACT_INTERFACE.md, the views/events ABI and the tests ([F0-review-response.md](reviews/F0-review-response.md)); lifecycle logic comes in Phase 1. "being applied in round 3" below now means: in the spec, awaiting independent review and Phase 1 code.

| Finding | Severity | Decision | State |
|---|---|---|---|
| F-01 pot push can deadlock the circle | blocker | D1 `payout_owed` + `release_payout` | being applied in round 3 |
| F-02 round overlap / single accumulator | high | D2 independent rounds | being applied in round 3 |
| F-03 members never confirm the order | high | D3 `confirm_order(order_version)` | being applied in round 3 |
| F-04 app-layer signing trust boundary | high | D11 | open until signer research (Phase 2) |
| F-05 unbounded member count / full-list event | medium | D5 `MAX_MEMBERS = 30`, D9 `order_hash` | being applied in round 3 |
| F-06 arbitrary token | medium | D6 token per factory | being applied in round 3 |
| F-07 vault provenance | medium | D6 `is_circle`, `factory()` | being applied in round 3 |
| F-08 30-day "monthly" drift | medium | D4 explicit deadlines | being applied in round 3 (app dates too) |
| F-09 payer count after exits | medium | D8 | being applied in round 3 |
| F-10 no remove/reject before start | medium | D5, D7 | being applied in round 3 |
| F-11 missing views, unindexed events | medium | D9 + views | being applied in round 3 |
| F-12 nobody owns settle duty | low | D12 keeper | Phase 3+ |
| F-13 boundary predicates | low | D2 | being applied in round 3 |
| F-14, F-18, F-19 types, overflow, token selectors | low | D10 | being applied in round 3 |
| F-15 anyone can `request_join` | low | D7 (signed invites later) | MVP: request + approve/reject |
| F-16, F-17 recipient pays self / balance deltas | low | D8 recipient exempt; D1 separates calls | being applied in round 3 |
| F-20 missing scaffold tests | low | test list in review | being applied in round 3 |
| F-21–F-23 salt, ownership, direct transfers | info | doc notes | being applied in round 3 |
| F-24 exit forfeiture | info | D8; question for counsel | LEGAL_QUESTIONS (owner sends) |

### Test results

| Date | Command (branch `ai-panel/eae63fec-4-1`) | Result |
|---|---|---|
| 2026-11-29 | `bash scripts/setup.sh` (fresh `npm ci`) | exit 0 (4 s) |
| 2026-11-29 | `bash scripts/verify.sh all` (run 1, 13 s) | RESULT: OK — snforge 12 passed; Vitest 8 files / 36 tests passed |
| 2026-11-29 | `bash scripts/verify.sh all` (run 2, 6 s) | RESULT: OK (identical) |
| 2026-11-29 | `bash scripts/verify.sh e2e` (2 s) | RESULT: OK, devnet smoke 8/8 PASS |
| 2026-11-29 | `shellcheck scripts/*.sh` (0.11.0) | no findings |
| 2026-11-29 | secret scan, tree + full history (all branches) | clean (see below) |

Earlier runs (round-3 integration `ai-panel/eae63fec-3-1`): setup exit 0; verify all OK twice (snforge 3, Vitest 26); e2e 8/8; shellcheck clean.

Verify summary 2026-11-29 (both runs identical apart from duration):

```
PASS  contracts: scarb fmt --check
PASS  contracts: scarb build
PASS  contracts: snforge test
PASS  app: npm run lint
PASS  app: npm run typecheck
PASS  app: npm test -- --run
PASS  app: npm run build
RESULT: OK
```

snforge: 12 passed, 0 failed. Vitest: 8 files, 36 tests passed.

### Secret scan (2026-11-29, branch `ai-panel/eae63fec-4-1`)

- `git ls-files` and every file name in `git log --all`: only `app/.env.example`; no `.env`, account, keystore, `.pem` or `.key` file was ever committed.
- `git log -p --all` for private-key PEM headers, `private_key = 0x…`, mnemonics and literal API keys: no key material (only code reading env vars and docs text).
- The private keys in `~/.altinginibe-secrets/sepolia-accounts.json` and `devnet-accounts.json` were compared, without printing, against the full history and the tree: 0 occurrences.
- `~/.altinginibe-secrets` is 700; both json files are 600.

### Secret scan (2026-11-29, branch `ai-panel/eae63fec-3-1`)

- `git ls-files`: no `.env*` (only `app/.env.example` with empty values), account, keystore, `.pem` or `.key` files; `app/.env.local` is ignored.
- `git log -p --all` for private_key / privateKey / PRIVATE KEY / mnemonic / secret_key: only the devnet smoke script's jq filter for a temporary devnet account and documentation text; no key material.
- Long hex values in the tree are public addresses (USDC/CCTP in RAMPS.md, deployer public address) or mock addresses in `app/src/lib/`.
- The Sepolia deployer private key was compared against the full history of all branches without printing it: 0 occurrences.
- `~/.altinginibe-secrets` is 700; `sepolia-accounts.json` is 600.

### Secret scan (2026-11-28, round 2 integration branch)

- `git log -p` searched for private_key / privateKey / seed / mnemonic / BEGIN PRIVATE: only documentation text, UI copy ("no seed phrase") and a mock-data function name; no key material.
- All long hex values in history are public contract addresses (Circle USDC/CCTP in RAMPS.md, deployer public address) or mock addresses in `app/src/lib/`.
- The deployer's private key value was checked against the full history without printing it: not present.
- No `.env*`, account, keystore, `.pem` or `.key` file was ever committed; `git ls-files` shows only `app/.env.example` (no values).
- `~/.altinginibe-secrets` is `drwx------` (700); `sepolia-accounts.json` is `-rw-------` (600).

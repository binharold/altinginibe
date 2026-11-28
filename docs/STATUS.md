# STATUS

Last updated: 2026-11-29. Update this file when a workstream finishes.

## Phase 0: Setup — done on integration branch `ai-panel/eae63fec-3-1` (not merged to `main`)

Round 3 integration merged, in order and without conflicts: `ai-panel/eae63fec-2-1` (round-2 integration), `-2-2` (contract review), `-2-3` (devnet smoke test), `-2-4` (RAMPS/LEGAL fact-check), `-2-5` (app QA). `.github/` stays out; CI remains staged at `scripts/ci/github-ci.yml`.

| Workstream | Scope | Result | Branch |
|---|---|---|---|
| A. Tooling / CI | AGENTS.md, CLAUDE.md, GEMINI.md, .gitignore, scripts/setup.sh, scripts/verify.sh, CI workflow | Done. Scripts pass `bash -n` and shellcheck 0.11.0. CI workflow staged at `scripts/ci/github-ci.yml` (token lacks `workflow` scope); has not run on GitHub yet. | `ai-panel/f0-a-tooling` (local only; copied into integration without `.github/`) |
| B. Docs | docs/PLAN.md, docs/DECISIONS.md, docs/STATUS.md, docs/MORNING.md | Done. Reconciled with CONTRACT_INTERFACE.md during integration; worker notes folded into DECISIONS.md and MORNING.md. | `ai-panel/f0-b-docs` |
| C. Contracts | Toolchain install; /contracts skeleton; docs/CONTRACT_INTERFACE.md | Done (skeleton). Factory, vault constructor, read methods and mock USDC work; vault write methods revert `NOT_IMPLEMENTED` by design. 3 snforge tests pass. Independent review round 2: **done** ([F0-contracts-review.md](reviews/F0-contracts-review.md)); interface revision per DECISIONS D1–D12 in progress (round 3). | `ai-panel/f0-c-contracts`, review `ai-panel/eae63fec-2-2` |
| D. App | /app Next.js + Tailwind + next-intl (EN) PWA; mock create, invite, join and home screens; country gate | Done. QA round 2 merged: paymaster key moved server-only (`/api/paymaster`, 501 without key), types aligned with the round-2 interface, Web Share, red-line copy test. Lint, typecheck, 26 Vitest tests (5 files) and production build pass. Mock wallet/data only. | `ai-panel/f0-d-app`, QA `ai-panel/eae63fec-2-5` (local only) |
| E. Ramps / legal | docs/RAMPS.md, docs/LEGAL_QUESTIONS.md | Done. Fact-checked in round 2; sourced claims dated; live checks needing login/KYC marked UNVERIFIED. | `ai-panel/f0-e-research` (local only), fact-check `ai-panel/eae63fec-2-4` |
| Devnet smoke | `scripts/devnet-smoke.sh` on a throwaway starknet-devnet; opt-in `scripts/verify.sh e2e` | Done. 8 steps pass (build, devnet, declare, deploy, create two vaults, config checks, mint, `NOT_IMPLEMENTED` revert). | `ai-panel/eae63fec-2-3` |

Phase 0 exit criteria: `scripts/verify.sh` passes locally (met on the integration branch) and in CI on main (pending: CI not yet enabled, see MORNING.md).

Toolchain (user-local, `~/.local/bin`, upgraded overnight): Scarb/Cairo 2.22.0, snforge/sncast 0.65.0, universal-sierra-compiler 2.11.0, starknet-devnet 0.12.0, Node v26.13.1.

## Later phases

| Phase | Status |
|---|---|
| 1. Contracts + independent review | interface review round 2 done; interface revision (D1–D12) in round 3; lifecycle not implemented |
| 2. App + Starkzap | not started |
| 3. Devnet e2e | Phase 0 smoke test only (`verify.sh e2e`) |
| 4. Sepolia + PWA polish | not started |
| 5. Grant application | not started |

## Accounts and deployments

Sepolia deployer account `circle-f0`: `0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30`.
Created locally with sncast; **unfunded** (faucet needs GitHub sign-in), **no deployments**. Key file only under `~/.altinginibe-secrets/`.

| Network | Contract | Address |
|---|---|---|
| starknet-devnet | — | (local, changes per run) |
| Sepolia | CircleFactory | _pending (account unfunded)_ |
| Sepolia | Mock USDC | _pending (account unfunded)_ |
| Mainnet | — | never (forbidden) |

## Contract review: open findings (being applied in round 3)

Review: [docs/reviews/F0-contracts-review.md](reviews/F0-contracts-review.md) — blocker 1, high 3, medium 7, low 9, info 4. Manager decisions D1–D12 in [DECISIONS.md](DECISIONS.md) map them onto the interface; none is implemented in code yet.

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

## Test results

| Date | Command | Result |
|---|---|---|
| 2026-11-29 | `bash scripts/setup.sh` (round 3 branch, fresh `npm ci`) | exit 0 (4 s) |
| 2026-11-29 | `bash scripts/verify.sh all` (run 1, 16 s) | RESULT: OK |
| 2026-11-29 | `bash scripts/verify.sh all` (run 2, 7 s) | RESULT: OK |
| 2026-11-29 | `bash scripts/verify.sh e2e` (3 s) | RESULT: OK, devnet smoke 8/8 PASS |
| 2026-11-29 | `verify.sh e2e` with no starknet-devnet on PATH | SKIP + install hint, exit 0 |
| 2026-11-29 | `shellcheck scripts/*.sh` (0.11.0) | no findings |
| 2026-11-28 | `bash scripts/setup.sh` | exit 0 |
| 2026-11-28 | `bash scripts/verify.sh all` (run 1, 15 s) | RESULT: OK |
| 2026-11-28 | `bash scripts/verify.sh all` (run 2, 5 s) | RESULT: OK |
| 2026-11-28 | `shellcheck scripts/*.sh` | no findings |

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

snforge: 3 passed, 0 failed. Vitest: 5 files, 26 tests passed.

## Secret scan (2026-11-29, branch `ai-panel/eae63fec-3-1`)

- `git ls-files`: no `.env*` (only `app/.env.example` with empty values), account, keystore, `.pem` or `.key` files; `app/.env.local` is ignored.
- `git log -p --all` for private_key / privateKey / PRIVATE KEY / mnemonic / secret_key: only the devnet smoke script's jq filter for a temporary devnet account and documentation text; no key material.
- Long hex values in the tree are public addresses (USDC/CCTP in RAMPS.md, deployer public address) or mock addresses in `app/src/lib/`.
- The Sepolia deployer private key was compared against the full history of all branches without printing it: 0 occurrences.
- `~/.altinginibe-secrets` is 700; `sepolia-accounts.json` is 600.

## Secret scan (2026-11-28, round 2 integration branch)

- `git log -p` searched for private_key / privateKey / seed / mnemonic / BEGIN PRIVATE: only documentation text, UI copy ("no seed phrase") and a mock-data function name; no key material.
- All long hex values in history are public contract addresses (Circle USDC/CCTP in RAMPS.md, deployer public address) or mock addresses in `app/src/lib/`.
- The deployer's private key value was checked against the full history without printing it: not present.
- No `.env*`, account, keystore, `.pem` or `.key` file was ever committed; `git ls-files` shows only `app/.env.example` (no values).
- `~/.altinginibe-secrets` is `drwx------` (700); `sepolia-accounts.json` is `-rw-------` (600).

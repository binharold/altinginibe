# STATUS

Last updated: 2026-11-28. Update this file when a workstream finishes.

## Phase 0: Setup — done on integration branch `ai-panel/eae63fec-2-1` (not merged to `main`)

| Workstream | Scope | Result | Branch |
|---|---|---|---|
| A. Tooling / CI | AGENTS.md, CLAUDE.md, GEMINI.md, .gitignore, scripts/setup.sh, scripts/verify.sh, CI workflow | Done. Scripts pass `bash -n` and shellcheck 0.11.0. CI workflow staged at `scripts/ci/github-ci.yml` (token lacks `workflow` scope); has not run on GitHub yet. | `ai-panel/f0-a-tooling` (local only; copied into integration without `.github/`) |
| B. Docs | docs/PLAN.md, docs/DECISIONS.md, docs/STATUS.md, docs/MORNING.md | Done. Reconciled with CONTRACT_INTERFACE.md during integration; worker notes folded into DECISIONS.md and MORNING.md. | `ai-panel/f0-b-docs` |
| C. Contracts | Toolchain install; /contracts skeleton; docs/CONTRACT_INTERFACE.md | Done (skeleton). Factory, vault constructor, read methods and mock USDC work; vault write methods revert `NOT_IMPLEMENTED` by design. 3 snforge tests pass. Independent review: in progress (round 2). | `ai-panel/f0-c-contracts` |
| D. App | /app Next.js + Tailwind + next-intl (EN) PWA; mock create, invite, join and home screens; country gate | Done. Lint, typecheck, 14 Vitest tests and production build pass. Mock wallet/data only. | `ai-panel/f0-d-app` |
| E. Ramps / legal | docs/RAMPS.md, docs/LEGAL_QUESTIONS.md | Done. Sourced claims dated 2026-11-28; live checks needing login/KYC marked UNVERIFIED. | `ai-panel/f0-e-research` (local only) |

Phase 0 exit criteria: `scripts/verify.sh` passes locally (met on the integration branch) and in CI on main (pending: CI not yet enabled, see MORNING.md).

Toolchain (user-local, `~/.local/bin`, upgraded overnight): Scarb/Cairo 2.22.0, snforge/sncast 0.65.0, universal-sierra-compiler 2.11.0, starknet-devnet 0.12.0, Node v26.13.1.

## Later phases

| Phase | Status |
|---|---|
| 1. Contracts + independent review | not started (contract review round 2 in progress) |
| 2. App + Starkzap | not started |
| 3. Devnet e2e | not started |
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

## Test results

| Date | Command | Result |
|---|---|---|
| 2026-11-28 | `bash scripts/setup.sh` | exit 0 |
| 2026-11-28 | `bash scripts/verify.sh all` (run 1, 15 s) | RESULT: OK |
| 2026-11-28 | `bash scripts/verify.sh all` (run 2, 5 s) | RESULT: OK |
| 2026-11-28 | `shellcheck scripts/*.sh` | no findings |

Verify summary (both runs identical apart from duration):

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

snforge: 3 passed, 0 failed. Vitest: 3 files, 14 tests passed.

## Secret scan (2026-11-28, integration branch)

- `git log -p` searched for private_key / privateKey / seed / mnemonic / BEGIN PRIVATE: only documentation text, UI copy ("no seed phrase") and a mock-data function name; no key material.
- All long hex values in history are public contract addresses (Circle USDC/CCTP in RAMPS.md, deployer public address) or mock addresses in `app/src/lib/`.
- The deployer's private key value was checked against the full history without printing it: not present.
- No `.env*`, account, keystore, `.pem` or `.key` file was ever committed; `git ls-files` shows only `app/.env.example` (no values).
- `~/.altinginibe-secrets` is `drwx------` (700); `sepolia-accounts.json` is `-rw-------` (600).

# STATUS

Last updated: 2026-11-28. Update this file when a workstream finishes.

## Phase 0: Setup

| Workstream | Scope | Status | Branch |
|---|---|---|---|
| A. Tooling / CI | AGENTS.md, CLAUDE.md, GEMINI.md, .gitignore, scripts/setup.sh, scripts/verify.sh, GitHub Actions CI | in progress | `ai-panel/f0-*` |
| B. Docs | docs/PLAN.md, docs/DECISIONS.md, docs/STATUS.md, docs/MORNING.md | in progress (drafts written, awaiting merge) | `ai-panel/f0-b-docs` |
| C. Contracts | Scarb, Starknet Foundry, starknet-devnet install; /contracts skeleton; docs/CONTRACT_INTERFACE.md | in progress | `ai-panel/f0-*` |
| D. App | /app Next.js + Tailwind + i18n (EN) PWA skeleton; mock create-circle, invite and home screens | in progress | `ai-panel/f0-*` |
| E. Ramps / legal | docs/RAMPS.md (UK, Pakistan, Gulf, Philippines first); docs/LEGAL_QUESTIONS.md | in progress | `ai-panel/f0-*` |

Phase 0 exit criteria: `scripts/verify.sh` passes locally and in CI on main.

## Later phases

| Phase | Status |
|---|---|
| 1. Contracts + independent review | not started |
| 2. App + Starkzap | not started |
| 3. Devnet e2e | not started |
| 4. Sepolia + PWA polish | not started |
| 5. Grant application | not started |

## Deployments

| Network | Contract | Address |
|---|---|---|
| starknet-devnet | — | (local, changes per run) |
| Sepolia | CircleFactory | _pending_ |
| Sepolia | Mock USDC | _pending_ |
| Mainnet | — | never (forbidden) |

## Test results

| Date | Command | Result |
|---|---|---|
| _pending_ | `scripts/verify.sh` | _pending (workstream A)_ |

# F2-INT: Phase 2 Integration Notes

Date: 2026-11-29
Branch: `ai-panel/16786e4e-2-1` (base `main` at `b85b80e`)

## 1. Branch integration

Merged in order from `main` (`b85b80e`):

1. `git merge ai-panel/16786e4e-1-1` (F2-A: app wired to Phase 1 contracts, Starkzap/devnet wallets, paymaster, off-chain metadata API, `app/scripts/test-devnet.mjs`) — **fast-forward**, 0 conflicts.
2. `git merge ai-panel/16786e4e-1-2` (F2-B: `scripts/devnet-up.sh`, `scripts/demo-seed.sh`, `scripts/verify.sh e2e` wiring, `docs/DEPLOY.md`) — **clean merge (`ort`)**, 0 conflicts.

No `app/` or `contracts/` files were modified during integration, and no `scripts/` glue fixes were needed — the env var names written by `scripts/devnet-up.sh --write-app-env` and passed by `scripts/verify.sh e2e` matched `app/scripts/test-devnet.mjs` and `app/.env.example` directly.

## 2. Verification results

### `scripts/verify.sh` (all)

```text
================ verify summary (20s) ================
PASS  contracts: scarb fmt --check
PASS  contracts: scarb build
PASS  contracts: snforge test        (74 passed, 0 failed, 0 ignored)
PASS  app: npm run lint
PASS  app: npm run typecheck
PASS  app: npm test                  (13 test files, 110 tests passed)
PASS  app: npm run build
RESULT: OK
```

### `scripts/verify.sh e2e`

```text
================ verify summary (29s) ================
PASS  e2e: scripts/devnet-smoke.sh
PASS  e2e: deploy-testnet.sh
PASS  e2e: scripts/demo-seed.sh
PASS  e2e: app devnet integration    (circleFlow.devnet.test.ts: 3/3 passed; httpMetadata.devnet.test.ts: 1 skipped — needs APP_BASE_URL)
RESULT: OK
```

## 3. Demo UI check (`devnet-up.sh --seed-demo --write-app-env` + `npm run dev`)

1. Ran `scripts/devnet-up.sh --seed-demo --write-app-env` (port 5050, seed 42, 10 accounts).
   - Factory: `0x03ddee1d2f5369216c9daf483b394d62ee57e8bb5a899c4be5e0d8bcfa6a76a9`
   - MockUSDC: `0x02cec1ca15bfc7f83b8c23245a47f5dd4b865bd16cd9be2c65ca10f60f992ff2`
   - Vault class: `0x0353f7297aeb9ed6995e346f0d5404a8b214d67ee78bf751ce5be4216ef0828d` (Phase 2; superseded in Phase 3 by `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f`)
   - Manifest: `contracts/target/deployments/demo-devnet.json`
   - Env files written: `contracts/target/deployments/devnet.env` and `app/.env.development.local`.
2. Confirmed gitignore and clean `git status`:
   - `git check-ignore -v app/.env.development.local` → `app/.gitignore:34:.env*`
   - `git check-ignore -v contracts/target/deployments/devnet.env contracts/target/deployments/demo-devnet.json` → `contracts/.gitignore:1:/target/`
   - `git status --short` showed no `.env` or key files.
3. Started `cd app && npm run dev -- -p 3077 -H 127.0.0.1` (loaded `.env.development.local`).
4. Verified HTTP routes and seeded off-chain metadata:
   - `GET /` → `200`, `GET /api/paymaster` → `200 {"sponsored":false}`, `GET /api/circles` → `405` (no public listing).
   - For all 3 demo circles: `GET /?circle=<vault>` → `200`, `GET /join/<vault>?code=<invite_code>` → `200`, `POST /api/circles/<vault>/view` with wrong code → `404`, with manifest invite code → `200` with seeded circle name, timezone, and member display names (`source: "seed"`, `verified: false`).
   - Ran `APP_BASE_URL=http://127.0.0.1:3077 npm --prefix app run test:devnet -- src/lib/__tests__/httpMetadata.devnet.test.ts` → **1 passed (1)**.
5. Verified the exact `HomeDashboard` view model (`StarknetCircleService.getCircle(vault)` backed by devnet RPC + live `/api/circles/[vault]/view`) for all 3 seeded demo circles:
   - **Forming** — *Neighborhood Tanda* (`America/Mexico_City`, 50 USDC): phase `Forming`, round `0`, 3 approved members (`Amina`, `Mateo`, `Yuki`), 1 pending request.
   - **Active (mid-way with late payment)** — *Monthly Savings Circle* (`Europe/London`, 100 USDC): phase `Active`, round `2`, 4 approved members (`Amina`, `Mateo`, `Liam`, `Nadia`), round 1 settled & released (`payoutOwed: 0`), round 2 shows `Amina` paid on time (`late: false`), `Liam` paid late (`late: true`), and `Nadia` unpaid.
   - **Completed** — *Weekly Team Circle* (`Asia/Tokyo`, 25 USDC): phase `Completed`, round `0`, 3 approved members (`Amina`, `Tomas`, `Hana`), all 3 rounds settled & released (`payoutOwed: 0`).
   - Note: No headless browser (Playwright/Chromium) is installed in this environment; browser E2E is Phase 3.
6. Stopped `next dev` and `starknet-devnet` and cleaned up the temporary run dir and `app/.env.development.local` / `app/.data`.

## 4. Sepolia check

Ran read-only balance check against deployer `circle-f0`:

```text
Sepolia deployer 0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30 has 0 fri (10^18 fri per test STRK).
Unfunded. No transactions submitted.
```

Result: **0 balance, no tx sent.**

## 5. Spec and doc updates

- `docs/CONTRACT_INTERFACE.md` predicate 6: clarified optimistic `[contribute (+ settle_round) + release_payout]` bundling with mandatory retry without `release_payout` on revert so a reverting or blocked recipient never blocks the last contributor. No contract change.
- `docs/DECISIONS.md`: added one-line decision for predicate 6.
- `docs/MORNING.md`: fixed stale `NEXT_PUBLIC_STARKZAP_APP_ID` reference, added one-command local demo block, updated morning checklist.
- `docs/STATUS.md`: added Phase 2 integration section with real outputs.

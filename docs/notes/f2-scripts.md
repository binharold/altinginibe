# F2-B Notes: One-command devnet, MockUSDC demo seed, and `verify.sh e2e`

Date: 2026-11-29  
Branch: `ai-panel/16786e4e-1-2` (from `main` `b85b80e`)

## Summary of changes

- `scripts/deploy-testnet.sh`: added optional `SNCAST_ACCOUNTS_FILE` and `DEPLOY_MANIFEST` overrides (preserving all symlink, ownership, `0600` permission, and `git check-ignore` checks) plus `$HOME/.local/bin:$HOME/.asdf/shims` in `PATH`.
- `scripts/demo-seed.sh`: seeds 1,000 MockUSDC (`1000000000` base units) to devnet accounts `0..7` and creates + verifies three circles (`completed`, `active`, `forming`), writes `contracts/target/deployments/demo-devnet.json`, and supports `--sepolia` with a read-only balance check first.
- `scripts/devnet-up.sh`: starts `starknet-devnet 0.12.0` (`--seed 42 --chain-id TESTNET --accounts 10`, logs under `~/.altinginibe-secrets/`), provisions sncast account 0 without clobbering mismatched files, archives stale `devnet.json`, deploys contracts, optionally runs `demo-seed.sh`, and writes `contracts/target/deployments/devnet.env` and (with `--write-app-env`) `app/.env.development.local`.
- `scripts/verify.sh`: kept `verify.sh all` unchanged (no devnet) and extended `verify.sh e2e` with a fresh-devnet deploy + `demo-seed.sh` + optional `npm run test:devnet` step (with `EXIT`/`INT`/`TERM` trap cleanup).
- `docs/DEPLOY.md`: added **One-command local demo** and **Demo data** sections.

## One-line decisions (for `docs/DECISIONS.md`)

- `demo-seed.sh` seeds circles in `completed -> active -> forming` order so devnet block time only moves forward and the `forming` circle's proposed deadlines stay in the future (startable from the UI).
- Rerunning `demo-seed.sh` on the same devnet node is an idempotent no-op that re-verifies every circle's on-chain views when `demo-devnet.json` matches the live factory/token.
- In the 4-member `active` circle, Round 2 has 3 eligible payers (excluding the round recipient); 2 have paid (account 0 on time, account 4 late inside grace) and 1 (account 5) remains unpaid past the deadline inside the 24-hour grace window.
- `deploy-testnet.sh` accepts optional `SNCAST_ACCOUNTS_FILE` and `DEPLOY_MANIFEST` env overrides so `devnet-up.sh` never clobbers a mismatched `devnet-accounts.json` and `verify.sh e2e` never collides with a developer's active devnet manifest.

## Sepolia status

- Read-only check (`scripts/deploy-testnet.sh --sepolia` and `scripts/demo-seed.sh --sepolia`): **not funded** (`0 fri` on `circle-f0`, address `0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30`). No transactions were submitted.

## Morning items (for `docs/MORNING.md`)

- **Sepolia testnet funding:** `circle-f0` (`0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30`) still has `0 fri`. Fund with Sepolia STRK via [Starknet Sepolia Faucet](https://starknet-faucet.vercel.app/), check on [Voyager](https://sepolia.voyager.online/contract/0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30), then run `scripts/deploy-testnet.sh --sepolia` and `scripts/demo-seed.sh --sepolia`.
- **One-command local demo:** Once F2-A (`app/`) is merged, run `scripts/devnet-up.sh --seed-demo --write-app-env` followed by `cd app && npm run dev`, and run `scripts/verify.sh e2e` to execute `npm run test:devnet` against the seeded devnet.

## Verification commands and real outputs

### 1. `shellcheck scripts/*.sh`

```text
$ shellcheck scripts/*.sh && echo "SHELLCHECK: OK"
SHELLCHECK: OK
```

### 2. Sepolia read-only balance checks

```text
$ bash scripts/deploy-testnet.sh --sepolia
Sepolia deployer 0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30 has 0 fri (10^18 fri per test STRK).
Unfunded. No transactions submitted.

$ bash scripts/demo-seed.sh --sepolia
Sepolia deployer 0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30 has 0 fri (10^18 fri per test STRK).
Unfunded. Fund this address at https://starknet-faucet.vercel.app/ and rerun. No transactions submitted.
```

### 3. `DEVNET_PORT=5081 bash scripts/devnet-up.sh --seed-demo --write-app-env`

```text
Starting starknet-devnet 0.12.0 on 127.0.0.1:5081 (seed 42, 10 accounts)...
   Compiling savings_circle v0.1.0 (/Users/akay/.ai-panel/worktrees/16786e4e-1-2/contracts/Scarb.toml)
    Finished `dev` profile target(s) in 2 seconds
Verified factory.token()=0x0576a0c76ba8fc8e907b9e9106b1c3bc2e92cb099b6dca2f90fbeb7394aae147 and factory.is_circle(0x3c5bcdb80b55adbf6bf107b7188976f1320e05cb80f5d5a7cca5fc7b5e6dce7)=true
Factory 0x0672a8f7635454129da2fe8d53c99a78404d97d0bd06b0dddffcac71172a32b0. Deployment saved in contracts/target/deployments/devnet.json.
Minting 1,000 MockUSDC to accounts 0..7...
Seeding 'completed' circle (3 members, 25 USDC/week)...
Seeding 'active' circle (4 members, 100 USDC/month)...
Seeding 'forming' circle (capacity 4, 3 approved, 1 pending, 2/3 confirmed)...
Verifying forming circle (0x777b96d11999e131d0ac8d75d6dfd82dcb13c8633a7b65026c08422fdb7d75c)...
Verifying active circle (0x2b7d38413560b85f346a83e156c742f043f2820a1e216f4ab30465bf5b30afa)...
Verifying completed circle (0x73f7287a1128e8ef390e6f3b630ff0e2bdcbe9598e5c52c7a22f3df26ecc863)...
Verifying MockUSDC balances for accounts 0..7...
PASS demo-seed: manifest written to /Users/akay/.ai-panel/worktrees/16786e4e-1-2/contracts/target/deployments/demo-devnet.json
Wrote /Users/akay/.ai-panel/worktrees/16786e4e-1-2/contracts/target/deployments/devnet.env
Wrote /Users/akay/.ai-panel/worktrees/16786e4e-1-2/app/.env.development.local
```

Idempotent rerun on the same node:

```text
$ DEVNET_PORT=5081 bash scripts/demo-seed.sh
Existing demo manifest matches live devnet. Verifying state (no-op)...
Verifying forming circle (0x777b96d11999e131d0ac8d75d6dfd82dcb13c8633a7b65026c08422fdb7d75c)...
Verifying active circle (0x2b7d38413560b85f346a83e156c742f043f2820a1e216f4ab30465bf5b30afa)...
Verifying completed circle (0x73f7287a1128e8ef390e6f3b630ff0e2bdcbe9598e5c52c7a22f3df26ecc863)...
PASS demo-seed (no-op, already seeded): /Users/akay/.ai-panel/worktrees/16786e4e-1-2/contracts/target/deployments/demo-devnet.json
```

### 4. `bash scripts/verify.sh e2e`

```text
================ verify summary (11s) ================
PASS  e2e: scripts/devnet-smoke.sh
PASS  e2e: deploy-testnet.sh
PASS  e2e: scripts/demo-seed.sh
SKIP  e2e: app devnet integration (test:devnet not defined in app/package.json)
RESULT: OK
```

### 5. `bash scripts/verify.sh`

```text
================ verify summary (12s) ================
PASS  contracts: scarb fmt --check
PASS  contracts: scarb build
PASS  contracts: snforge test
PASS  app: npm run lint
PASS  app: npm run typecheck
PASS  app: npm test -- --run
PASS  app: npm run build
RESULT: OK
```

### 6. Secret scan & gitignore check

- `git check-ignore -v` confirmed `contracts/target/deployments/{devnet.json,demo-devnet.json,devnet.env}` and `app/.env.development.local` are gitignored.
- Diff scan found no private keys, `.env` files, or account files; only `jq` field selectors and the public Sepolia STRK contract address.

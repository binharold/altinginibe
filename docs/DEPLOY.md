# Deploy and verify a test circle

Run the commands from the repository root. Use the versions in `contracts/.tool-versions`, with Bash, Git, curl, jq and Python 3 on PATH.

## Local devnet

In one terminal, start a local node. Redirect both streams because devnet prints account credentials on startup. Seed 42 is a public test fixture.

```sh
starknet-devnet --host 127.0.0.1 --port 5050 --chain-id TESTNET --seed 42 --accounts 1 >/dev/null 2>&1
```

In a second terminal, provision the local sncast account once. This pipeline writes the node's funded fixture directly to its private account file. The subshell refuses to overwrite an existing file.

```bash
(
  set -euo pipefail
  set +x
  set -C
  umask 077
  mkdir -p "$HOME/.altinginibe-secrets"
  curl -q -fsS --noproxy '*' -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"devnet_getPredeployedAccounts","params":{}}' \
    http://127.0.0.1:5050/rpc |
    jq -e '.result[0] | select(.address and .public_key and .private_key) |
      {"alpha-sepolia":{"local":{address,public_key,private_key,type:"open_zeppelin",deployed:true,legacy:false}}}' \
    > "$HOME/.altinginibe-secrets/devnet-accounts.json"
)
./scripts/deploy-testnet.sh
```

For a different local port, change the node and provisioning commands and run `DEVNET_PORT=15543 ./scripts/deploy-testnet.sh`. Keep the node running while using its deployment.

## Sepolia

Use the existing sncast account named `circle-f0` in `~/.altinginibe-secrets/sepolia-accounts.json`. Both networks require an owned, regular account file with mode 600. The script reads only the selected public address for reporting and passes the account file path to sncast for signing.

```sh
./scripts/deploy-testnet.sh --sepolia
```

The first RPC call checks the chain ID. The local target also requires a loopback devnet reporting an unforked TESTNET configuration. Sepolia uses the public ZAN HTTPS endpoint and reads the deployer's test STRK balance at the latest block. A zero balance prints the address and exits successfully before any transaction. A positive balance enables account deployment if needed and then contract deployment, subject to sufficient test STRK for fees. [Sepolia token registry](https://github.com/starknet-io/starknet-addresses/blob/master/bridged_tokens/sepolia.json)

## Results and retries

The script declares MockUSDC, CircleVault and CircleFactory, deploys the token and factory, then creates a three-member monthly circle with a contribution of 1.25 mock USDC. It reads the vault address from the factory's CircleCreated event, checks the deployed class hashes, reads the factory's vault class and token address, and requires `is_circle(vault)` to return true. The ABI names the token getter `token()`. [Contract interface](CONTRACT_INTERFACE.md)

Public addresses, class hashes and the circle transaction hash are saved under `contracts/target/deployments/<network>.json`. Keep this gitignored manifest while the deployment is in use. A completed rerun checks the recorded deployment and submits no new contract transactions.

If the process stops with a `pending` field, check the deployer's transaction history and receipt on that same network before retrying. For a successful transaction, record the receipt's deployed address under `token` or `factory`, or the invocation hash under `circle_tx`, matching the pending field. Clear `pending` after reconciliation. For a confirmed failed or unsent transaction, clear only `pending`. An interrupted process may also leave a sibling `.lock` directory. Remove the empty lock only after confirming the process has ended. After deliberately resetting a disposable devnet, archive its old manifest before deploying to the new node.

## One-command local demo

To start a fresh local devnet, deploy MockUSDC + CircleFactory + CircleVault, seed demo circles and write the app's local environment file in one step:

```sh
scripts/devnet-up.sh --seed-demo --write-app-env
cd app && npm run dev
```

Options and ports:

- Default port is `5050` (`http://127.0.0.1:5050/rpc`). Override with `DEVNET_PORT=<port>`, for example `DEVNET_PORT=5081 scripts/devnet-up.sh --seed-demo --write-app-env`.
- `devnet-up.sh` starts `starknet-devnet 0.12.0` with `--seed 42 --chain-id TESTNET --accounts 10` and sends node logs (which contain devnet keys) to a private temporary directory under `~/.altinginibe-secrets/`.
- It provisions `~/.altinginibe-secrets/devnet-accounts.json` for seed-42 account 0 without overwriting an existing file that holds a different address (falling back to a temp accounts file instead).
- Any stale `contracts/target/deployments/devnet.json` whose factory is absent on the fresh node is archived to `devnet.json.bak.<timestamp>`.
- It writes `contracts/target/deployments/devnet.env` and (with `--write-app-env`) `app/.env.development.local`. Both files are gitignored and never contain private keys.
- By default the node stays running in the background and the script prints its PID and a stop command (`kill <pid> && rm -rf "<run_dir>"`). Pass `--foreground` to keep the node attached to the terminal and stop it with Ctrl+C.

## Demo data

`scripts/demo-seed.sh` seeds MockUSDC balances and three circles on the running devnet using predeployed accounts `0..7` (`organizer = account 0`, `members = accounts 1..7`) and writes the gitignored manifest `contracts/target/deployments/demo-devnet.json`:

- **MockUSDC balances:** 1,000 MockUSDC (`1000000000` base units, 6 decimals) minted to each of accounts `0..7`.
- **`forming` ("Neighborhood Tanda", `America/Mexico_City`):** capacity 4, 50 USDC/month; 3 approved members (accounts 0, 1, 2) and 1 pending join request (account 3); payout order and future deadlines proposed; 2 of 3 confirmed (accounts 0 and 1; account 2 has not confirmed yet).
- **`active` ("Monthly Savings Circle", `Europe/London`):** 4 members (accounts 0, 1, 4, 5), 100 USDC/month, started; Round 1 fully paid by the 3 eligible payers and released to account 0; Round 2 open for recipient account 1 with 2 of 3 eligible payers paid (account 0 on time, account 4 late inside grace) and 1 member (account 5) unpaid past the deadline inside the 24-hour grace window.
- **`completed` ("Weekly Team Circle", `Asia/Tokyo`):** 3 members (accounts 0, 6, 7), 25 USDC/week; all 3 rounds paid and released; phase `Completed`, `current_round = 0`, vault balance `0`.

Rerunning `scripts/demo-seed.sh` on the same node is an idempotent **no-op**: if `demo-devnet.json` matches the live factory/token and all three vaults exist on-chain, it re-verifies every circle's views and exits without submitting new transactions.

To **stop and reset** the local demo:

```sh
kill <pid> && rm -rf "<run_dir>"
rm -f contracts/target/deployments/demo-devnet.json
scripts/devnet-up.sh --seed-demo --write-app-env
```

For Sepolia, run `scripts/demo-seed.sh --sepolia`. It performs a read-only STRK balance check on `circle-f0` first; if the balance is 0, it prints the address and the official faucet URL (`https://starknet-faucet.vercel.app/`) and exits 0 without submitting any transaction. When funded, it seeds a forming circle (capacity 4, 50 USDC/month, organizer approved) and, when a second deployed Sepolia account exists in the same accounts file, a started 2-member weekly circle (25 USDC/week) with real future dates and no time travel.

Each Sepolia write is a named step recorded in the gitignored `contracts/target/deployments/demo-sepolia.json`. The step key is saved as `pending` before sending; if a run stops with `pending`, check the sender's latest receipt on Sepolia, then record the hash under `.steps` or clear `.pending`, and rerun. The script refuses to send while `circle-f0` holds less than 20 STRK (`SEPOLIA_MIN_FRI` overrides the floor in fri). A completed manifest is verified read-only and the rerun submits nothing.

## Sepolia notes (2026-11-29)

- The script's RPC (`https://api.zan.top/public/starknet-sepolia/rpc/v0_10`) handles deploys, invokes and calls, but rejects `declare` with `-32603 Internal error`. Sepolia (Starknet 0.14.4) accepts only Sierra 1.10.0, which the pinned Cairo 2.22 build produces. If a contract changes and must be redeclared, declare it once through another public RPC, then add the class hash to `sepolia.json` (`token_class`, `vault_class` or `factory_class`) before rerunning `deploy-testnet.sh --sepolia`:

  ```sh
  cd contracts
  sncast --accounts-file ~/.altinginibe-secrets/sepolia-accounts.json --account circle-f0 --wait \
    declare --contract-name CircleVault --url https://starknet-sepolia.drpc.org
  ```

  Declaring is expensive on Sepolia. CircleVault cost 49.94 test STRK and MockUSDC 11.3. sncast's default fee cap for CircleVault exceeded the balance, so pass explicit bounds (`--l2-gas`, `--l2-gas-price` and so on) a little above the current block's L2 gas price.
- `https://api.cartridge.gg/x/starknet/sepolia` answers "starknet sepolia is discontinued". Use the ZAN URL as `NEXT_PUBLIC_STARKNET_RPC_URL`.
- Set `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511` (the factory deploy block) for this factory, with or without off-chain metadata. It is the lower bound for vault event scans (join requests, late flags, payout releases). The app never scans from block 0 on Sepolia. If the variable is unset and the factory address matches this deployment, the app falls back to 18866511. For any other factory with no bound, those three items show as "history unavailable" instead of an empty list. Metadata records only store a `fromBlock` taken from this configured factory bound, because only that bound is certain to be at or before the vault's creation block.

## Sepolia end-to-end (`scripts/sepolia-e2e.sh`)

Requires `contracts/target/deployments/sepolia.json` and two deployed accounts in the mode-600 accounts file: `circle-f0` (organizer) and `circle-m1` (member). The script uses the same guards as `deploy-testnet.sh`: chain ID must be `SN_SEPOLIA`, the accounts file must be an owned regular file with mode 600, and the manifest path must be gitignored.

```sh
scripts/sepolia-e2e.sh           # round 1
scripts/sepolia-e2e.sh --resume  # round 2, once it has opened
```

- **Round 1 (no argument):** mints 20 MockUSDC to each account and creates a fresh 2-member weekly circle with 10 USDC per round. Both accounts `request_join`, the organizer approves both and calls `set_payout_order([circle-f0, circle-m1], [d1, d1 + 7 days])` with `d1 = latest block time + 86400 + 3600`, both `confirm_order`, then the organizer calls `start`. Round 1's only eligible payer (`circle-m1`) sends one multicall: `approve` (exactly one contribution) + `contribute(1)` + `release_payout(1)`. If the receipt confirms a revert and `has_paid` is still false, the script resubmits without `release_payout` and then releases separately (CONTRACT_INTERFACE predicate 6). It then asserts on-chain:
  - the recipient's MockUSDC gain equals `required_payers × contribution`;
  - round 1 is settled with `payout_owed = 0`;
  - `current_round = 2`;
  - the vault holds 0 MockUSDC.

  It prints when round 2 opens.
- **`--resume`:** if the latest block is before round 2's opening, it prints the opening time in UTC and Europe/Istanbul and exits 0 without sending anything. Otherwise the organizer pays round 2 the same way, and the script asserts the member's exact gain, phase `Completed`, `current_round = 0` and vault balance 0. If the run comes after round 2 closes (deadline + 24 h), it stops with an error.
- **State:** every transaction hash, the vault, the deadlines and the balances before and after go to the gitignored `contracts/target/deployments/sepolia-e2e.json`. Each write is saved as `pending` before sending; after an interruption, check the receipt and record or clear the step as above. Reruns skip recorded steps, and finished phases are re-verified read-only. The organizer must hold at least 20 STRK and the member at least 0.2 STRK before any write.

## Vercel + free Redis store (off-chain metadata)

Circle names, home time zones, invite-code hashes and display names live off-chain. Locally they go to `app/.data/circles.json`; on Vercel that file is not persistent, so the app needs a Redis REST store there. Design: `docs/notes/metadata-store.md`.

1. In the Vercel project, open **Storage** (Marketplace), choose **Upstash for Redis**, pick the **Free** plan and connect it to the project. The free plan needs no card; if any step asks for a card or a paid plan, stop and leave it.
2. Check that the project has these server-only variables (the integration usually adds them):
   - `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, **or**
   - `KV_REST_API_URL` and `KV_REST_API_TOKEN` (Vercel's names; also accepted).

   Never prefix them with `NEXT_PUBLIC_`. The read-only token (`KV_REST_API_READ_ONLY_TOKEN`) is not used.
3. Redeploy. Registering a circle should then succeed. Without a complete pair, every metadata write on Vercel answers HTTP 503 `metadata store not configured`, and reads return nothing. The app never falls back to an ephemeral file there.

4. **Required for the current Sepolia factory:** set the public variable `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511` together with the other `NEXT_PUBLIC_*` chain values (RPC URL, factory, token, vault class hash). Connecting Redis does not replace it, because metadata records only carry this same bound. Without it, organizers may not see pending join requests (R5-C-01). For a new factory deployment, use that factory's deploy block instead.

Local dev, devnet and tests keep the JSON file store unless the two variables are set. The URL must be `https://` (plain `http://` only for `localhost`/`127.0.0.1`).

## Paymaster sponsorship (`/api/paymaster`)

Server-proxied gasless sponsorship requires two server-only variables (never prefix with `NEXT_PUBLIC_`):

- `PAYMASTER_API_KEY`
- `PAYMASTER_URL`

**On Vercel (`VERCEL === "1"`):** `/api/paymaster` trusts a single valid IP from Vercel's overwritten `x-forwarded-for` (or `x-real-ip` when `x-forwarded-for` is absent) to enforce a per-client rate limit (30 requests / 60 s) alongside an overall sponsor cap (120 requests / 60 s). Both the per-client limiter and the overall cap are **in-memory per process**. Missing, multi-value, or invalid IP headers fall back to a shared bucket.

**Off Vercel (self-hosted / local):** Because all clients off Vercel share one process-wide bucket (so one client could exhaust quota for others), `/api/paymaster` refuses sponsorship with HTTP 503 by default and `GET /api/paymaster` reports `{ "sponsored": false }`. Local devnet mode pays fees from predeployed accounts and does not use `/api/paymaster`.

To test `/api/paymaster` locally off Vercel, set the server-only opt-in (never `NEXT_PUBLIC_`):

```sh
PAYMASTER_ALLOW_SELF_HOSTED=1
```

Never enable `PAYMASTER_ALLOW_SELF_HOSTED=1` on a public self-hosted server without an upstream trusted ingress enforcing per-client rate limits.

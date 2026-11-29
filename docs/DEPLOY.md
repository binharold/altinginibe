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

For Sepolia, run `scripts/demo-seed.sh --sepolia`. It performs a read-only STRK balance check on `circle-f0` first; if the balance is 0, it prints the address and the official faucet URL (`https://starknet-faucet.vercel.app/`) and exits 0 without submitting any transaction. When funded, it seeds a forming circle and (when a second Sepolia account is configured) a started circle with real future dates and no time travel.


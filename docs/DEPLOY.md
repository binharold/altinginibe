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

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

## Savings factory on Sepolia

[`scripts/sepolia-savings-e2e.sh`](../scripts/sepolia-savings-e2e.sh) runs the date-locked savings mode ([spec](CONTRACT_INTERFACE.md)) on Sepolia with MockUSDC. It uses the same accounts and guards as `sepolia-e2e.sh` (chain ID `SN_SEPOLIA` before every write, mode-600 accounts file, STRK floors, `pending` before each send, reruns skip recorded steps). State goes to the gitignored `contracts/target/deployments/sepolia-savings.json` (`SEPOLIA_SAVINGS_MANIFEST` overrides the path).

```sh
scripts/sepolia-savings-e2e.sh           # phase 1
scripts/sepolia-savings-e2e.sh --resume  # from unlock_at on
```

- **Phase 1:** builds locally and requires the local `CircleFactory` class hash to equal the declared Sepolia one. Declares `SavingsVault` once if needed, deploys a savings factory (the unchanged `CircleFactory` class with `SavingsVault` class hash and MockUSDC) and checks `vault_class_hash()` and `token()`. It creates a 2-member weekly circle at 10 USDC, both accounts join and are approved, and it proposes one deadline (latest block + 1 day + 4 h) and `unlock_at` (deadline + 1 day + 30 min). Both confirm, the organizer starts, and each member sends `approve` + `contribute(1)` in one multicall. It asserts `saved_of`, `total_saved` and the vault balance, and checks that `release_savings` fails with `TOO_EARLY` through a `starknet_call` simulation (nothing is sent). If start is no longer possible after an interruption, it proposes a fresh schedule and collects both confirmations again.
- **`--resume`:** refuses (exit 1, nothing sent) until the latest block time reaches `unlock_at`. Then the organizer releases both members' savings in one multicall. The script asserts +10 USDC each, `saved_of` and `total_saved` 0, vault balance 0, phase Completed and `current_round` 0.
- **Declare RPC:** ZAN rejects `declare`, so the one-time declaration uses `SEPOLIA_DECLARE_URL` (default `https://starknet-sepolia.drpc.org`, public, no key). Its chain ID is checked first, and the organizer must hold at least 80 test STRK (`SEPOLIA_DECLARE_MIN_FRI`). The 2026-12-01 declaration cost 36.50 test STRK. Addresses: [STATUS.md](STATUS.md#sepolia-savings-deployment-phase-1-done-2026-12-01---resume-pending).

## V2 invite tickets (`NEXT_PUBLIC_INVITE_TICKETS`, off by default)

`CircleVaultV2` (PR #28) lets only members with a ticket signed by the organizer ask to join. The app supports it behind one flag:

- **Devnet:** `scripts/deploy-testnet.sh` also deploys an unchanged `CircleFactory` for the V2 class (`ticket_factory`, `ticket_vault_class` in the manifest). `scripts/verify.sh e2e` runs `app/src/lib/__tests__/inviteTickets.devnet.test.ts` against it, and `scripts/verify.sh browser` (and `e2e`) runs the browser suite `app/e2e/tickets/` (`app/playwright.tickets.config.ts`) with the app pointed at it.
- **Sepolia (not done; needs the owner's deployer key):** declare `CircleVaultV2`, deploy a `CircleFactory` with its class hash and MockUSDC, then set `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS`, `NEXT_PUBLIC_VAULT_CLASS_HASH` and `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` to the V2 values and `NEXT_PUBLIC_INVITE_TICKETS` = `1`. Circles of the V1 factory are then no longer shown. Test with a real Cartridge passkey first: the organizer's signature must fit 128 felts before a signed link can be shared.
- **How it works:** on the invite page the organizer enters the invitee's Starknet address and signs a link for that account (30 days, current `invite_epoch`). The signed ticket is in the URL fragment and the applicant's join sends `request_join_with_ticket`. The invite page lists the tickets signed on this device (the vault keeps no list) with their state: not used yet, asked to join, member, declined, cancelled or expired. An expired or cancelled ticket gets a "Sign a new invite" button. "Cancel all signed invites" sends `revoke_invites` (Forming only): every earlier ticket stops working, pending requests and members stay. The join page checks the link's ticket against the vault before anything is signed and says when it is missing, for another account, cancelled, expired or the account was declined; for a missing or wrong ticket it shows the signed-in account's address to send to the organizer. Declining a request is permanent on V2, and the dashboard says so. Private mode refuses V2 circles.

## Round keeper (`scripts/keeper.sh`)

When a payer never pays, a round stays open after its deadline + grace until someone calls `settle_round`: time alone cannot send a transaction ([CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md#schedule-payment-and-exit-predicates), predicate 6). In the app, a member's next payment also closes rounds that are past their grace period, and anyone can press **Close round** to settle the round and send its pot in one step. The keeper does the same without anyone opening the app, and sends only the permissionless calls that pay a party fixed in advance:

- `settle_round(r)` for a round whose `closes_at` has passed;
- `release_payout(r)` for a settled round that still owes its fixed recipient;
- `release_savings(member)` for an unlocked savings vault (pays that member their own total).

It never builds a transfer or an approve, never signs for a user and holds no user key. It signs with its own testnet account (only test STRK for fees) from `~/.altinginibe-secrets/` with mode 600. The app and the server hold no keeper key: the security-boundary test forbids account keys in `app/src`, and no hosted scheduler is set up. Nothing depends on the keeper: when it is off, any member can still close the round.

```sh
FACTORY=0x... scripts/keeper.sh             # devnet, dry run: lists the calls, sends nothing
FACTORY=0x... scripts/keeper.sh --send      # devnet, sends them
FACTORY=0x... scripts/keeper.sh --send --loop 300   # devnet, again every 5 minutes until Ctrl-C
FACTORY=0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83 FROM_BLOCK=18866511 \
  KEEPER_ACCOUNTS_FILE=$HOME/.altinginibe-secrets/sepolia-accounts.json KEEPER_ACCOUNT=circle-f0 \
  scripts/keeper.sh --sepolia --send
```

- **Circles:** read from the factories' `CircleCreated` events (`SAVINGS_FACTORY` adds the savings factory). `FROM_BLOCK` is required on Sepolia, so a scan never starts at block 0. A run handles up to 200 circles per factory. `--send` saves its block and event offset under `KEEPER_STATE_DIR` (default `~/.altinginibe-secrets/keeper-state`) and wraps back to `FROM_BLOCK` after reaching the end. A dry run previews the next batch without advancing it. `VAULTS=0x..,0x..` limits a manual pass to those circles and leaves the cursor alone.
- **Account:** `KEEPER_ACCOUNTS_FILE` (default `~/.altinginibe-secrets/<network>-keeper.json`) and `KEEPER_ACCOUNT` (default `keeper`). The file must be an owned regular file with mode 600, and the chain ID must be `SN_SEPOLIA` (the local devnet runs with that ID).
- **Order and failures:** rounds are handled oldest first; the vault settles a later round only after the earlier one. The first failed call stops that circle until the next run, and the last line counts the planned, sent and failed calls.
- **Schedule:** run it from a computer you control, unattended as described below. The local end-to-end check (`scripts/verify.sh e2e`) runs it on devnet: a dry run sends nothing, then `--send` settles the round and pays the recipient.

### Unattended keeper

`--loop SECONDS` repeats the pass until Ctrl-C, SIGTERM or SIGHUP. SECONDS is the pause between two passes, from 60 to 86400; hourly (3600) is enough, because a round has a full day of grace anyway.

- **Dry run stays the default.** `--loop` without `--send` only lists the calls. Testnet only: the chain ID is checked again in every pass.
- **Failures:** every pass is a separate process. When one fails (node down, a reverted call) the loop writes `pass N FAILED with exit code ...` to stderr and goes on; a pass that runs longer than an hour is stopped and counted as failed. A wrong setting (`FACTORY`, `FROM_BLOCK`, the account file) stops the command at once, before the loop starts.
- **Stopping** also ends the running pass. That is safe at any moment: the next pass reads the chain again before it plans a call, and the vault pays each round only once.
- **One keeper per account.** Two keepers on the same account compete for the same transaction number and one of them fails.
- **Account:** create a separate testnet account for it (see "Account" above) with a little test STRK for fees. It is never a member's or the organizer's account. The service files below contain only the *path* of the account file, never a key.

Try the command by hand first, without `--send`, then with it. In the macOS example replace every `HOME_FOLDER` with your home folder (the output of `echo $HOME`; launchd does not expand variables), and adjust the repository path in both; the factory and block are the public Sepolia values from above.

**macOS (launchd).** Save as `~/Library/LaunchAgents/app.crewturn.keeper.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>app.crewturn.keeper</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>HOME_FOLDER/altinginibe/scripts/keeper.sh</string>
    <string>--sepolia</string>
    <string>--send</string>
    <string>--loop</string>
    <string>3600</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>HOME_FOLDER/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>FACTORY</key><string>0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83</string>
    <key>FROM_BLOCK</key><string>18866511</string>
    <key>KEEPER_ACCOUNTS_FILE</key><string>HOME_FOLDER/.altinginibe-secrets/sepolia-keeper.json</string>
    <key>KEEPER_ACCOUNT</key><string>keeper</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>300</integer>
  <key>StandardOutPath</key><string>HOME_FOLDER/Library/Logs/crewturn-keeper.log</string>
  <key>StandardErrorPath</key><string>HOME_FOLDER/Library/Logs/crewturn-keeper.error.log</string>
</dict>
</plist>
```

```sh
plutil -lint ~/Library/LaunchAgents/app.crewturn.keeper.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/app.crewturn.keeper.plist   # start
tail -f ~/Library/Logs/crewturn-keeper.log ~/Library/Logs/crewturn-keeper.error.log
launchctl bootout gui/$(id -u)/app.crewturn.keeper                                  # stop
```

The Mac does nothing while it sleeps; the next pass runs after it wakes up. macOS may refuse background access to `Desktop`, `Documents` and `Downloads`, so keep the repository copy used by the service outside those folders.

**Linux (systemd user timer).** Here systemd does the repeating, so the service runs one pass without `--loop`. Save as `~/.config/systemd/user/crewturn-keeper.service`:

```ini
[Unit]
Description=Crewturn round keeper (one pass, testnet)

[Service]
Type=oneshot
ExecStart=/bin/bash %h/altinginibe/scripts/keeper.sh --sepolia --send
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=FACTORY=0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83
Environment=FROM_BLOCK=18866511
Environment=KEEPER_ACCOUNTS_FILE=%h/.altinginibe-secrets/sepolia-keeper.json
Environment=KEEPER_ACCOUNT=keeper
TimeoutStartSec=3600
NoNewPrivileges=true
PrivateTmp=true
```

and `~/.config/systemd/user/crewturn-keeper.timer`:

```ini
[Unit]
Description=Run the Crewturn round keeper every hour

[Timer]
OnCalendar=hourly
RandomizedDelaySec=300
Persistent=true

[Install]
WantedBy=timers.target
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now crewturn-keeper.timer    # start
systemctl --user list-timers crewturn-keeper.timer     # next run
systemctl --user --failed                              # shows the service when its last pass failed
journalctl --user -u crewturn-keeper.service -f        # log
systemctl --user disable --now crewturn-keeper.timer   # stop
```

A user timer runs only while you are signed in, unless an administrator enables lingering for your account (`loginctl enable-linger`). To use the loop instead of a timer, make it `Type=simple` with `--loop 3600` and `Restart=always`, remove `TimeoutStartSec`, add an `[Install]` section with `WantedBy=default.target` to the service file, then disable the timer and run `systemctl --user enable --now crewturn-keeper.service`.

## Cloudflare (free plan)

The hosting path for the testnet app (owner decision, December 2026); [Netlify](#netlify-free-plan--free-upstash-redis) stays supported as the alternative. The app runs as one Cloudflare Worker, built with the [OpenNext adapter](https://opennext.js.org/cloudflare). If any step asks for a credit card or a paid plan, stop and leave it.

Run everything from `app/` with Node 22.19 or newer. The settings are in `app/wrangler.jsonc` and `app/open-next.config.ts`; there is no platform variable to set.

1. **Account.** Sign up at https://dash.cloudflare.com/sign-up (Free plan). Open **Workers & Pages** once and choose your `workers.dev` subdomain. The site address will be `https://crewturn.<subdomain>.workers.dev`.
2. **Redis.** Create the free Upstash database ([step 2 of the Netlify section](#2-free-upstash-redis-off-chain-metadata-store)). Without it, saving a circle answers HTTP 503.
3. **Public values.** Create `app/.env.production.local` (gitignored) with the `NEXT_PUBLIC_*` values of [Environment variables](#3-environment-variables), and `NEXT_PUBLIC_APP_URL=https://crewturn.<subdomain>.workers.dev`. **Never put a secret in this file or in any other `app/.env*` file:** OpenNext copies their contents into the Worker. `cf:build` stops and names the setting if it finds one.
4. **Deploy.**

   ```sh
   npm ci
   npx wrangler login      # opens the browser; only you can do this
   npm run cf:deploy       # builds and deploys
   ```

5. **Secrets.** Each command asks for the value and stores it encrypted at Cloudflare. It applies at once, without a new build.

   ```sh
   npx wrangler secret put UPSTASH_REDIS_REST_URL
   npx wrangler secret put UPSTASH_REDIS_REST_TOKEN
   ```

   Optional sponsorship: set a spending cap at the provider, then `PAYMASTER_FORWARDER_ADDRESS`, `PAYMASTER_DAILY_EXECUTION_BUDGET` and `PAYMASTER_URL` the same way, and `PAYMASTER_API_KEY` **last**: sponsorship starts the moment the key is stored, with the default budget if none is set ([Paymaster](#paymaster-sponsorship-apipaymaster-and-shared-rate-limiting)). Leave `BLOCKED_COUNTRIES` and `GEO_MISSING_POLICY` unset.

After changing a `NEXT_PUBLIC_*` value or `CSP_SCRIPT_POLICY`, run `npm run cf:deploy` again: those are read at build time. Building from Git (Cloudflare Workers Builds) is not tested; it would need the `NEXT_PUBLIC_*` values both as build variables and as Worker variables, because the server reads them at runtime too.

**Local check without an account:** create `app/.env.production.local` as in step 3 (without it every page answers HTTP 500), run `npm run cf:preview`, then open http://localhost:8791. Local-only server values go in `app/.dev.vars` (gitignored).

### Check after the deploy

```sh
SITE=https://crewturn.<subdomain>.workers.dev
curl -sI $SITE/ | grep -iE '^(HTTP|x-frame-options|x-content-type-options|referrer-policy|strict-transport-security|permissions-policy|content-security-policy):'
curl -s -o /dev/null -w '%{http_code}\n' -H 'CF-IPCountry: IN' $SITE/
curl -s $SITE/api/stats
```

- The first command shows `200` and each header exactly once; `content-security-policy` contains a `'nonce-…'` that changes on every request.
- The second still shows `200` (or Cloudflare refuses the request): a visitor cannot choose their country.
- `/`, `/create` and an invite link open in a browser without `Refused to …` messages in the console, and creating a circle saves its name.
- Optional, with a VPN exit in India, Ghana or South Africa: pages redirect to `/blocked` and `/api/stats` answers `451`.
- If everyone lands on `/blocked`, check that `main` in `app/wrangler.jsonc` is still `cloudflare/worker.ts`. Do not work around it with `GEO_MISSING_POLICY=allow`.

### Free-plan limits to watch

Numbers from [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), read on 2026-12-22.

- **CPU time: 10 ms per request.** This is the tight one. Local measurements on an Apple M4 were 3-6 ms for a page and about 120-130 ms for the first request of a new instance; Cloudflare's servers can be slower. Cloudflare tolerates occasional overruns, but if visitors see **Error 1102**, look at **Workers → crewturn → Metrics** (`Exceeded CPU limit`). The fix is the paid plan or Netlify, so decide that before inviting users.
- **50 outgoing calls per request.** `/api/stats` used 35 with the 4 circles on Sepolia. With more circles it will fail and show "Could not read on-chain stats" (never wrong numbers).
- **100,000 Worker requests per day.** Hashed bundles and icons do not count.
- **Size: 64 MiB uncompressed.** The Worker is about 9.5 MiB (2.1 MiB compressed).

### How the country block works there

`app/cloudflare/worker.ts` wraps the whole app and runs `src/lib/cloudflareGate.ts` before anything else, on every address of the Worker. The country comes only from `request.cf.country`, which Cloudflare attaches and a visitor cannot send; unknown (`XX`) and Tor (`T1`) count as missing and are blocked. The client IP for rate limits comes only from `CF-Connecting-IP`, which Cloudflare sets. The proxy (`src/proxy.ts`) checks the country a second time and blocks everyone if the wrapper did not run. Preview URLs are switched off. Only `/_next/static/*` and `/icons/*` are served without the Worker; they hold no user data and are exempt from the block on Netlify too.

If you add your own domain, add it to the Worker as a **Custom Domain** (not a Route, which can be set to bypass the Worker when the daily limit is reached), turn on **Always Use HTTPS**, and update `NEXT_PUBLIC_APP_URL`.

## Netlify (free plan) + free Upstash Redis

The alternative to [Cloudflare](#cloudflare-free-plan) (Vercel support was removed on 2026-12-02). Everything below uses free plans only. If any step asks for a credit card or a paid plan, stop and leave it. Platform details (geo source, rate-limit client key, detection): [notes/netlify-hosting.md](notes/netlify-hosting.md). Official docs: [deploy from a repository](https://docs.netlify.com/start/quickstarts/deploy-from-repository/), [environment variables](https://docs.netlify.com/build/environment-variables/get-started/), [Next.js on Netlify](https://docs.netlify.com/build/frameworks/framework-setup-guides/nextjs/overview/), [Upstash Redis getting started](https://upstash.com/docs/redis/overall/getstarted).

The repo-root `netlify.toml` sets the base directory (`base = "app"`), the build command (`npm run build`), the publish directory (`.next`, relative to `app`), Node 22 (`NODE_VERSION = "22"`) and the edge function `country-gate` (`app/netlify/edge-functions/country-gate.ts`) on `/*`, which enforces the country block. Netlify installs the Next.js adapter (OpenNext, automatic for Next.js 13.5+) by itself, so there is no `[[plugins]]` entry. The app detects Netlify by itself; there is no platform variable to set. Do not change the build settings Netlify shows on import.

### 1. Netlify account and project

1. Open https://app.netlify.com/signup and sign up with your GitHub account. Choose the **Free** plan (300 credits/month with a hard limit; "You'll never be charged for the Free plan").
2. In the dashboard choose **Add new project** → **Import a Git repository** → **GitHub**, follow the authorization prompts, and pick `binharold/altinginibe`.
   - If the repo is not in the list, select **Configure Netlify on GitHub** and grant the Netlify GitHub App access to `binharold/altinginibe` ("Only select repositories" is enough). Access can be changed later at https://github.com/settings/installations. ([Repository permissions](https://docs.netlify.com/build/git-workflows/repo-permissions-linking/))
3. Keep the detected settings (they come from `netlify.toml`) and deploy. The project gets an address `https://<name>.netlify.app`; you can change `<name>` in the project settings. Until the variables of step 3 are set and the site is redeployed, every page answers HTTP 500 ("Mock wallet mode is disabled in production"): without `NEXT_PUBLIC_WALLET_MODE` the app would fall back to its simulated mode, which a production build refuses. That is expected.

### 2. Free Upstash Redis (off-chain metadata store)

Redis is also the shared counter for rate limits and for the paymaster's per-account sponsorship quota. If sponsorship is ever turned on (`PAYMASTER_API_KEY`), it needs Redis: without it, or while Redis is failing, sponsored transactions answer 503 (by design, so the daily budget holds across server instances).

Circle names, home time zones, invite-code hashes and display names live off-chain. Netlify functions have no persistent disk, so the app needs a Redis REST store there. Design: `docs/notes/metadata-store.md`.

1. Open https://console.upstash.com and sign up (GitHub, Google, Amazon or email).
2. On the **Redis** tab, click **+ Create Database**. Enter a name (for example `crewturn`), pick a primary region close to your users, click **Next**, select the **Free** plan, and create it. The free plan allows one database (250 MB, 500K commands per month).
3. Open the database → **Connect** section → **REST** tab. Copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (the standard token, not the read-only one).

### 3. Environment variables

In Netlify: **Site configuration** (or **Project configuration**) → **Environment variables** → **Add a variable**. Add each variable for all deploy contexts and ensure the **Functions** scope is included (on the Free plan you cannot choose scopes: every variable applies to All scopes — Builds, Functions, Runtime, Post processing; on Pro+, select a scope that includes **Functions**). Both Builds and Functions are needed: `NEXT_PUBLIC_*` values are compiled into the browser bundle at build time, and the server-only values are read by functions at request time. Do not put these in `netlify.toml`: variables declared there only get the Builds and Post processing scopes.

Public values for the current Sepolia deployment (not secrets; same values as [Sepolia deployment](../README.md#sepolia-deployment), `app/.env.example` and `docs/STATUS.md`):

```dotenv
NEXT_PUBLIC_WALLET_MODE=starkzap
NEXT_PUBLIC_STARKNET_NETWORK=sepolia
NEXT_PUBLIC_STARKNET_RPC_URL=https://api.zan.top/public/starknet-sepolia/rpc/v0_10
NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83
NEXT_PUBLIC_USDC_TOKEN_ADDRESS=0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0
NEXT_PUBLIC_VAULT_CLASS_HASH=0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f
NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511
NEXT_PUBLIC_APP_URL=https://<name>.netlify.app
```

`NEXT_PUBLIC_APP_URL` is your own project address from step 1, with `https://` and no trailing slash. It is used to build invite links.

Server-only values (never prefix with `NEXT_PUBLIC_`; Netlify can mark them as secret):

```dotenv
# Off-chain metadata store AND shared rate limiter (/api/circles/**, /api/paymaster)
UPSTASH_REDIS_REST_URL=<REST URL from Upstash>
UPSTASH_REDIS_REST_TOKEN=<REST token from Upstash>
# Optional: gasless sponsorship through /api/paymaster.
# Set PAYMASTER_FORWARDER_ADDRESS BEFORE PAYMASTER_API_KEY (take it only from AVNU's official source).
PAYMASTER_FORWARDER_ADDRESS=<AVNU Sepolia forwarder address>
PAYMASTER_API_KEY=<paymaster key>
PAYMASTER_URL=<paymaster endpoint>
# Optional: sponsored executions per UTC day for the whole site (default 500; 0 pauses them).
PAYMASTER_DAILY_EXECUTION_BUDGET=<number>
```

Before you set `PAYMASTER_API_KEY`, also set a spending cap in the paymaster provider's own dashboard. The app's daily budget is counted in Redis and refuses sponsored executions (HTTP 503) when Redis is missing or failing, but the provider's cap is the outer limit on real cost.

Leave `BLOCKED_COUNTRIES` unset to keep the default `IN,GH,ZA`. If you set it (or `GEO_MISSING_POLICY`), use **All scopes** so both the edge function and the server functions see it. Write two-letter codes separated by commas (for example `IN,GH,ZA,PK`). A valid list replaces the default, so always keep `IN,GH,ZA` in it. If any entry is malformed, the valid entries are added to `IN,GH,ZA` and a warning is logged once, so a typo never unblocks a default country. Do not set `PAYMASTER_ALLOW_SELF_HOSTED`, `ALLOW_MOCK_IN_PRODUCTION`, `METADATA_STORE`, `METADATA_FILE` or `OFFCHAIN_SEED_FILE` on Netlify.

### 4. Redeploy and check

Environment variable changes only take effect after a new build. Go to **Deploys** → **Trigger deploy** and choose the option that clears the cache and deploys (shown as "Clear cache and deploy"). Always use the cleared-cache option after changing any `NEXT_PUBLIC_*` value, because those values are baked into the build.

Success check: `https://<name>.netlify.app/?circle=0x602ee971db2ecf42ad9926d527bcc1a3391ab63796ab9e0dc0ec432bc9c8c8a` shows the demo circle with **25 USDC/week**. Creating a circle and saving its name should then succeed.

### After the first Netlify deploy

Check each item after the first real deploy:

- **(a) Allowed country:** from an allowed country, the home page (`/`) and an invite `/join` link load normally (not `/blocked`). Invite links use your `https://<name>.netlify.app` address (from `NEXT_PUBLIC_APP_URL`), and creating a circle does not show `metadata store not configured`.
- **(b) Blocked page:** `/blocked` loads cleanly.
- **(c) Optional VPN check (`IN`, `GH` or `ZA`):** with a VPN exit in India, Ghana or South Africa, pages redirect to `/blocked` and `/api/paymaster` returns HTTP `451`.
- **(d) If everyone is redirected to `/blocked`:** check that the deploy is from the latest `main` and that `country-gate` appears in the deploy's Edge Functions list. Do not work around this with `GEO_MISSING_POLICY=allow`.
- **(e) If gasless (sponsored) transactions return HTTP `429` for everyone:** open **Netlify → Logs → Functions** and look for the text `[paymaster] Netlify edge meta header is not bound to this request`; it means the edge and server request IDs differ — record it as a bug to fix.
- **(f) Optional API 404 check:** `curl -s -i -X POST -H 'content-type: application/json' --data '{}' https://<name>.netlify.app/api/circles/0x0123abc/view | head -5` returns HTTP `404`. A JSON body (`{"error":"Not found."}`) or the HTML not-found page are both fine: the app reads the status code, so a wrong invite is still handled as "not found" (finding F1 in the [archived local smoke note](archive/notes/netlify-local-smoke-2026-11-29.md)). Record which one you saw.
- **(g) Security headers check (no duplicates):** run `curl -sI https://<site>/` and verify that each security header (`x-frame-options`, `x-content-type-options`, `referrer-policy`, `strict-transport-security`, `permissions-policy`, `content-security-policy`, `content-security-policy-report-only`) appears **exactly once**. The report-only line holds the page script policy with a `'nonce-…'` that changes on every request ([Page script policy](#page-script-policy-csp_script_policy)):

  ```sh
  curl -sI https://<site>/ | grep -iE '^(x-frame-options|x-content-type-options|referrer-policy|strict-transport-security|permissions-policy|content-security-policy(-report-only)?):'
  ```

### Page script policy (`CSP_SCRIPT_POLICY`)

Every page response carries a script policy with a fresh nonce (`src/proxy.ts`, `src/lib/securityHeaders.ts`; A-5). Scripts run only with that nonce, which Next.js puts on its own scripts, or when such a script loads them (`'strict-dynamic'`). Inline scripts, inline event handlers and `eval` are not allowed. API responses keep only the static headers.

- **Default: enforced** (since 2026-12-04, audit finding 14: invite codes sit in `localStorage`, so an injected script must not run). `curl -sI https://<site>/` shows `content-security-policy:` with the `'nonce-…'` policy. A blocked script shows `Refused to execute ...` in the console. There is no report endpoint.
- **Phone test:** during the phone passkey test (Cartridge sign-in, create, join, pay), watch the console for `Refused to ...` messages.
- **Roll back:** if sign-in or a payment stops working because of the policy, set `CSP_SCRIPT_POLICY` = `report` (server-only, exactly that word) and choose **Trigger deploy** → **Clear cache and deploy**. The value is read at build time. The browser then only logs `[Report Only] Refused to ...` and blocks nothing. Remove the variable again once the cause is fixed.

### Troubleshooting

- **Everyone lands on `/blocked`.** The country block fails closed in production when no trusted geo data is present. On Netlify the `country-gate` edge function reads Netlify's own geo data; see [notes/netlify-hosting.md](notes/netlify-hosting.md) for how it is detected and which data is trusted. Check that the site is deployed from this repo with `netlify.toml` (not a manual upload of a build folder) and that the deploy log lists `country-gate`. Do not "fix" it with `GEO_MISSING_POLICY=allow`: that would let blocked countries through whenever geo data is missing. Visitors from `IN`, `GH` and `ZA` (or the `BLOCKED_COUNTRIES` list) are blocked on purpose; a VPN exit in one of those countries is blocked too.
- **HTTP 503 `metadata store not configured`.** On Netlify, metadata writes need a complete Upstash pair. Check that both `UPSTASH_REDIS_REST_URL` (starting with `https://`) and `UPSTASH_REDIS_REST_TOKEN` are set, have no extra spaces or quotes, are not prefixed with `NEXT_PUBLIC_`, and are saved with **All scopes** (which includes Functions). Then trigger a new deploy. The app never falls back to an ephemeral file on Netlify.
- **Paymaster 501 or 503 (`/api/paymaster`).** Sponsorship is off unless both `PAYMASTER_API_KEY` and `PAYMASTER_URL` are set as server-only variables: `GET /api/paymaster` reports `{ "sponsored": false }` and sponsored calls answer 501 `Paymaster sponsorship is not configured.` Set both and redeploy. A 503 means Redis is missing or failing (the daily budgets are counted there). A 429 means a rate limit (wait a minute) or a daily budget is used up (the reply says which). Details: [Paymaster sponsorship](#paymaster-sponsorship-apipaymaster-and-shared-rate-limiting) and [notes/netlify-hosting.md](notes/netlify-hosting.md).
- **App shows old addresses or mock mode.** A `NEXT_PUBLIC_*` value changed but the build cache was reused. Use **Trigger deploy** → clear cache and deploy.
- **"history unavailable" for join requests, late flags or payouts.** `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511` is missing; add it and clear cache and deploy.

## Environment variable reference

Every variable the app reads, with the template in `app/.env.example` (a Vitest check keeps the three lists in step). "Build" values are baked in by `npm run build`, so change them and then build again (Cloudflare: `npm run cf:deploy`; Netlify: **Clear cache and deploy**); "runtime" values are read by the server on each request (Cloudflare: `wrangler secret put`). Only `NEXT_PUBLIC_*` values reach the browser, plus the two build flags marked below; no secret may ever get a `NEXT_PUBLIC_` name.

| Variable | Read | Cloudflare or Netlify (Sepolia) |
| --- | --- | --- |
| `NEXT_PUBLIC_WALLET_MODE`, `NEXT_PUBLIC_STARKNET_NETWORK`, `NEXT_PUBLIC_STARKNET_RPC_URL`, `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS`, `NEXT_PUBLIC_USDC_TOKEN_ADDRESS`, `NEXT_PUBLIC_VAULT_CLASS_HASH`, `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK`, `NEXT_PUBLIC_APP_URL` | build, browser and server | required: values in [step 3](#3-environment-variables) |
| `NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS`, `NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH`, `NEXT_PUBLIC_SAVINGS_FACTORY_DEPLOY_BLOCK` | build | optional, all three or none: date-locked savings circles (Sepolia values in `app/.env.example`) |
| `NEXT_PUBLIC_INVITE_TICKETS` | build | leave empty: V2 is not deployed on Sepolia ([V2 invite tickets](#v2-invite-tickets-next_public_invite_tickets-off-by-default)) |
| `NEXT_PUBLIC_PRIVATE_MODE` | build | leave empty (STRK20 beta, off by default; [STRK20_PRIVATE_MODE.md](STRK20_PRIVATE_MODE.md)) |
| `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_COLOR` | build | optional white-label ([WHITE_LABEL.md](WHITE_LABEL.md)) |
| `NEXT_PUBLIC_RAMP_PROVIDER` | build | leave empty; `mock` is a testnet demo that mints test USDC, `ramp-network` is mainnet buy-only and refuses testnet ([RAMPS.md](RAMPS.md)) |
| `NEXT_PUBLIC_RAMP_NETWORK_APP_ID` | build | leave empty; Ramp Network's public client-side `hostApiKey` (publishable ID, not a secret; only used when `NEXT_PUBLIC_RAMP_PROVIDER=ramp-network` on mainnet together with an `https://` `NEXT_PUBLIC_APP_URL`) |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | runtime, server only (secret) | required ([step 2](#2-free-upstash-redis-off-chain-metadata-store)) |
| `PAYMASTER_FORWARDER_ADDRESS`, `PAYMASTER_API_KEY`, `PAYMASTER_URL`, `PAYMASTER_DAILY_EXECUTION_BUDGET` | runtime, server only (key is secret) | optional sponsorship ([Paymaster](#paymaster-sponsorship-apipaymaster-and-shared-rate-limiting)) |
| `BLOCKED_COUNTRIES`, `GEO_MISSING_POLICY` | runtime, edge gate and server | leave unset (default `IN,GH,ZA`, fail closed) |
| `CSP_SCRIPT_POLICY` | build, server | leave unset; `report` only as a rollback ([Page script policy](#page-script-policy-csp_script_policy)) |
| `ALLOW_MOCK_IN_PRODUCTION` | build, browser and server | never on a public site; `1` only for a private mock preview on devnet or Sepolia |
| `PAYMASTER_ALLOW_SELF_HOSTED`, `METADATA_STORE`, `METADATA_FILE`, `OFFCHAIN_SEED_FILE` | runtime, server | never on Cloudflare or Netlify (local trials, devnet demo data) |

Local production check without an account (Node 22, from `app/`): export the public values of step 3, run `npx next build`, then `GEO_MISSING_POLICY=allow METADATA_STORE=memory npx next start -p 3000`. Without `GEO_MISSING_POLICY=allow` every page redirects to `/blocked` and `/api/*` answers 451, because off Cloudflare and Netlify no country is trusted ([notes/netlify-hosting.md](notes/netlify-hosting.md)).

## Off-chain metadata store (Redis)

Circle names, home time zones, invite-code hashes and display names live off-chain. Locally they go to `app/.data/circles.json`. Cloudflare and Netlify have no persistent disk, so the app needs the Upstash Redis REST pair there (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`; see [how to create it](#2-free-upstash-redis-off-chain-metadata-store)). Without a complete pair, every metadata write there answers HTTP 503 `metadata store not configured`. Design: `docs/notes/metadata-store.md`.

**Required for the current Sepolia factory:** set the public variable `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=18866511` together with the other `NEXT_PUBLIC_*` chain values (RPC URL, factory, token, vault class hash). Connecting Redis does not replace it, because metadata records only carry this same bound. Without it, organizers may not see pending join requests (R5-C-01). For a new factory deployment, use that factory's deploy block instead.

Local dev, devnet and tests keep the JSON file store unless the two variables are set. The URL must be `https://` (plain `http://` only for `localhost`/`127.0.0.1`).

## Paymaster sponsorship (`/api/paymaster`) and shared rate limiting

Server-proxied gasless sponsorship requires server-only variables (never prefix with `NEXT_PUBLIC_`):

- `PAYMASTER_FORWARDER_ADDRESS`: the AVNU Sepolia forwarder contract address (or comma-separated forwarder addresses). Without it, `paymaster_executeTransaction` is refused by design (fail closed) whenever the signed SNIP-9 `Caller` is not `ANY_CALLER`. Take the address only from AVNU's official source, and set it **before** `PAYMASTER_API_KEY`.
- `PAYMASTER_API_KEY`: paymaster API key (read only by `/api/paymaster` on the server).
- `PAYMASTER_URL`: paymaster RPC endpoint URL.

**Shared rate limiting (`app/src/lib/rateLimit.ts`):** `/api/circles/**` and `/api/paymaster` enforce fixed-window rate limits (per-client IP, per-vault where applicable, and an overall cap for paymaster) using Redis REST so counts hold across serverless instances. `rateLimit.ts` reads the same server-only Redis pair as the metadata store (never `NEXT_PUBLIC_`):

- `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

Without a complete Redis pair (or if a Redis call fails), `rateLimit.ts` falls back to a **per-instance in-memory limit** (logged once per process).

**On Cloudflare and Netlify (detected automatically):** `/api/paymaster` enforces a per-client rate limit (30 requests / 60 s), keyed on the client IP that our own gate takes from the platform, alongside an overall sponsor cap (120 requests / 60 s). Client forwarding headers (`x-forwarded-for`, `x-real-ip`) are never trusted. Which data is trusted: [notes/netlify-hosting.md](notes/netlify-hosting.md).

**Elsewhere (self-hosted / local):** Because all clients there share one process-wide bucket (so one client could exhaust quota for others), `/api/paymaster` refuses sponsorship with HTTP 503 by default and `GET /api/paymaster` reports `{ "sponsored": false }`. Local devnet mode pays fees from predeployed accounts and does not use `/api/paymaster`.

To test `/api/paymaster` locally, set the server-only opt-in (never `NEXT_PUBLIC_`):

```sh
PAYMASTER_ALLOW_SELF_HOSTED=1
```

Never enable `PAYMASTER_ALLOW_SELF_HOSTED=1` on a public self-hosted server without an upstream trusted ingress enforcing per-client rate limits.

Sponsored executions count two budgets in Redis only (no in-memory fallback): 100 per account per UTC day, and `PAYMASTER_DAILY_EXECUTION_BUDGET` (default 500) for the whole deployment. Without Redis they are refused with HTTP 503. The single exception is a local trial: `PAYMASTER_ALLOW_SELF_HOSTED=1` in a non-production build (`npm run dev`), never on Cloudflare or Netlify, where one process counts in memory.

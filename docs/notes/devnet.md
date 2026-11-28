# Local devnet smoke test

From the repository root, run `./scripts/devnet-smoke.sh`. Each step prints PASS after its assertions succeed. A failing step prints FAIL and exits nonzero. Run `shellcheck scripts/devnet-smoke.sh` to lint the script.

The fixture creates two monthly circles with three members and a contribution of 1.25 mock USDC each. The test checks the first vault's organizer, token, member count, contribution, period, Forming phase and round zero. It mints 1,250,000 base units to the organizer, reads the balance and decimals, and checks the Phase 0 revert reason for `contribute(1)`.

## Versions used

Scarb and Cairo 2.22.0, sncast 0.65.0, starknet-devnet 0.12.0 and OpenZeppelin Cairo 4.0.1. The host used Bash 3.2.57, curl 8.7.1, jq 1.7.1, Python 3.15.2 and ShellCheck 0.11.0.

## Decisions

- Seed 42 and one predeployed account give every run a fresh, funded organizer.
- Port zero lets the OS assign a free loopback port. Every RPC operation targets the instance started by this script.
- The script passes the temporary account alias with `--account smoke --accounts-file` and sets the local RPC with `--url`. The local TESTNET chain ID uses the sncast account namespace `alpha-sepolia`. [Foundry 0.65.0 devnet integration](https://github.com/foundry-rs/starknet-foundry/blob/v0.65.0/docs/src/starknet/integration_with_devnet.md)
- A private temporary directory holds the devnet log and account file. The exit trap stops the node and deletes the directory.
- Two identical factory invocations exercise the factory salt. Each receipt supplies the vault address emitted by the factory for this organizer.
- Raw ABI felts preserve address precision and expose both limbs of the token balance.

## Proposed verification target

Add an opt-in `e2e` argument to `scripts/verify.sh`. After the standard checks pass, `./scripts/verify.sh e2e` should run `scripts/devnet-smoke.sh` and propagate its exit status. The default invocation should run the standard checks alone.

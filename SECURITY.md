# Security policy

Altinginibe is a testnet MVP: Starknet Sepolia and local starknet-devnet only, with a mock USDC
token. There is no mainnet deployment and no real money in it. The contracts have no admin key,
no upgrade and no sweep function (see [AGENTS.md](AGENTS.md), product red line 1), so a contract
bug cannot be patched in a deployed vault. Please report problems privately.

## Reporting a vulnerability

- Use GitHub's private vulnerability reporting on this repository (**Security** tab, **Report a
  vulnerability**) where it is enabled. If it is not, contact the repository owner through GitHub
  and ask for a private channel first.
- Do not put details in a public issue, pull request, discussion or commit.
- Please include the affected file or contract function, the commit, steps to reproduce on a local
  devnet or Sepolia, and the impact you expect.
- Test only on a local starknet-devnet (`scripts/verify.sh e2e`) or on your own Sepolia test circle
  with mock USDC. Never test against other people's circles, and never on mainnet.

## Scope

In scope:

- `contracts/` (`CircleFactory`, `CircleVault`, `SavingsVault`): any way to move tokens outside the
  rules in [docs/CONTRACT_INTERFACE.md](docs/CONTRACT_INTERFACE.md), change a payout recipient, or
  lock funds.
- `app/` server routes: the metadata API (`/api/circles/**`), the paymaster proxy
  (`/api/paymaster`), the country gate and the rate limits. This includes anything that lets the
  server or an API key sign for a user, or spend the sponsor budget without the account's own
  signature.
- `app/` client code: anything that makes a wallet sign a call or message the user did not ask for.

Out of scope:

- Denial of service by volume.
- Social engineering.
- Findings that need an already compromised device or browser.
- Bugs in third-party wallets and SDKs. Report those upstream, and tell us if our integration is
  affected.

## What to expect

- This is a small project. Reports are handled on a best-effort basis, and there is no bug bounty.
- An app fix ships as a normal change.
- A contract fix needs a new deployment, because deployed vaults are immutable by design.
- Earlier security reviews and their outcomes are listed in
  [docs/reviews/README.md](docs/reviews/README.md).

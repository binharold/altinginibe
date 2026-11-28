# F0-C contract handoff

## Decisions

- Use the current stable user-local tool releases. The interactive Starkup installer defaults to its compatible set, so the two outdated binaries were updated from upstream release archives and the existing matching devnet install was reused. The official installer command is `curl --proto '=https' --tlsv1.2 -sSf https://sh.starkup.sh | sh`. [Starkup](https://github.com/software-mansion/starkup)
- Pin Scarb/Cairo 2.22.0, Starknet Foundry (snforge and sncast) 0.65.0, starknet-devnet 0.12.0 and Universal Sierra Compiler 2.11.0 in contracts/.tool-versions. [Scarb](https://github.com/software-mansion/scarb/releases/tag/v2.22.0), [Foundry](https://github.com/foundry-rs/starknet-foundry/releases/tag/v0.65.0), [devnet](https://github.com/starknet-io/starknet-devnet/releases/tag/v0.12.0), [USC](https://github.com/software-mansion/universal-sierra-compiler/releases/tag/v2.11.0)
- Pin starknet and assert_macros 2.22.0, OpenZeppelin Cairo 4.0.1 and snforge_std 0.65.0. Commit Scarb.lock for reproducible dependency resolution. [OpenZeppelin documentation](https://docs.openzeppelin.com/contracts-cairo), [release](https://github.com/OpenZeppelin/cairo-contracts/releases/tag/v4.0.1)
- Use fixed 7-day and 30-day periods, a 24-hour grace window and local-time display.
- After start, allow exit only before the member's own slot. Preserve current obligations, skip the forfeited slot and keep everyone else's original dates.
- Keep the organizer separate from the roster until approved. MVP fees are zero.
- Follow the circle rules in the [contract interface](../CONTRACT_INTERFACE.md) and the organizer-controlled model in the [RFP](https://strk20.starknet.io/rfp/savings-circle-vaults).

## Status

- Phase 0 began at main commit 89254e3. No prior phase was required.
- Factory deployment, immutable vault config, read methods and public-mint test ERC-20 work in the Foundry test VM. Vault mutations are deliberately disabled with NOT_IMPLEMENTED.
- From contracts/, `scarb fmt`, `scarb fmt --check`, `scarb build` and `snforge test` passed. Three tests passed, zero failed or ignored. A separate local devnet RPC health check returned SN_SEPOLIA.
- Sepolia deployer account created locally as circle-f0. Directory permissions are 0700 and the account file is 0600 under ~/.altinginibe-secrets/. No deployment transaction was submitted.
- Public address: `0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30`.

## Morning todo

1. Open the [Starknet Sepolia faucet](https://starknet-faucet.vercel.app/), connect your own GitHub account, select Sepolia STRK and request test funds for `0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30`. The faucet requires GitHub sign-in. Check the address on [Sepolia Voyager](https://sepolia.voyager.online/contract/0x00037b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30). Deployment belongs to a later phase.
2. Have a different account review the [contract branch](https://github.com/binharold/altinginibe/tree/ai-panel/f0-c-contracts), including the factory deployment and interface invariants. Independent review remains pending.
3. Implement the vault lifecycle and run the outstanding [test checklist](../CONTRACT_INTERFACE.md#verification-checklist) and devnet end-to-end flow in the implementation phase.

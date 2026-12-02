<img src="app/public/icons/icon-192.svg" alt="" width="56" height="56">

# Crewturn

**Savings circles on Starknet.** Crewturn gives groups that already save together a place to agree on the schedule, track contributions and see whose payout is next. Members confirm the rules on-chain, and a dedicated Cairo vault enforces them.

**Testnet MVP** · A two-member circle completed both payout rounds on Starknet Sepolia using mock USDC. The vault finished with a zero balance. [Completed vault](https://sepolia.voyager.online/contract/0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55) · [Final payout](https://sepolia.voyager.online/tx/0x015a47febcc4c4b59327b079f3031616d0bf2f374cb94ac1b7f9d6feff404e65)

[Run the demo](#quickstart) · [Sepolia deployment](#sepolia-deployment) · [Security model](#security-model) · [Documentation](#documentation)

## How it works

An organizer invites the group and proposes a contribution schedule. Every approved member confirms it on-chain before the circle starts.

| Mode | What members agree to | How funds are released |
| --- | --- | --- |
| **Rotating savings** | Weekly or monthly contributions and a fixed payout order | Each round pays its designated recipient. The final contribution can release the payout in the same transaction. Partial rounds can be settled after the grace period. |
| **Date-locked savings** | A contribution schedule and one shared unlock date | Each member can receive their own accumulated savings after the unlock date. |

The mobile web app shows contribution status and deadlines in each viewer’s time zone. It supports English, Urdu and Tagalog, with configurable branding for partner deployments. [White-label guide](docs/WHITE_LABEL.md) · [StarkWare savings-circle idea](https://strk20.starknet.io/rfp/savings-circle-vaults)

## Quickstart

From the repository root, install the pinned tools and start the local demo.

```bash
scripts/setup.sh
scripts/demo.sh
```

Open [localhost:3000](http://localhost:3000) and use **Acting as** to switch between organizer and member test accounts. The demo starts a local Starknet devnet with mock USDC and three sample circles in forming, active and completed states. Press `Ctrl+C` to stop the app and devnet. [Demo setup and port overrides](docs/DEPLOY.md#one-command-local-demo)

### Verification

```bash
scripts/verify.sh             # Contract, app and shell checks
scripts/verify.sh e2e         # Local devnet and browser flows
```

Use `contracts`, `app` or `browser` as the argument to run a narrower check. [Latest results](docs/STATUS.md#latest-verified-results-main)

## Sepolia deployment

Crewturn’s Sepolia deployments use mock USDC. The rotating circle completed both rounds on-chain. The date-locked vault is also deployed and its funding flow has been verified on Sepolia. The app supports both modes, with the date-locked release covered end to end on local devnet. [Deployment status and transaction history](docs/STATUS.md)

| Configuration | Sepolia value |
| --- | --- |
| `NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS` | [Rotating circle factory](https://sepolia.voyager.online/contract/0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83) |
| `NEXT_PUBLIC_USDC_TOKEN_ADDRESS` | [MockUSDC](https://sepolia.voyager.online/contract/0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0) |
| `NEXT_PUBLIC_VAULT_CLASS_HASH` | [CircleVault class](https://sepolia.voyager.online/class/0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f) |
| `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` | `18866511` |

For the date-locked mode, see the [savings factory configuration](docs/DEPLOY.md#savings-factory-on-sepolia). The optional round keeper can submit settlement and release transactions for eligible rotating rounds using the contract’s fixed recipient. [Round keeper guide](docs/DEPLOY.md#round-keeper-scriptskeepersh)

### Sepolia read-only screenshots

<table>
  <tr>
    <th>Forming circle</th>
    <th>Active rotating round</th>
  </tr>
  <tr>
    <td><img src="docs/assets/sepolia/home-forming-istanbul.png" alt="Mobile view of a forming circle with its member and contribution summary" width="250"></td>
    <td><img src="docs/assets/sepolia/home-active-istanbul.png" alt="Mobile view of an active circle with payout timing and contribution status" width="250"></td>
  </tr>
</table>

These screenshots show deployed test circles in a read-only browser check. [Capture notes](docs/archive/notes/sepolia-passkey-and-ui.md)

### Demo video

Run `scripts/make-demo-video.sh` to record the local flow. The script writes captioned outputs to `demo-output/`. [Recording guide](docs/notes/demo-recording.md) · [Walkthrough script](docs/DEMO_SCRIPT.md)

## Architecture

| Path | Purpose |
| --- | --- |
| [`contracts/`](contracts/) | Immutable Cairo vaults and factories, built with Scarb, Starknet Foundry and OpenZeppelin Cairo |
| [`app/`](app/) | Next.js PWA with localized screens, Starkzap and Cartridge passkey integration, and signed off-chain metadata |
| [`scripts/`](scripts/) | Local setup, verification, deployment, round settlement and demo tools |
| [`docs/`](docs/) | Contract interface, deployment guides and review findings |

Cartridge provides sponsorship for its wallet flow. Real-device passkey and sponsorship verification on Sepolia is tracked in the project status. The optional STRK20 privacy integration is a testnet beta and is disabled by default. [Open items](docs/STATUS.md#open-items) · [STRK20 notes](docs/STRK20_PRIVATE_MODE.md)

## Security model

- **Rules govern payouts.** The organizer proposes the schedule and approves members. The vault has no administrator, upgrade path or sweep function. Crewturn’s backend cannot sign for users.
- **Groups are invite-only in the app.** On-chain activity remains public. The mobile app has a configurable country gate.
- **The MVP is free.** The vault has no yield, bidding, lottery or percentage-based fees. Rotating circles rely on trust between members to keep contributing after their own payout.

The project operates on devnet and Sepolia with test tokens. [Contract rules](docs/CONTRACT_INTERFACE.md) · [Security reviews](docs/reviews/README.md) · [Report a vulnerability](SECURITY.md)

## Documentation

| Start here | What it covers |
| --- | --- |
| [Project status](docs/STATUS.md) | Verified milestones, deployment evidence and open items |
| [Deployment guide](docs/DEPLOY.md) | Local devnet, Sepolia, hosting and operations |
| [Contract interface](docs/CONTRACT_INTERFACE.md) | Contract entrypoints, events and errors |
| [Project plan](docs/PLAN.md) and [decisions](docs/DECISIONS.md) | Scope and architecture rationale |
| [Seed Grant draft](docs/GRANT_DRAFT.md) | Application material and three-month plan |

## License

[MIT](LICENSE)

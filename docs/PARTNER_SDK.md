# Partner client (white-label API, version 1)

`app/src/lib/partner/index.ts` is a typed client for a licensed partner's own app or backend. It is a thin layer over the same pinned reads and call builders this app uses. It is written for the RFP's white-label rail (see [WHITE_LABEL.md](WHITE_LABEL.md)).

## Trust boundary

- **It never takes a private key and never signs.** Every write returns a list of unsigned calls. The member's own wallet signs them (Cartridge passkey, or any Starknet account). A partner backend must not sign for members either (AGENTS.md trust boundary).
- **No custody.** It cannot move money anywhere the vault rules do not already allow. The vault pays only a round's fixed recipient or, in savings mode, a member's own savings.
- **Pinned circles only.** `verifyCircle` accepts a vault only if:
  - the configured factory registered it;
  - it has the pinned class hash;
  - it reports the same factory and token.
  `readCircle` refuses everything else.
- **Test networks only.** `devnet` and `sepolia`; mainnet is refused.
- **On-chain state only.** Member names stay behind the invite code in the app's metadata store. A partner keeps its own member records.

## Use

```ts
import { createPartnerClient } from "@/lib/partner";

const client = createPartnerClient({
  network: "sepolia",
  rpcUrl: "https://api.zan.top/public/starknet-sepolia/rpc/v0_10",
  factoryAddress: "0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83",
  usdcAddress: "0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0",
  vaultClassHash: "0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f",
  factoryDeployBlock: 18866511,
});

const circle = await client.readCircle(vault); // throws unless the vault is pinned
// Pin check, current round and the vault's own contribution, all read from the chain:
const calls = await client.verifiedContribution(vault);
await memberWallet.execute(calls); // the member signs: exact approve + contribute
```

`client.calls.*` are plain builders: they check that addresses are well formed, not that the vault is pinned or that the amount is right. Call `verifyCircle` first and take amounts and rounds from `readCircle`, or use `verifiedContribution`, which does both.

| Read | Returns |
|---|---|
| `verifyCircle(vault)` | `true` only for a pinned circle of the configured factory |
| `verifiedContribution(vault)` | exact approve + contribute for the current round, amount read from the vault; throws for an unpinned vault or a circle that is not Active |
| `readCircle(vault)` | `phase`, `memberCapacity`, `size`, `contributionBaseUnits`, `contribution` ("$25"), `periodKind`, `currentRound`, `orderVersion`, `payoutOrder`, `deadlines` and per-round `recipient`, `deadline`, `closesAt`, `settled`, `payoutOwedBaseUnits`, `paidCount`, `expectedPayers` |

| Unsigned calls (`client.calls.*`) | Signed by |
|---|---|
| `createCircle({ memberCapacity, contributionUsd, periodKind })` | the organizer |
| `approveMember`, `rejectRequest`, `setPayoutOrder(order, deadlines)`, `start`, `cancel` | the organizer |
| `requestJoin`, `confirmOrder(orderVersion)`, `leave` | each member |
| `contribute(round, amount)`, `payArrears(round, amount)` | the paying member: exactly one contribution is approved, then paid |
| `settleRound(round)`, `releasePayout(round)` | anyone (they pay only the fixed recipient; see the round keeper in [DEPLOY.md](DEPLOY.md#round-keeper-scriptskeepersh)) |

Deadlines for `setPayoutOrder` come from `generateDeadlines` in `app/src/lib/schedule.ts` (the circle's home time zone). They must follow the spacing rules in [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).

## Versioning

`PARTNER_API_VERSION` is `1`. The test `partner.test.ts` pins the exact set of reads and calls. A change to that set means a new version and a note here.

## Not covered yet

- A separately published npm package. Partners copy or vendor `app/src/lib/partner` together with `chain/`, `contract/`, `schedule.ts` and `dates.ts`.
- Savings-mode calls: the app's savings calls are in `app/src/lib/savings/calls.ts`.
- Names and invite codes, which go through the app's `/api/circles` routes.

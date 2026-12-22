# Partner client (white-label API, version 2)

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
| `checkMemberRecord(text)` | checks a file a member chose to share, field by field; see [Member records](#member-records) |

| Unsigned calls (`client.calls.*`) | Signed by |
|---|---|
| `createCircle({ memberCapacity, contributionUsd, periodKind })` | the organizer |
| `approveMember`, `rejectRequest`, `setPayoutOrder(order, deadlines)`, `start`, `cancel` | the organizer |
| `requestJoin`, `confirmOrder(orderVersion)`, `leave` | each member |
| `contribute(round, amount)`, `payArrears(round, amount)` | the paying member: exactly one contribution is approved, then paid |
| `settleRound(round)`, `releasePayout(round)` | anyone (they pay only the fixed recipient; see the round keeper in [DEPLOY.md](DEPLOY.md#round-keeper-scriptskeepersh)) |

Deadlines for `setPayoutOrder` come from `generateDeadlines` in `app/src/lib/schedule.ts` (the circle's home time zone). They must follow the spacing rules in [CONTRACT_INTERFACE.md](CONTRACT_INTERFACE.md).

## Member records

A member can make a small JSON file with **their own** activity in **one** circle and give it to a company they choose. In the app this is **Download my record** on the circle screen (rotating and savings circles, once started). The member sees the full content first and saves it with a second tap.

- It is made on the member's device from chain reads and saved there. This app's server has no endpoint for it and never receives it. The RPC node sees the reads, as for every circle screen.
- Nobody can request or pull a record through this app. There is no list of records and no company access to members.

**What it holds (format version 1, `app/src/lib/disclosure/record.ts`):**

| Part | Content |
|---|---|
| `network`, `block` | network name, chain ID; number, hash and timestamp of the one block everything was read at |
| `circle` | `mode` (rotating or savings), vault, factory, token, contribution in base units, phase |
| `member` | the member's address in this circle; the first round they no longer take part in, if they left |
| `rounds` | per round: deadline and one status (below) |
| `payout` (rotating) | the member's own payout round: waiting in the vault, sent by the vault, and late payments that other members sent straight to them |
| `savings` (savings) | unlock date, own savings still held, own savings sent back |
| `history` | `complete`, `incomplete` or `unavailable`: whether the vault's events could be read |
| `createdAt`, `type`, `version`, `notice` | the device's clock, the format, and a fixed sentence that this is a claim |

It never holds another member's address or name, the member's or the circle's name, the invite code, a key, or (private mode) the main wallet address. A `notRequired` round after a skip can reveal that *someone* left the circle, not who.

| Round status | Meaning |
|---|---|
| `paidOnTime`, `paidLate` | contributed by the deadline, or after it while the round still took payments |
| `paidAfterClose` | rotating only: arrears for a closed round, paid by the member or taken by the vault from the member's own pot (C-01 netting) |
| `paidTimingUnknown` | the vault says paid; no event was found that says when |
| `missed` | the round takes no more contributions and is not paid. In a rotating circle it can still become `paidAfterClose` |
| `overdue`, `due`, `upcoming` | not paid yet: past the deadline, before it, or not open |
| `payoutRound` | rotating only: the member's own payout round, in which they pay nothing |
| `notRequired` | nothing to pay: the member had left, or the round was skipped |

Amounts and timing that the event history does not show are `unknown`, never guessed.

**Checking one:**

```ts
const check = await client.checkMemberRecord(fileText); // the text, not a parsed object
if (check.status === "invalid") {
  // Not a member record. check.path names the part that failed. Nothing was read from the chain.
} else {
  check.outcome; // "match" | "mismatch" | "couldNotCheck"
  check.fields;  // [{ field: "rounds.2.status", outcome, claimed, onChain }, ...]
}
```

- The file is untrusted input. It is limited to 32,768 characters. Unknown, missing or repeated fields, other versions, non-canonical addresses, out-of-range numbers and parts that contradict each other are refused.
- The chain is re-read at **your** pinned factory, token and vault class, not at the addresses in the file, and at the block the file names. An honest file therefore still matches after the circle has moved on.
- `mismatch`: the chain says something else. `couldNotCheck`: the chain could not be read, or one side is `unknown`. Use `onChain` rather than `claimed`. A record that says `unknown` where the chain knows the answer is never a `match`.
- `createdAt` and `history` are not compared: they are the member's word.
- Your RPC node must keep the state of older blocks (`starknet_call` at a past block hash). A node that has dropped it gives `couldNotCheck`. Set `factoryDeployBlock` (and `savingsFactoryDeployBlock`): without them, late flags and payout amounts stay `couldNotCheck` on Sepolia.
- For savings circles set `savingsFactoryAddress` and `savingsVaultClassHash` as well. They are used only here.

**A record is a claim, not proof of identity.** Even a full `match` only says that *this address* did this in *this circle*. All of it is public chain data, so anybody can make a correct record about somebody else's address. Before relying on a record you must establish, by your own means:

1. **who the person is** (your own identity checks);
2. **that they control the address**, for example a fresh, single-use message signed by that account and checked with its `is_valid_signature`. A private-mode address is a keyless STRK20 shadow account and **cannot sign messages**, so this check does not work for it. See [STRK20_PRIVATE_MODE.md](STRK20_PRIVATE_MODE.md#41-disclosure-what-a-member-can-show).

A record covers one circle only. It does not show the member's other circles, where the money came from, or who the other members are. This feature is a technical building block. It is not legal advice, and we do not claim that it meets any legal or regulatory requirement.

## Versioning

`PARTNER_API_VERSION` is `2`. Version 2 (2026-12-22) added `checkMemberRecord` and the optional savings factory settings; everything from version 1 is unchanged. The record file has its own `version`, now `1`. The test `partner.test.ts` pins the exact set of reads and calls. A change to that set means a new version and a note here.

## Not covered yet

- A separately published npm package. Partners copy or vendor `app/src/lib/partner` together with `chain/`, `contract/`, `disclosure/`, `savings/`, `schedule.ts` and `dates.ts`.
- Savings-mode calls: the app's savings calls are in `app/src/lib/savings/calls.ts`.
- Names and invite codes, which go through the app's `/api/circles` routes.

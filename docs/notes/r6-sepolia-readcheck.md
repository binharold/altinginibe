# R6 read-only Sepolia check (R5-C-01)

Date: 2026-11-29  
Branch: `ai-panel/47b5a601-4-5`  
Transactions sent: **none** (read-only RPC calls only, `getSigner: () => null`, no secrets read).

## Target

Public addresses from `docs/STATUS.md` and `docs/DEPLOY.md`:

- Network: `sepolia` (`SN_SEPOLIA`)
- RPC URL: `https://api.zan.top/public/starknet-sepolia/rpc/v0_10`
- CircleFactory: `0x0029f1471dfb46740de23814899b119bebb22a18a6442183b5b41d7effd9aa83`
- MockUSDC: `0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0`
- CircleVault class hash: `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f`
- E2E test circle (2 members, 10 USDC/week, round 1 paid out): `0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55`

## Method

An uncommitted throwaway Vitest script (removed before commit) invoked the app's own read path (`readChainConfig`, `createRpcProvider`, `createChainRpc`, `StarknetCircleService.getCircle`) with:

- `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` **unset**, verifying that `readChainConfig()` applies the built-in default `18866511` from `KNOWN_FACTORY_DEPLOYMENTS`;
- `getSigner: () => null` and a read-only no-op `CircleMetadataClient` (`view` returns `null`).

Commands run (in `app/`):

```bash
npx vitest run src/lib/__tests__/_tmp_sepolia_readcheck.test.ts -t "case 1"
npx vitest run src/lib/__tests__/_tmp_sepolia_readcheck.test.ts -t "case 2"
```

Note: Running both full `getCircle` bursts back-to-back without a cooldown triggered the free public ZAN RPC rate limit on the second burst; running Case 2 as its own call succeeded cleanly.

## Case 1: Built-in default bound (`NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` unset -> `18866511`)

```json
{
  "case": "default-bound",
  "deployBlock": 18866511,
  "vault": "0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55",
  "phase": "Active",
  "currentRound": 2,
  "eventHistoryAvailable": true,
  "round1": {
    "round": 1,
    "recipient": "0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30",
    "settled": true,
    "forfeited": false,
    "payoutOwed": "0",
    "payoutReleased": true,
    "expectedPayers": 1,
    "paidCount": 1,
    "contributions": [
      {
        "member": "0x149a043a71e73733b0dbac0a1d2e7e788ff5ee3f9d0d94b603e7fceed47aae9",
        "paid": true,
        "late": false
      }
    ]
  }
}
```

Result: **PASS.** Even with `NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK` unset and no off-chain metadata, `readChainConfig()` resolved `deployBlock = 18866511`, scanned vault events from that bound, and returned `eventHistoryAvailable: true`, `phase: "Active"`, round 1 `payoutReleased: true`, and round 1 contribution `{ paid: true, late: false }`.

## Case 2: Forced empty bound (`deployBlock: undefined`, no metadata `fromBlock`)

```json
{
  "case": "empty-bound",
  "deployBlock": null,
  "vault": "0x57d2dfa181d1a798259710db34351ae740453dbb5acd871387fe9955cefef55",
  "phase": "Active",
  "currentRound": 2,
  "eventHistoryAvailable": false,
  "round1": {
    "round": 1,
    "recipient": "0x37b8b6d02c6f50c7209815c2fbe5afd8515971cb51cb73ffc053b040eac30",
    "settled": true,
    "forfeited": false,
    "payoutOwed": "0",
    "payoutReleased": null,
    "expectedPayers": 1,
    "paidCount": 1,
    "contributions": [
      {
        "member": "0x149a043a71e73733b0dbac0a1d2e7e788ff5ee3f9d0d94b603e7fceed47aae9",
        "paid": true,
        "late": null
      }
    ]
  }
}
```

Result: **PASS.** Without an event-scan lower bound on Sepolia, the service does not scan from block 0 and enters the "history unavailable" state: `eventHistoryAvailable: false`, round 1 `payoutReleased: null`, and round 1 contribution `{ paid: true, late: null }`, while contract view fields (`phase: "Active"`, `currentRound: 2`, `settled: true`, `paid: true`, `payoutOwed: "0"`) remain exact.

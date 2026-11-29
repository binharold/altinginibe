# R4-09 · Bottom navigation Invite tab

The home tab mirrors the dashboard’s rendered, circle-specific invite action. The dashboard already resolves the requested or last-used circle and applies `getHomeActions().canInvite`. Observing the link inside the main content keeps the tab synchronized with wallet changes and the transition to Active without another home RPC read.

On the invite screen, the dashboard return link identifies the circle after the screen has loaded it. The shell reads the vault configuration and phase through the existing chain service, with no event scan or polling. The mock uses the existing mock service. The tab stays hidden until a connected address matches the Forming organizer by felt value. Pages without a selected circle have two equally sized tabs. The existing safe-area classes apply to both layouts.

The shell depends on the home and invite screens’ link destinations. The browser regression test checks both destinations and the tab disappearing when the organizer starts the circle.

## Verification

Both verification commands received `DEVNET_PORT=5061 APP_PORT=3061`. The browser harness binds devnet and Next.js to OS-assigned free ports.

Focused Vitest output

```text
 ✓ src/lib/__tests__/navInvite.test.ts > bottom navigation Invite > shows for the Forming organizer with an equivalent felt address 1ms
 ✓ src/lib/__tests__/navInvite.test.ts > bottom navigation Invite > hides for a member 0ms
 ✓ src/lib/__tests__/navInvite.test.ts > bottom navigation Invite > hides for a visitor 0ms
 ✓ src/lib/__tests__/navInvite.test.ts > bottom navigation Invite > hides during Active 0ms
 ✓ src/lib/__tests__/navInvite.test.ts > bottom navigation Invite > hides during Completed 0ms
 ✓ src/lib/__tests__/navInvite.test.ts > bottom navigation Invite > hides during Cancelled 0ms
 ✓ src/lib/__tests__/navInvite.test.ts > bottom navigation Invite > hides without a connected wallet 0ms
 ✓ src/lib/__tests__/navInvite.test.ts > bottom navigation Invite > hides without a circle snapshot (no selection or loading) 0ms
 ✓ src/lib/__tests__/navInvite.test.ts > bottom navigation Invite > hides if reading the phase fails after loading the organizer 0ms
 Test Files  1 passed (1)
      Tests  9 passed (9)
```

`scripts/verify.sh`

```text
Tests: 76 passed, 0 failed, 0 ignored, 0 filtered out
 Test Files  20 passed (20)
      Tests  192 passed (192)
PASS  contracts: scarb fmt --check
PASS  contracts: scarb build
PASS  contracts: snforge test
PASS  app: npm run lint
PASS  app: npm run typecheck
PASS  app: npm test
PASS  app: npm run build
RESULT: OK
```

`scripts/verify.sh browser`

```text
  ✓  1 [chromium] › e2e/circle.spec.ts:8:1 › three members agree a weekly circle and the final payer releases the first pot (22.9s)
  1 passed (23.9s)
PASS  e2e: deploy-testnet.sh
PASS  e2e: Playwright Chromium
RESULT: OK
```

## Proposed DECISIONS.md line

- Show the bottom-nav Invite link only for the connected organizer of the loaded Forming circle and reuse the dashboard’s invite action to avoid duplicate vault scans.

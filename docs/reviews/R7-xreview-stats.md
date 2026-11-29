# R7 cross-review — public stats page (`/stats`, `GET /api/stats`, R7 8c)

- Reviewed commit: `d9dc2af` (round 3, worker 3-1). The reviewer did not write this code.
- Integrated tree: main `901ef0c` + `ai-panel/e95d89ce-3-4` (ff) + `-3-1` + `-3-2` (no conflicts;
  `git diff --name-only ai-panel/e95d89ce-3-4 HEAD` = the expected 13 files).
- Scope: review only. No code was changed. `stats.ts`, `stats.test.ts` and `en.json` belong to
  another worker this round (D-6 `truncated` flag), so every fix below is a **proposed patch for
  round 5**.
- Sources read: `app/src/lib/stats.ts`, `app/src/app/api/stats/route.ts`,
  `app/src/app/stats/page.tsx`, `app/src/lib/__tests__/stats.test.ts`, `docs/archive/notes/r7-stats.md`,
  `docs/CONTRACT_INTERFACE.md` (Events table), `contracts/src/circle_factory.cairo`,
  `contracts/src/circle_vault.cairo` (read only), `app/src/lib/chain/rpc.ts`,
  `app/src/lib/rateLimit.ts`, `app/src/lib/metadata/server.ts`, `app/src/proxy.ts`,
  `app/src/lib/countryBlock.ts`, `netlify.toml`, `app/src/lib/dates.ts`.

## Verdict

No red-line violation and no blocker. The API exposes only flat allowlisted scalars, fails
closed (503 with no numbers), never runs in mock mode, and refuses SN_MAIN. Event layouts and
selectors match the Cairo source. Two **Medium** issues need fixing before the numbers go into
the grant application: the "pots paid out" metric counts release *transactions*, not pots
(XST-1), and the truncation check is a heuristic that can miss a cut-off scan (XST-2, which the
D-6 work covers). The rest are Low or Nit.

## Findings

| ID | Severity | Area | Status |
| --- | --- | --- | --- |
| XST-1 | Medium | Correctness/honesty: `potsPaidOut` and `totalPaidOut` semantics | Open → round 5 |
| XST-2 | Medium | Correctness: `partial` uses an event-count heuristic, not real truncation | Open → covered by D-6 this round; verify in round 5 |
| XST-3 | Low | Cost: cache is per instance; cold instances each re-scan | Open → round 5 |
| XST-4 | Low | Honesty: network badge says "Sepolia" before data loads and in mock mode | Open → round 5 |
| XST-5 | Low | Honesty: totals include the team's own deploy and smoke-test circles | Open → docs (GRANT_DRAFT) |
| XST-6 | Low | Privacy (T-6): small totals single out a circle | Accepted, documented |
| XST-7 | Nit | Cost: a failed vault scan doesn't stop the other workers | Open → round 5 |
| XST-8 | Nit | UX: "at least" is applied to `circlesCreated` even when only the vault cap was hit | Open → round 5 |
| XST-9 | Nit | i18n/a11y: hard-coded `en-US`, no `<dl>`/`<time>`, no focus ring | Open → round 5 |

### XST-1 — Medium — `potsPaidOut` counts release transactions, and `totalPaidOut` leaves out direct arrears

- **Where:** `app/src/lib/stats.ts:272-280`; label `stats.potsPaidOutLabel` and
  `stats.howComputedBody` in `app/messages/en.json`.
- **Cause (from `contracts/src/circle_vault.cairo`):**
  - `close_round` (C-01 netting, l.295-323) moves `c` from round r's pot into `payout_owed(j)` for
    an earlier round j that has already been settled. `release_payout(j)` (l.723-735) can then
    run again for round j and emit a **second** `PayoutReleased { round: j }`. One pot can
    therefore produce 2 or more `PayoutReleased` events, and the code counts each one as a pot.
  - `pay_arrears` (l.737-752) sends the arrears **straight from the member to the recipient**
    (`move_tokens(member, recipient, …)`) and emits no `PayoutReleased`. Those USDC reach a
    recipient but are missing from "Total paid out".
- **Reproduce:** a 3-member circle. B is the round-1 recipient, is paid out, then skips round 2.
  B is the round-3 recipient. Round 3 closes: netting emits `ArrearsPaid{round:2…}` and moves `c`
  into `payout_owed(2)`. The app calls `release_payout(2)` (second event for round 2) and
  `release_payout(3)`. `potsPaidOut` = 4 even though 3 pots exist. In a separate case where a
  member calls `pay_arrears`, those `c` units never appear in `totalPaidOut`.
- **Proposed patch (round 5, `stats.ts`):** count unique `(vault, round)` pairs in memory and
  return only the count. The set is local to one refresh and is never returned or cached
  per circle.
  ```ts
  // inside the per-vault worker
  const releasedRounds = new Set<string>();
  ...
  } else if (selector === SEL.payoutReleased) {
    if (event.keys.length === 2 && event.data.length === 3) {
      const reader = new FeltReader(event.data);
      reader.address("recipient");
      totalReleased += reader.u256("amount");
      releasedRounds.add(normalizeFelt(event.keys[1]));
    }
  } else if (selector === SEL.arrearsPaid) {
    if (event.keys.length === 3 && event.data.length === 2) {
      arrearsPaymentsCount += 1;
    }
  }
  ...
  potsPaidOut += releasedRounds.size; // after the event loop, per vault
  ```
  Keep `totalPaidOut` as "USDC released from vaults" and rename the label to **"Released from
  vaults"**. Update `howComputedBody` to say: "Arrears paid directly member-to-member and arrears
  netted from a later pot are counted as payments; direct arrears transfers are not included in
  the released total." Do **not** add the `pay_arrears` amount to the total: netted
  `ArrearsPaid` events move no tokens, and the two kinds can't be told apart without a receipt
  lookup. Leaving them out is the honest lower bound.
- **Test to add (`stats.test.ts`):** "counts a pot once when PayoutReleased fires twice for the
  same round (C-01 top-up)". Two `PayoutReleased` events with `keys=[sel, 0x2]` and one with
  `keys=[sel, 0x3]` from the same vault give `potsPaidOut === 2` and
  `totalPaidOutBaseUnits === sum of all three`. The same round number in two **different**
  vaults counts 2.

### XST-2 — Medium — `partial` relies on `events.length >= 25_000`, which can miss a truncated scan

- **Where:** `app/src/lib/stats.ts:41, 181, 241-243`; `app/src/lib/chain/rpc.ts:127-145`.
- **Cause:** `ChainRpc.getEvents` stops after **50 pages** and returns no truncation signal. The
  Starknet JSON-RPC spec lets a node return *fewer* than `chunk_size` events with a
  `continuation_token`, for example when it limits the block range scanned per call, or even
  empty pages. A scan cut off after 50 short pages returns fewer than 25,000 events, so
  `partial` stays `false` and the page shows lower bounds as exact totals.
- **Reproduce:** fake RPC returns 50 pages of 10 events, each with a continuation token. Today
  `getEvents` returns 500 events and `partial === false`.
- **Proposed patch:** the D-6 owner is adding an explicit `truncated` flag this round. In round 5,
  `stats.ts` should OR that flag into `partial` for the factory scan and for every vault scan,
  then drop the `RPC_EVENT_SCAN_CAP` heuristic or keep it only as a fallback:
  ```ts
  const { events: factoryEvents, truncated: factoryTruncated } = await guardedRpc.getEventsPage(…);
  let partial = factoryTruncated;
  ...
  if (vaultScan.truncated) partial = true;
  ```
- **Test to add:** "sets partial=true when getEvents reports truncated with fewer than 25,000
  events" (fake returns `{ events: [one Contributed], truncated: true }` → `partial === true`,
  page shows "at least").

### XST-3 — Low — the in-memory cache is per instance

- **Where:** `app/src/lib/stats.ts:311-351`.
- **Facts:** coalescing works inside one Node process (the test at `stats.test.ts:368` checks
  it). On Netlify or Vercel each warm function instance has its own `Map`, so N instances mean
  up to N full scans per 5 minutes. **Worst-case RPC calls per cold refresh:** 1 `chainId`
  (the two guard layers share the cached check) + 1 `getBlock latest` + ≤ 50 factory pages +
  200 vaults × ≤ 50 pages = **≤ 10,052 requests**. In the usual case (≤ 500 events per vault)
  it is 1 + 1 + 1 + V, so 203 at the 200-vault cap. Concurrency is 5. The per-IP limit
  (30/min, Redis) does not bound scans. Only the cache does.
- **Proposed patch:** store the finished aggregate (it holds only scalars, so it is safe) under
  `stats:v1:<network>:<factory>:<deployBlock>` in the existing Upstash Redis with `EX 300`. Read
  Redis first, then memory. Add a short Redis lock (`SET NX EX 60`) so that only one instance
  scans. If Redis is missing, fall back to today's memory cache.
- **Test to add:** "a second handler using a fresh memory cache but the same fake Redis does not
  call RPC". Redis failure falls back to a scan.

### XST-4 — Low — the badge says Sepolia when the network is unknown

- **Where:** `app/src/app/stats/page.tsx:75-79`.
- **Reproduce:** run in mock mode (`NEXT_PUBLIC_WALLET_MODE` unset) and open `/stats`. The badge
  reads "Starknet Sepolia testnet" while the body says no chain is configured. It also shows
  Sepolia during `loading` and `error` on a devnet build.
- **Proposed patch:** show the network badge only when `state.kind === "ok"`. Otherwise show a
  neutral `t("testnetBadge")` = "Testnet only · test tokens, not real money".
- **Test to add:** render test (or a pure `badgeKey(state)` helper test): `unavailable` →
  `testnetBadge`, `ok/devnet` → `devnetBadge`, `ok/sepolia` → `sepoliaBadge`.

### XST-5 — Low — the totals include team test circles

- **Where:** semantics only. `scripts/deploy-testnet.sh` and the Sepolia smoke tests create
  circles through the same factory, and anyone can create circles on testnet.
- **Effect:** the numbers count on-chain activity, not distinct users. That is honest as long as
  it is stated.
- **Proposed patch:** add one sentence to `howComputedBody`: "Includes test circles created by
  the team and by anyone on testnet; these are activity counts, not user counts." When
  `GRANT_DRAFT.md` cites `/stats`, use the same wording. No code test is needed; a doc check is
  enough.

### XST-6 — Low (accepted) — small totals single out a circle

- **Facts:** with one circle on the factory, the totals are that circle's own figures:
  contribution count, arrears count and total payout. Its pot size is then the total divided by
  the payout count.
- **Assessment:** this reveals nothing beyond what the public chain already shows (T-6): anyone
  can read `CircleCreated` and vault events from the pinned factory. The page shows no address,
  name or invite link, so it does not act as a directory or a search tool, and Red Line 4 is
  about listing and matching. **Not a red-line issue.** An optional extra step for round 5:
  hide the payment breakdown and the USDC total while `circlesStarted < 3`. The page would then
  say "Not enough circles yet to show payment totals". Log this in DECISIONS if adopted. Test:
  one started vault → the response has no amount fields, or they are null.

### XST-7 — Nit — a failing vault scan doesn't cancel the others

- **Where:** `app/src/lib/stats.ts:132-147`. When one worker rejects, `Promise.all` rejects (→
  503, correct), but the other 4 runners keep pulling vaults and sending RPC calls nobody will
  use.
- **Patch:** add `let failed = false;` and use `while (!failed && index < items.length)`, with
  `try { await worker(...) } catch (e) { failed = true; throw e; }`.
- **Test:** a fake RPC that throws on vault #1 receives fewer than 200 vault `getEvents` calls.

### XST-8 — Nit — "at least" is shown on exact numbers

- **Where:** `page.tsx:144-149`. When only `MAX_STATS_VAULTS` is hit, `circlesCreated` is still
  exact, because it comes from the full factory scan.
- **Patch:** split the flag in the API into `partialCircles` (factory truncated) and
  `partialActivity` (vault cap or any vault scan truncated). Add both keys to
  `ALLOWED_STATS_OK_KEYS`.
- **Test:** 201 vaults → `partialCircles === false`, `partialActivity === true`.

### XST-9 — Nit — i18n and accessibility

- `page.tsx:15` and `formatLocalDateTime` (default `"en-US"`) ignore the active locale. Use
  `useLocale()` from next-intl. The UI ships in English only, so this matters only once more
  languages are added.
- Use `<dl>/<dt>/<dd>` in `StatCard` so screen readers pair each label with its value.
- Wrap the as-of line in `<time dateTime={new Date(ts*1000).toISOString()}>`.
- The retry button has no `focus-visible:` ring. Match the other app buttons.
- Test: snapshot or role query: `getAllByRole("term")` length 4.

## Checks with no issue found

| Check | Result |
| --- | --- |
| Red line 4: API body | Not an issue. The `ok` body is a flat object of the 14 `ALLOWED_STATS_OK_KEYS` scalars (`stats.ts:58-73`). `unavailable` holds `status` and `reason` only. 503 and 429 return a fixed `{error}` string. The test at `stats.test.ts:462` asserts the exact key set and no `0x…` string. |
| Red line 4: page | Not an issue. Renders only those scalars plus static text. No links to circles. |
| Red line 4: logs and cache key | Not an issue. `stats.ts` logs nothing. The cache key `network:factory:deployBlock` is server memory only, and the factory address is public config (`NEXT_PUBLIC_`). |
| Recipient address | Not an issue. `reader.address("recipient")` is read and discarded (`stats.ts:276`). |
| `CircleCreated` layout | Not an issue. `#[key] organizer, #[key] vault` (`circle_factory.cairo:25-30`) → `keys=[sel, organizer, vault]`. Vault = `keys[2]`, `keys.length===3`. Zero address skipped. |
| `PayoutReleased` decoding | Not an issue. `#[key] round`, data `recipient, amount:u256` → `keys.length 2`, data `[recipient, low, high]` = 3. `FeltReader.u256` low/high order matches Cairo Serde. The test at l.234 covers values > 2^128. |
| `Contributed` / `ArrearsPaid` | Layout is correct. `Contributed`: keys `[sel, round, member]`, data `[amount u128, late bool]` = 2. `ArrearsPaid`: keys `[sel, round, member]`, data `[recipient, amount u128]` = 2. Counting both as "payments" is fair: netted `ArrearsPaid` marks a real debt as paid out of the later pot. The semantics are covered under XST-1. |
| `Started` / `Completed` | Not an issue. `Started{started_at:u64}` → keys 1, data 1. `Completed{}` → keys 1. The contract emits each at most once per vault (phase transitions). |
| Selectors | Not an issue. `selectorOf(CONTRACT_EVENTS.*)` = `sn_keccak(name)`, normalized and compared with normalized `keys[0]`. The names match the Cairo enum variants. The `#[flat]` ReentrancyGuard component emits no events. |
| `fromAddress` filtering | Not an issue. Factory events need `fromAddress == factory`. Vault events need `fromAddress == vault` from the factory set. The lookalike test is at l.199. Direct (non-factory) vault deployments are excluded. |
| `fromBlock` | Not an issue. Factory scan from `config.deployBlock ?? 0`; `readChainConfig` clamps it to the known Sepolia deploy block. Each vault is scanned from its `CircleCreated` block (never earlier than deployBlock). No events are lost: vault events can't come before the vault was created. |
| 200-vault cap | Works as designed. The oldest 200 (event order) are scanned, `partial=true`, and `circlesCreated` still counts all of them (see XST-8). |
| USDC formatting | Not an issue. Exact `bigint` sum → `formatUsdcAmount` (string arithmetic, 6 decimals, trailing zeros trimmed, negative values rejected). No `Number` anywhere on amounts. |
| SN_MAIN refusal | Not an issue. `resolveSupportedNetwork` throws on mainnet identifiers (→ `readChainConfig` throws → 503 with no numbers). `withChainGuard` runs `assertChainIdAllowed` before any read, and `sepolia` requires `SN_SEPOLIA`. The test at l.288 covers it. |
| Mock or unconfigured mode | Not an issue. Returns `unavailable` before any RPC call. The page shows the testnet-only notice and no numbers. The test is at l.342. |
| Error path | Not an issue. Any throw → 503 with a fixed message. Failures are not cached (in-flight entry deleted). The test is at l.306. |
| Rate limit | Not an issue. `enforceRateLimit` → `getRateLimiter()` = the same shared limiter as `/api/circles` (`limitMetadataRequest` → `enforceRateLimit`): Upstash Redis when the metadata Redis pair is set, otherwise in-memory with a logged warning. The IP key comes from the same `getPaymasterClientKey` + `clientBucketId` (/64). It runs before cache and RPC. 429 sends `no-store` + `Retry-After`. |
| `cache-control` | Not an issue. Every response sets `no-store`, so a CDN can't replay a 200 to a blocked country. The page fetches with `cache: "no-store"`. |
| Country gate | Not an issue. `/stats` and `/api/stats` are not in `isExemptFromCountryBlock` (`countryBlock.ts:118`), not excluded by the `proxy.ts` matcher, and not excluded by the `netlify.toml` edge `excludedPath`. Both are gated. The H-4 matcher fix this round must keep it that way. A test exists (`stats.test.ts` imports `isExemptFromCountryBlock`). |
| No invented numbers | Not an issue. Every number on the page comes from the API's chain read. Loading, error and unavailable states show no digits. The page says "test tokens, not real money". |
| Time zones | Not an issue. `asOfTimestamp` is block time in UNIX seconds, and `formatLocalDateTime` multiplies by 1000 and formats in the browser time zone with `timeZoneName: "short"`. This is a client component, so there is no SSR/hydration time-zone mismatch. |
| Accessibility basics | OK. `role="status"` on loading, unavailable and partial; `role="alert"` on error; a labelled section; the retry `<button>`. Improvements are in XST-9. |

## Verification

`scripts/verify.sh` on the integrated tree (2026-11-29):

- First run: `FAIL app: node_modules missing`. The fresh worktree had no `node_modules`, so this
  was an environment problem, not a code problem. Fixed with `npm ci` in `app/`.
- Second run: **RESULT: OK** (37 s). Contracts: `scarb fmt --check`, `scarb build` and
  `snforge test` (76 passed) all pass. App: lint, typecheck, `npm test` (39 files, 525 tests passed)
  and build all pass. `scripts` enable-ci tests pass.

# R13: security review of `main` after the 2026-12-01 merges

- **Date:** 2026-12-01
- **Scope:** `main` at `8ac338f`, after PRs #12, #13, #15, #16 and #17. The focus was the code that other authors merged that day (#13, #15, #17), plus checks across the whole app.
- **Verdict:** One new Medium finding (R13-1), fixed with tests in the same branch. The known dependency advisory (R13-2) is unchanged and still has no upstream fix. Nothing else was found.

## Method

- **Dependencies and secrets:**
  - Ran `npm audit --omit=dev` and re-checked the upstream versions behind each advisory.
  - Scanned the whole day's diff (`3500a83^1..8ac338f`) and the tracked files for keys, seeds, `.env` files and private-key-sized hex. Every 64-hex value found is a public Sepolia address or transaction hash.
- **Browser sinks:** searched for `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function`, `window.open`, `location` assignments and `target="_blank"`.
  - The only HTML sink is the brand palette `<style>`. It is built from a colour that must match `^#[0-9a-fA-F]{6}$` (`brand.ts`).
  - Every external link has `rel="noopener noreferrer"`.
  - Invite codes travel only in the URL fragment (`#t=`), and `Referrer-Policy` is `strict-origin-when-cross-origin`.
- **Server diffs read line by line:**
  - Paymaster handler and policy.
  - Shared rate limiter and the bounded request body reader.
  - Metadata store (memory and Redis), handlers, signature check and private-claim checks.
  - Chain RPC event pagination, felt codec and call builder.
  - Country gate cache headers.
- **Client diffs:**
  - Wallet session and Cartridge session policies (#13).
  - Private-mode actions (#15).
  - The UI redesign (#17): it changes layout only. Every handler and `disabled` rule moved unchanged, names stay in `<bdi>`, and the circle switcher reads only this device's list and links with an encoded id.

## Findings

| ID | Severity | Area | Finding | Status |
| --- | --- | --- | --- | --- |
| R13-1 | Medium (availability) | `app/src/lib/paymasterHandler.ts` | A sponsored execution's typed data and signature are public on-chain once it runs, and the account keeps confirming that signature until `execute_before` (the policy accepts up to 24 h; AVNU's default is 1 h). Anyone could replay it to `/api/paymaster`. The signature check passed, the account's daily quota (100) and the shared daily budget (default 500) were counted, and only then did the paymaster refuse the used nonce. With about five recent transactions from different accounts, which anyone can read from the chain, an attacker without an account could use up the whole day's sponsorship for every user in minutes. They could also use up one person's quota on purpose. | **Fixed.** Each signed execution (account + SNIP-9 nonce, canonical hex) is counted once in the shared limiter (`PAYMASTER_EXECUTE_PER_NONCE`). The count happens after the signature check and before both quotas, and a repeat gets `409`. Redis failures fail closed (`503`), like the quotas. Tests: `r13PaymasterReplay.test.ts` (8). |
| R13-2 | Info (known) | `app/package.json` | `npm audit --omit=dev`: 13 high advisories, all from one root (`zod` < 4.6.6, GHSA-mrhx-c7xc-m3w5). The vulnerable copies sit under `@reown/appkit-wallet` and `@coinbase/cdp-sdk`, through `@cartridge/controller` → WalletConnect. They run only in the browser, and no server code imports them. | **Deferred (upstream), unchanged.** Re-checked on 2026-12-01: `starkzap@4.0.1` (latest) still needs `@cartridge/controller ^0.13.13`, `@reown/appkit-wallet@2.0.0` still pins `zod 3.22.4`, and `@coinbase/cdp-sdk@1.62.0` uses `^3.25.76`. This is the same item as R9-6 and R7 D-3. |

### R13-1 residual

The nonce bucket lives for two days, longer than any `execute_before` the policy accepts. Windows are fixed, so a replay can pass once more only if a window boundary falls inside that execution's validity period (at most 24 h; usually 1 h). That cuts a replay from up to 100 counts to at most 2. Wallets pick a fresh nonce for every execution, and starknet.js does not retry `paymaster_executeTransaction`, so a normal user never sees the `409`.

**Closed on 2026-12-02 (exact once).** The nonce hit now carries the signed `execute_before` (`untilSeconds`). Its bucket has no window index (`...:once`), and lives until `execute_before` plus a 300 s clock-skew margin, capped at the rule's two days. In Redis, `ONCE_SCRIPT` raises a shorter TTL and never lowers one. So no window boundary lets a replay through while the policy still accepts the execution, and after `execute_before` the policy refuses it anyway. Tests: `r13ExactOnce.test.ts`. Its boundary test fails on the fixed-window code (200 instead of 409) and passes with the change.

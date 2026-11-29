# F3-DX05-CHECK — Independent Verification of `verify.sh e2e` Without Chromium

- **Verdict:** **CONFIRMED FIXED** (`verify.sh e2e` no longer false-passes when Playwright Chromium is missing)
- **Branch / Base:** `ai-panel/2efaa880-3-3` fast-forwarded to `ai-panel/2efaa880-2-2` (`ccf686e`)
- **Commit under review:** `1a6313a6cadbdd7aaba37a87e15164423c55fb7a` (`fix(scripts): keep e2e devnet checks when Chromium is missing; demo.sh checks jq and curl`)
- **Scope:** Read and run only; no source, doc, or script files modified.

---

## 1. Static Review (`scripts/verify.sh` and `1a6313a`)

In `verify_e2e()` (`scripts/verify.sh:138-256`):

- **Chromium probe (lines 144-164):** Runs `chromium.launch()` via `@playwright/test`. If the binary is missing (`/Executable doesn.t exist at /`), Node exits `77`; any other launch error exits `1`.
  - When `probe == 77` and `TARGET == browser`: skips immediately with `browser: Chromium missing (...)` and returns (`RESULT: OK`, exit `0`).
  - When `probe == 77` and `TARGET == e2e`: sets `chromium_missing=1` and **continues** instead of returning early.
  - When `probe != 0` (and `!= 77`): records `FAIL  browser: Chromium launch (run scripts/setup.sh)`, sets `FAILED=1`, and returns (`RESULT: FAIL`, exit `1`).
- **Devnet steps (lines 165-253):** With `chromium_missing=1`, `TARGET == e2e` executes:
  1. `scripts/devnet-smoke.sh`
  2. Fresh local `starknet-devnet` startup + `scripts/deploy-testnet.sh`
  3. If `FAILED == 0`: `scripts/demo-seed.sh` and `npm run test:devnet`
  4. Then checks `if [[ $chromium_missing == 1 ]]`: records `SKIP  e2e: Playwright Chromium (...)` instead of running `npm run test:e2e`.
- **Port isolation:** Neither `scripts/verify.sh` nor `scripts/devnet-smoke.sh` accepts a port override env var; both start `starknet-devnet` with `--host 127.0.0.1 --port 0` (ephemeral OS-assigned port) and pass the discovered port via `DEVNET_PORT="$port"` and `NEXT_PUBLIC_STARKNET_RPC_URL="http://127.0.0.1:$port/rpc"`. `app/playwright.config.ts` also starts Next.js with `--hostname 127.0.0.1 --port 0`. Consequently, running `verify.sh e2e` / `browser` cannot collide with default ports (`5050`/`3000`) or another worker's `5091`/`3091`.
- **Minor observation (non-blocking):** If `devnet-smoke.sh` fails, `verify_e2e` still starts devnet and runs `deploy-testnet.sh`, then skips `demo-seed.sh`, `app devnet integration`, and the Playwright step because `if [[ $FAILED == 0 ]]` is false; it still cleans up and exits `1` with `RESULT: FAIL`.

---

## 2. Live Verification Results

`scripts/setup.sh` was run first in this worktree (exit code `0`) to install `app/node_modules`.

### 2.1 `scripts/verify.sh e2e` without Chromium

**Command:**
```bash
EMPTY_PW=$(mktemp -d); trap 'rm -rf "$EMPTY_PW"' EXIT
PLAYWRIGHT_BROWSERS_PATH="$EMPTY_PW" scripts/verify.sh e2e
```

**Exit code:** `0`

**Summary:**
```text
================ verify summary (32s) ================
PASS  e2e: scripts/devnet-smoke.sh
PASS  e2e: deploy-testnet.sh
PASS  e2e: scripts/demo-seed.sh
PASS  e2e: app devnet integration
SKIP  e2e: Playwright Chromium (Chromium missing: cd app && npx playwright install --only-shell chromium)
RESULT: OK
```

All four devnet checks executed and passed (`circleFlow.devnet.test.ts`: 3 passed); only the Playwright Chromium step was marked `SKIP`.

### 2.2 `scripts/verify.sh browser` without Chromium

**Command:**
```bash
EMPTY_PW=$(mktemp -d); trap 'rm -rf "$EMPTY_PW"' EXIT
PLAYWRIGHT_BROWSERS_PATH="$EMPTY_PW" scripts/verify.sh browser
```

**Exit code:** `0`

**Summary:**
```text
================ verify summary (0s) ================
SKIP  browser: Chromium missing (cd app && npx playwright install --only-shell chromium)
RESULT: OK
```

Single `SKIP` line as expected.

### 2.3 Honest Failure Check (forced `devnet-smoke.sh` failure without Chromium)

In a disposable `git clone --shared` copy outside the repo (`$TMP_COPY`, removed on exit), `scripts/devnet-smoke.sh` was replaced with `exit 1` and `verify.sh e2e` was executed with an empty `PLAYWRIGHT_BROWSERS_PATH`:

**Command:**
```bash
TMP_COPY=$(mktemp -d); EMPTY_PW=$(mktemp -d)
trap 'rm -rf "$TMP_COPY" "$EMPTY_PW"' EXIT
git clone --shared --quiet "$PWD" "$TMP_COPY"
ln -s "$PWD/app/node_modules" "$TMP_COPY/app/node_modules"
printf '#!/usr/bin/env bash\necho "FORCED FAIL devnet-smoke"\nexit 1\n' > "$TMP_COPY/scripts/devnet-smoke.sh"
chmod +x "$TMP_COPY/scripts/devnet-smoke.sh"
PLAYWRIGHT_BROWSERS_PATH="$EMPTY_PW" bash "$TMP_COPY/scripts/verify.sh" e2e
```

**Exit code:** `1`

**Summary:**
```text
================ verify summary (5s) ================
FAIL  e2e: scripts/devnet-smoke.sh
PASS  e2e: deploy-testnet.sh
RESULT: FAIL
```

Confirmed: a failing devnet step is not masked by `chromium_missing=1`; `verify.sh` reports `RESULT: FAIL` and exits `1`.

---

## 3. Post-Run Cleanup Check

- `~/.altinginibe-secrets/verify-e2e.*`: none remaining (only pre-existing `devnet-accounts.json`).
- Running processes: no `starknet-devnet` or `next` process from this run remains (only another worker's `starknet-devnet` on port `5091` was observed).
- `git status`: clean except for this report (`docs/reviews/F3-dx05-check.md`).

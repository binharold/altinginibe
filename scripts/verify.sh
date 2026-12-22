#!/usr/bin/env bash
# Run every project check. Exits non-zero if any check fails.
#
# Usage: scripts/verify.sh [all|contracts|app|e2e|browser]   (default: all)
#
#   all        contracts + app + offline script tests (fast, no devnet; used by CI)
#   e2e        smoke, deployment, demo seed, app integration and Chromium on devnet
#   browser    fresh local deployment and Chromium golden path
#
# PW_CHROMIUM_PATH=/path/to/chromium makes e2e/browser use a preinstalled Chromium when the
# browser pinned by @playwright/test is not installed (e.g. cloud containers).
#
# Parts that do not exist yet (no contracts/Scarb.toml, no app/package.json)
# are reported as SKIP so this script works before every branch is merged.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${1:-all}"

case "$TARGET" in
  all | contracts | app | e2e | browser) ;;
  *)
    echo "usage: $0 [all|contracts|app|e2e|browser]" >&2
    exit 2
    ;;
esac

export PATH="$HOME/.local/bin:$HOME/.asdf/shims:$PATH"
export CI="${CI:-1}"
export NEXT_TELEMETRY_DISABLED=1
export FORCE_COLOR=0

RESULTS=()
FAILED=0

record() { RESULTS+=("$(printf '%-5s %s' "$1" "$2")"); }

# run <label> <dir> <cmd...>
run() {
  local label="$1" dir="$2"
  shift 2
  printf '\n==> %s\n' "$label"
  if (cd "$dir" && "$@"); then
    record PASS "$label"
  else
    record FAIL "$label"
    FAILED=1
  fi
}

skip() {
  printf '\n==> SKIP %s\n' "$1"
  record SKIP "$1"
}

# ---------------------------------------------------------------- contracts
verify_contracts() {
  local dir="$ROOT/contracts"
  if [ ! -f "$dir/Scarb.toml" ]; then
    skip "contracts (contracts/Scarb.toml not found)"
    return
  fi
  local t
  for t in scarb snforge; do
    if ! command -v "$t" >/dev/null 2>&1; then
      record FAIL "contracts: $t not installed (run scripts/setup.sh)"
      FAILED=1
      return
    fi
  done
  run "contracts: scarb fmt --check" "$dir" scarb fmt --check
  run "contracts: scarb build" "$dir" scarb build
  run "contracts: snforge test" "$dir" snforge test
}

# ---------------------------------------------------------------- app
has_script() {
  node -e 'const s=require(process.argv[1]).scripts||{};process.exit(s[process.argv[2]]?0:1)' \
    "$1/package.json" "$2"
}

verify_app() {
  local dir="$ROOT/app"
  if [ ! -f "$dir/package.json" ]; then
    skip "app (app/package.json not found)"
    return
  fi
  if ! command -v node >/dev/null 2>&1; then
    record FAIL "app: node not installed (run scripts/setup.sh)"
    FAILED=1
    return
  fi
  if [ ! -d "$dir/node_modules" ]; then
    record FAIL "app: node_modules missing (run scripts/setup.sh)"
    FAILED=1
    return
  fi

  local s
  for s in lint typecheck test build; do
    if ! has_script "$dir" "$s"; then
      skip "app: npm run $s (script not defined in app/package.json)"
      continue
    fi
    if [ "$s" = "test" ]; then
      # vitest without `run` starts watch mode; force a single run.
      local test_cmd
      test_cmd="$(node -p 'require(process.argv[1]).scripts.test' "$dir/package.json")"
      if [[ "$test_cmd" == *vitest* && "$test_cmd" != *"vitest run"* && "$test_cmd" != *"--run"* ]]; then
        run "app: npm test -- --run" "$dir" npm test -- --run
      else
        run "app: npm test" "$dir" npm test
      fi
    else
      run "app: npm run $s" "$dir" npm run "$s"
    fi
  done
}

# ---------------------------------------------------------------- e2e (opt-in)
E2E_PID=""
E2E_TMP=""
E2E_DEPLOY_DIR=""
PRIVATE_PROXY_PID=""

cleanup_e2e() {
  if [ -n "$PRIVATE_PROXY_PID" ]; then
    kill "$PRIVATE_PROXY_PID" 2>/dev/null || true
    wait "$PRIVATE_PROXY_PID" 2>/dev/null || true
    PRIVATE_PROXY_PID=""
  fi
  if [ -n "$E2E_PID" ]; then
    kill "$E2E_PID" 2>/dev/null || true
    wait "$E2E_PID" 2>/dev/null || true
    E2E_PID=""
  fi
  if [ -n "$E2E_TMP" ] && [ -d "$E2E_TMP" ]; then
    rm -rf -- "$E2E_TMP"
    E2E_TMP=""
  fi
  if [ -n "$E2E_DEPLOY_DIR" ] && [ -d "$E2E_DEPLOY_DIR" ]; then
    rm -rf -- "$E2E_DEPLOY_DIR"
    E2E_DEPLOY_DIR=""
  fi
}

# Private mode (STRK20 beta) in the browser: the app runs as on Sepolia, its RPC goes through
# app/e2e/private/strk20Proxy.mjs (127.0.0.1 only) in front of this devnet (chain id
# SN_SEPOLIA). No live network, no real wallet, test mUSDC only.
verify_private_browser() {
  local devnet_rpc="$1/rpc" proxy_log="$E2E_TMP/strk20-proxy.log" proxy_port="" deadline
  : >"$proxy_log"
  # The public suite's dev server compiled the app with other NEXT_PUBLIC_* values (devnet
  # wallet mode). Reusing its dev cache made the private suite's first page load reload in a
  # loop (dev server ECONNRESET). Start the private dev server from a fresh dev cache.
  rm -rf -- "$ROOT/app/.next/dev"
  (cd "$ROOT/app" && DEVNET_RPC_URL="$devnet_rpc" exec node e2e/private/strk20Proxy.mjs) >"$proxy_log" 2>&1 &
  PRIVATE_PROXY_PID=$!
  deadline=$((SECONDS + 15))
  while (( SECONDS < deadline )); do
    proxy_port=$(sed -nE 's/^strk20 proxy listening on 127\.0\.0\.1:([0-9]+)$/\1/p' "$proxy_log")
    [ -n "$proxy_port" ] && break
    if ! kill -0 "$PRIVATE_PROXY_PID" 2>/dev/null; then break; fi
    sleep 0.1
  done
  if [ -z "$proxy_port" ]; then
    cat "$proxy_log" >&2
    record FAIL "e2e: Playwright Chromium private mode (STRK20 test front did not start)"
    FAILED=1
    return
  fi
  local proxy="http://127.0.0.1:$proxy_port"
  run "e2e: Playwright Chromium private mode (STRK20 test front)" "$ROOT/app" env \
    NEXT_PUBLIC_PRIVATE_MODE=1 NEXT_PUBLIC_WALLET_MODE=starkzap NEXT_PUBLIC_STARKNET_NETWORK=sepolia \
    NEXT_PUBLIC_STARKNET_RPC_URL="$proxy/rpc" NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK=1 PRIVATE_E2E_PROXY_URL="$proxy" \
    PRIVATE_E2E_DEVNET_RPC_URL="$devnet_rpc" METADATA_FILE="$E2E_TMP/private-metadata.json" \
    NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS= NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH= OFFCHAIN_SEED_FILE= \
    npx playwright test -c playwright.private.config.ts
  kill "$PRIVATE_PROXY_PID" 2>/dev/null || true
  wait "$PRIVATE_PROXY_PID" 2>/dev/null || true
  PRIVATE_PROXY_PID=""
}

# V2 invite tickets (CircleVaultV2) in the browser: the same devnet, the app pointed at the
# ticket factory that deploy-testnet.sh adds, NEXT_PUBLIC_INVITE_TICKETS=1 and its own
# metadata file. A fresh dev cache, because the NEXT_PUBLIC_* values differ from the suites
# before it.
verify_tickets_browser() {
  local manifest="$1" factory class
  factory=$(jq -r '.ticket_factory // empty' "$manifest")
  class=$(jq -r '.ticket_vault_class // empty' "$manifest")
  if [ -z "$factory" ] || [ -z "$class" ]; then
    record FAIL "e2e: Playwright Chromium invite tickets (no ticket factory in the deployment)"
    FAILED=1
    return
  fi
  rm -rf -- "$ROOT/app/.next/dev"
  run "e2e: Playwright Chromium invite tickets (CircleVaultV2)" "$ROOT/app" env \
    NEXT_PUBLIC_INVITE_TICKETS=1 NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS="$factory" NEXT_PUBLIC_VAULT_CLASS_HASH="$class" \
    NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS= NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH= OFFCHAIN_SEED_FILE= \
    METADATA_FILE="$E2E_TMP/tickets-metadata.json" \
    npx playwright test -c playwright.tickets.config.ts
}

verify_e2e() {
  if ! command -v starknet-devnet >/dev/null 2>&1; then
    skip "e2e: starknet-devnet not installed (run scripts/setup.sh, or see https://starknet-io.github.io/starknet-devnet/docs/running/install)"
    return
  fi
  # Only skip a missing binary. Other launch failures must fail verification.
  local probe=0
  (cd "$ROOT/app" && node -e '
    const { chromium } = require("@playwright/test");
    const path = process.env.PW_CHROMIUM_PATH;
    chromium.launch(path ? { executablePath: path } : {}).then(b => b.close()).catch(e => {
      if (/Executable doesn.t exist at /.test(e.message)) process.exit(77);
      console.error(e.message);
      process.exit(1);
    });
  ') || probe=$?
  local chromium_missing=0
  if [[ $probe == 77 ]]; then
    if [[ $TARGET == browser ]]; then
      skip "browser: Chromium missing (cd app && npx playwright install --only-shell chromium)"
      return
    fi
    chromium_missing=1
  elif [[ $probe != 0 ]]; then
    record FAIL "browser: Chromium launch (run scripts/setup.sh)"
    FAILED=1
    return
  fi
  if [[ $TARGET == e2e ]]; then
    run "e2e: scripts/devnet-smoke.sh" "$ROOT" bash scripts/devnet-smoke.sh
    run "e2e: scripts/devnet-smoke-savings.sh" "$ROOT" bash scripts/devnet-smoke-savings.sh
  fi

  # Both targets use an isolated deployment. The full target also seeds demo circles.
  trap cleanup_e2e EXIT
  trap 'cleanup_e2e; exit 130' INT
  trap 'cleanup_e2e; exit 143' TERM

  export NO_PROXY="127.0.0.1,${NO_PROXY:-}"
  export no_proxy="127.0.0.1,${no_proxy:-}"

  if [ -L "$HOME/.altinginibe-secrets" ]; then
    record FAIL "e2e: refusing symlinked ~/.altinginibe-secrets"
    FAILED=1
    return
  fi
  (umask 077 && mkdir -p "$HOME/.altinginibe-secrets" && chmod 700 "$HOME/.altinginibe-secrets")
  E2E_TMP=$(mktemp -d "$HOME/.altinginibe-secrets/verify-e2e.XXXXXXXX")
  chmod 700 "$E2E_TMP"
  E2E_DEPLOY_DIR="$ROOT/contracts/target/deployments/e2e-$$"
  mkdir -p "$E2E_DEPLOY_DIR"

  printf '\n==> e2e: start fresh local devnet\n'
  # The process substitution may start after the first poll.
  : >"$E2E_TMP/node.log"
  RUST_LOG=info starknet-devnet --host 127.0.0.1 --port 0 --seed 42 --chain-id TESTNET --accounts 10 \
    > >(grep --line-buffered 'Devnet listening on 127[.]0[.]0[.]1:' >"$E2E_TMP/node.log") 2>&1 &
  E2E_PID=$!

  local port="" base="" deadline=$((SECONDS + 15))
  while (( SECONDS < deadline )); do
    if ! kill -0 "$E2E_PID" 2>/dev/null; then
      record FAIL "e2e: app devnet integration (starknet-devnet exited prematurely)"
      FAILED=1
      cleanup_e2e
      return
    fi
    port=$(sed -nE 's/.*Devnet listening on 127\.0\.0\.1:([0-9]+).*/\1/p' "$E2E_TMP/node.log")
    if [ -n "$port" ]; then
      base="http://127.0.0.1:$port"
      if curl -q -fsS --max-time 1 "$base/is_alive" >/dev/null 2>&1; then
        break
      fi
    fi
    sleep 0.1
  done

  if [ -z "$port" ] || ! curl -q -fsS --max-time 1 "$base/is_alive" >/dev/null 2>&1; then
    record FAIL "e2e: app devnet integration (devnet did not become alive)"
    FAILED=1
    cleanup_e2e
    return
  fi

  local acct_file="$E2E_TMP/accounts.json"
  local deploy_manifest="$E2E_DEPLOY_DIR/devnet.json"
  local demo_manifest="$E2E_DEPLOY_DIR/demo-devnet.json"

  (
    umask 077
    curl -q -fsS --max-time 10 -H 'Content-Type: application/json' \
      -d '{"jsonrpc":"2.0","id":1,"method":"devnet_getPredeployedAccounts","params":{}}' \
      "$base/rpc" |
      jq -e '.result[0] | select(.address and .public_key and .private_key) |
        {"alpha-sepolia":{"local":{address,public_key,private_key,type:"open_zeppelin",deployed:true,legacy:false}}}' \
      >"$acct_file"
    chmod 600 "$acct_file"
  )

  run "e2e: deploy-testnet.sh" "$ROOT" \
    env DEVNET_PORT="$port" SNCAST_ACCOUNTS_FILE="$acct_file" DEPLOY_MANIFEST="$deploy_manifest" \
    bash scripts/deploy-testnet.sh

  if [[ $FAILED == 0 ]]; then
    export NEXT_PUBLIC_WALLET_MODE=devnet NEXT_PUBLIC_STARKNET_NETWORK=devnet
    export NEXT_PUBLIC_STARKNET_RPC_URL="$base/rpc"
    NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=$(jq -er '.factory' "$deploy_manifest")
    NEXT_PUBLIC_USDC_TOKEN_ADDRESS=$(jq -er '.token' "$deploy_manifest")
    NEXT_PUBLIC_VAULT_CLASS_HASH=$(jq -er '.vault_class' "$deploy_manifest")
    export NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS NEXT_PUBLIC_USDC_TOKEN_ADDRESS NEXT_PUBLIC_VAULT_CLASS_HASH
    # Date-locked savings mode: deploy-testnet.sh adds a savings factory on devnet.
    NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS=$(jq -r '.savings_factory // empty' "$deploy_manifest")
    NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH=$(jq -r '.savings_vault_class // empty' "$deploy_manifest")
    export NEXT_PUBLIC_SAVINGS_FACTORY_ADDRESS NEXT_PUBLIC_SAVINGS_VAULT_CLASS_HASH
    # V2 invite tickets: the ticket devnet test and the invite-ticket browser suite read these
    # (the other suites keep V1).
    DEVNET_TICKET_FACTORY_ADDRESS=$(jq -r '.ticket_factory // empty' "$deploy_manifest")
    DEVNET_TICKET_VAULT_CLASS_HASH=$(jq -r '.ticket_vault_class // empty' "$deploy_manifest")
    export DEVNET_TICKET_FACTORY_ADDRESS DEVNET_TICKET_VAULT_CLASS_HASH
    export METADATA_STORE=file METADATA_FILE="$E2E_TMP/metadata.json" GEO_MISSING_POLICY=allow
    export OFFCHAIN_SEED_FILE=""
    if [[ $TARGET == e2e ]]; then
      run "e2e: scripts/demo-seed.sh" "$ROOT" \
        env DEVNET_PORT="$port" DEPLOY_MANIFEST="$deploy_manifest" DEMO_MANIFEST="$demo_manifest" \
        bash scripts/demo-seed.sh
      export OFFCHAIN_SEED_FILE="$demo_manifest"
      # scripts/keeper.sh signs with the e2e deployer account file (mode 600, this run only).
      export KEEPER_ACCOUNTS_FILE="$acct_file"
      run "e2e: app devnet integration" "$ROOT/app" npm run test:devnet
    fi
    if [[ $chromium_missing == 1 ]]; then
      skip "e2e: Playwright Chromium (Chromium missing: cd app && npx playwright install --only-shell chromium)"
    else
      run "e2e: Playwright Chromium" "$ROOT/app" npm run test:e2e
      verify_private_browser "$base"
      verify_tickets_browser "$deploy_manifest"
    fi
  fi

  cleanup_e2e
}

# ---------------------------------------------------------------- scripts
# Offline tests for scripts/enable-ci.sh (R6-E-07): stubbed gh, file:// git
# remotes, a self-deleting temp dir; no network and no real verify.sh run.
verify_scripts() {
  if [ ! -f "$ROOT/scripts/tests/enable-ci.test.sh" ]; then
    skip "scripts: enable-ci tests (scripts/tests/enable-ci.test.sh not found)"
    return
  fi
  if ! command -v jq >/dev/null 2>&1; then
    skip "scripts: enable-ci tests (jq not installed)"
    return
  fi
  run "scripts: enable-ci tests" "$ROOT" bash scripts/tests/enable-ci.test.sh
}

START=$(date +%s)
if [[ $TARGET == e2e || $TARGET == browser ]]; then verify_e2e; fi
if [ "$TARGET" = all ] || [ "$TARGET" = contracts ]; then verify_contracts; fi
if [ "$TARGET" = all ] || [ "$TARGET" = app ]; then verify_app; fi
if [ "$TARGET" = all ]; then verify_scripts; fi
END=$(date +%s)

printf '\n================ verify summary (%ss) ================\n' "$((END - START))"
for line in ${RESULTS[@]+"${RESULTS[@]}"}; do
  printf '%s\n' "$line"
done
if [ "$FAILED" -ne 0 ]; then
  printf 'RESULT: FAIL\n'
  exit 1
fi
printf 'RESULT: OK\n'

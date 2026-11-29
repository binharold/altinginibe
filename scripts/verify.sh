#!/usr/bin/env bash
# Run every project check. Exits non-zero if any check fails.
#
# Usage: scripts/verify.sh [all|contracts|app|e2e]   (default: all)
#
#   all        contracts + app (fast, no devnet; used by CI)
#   e2e        opt-in: scripts/devnet-smoke.sh on a temporary local starknet-devnet;
#              prints SKIP and exits 0 when starknet-devnet is not installed
#
# Parts that do not exist yet (no contracts/Scarb.toml, no app/package.json)
# are reported as SKIP so this script works before every branch is merged.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${1:-all}"

case "$TARGET" in
  all | contracts | app | e2e) ;;
  *)
    echo "usage: $0 [all|contracts|app|e2e]" >&2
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

cleanup_e2e() {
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

verify_e2e() {
  if ! command -v starknet-devnet >/dev/null 2>&1; then
    skip "e2e: starknet-devnet not installed (run scripts/setup.sh, or see https://starknet-io.github.io/starknet-devnet/docs/running/install)"
    return
  fi
  run "e2e: scripts/devnet-smoke.sh" "$ROOT" bash scripts/devnet-smoke.sh

  # Fresh devnet on a free port for deploy + demo-seed + optional app test:devnet.
  trap cleanup_e2e EXIT
  trap 'cleanup_e2e; exit 130' INT
  trap 'cleanup_e2e; exit 143' TERM

  export NO_PROXY="127.0.0.1,${NO_PROXY:-}"
  export no_proxy="127.0.0.1,${no_proxy:-}"

  mkdir -p "$HOME/.altinginibe-secrets"
  E2E_TMP=$(mktemp -d "$HOME/.altinginibe-secrets/verify-e2e.XXXXXXXX")
  chmod 700 "$E2E_TMP"
  E2E_DEPLOY_DIR="$ROOT/contracts/target/deployments/e2e-$$"
  mkdir -p "$E2E_DEPLOY_DIR"

  printf '\n==> e2e: start fresh devnet for demo-seed and app integration\n'
  RUST_LOG=info starknet-devnet --host 127.0.0.1 --port 0 --seed 42 --chain-id TESTNET --accounts 10 \
    >"$E2E_TMP/node.log" 2>&1 &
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

  if [ -f "$deploy_manifest" ]; then
    run "e2e: scripts/demo-seed.sh" "$ROOT" \
      env DEVNET_PORT="$port" DEPLOY_MANIFEST="$deploy_manifest" DEMO_MANIFEST="$demo_manifest" \
      bash scripts/demo-seed.sh
  else
    record FAIL "e2e: scripts/demo-seed.sh (deploy manifest missing)"
    FAILED=1
  fi

  if [ -f "$ROOT/app/package.json" ] && has_script "$ROOT/app" test:devnet; then
    if [ -f "$deploy_manifest" ] && [ -f "$demo_manifest" ]; then
      local factory token vault_class
      factory=$(jq -er '.factory' "$deploy_manifest")
      token=$(jq -er '.token' "$deploy_manifest")
      vault_class=$(jq -er '.vault_class' "$deploy_manifest")
      run "e2e: app devnet integration" "$ROOT/app" \
        env \
        NEXT_PUBLIC_WALLET_MODE=devnet \
        NEXT_PUBLIC_STARKNET_NETWORK=devnet \
        NEXT_PUBLIC_STARKNET_RPC_URL="http://127.0.0.1:$port/rpc" \
        NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS="$factory" \
        NEXT_PUBLIC_USDC_TOKEN_ADDRESS="$token" \
        NEXT_PUBLIC_VAULT_CLASS_HASH="$vault_class" \
        OFFCHAIN_SEED_FILE="$demo_manifest" \
        npm run test:devnet
    else
      record FAIL "e2e: app devnet integration (seed manifests missing)"
      FAILED=1
    fi
  else
    skip "e2e: app devnet integration (test:devnet not defined in app/package.json)"
  fi

  cleanup_e2e
}

START=$(date +%s)
if [ "$TARGET" = e2e ]; then verify_e2e; fi
if [ "$TARGET" = all ] || [ "$TARGET" = contracts ]; then verify_contracts; fi
if [ "$TARGET" = all ] || [ "$TARGET" = app ]; then verify_app; fi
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

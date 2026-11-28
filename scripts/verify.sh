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
verify_e2e() {
  if ! command -v starknet-devnet >/dev/null 2>&1; then
    skip "e2e: starknet-devnet not installed (run scripts/setup.sh, or see https://starknet-io.github.io/starknet-devnet/docs/running/install)"
    return
  fi
  run "e2e: scripts/devnet-smoke.sh" "$ROOT" bash scripts/devnet-smoke.sh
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

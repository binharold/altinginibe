#!/usr/bin/env bash
# Record a silent mobile-viewport (390x844) demo video of Crewturn on a fresh local starknet-devnet.
#
# Usage: scripts/record-demo.sh
# Output: demo-output/demo-<YYYYMMDD-HHMMSS>.webm (git-ignored)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$HOME/.local/bin:$HOME/.asdf/shims:$PATH"
export NEXT_TELEMETRY_DISABLED=1
export FORCE_COLOR=0
export NO_PROXY="127.0.0.1,${NO_PROXY:-}"
export no_proxy="127.0.0.1,${no_proxy:-}"

die() { echo "ERROR: $*" >&2; exit 1; }

for tool in starknet-devnet jq curl node; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool is required (run scripts/setup.sh)"
done

if [ ! -d "$ROOT/app/node_modules" ]; then
  die "app/node_modules missing (run scripts/setup.sh)"
fi

if ! git -C "$ROOT" check-ignore -q -- "$ROOT/demo-output/"; then
  die "demo-output/ must be git-ignored before recording"
fi

# Verify Chromium is installed before starting devnet.
probe=0
(cd "$ROOT/app" && node -e '
  const { chromium } = require("@playwright/test");
  chromium.launch().then(b => b.close()).catch(e => {
    if (/Executable doesn.t exist at /.test(e.message)) process.exit(77);
    console.error(e.message);
    process.exit(1);
  });
') || probe=$?
if [[ $probe == 77 ]]; then
  die "Playwright Chromium missing (run: cd app && npx playwright install --only-shell chromium)"
elif [[ $probe != 0 ]]; then
  die "Playwright Chromium failed to launch"
fi

DEVNET_PID=""
TMP_DIR=""
DEPLOY_DIR=""

cleanup() {
  if [ -n "$DEVNET_PID" ]; then
    kill "$DEVNET_PID" 2>/dev/null || true
    wait "$DEVNET_PID" 2>/dev/null || true
    DEVNET_PID=""
  fi
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
    rm -rf -- "$TMP_DIR"
    TMP_DIR=""
  fi
  if [ -n "$DEPLOY_DIR" ] && [ -d "$DEPLOY_DIR" ]; then
    rm -rf -- "$DEPLOY_DIR"
    DEPLOY_DIR=""
  fi
}

trap cleanup EXIT
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

umask 077
[[ ! -L "$HOME/.altinginibe-secrets" ]] || die "Refusing symlinked secrets directory"
mkdir -p "$HOME/.altinginibe-secrets"
chmod 700 "$HOME/.altinginibe-secrets"
TMP_DIR="$(mktemp -d "$HOME/.altinginibe-secrets/record-demo.XXXXXXXX")"
chmod 700 "$TMP_DIR"
DEPLOY_DIR="$ROOT/contracts/target/deployments/demo-rec-$$"
mkdir -p "$DEPLOY_DIR"

echo "==> Starting fresh local starknet-devnet"
RUST_LOG=info starknet-devnet --host 127.0.0.1 --port 0 --seed 42 --chain-id TESTNET --accounts 10 \
  > >(grep --line-buffered 'Devnet listening on 127[.]0[.]0[.]1:' >"$TMP_DIR/node.log") 2>&1 &
DEVNET_PID=$!

port=""
base=""
deadline=$((SECONDS + 15))
while (( SECONDS < deadline )); do
  if ! kill -0 "$DEVNET_PID" 2>/dev/null; then
    die "starknet-devnet exited prematurely"
  fi
  port="$(sed -nE 's/.*Devnet listening on 127\.0\.0\.1:([0-9]+).*/\1/p' "$TMP_DIR/node.log")"
  if [ -n "$port" ]; then
    base="http://127.0.0.1:$port"
    if curl -q -fsS --max-time 1 "$base/is_alive" >/dev/null 2>&1; then
      break
    fi
  fi
  sleep 0.1
done

if [ -z "$port" ] || ! curl -q -fsS --max-time 1 "$base/is_alive" >/dev/null 2>&1; then
  die "starknet-devnet did not become alive"
fi

acct_file="$TMP_DIR/accounts.json"
deploy_manifest="$DEPLOY_DIR/devnet.json"
demo_manifest="$DEPLOY_DIR/demo-devnet.json"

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

echo "==> Deploying contracts to local devnet (port $port)"
DEVNET_PORT="$port" SNCAST_ACCOUNTS_FILE="$acct_file" DEPLOY_MANIFEST="$deploy_manifest" \
  bash "$ROOT/scripts/deploy-testnet.sh"

echo "==> Seeding demo circles on local devnet"
DEVNET_PORT="$port" DEPLOY_MANIFEST="$deploy_manifest" DEMO_MANIFEST="$demo_manifest" \
  bash "$ROOT/scripts/demo-seed.sh"

export NEXT_PUBLIC_WALLET_MODE=devnet
export NEXT_PUBLIC_STARKNET_NETWORK=devnet
export NEXT_PUBLIC_STARKNET_RPC_URL="$base/rpc"
NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS="$(jq -er '.factory' "$deploy_manifest")"
NEXT_PUBLIC_USDC_TOKEN_ADDRESS="$(jq -er '.token' "$deploy_manifest")"
NEXT_PUBLIC_VAULT_CLASS_HASH="$(jq -er '.vault_class' "$deploy_manifest")"
export NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS NEXT_PUBLIC_USDC_TOKEN_ADDRESS NEXT_PUBLIC_VAULT_CLASS_HASH
export METADATA_STORE=file
export METADATA_FILE="$TMP_DIR/metadata.json"
export GEO_MISSING_POLICY=allow
export OFFCHAIN_SEED_FILE="$demo_manifest"
DEMO_ACTIVE_VAULT="$(jq -er '.circles[] | select(.key=="active") | .vault' "$demo_manifest")"
DEMO_ACTIVE_INVITE_CODE="$(jq -er '.circles[] | select(.key=="active") | .invite_code' "$demo_manifest")"
export DEMO_ACTIVE_VAULT DEMO_ACTIVE_INVITE_CODE

results_dir="$TMP_DIR/pw-results"
scenes_tmp="$TMP_DIR/scenes.json"
export DEMO_SCENES_FILE="$scenes_tmp"
echo "==> Recording silent mobile demo via Playwright"
(cd "$ROOT/app" && npx playwright test --config=playwright.demo.config.ts --output="$results_dir")

webm_src="$(find "$results_dir" -type f -name '*.webm' | head -n 1)"
if [ -z "$webm_src" ] || [ ! -f "$webm_src" ]; then
  die "No .webm video produced in $results_dir"
fi

mkdir -p "$ROOT/demo-output"
timestamp="$(date +%Y%m%d-%H%M%S)"
out_file="$ROOT/demo-output/demo-${timestamp}.webm"
cp -- "$webm_src" "$out_file"
if [ -f "$scenes_tmp" ]; then
  cp -- "$scenes_tmp" "$ROOT/demo-output/demo-${timestamp}.scenes.json"
fi

file_size="$(wc -c <"$out_file" | tr -d ' ')"
echo "==> Demo video saved: $out_file (${file_size} bytes)"
if command -v ffprobe >/dev/null 2>&1; then
  duration="$(ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "$out_file" || true)"
  if [ -n "$duration" ]; then
    echo "==> Measured duration: ${duration}s"
  fi
fi

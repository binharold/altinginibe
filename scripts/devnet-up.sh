#!/usr/bin/env bash
# Start a local starknet-devnet (seed 42, 10 accounts), deploy contracts,
# optionally seed demo circles, and write env files for the Next.js app.
#
# Usage: scripts/devnet-up.sh [--seed-demo] [--write-app-env] [--foreground]
set +x
set -euo pipefail
umask 077

export PATH="$HOME/.local/bin:$HOME/.asdf/shims:$PATH"

die() { echo "ERROR: $*" >&2; exit 1; }
usage() {
    echo "Usage: $0 [--seed-demo] [--write-app-env] [--foreground]"
}

seed_demo=0
write_app_env=0
foreground=0

while [[ $# -gt 0 ]]; do
    case "$1" in
        --seed-demo) seed_demo=1 ;;
        --write-app-env) write_app_env=1 ;;
        --foreground) foreground=1 ;;
        -h | --help) usage; exit 0 ;;
        *) usage >&2; exit 2 ;;
    esac
    shift
done

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
port=${DEVNET_PORT:-5050}
if ! [[ $port =~ ^[0-9]{1,5}$ ]] || (( port < 1 || port > 65535 )); then
    die "Invalid DEVNET_PORT: $port"
fi

export NO_PROXY="127.0.0.1,${NO_PROXY:-}"
export no_proxy="127.0.0.1,${no_proxy:-}"

base="http://127.0.0.1:$port"
rpc_url="$base/rpc"

command -v starknet-devnet >/dev/null 2>&1 || die "starknet-devnet not installed (run scripts/setup.sh)"
devnet_ver=$(starknet-devnet --version)
[[ $devnet_ver == 'starknet-devnet 0.12.0' ]] || die "Expected starknet-devnet 0.12.0, got: $devnet_ver"

if curl -q -fsS --max-time 1 "$base/is_alive" >/dev/null 2>&1; then
    die "A service is already listening on $base. Stop it first or set DEVNET_PORT."
fi

secrets_dir="$HOME/.altinginibe-secrets"
mkdir -p "$secrets_dir"
chmod 700 "$secrets_dir"
run_dir=$(mktemp -d "$secrets_dir/devnet-up.XXXXXXXX")
chmod 700 "$run_dir"

pid=""
keep_alive=0

cleanup() {
    local status=$?
    if [[ $keep_alive == 0 ]]; then
        if [[ -n $pid ]]; then
            kill "$pid" 2>/dev/null || true
            wait "$pid" 2>/dev/null || true
        fi
        rm -rf -- "$run_dir"
    fi
    return "$status"
}
trap cleanup EXIT
trap 'keep_alive=0; exit 130' INT
trap 'keep_alive=0; exit 143' TERM

echo "Starting starknet-devnet 0.12.0 on 127.0.0.1:$port (seed 42, 10 accounts)..."
RUST_LOG=info starknet-devnet \
    --host 127.0.0.1 \
    --port "$port" \
    --seed 42 \
    --chain-id TESTNET \
    --accounts 10 \
    >"$run_dir/node.log" 2>&1 &
pid=$!

deadline=$((SECONDS + 15))
alive=0
while (( SECONDS < deadline )); do
    if ! kill -0 "$pid" 2>/dev/null; then
        die "starknet-devnet exited prematurely (see $run_dir/node.log)"
    fi
    if curl -q -fsS --max-time 1 "$base/is_alive" >/dev/null 2>&1; then
        alive=1
        break
    fi
    sleep 0.1
done
[[ $alive == 1 ]] || die "Timed out waiting for $base/is_alive"

rpc() {
    jq -cn --arg m "$1" --argjson p "$2" '{jsonrpc:"2.0",id:1,method:$m,params:$p}' |
        curl -q -fsS --max-time 30 -H 'Content-Type: application/json' --data-binary @- "$rpc_url" |
        jq -ce 'if .error then error(.error|tostring) else .result end'
}

norm_hex() {
    python3 -c 'import sys; print(hex(int(sys.argv[1], 16)))' "$1"
}

# Provision the sncast account file for seed-42 account 0 without clobbering
# an existing file that holds a different address.
acct0_json=$(rpc devnet_getPredeployedAccounts '{}' | jq -ce '.[0] | select(.address and .public_key and .private_key)')
addr0=$(jq -er '.address' <<<"$acct0_json")
addr0_norm=$(norm_hex "$addr0")

default_acct="$secrets_dir/devnet-accounts.json"
sncast_acct=""

if [[ -e $default_acct ]]; then
    if [[ ! -L $default_acct && -f $default_acct && -O $default_acct ]]; then
        existing_mode=$(python3 -c 'import os,stat,sys; print(format(stat.S_IMODE(os.stat(sys.argv[1]).st_mode),"o"))' "$default_acct")
        existing_addr=$(jq -er '."alpha-sepolia".local.address // empty' "$default_acct" 2>/dev/null || true)
        if [[ $existing_mode == 600 && -n $existing_addr && $(norm_hex "$existing_addr") == "$addr0_norm" ]]; then
            sncast_acct="$default_acct"
        fi
    fi
    if [[ -z $sncast_acct ]]; then
        # Existing file has different content/address: leave it untouched and use a temp file.
        sncast_acct="$run_dir/devnet-accounts.json"
        jq -e '{"alpha-sepolia":{"local":{address,public_key,private_key,type:"open_zeppelin",deployed:true,legacy:false}}}' \
            <<<"$acct0_json" >"$sncast_acct"
        chmod 600 "$sncast_acct"
    fi
else
    sncast_acct="$default_acct"
    tmp_acct="$run_dir/devnet-accounts.json.new"
    jq -e '{"alpha-sepolia":{"local":{address,public_key,private_key,type:"open_zeppelin",deployed:true,legacy:false}}}' \
        <<<"$acct0_json" >"$tmp_acct"
    chmod 600 "$tmp_acct"
    mv -n "$tmp_acct" "$sncast_acct"
    # If another process raced and created default_acct with different content, fall back to temp.
    if [[ -f $tmp_acct ]]; then
        sncast_acct="$tmp_acct"
    fi
fi

# Archive stale contracts/target/deployments/devnet.json when the node is fresh.
deploy_dir="$ROOT/contracts/target/deployments"
deploy_manifest="$deploy_dir/devnet.json"
if [[ -f $deploy_manifest ]]; then
    old_factory=$(jq -r '.factory // empty' "$deploy_manifest" 2>/dev/null || true)
    old_pending=$(jq -r '.pending // empty' "$deploy_manifest" 2>/dev/null || true)
    stale=0
    if [[ -z $old_factory || -n $old_pending ]]; then
        stale=1
    elif ! rpc starknet_getClassHashAt "[\"latest\",\"$old_factory\"]" >/dev/null 2>&1; then
        stale=1
    fi
    if [[ $stale == 1 ]]; then
        archive="$deploy_dir/devnet.json.bak.$(date +%Y%m%d-%H%M%S)"
        mv "$deploy_manifest" "$archive"
        echo "Archived stale deployment manifest to $archive"
    fi
fi

# Deploy contracts using deploy-testnet.sh.
DEVNET_PORT="$port" SNCAST_ACCOUNTS_FILE="$sncast_acct" bash "$ROOT/scripts/deploy-testnet.sh"

factory=$(jq -er '.factory' "$deploy_manifest")
token=$(jq -er '.token' "$deploy_manifest")
vault_class=$(jq -er '.vault_class' "$deploy_manifest")

demo_manifest="$deploy_dir/demo-devnet.json"
if [[ $seed_demo == 1 ]]; then
    DEVNET_PORT="$port" bash "$ROOT/scripts/demo-seed.sh"
    [[ -f $demo_manifest ]] || die "Expected demo manifest at $demo_manifest"
fi

# Write env files (never include private keys).
env_file="$deploy_dir/devnet.env"
(cd "$ROOT" && git check-ignore -q -- "$env_file") || die "Env path must be gitignored: $env_file"
mkdir -p "$deploy_dir"

write_env() {
    local target=$1
    local tmp_out="${target}.tmp.$$"
    {
        printf 'NEXT_PUBLIC_WALLET_MODE=devnet\n'
        printf 'NEXT_PUBLIC_STARKNET_NETWORK=devnet\n'
        printf 'NEXT_PUBLIC_STARKNET_RPC_URL=%s\n' "$rpc_url"
        printf 'NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS=%s\n' "$factory"
        printf 'NEXT_PUBLIC_USDC_TOKEN_ADDRESS=%s\n' "$token"
        printf 'NEXT_PUBLIC_VAULT_CLASS_HASH=%s\n' "$vault_class"
        if [[ $seed_demo == 1 ]]; then
            printf 'OFFCHAIN_SEED_FILE=%s\n' "$demo_manifest"
        fi
    } >"$tmp_out"
    mv "$tmp_out" "$target"
}

write_env "$env_file"
echo "Wrote $env_file"

if [[ $write_app_env == 1 ]]; then
    app_env="$ROOT/app/.env.development.local"
    (cd "$ROOT" && git check-ignore -q -- "$app_env") || die "App env path must be gitignored: $app_env"
    write_env "$app_env"
    echo "Wrote $app_env"
fi

echo ""
echo "Local devnet is ready:"
echo "  RPC:          $rpc_url"
echo "  Factory:      $factory"
echo "  MockUSDC:     $token"
echo "  Vault class:  $vault_class"
if [[ $seed_demo == 1 ]]; then
    echo "  Demo data:    $demo_manifest"
fi
echo "  Node PID:     $pid"

if [[ $foreground == 1 ]]; then
    echo "Running in foreground. Press Ctrl+C to stop starknet-devnet (PID $pid)."
    wait "$pid"
else
    keep_alive=1
    echo "  Stop node:    kill $pid && rm -rf \"$run_dir\""
    echo "  Next step:    cd app && npm run dev"
fi

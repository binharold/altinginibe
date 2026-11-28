#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
export NO_PROXY="127.0.0.1,${NO_PROXY:-}"
export no_proxy="127.0.0.1,${no_proxy:-}"
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$HOME/.altinginibe-secrets"
tmp=$(mktemp -d "$HOME/.altinginibe-secrets/devnet.XXXXXXXX")
pid=''
step='Build contracts'
cleanup() {
    local status=$?
    if [[ -n $pid ]]; then
        kill "$pid" 2>/dev/null || true
        wait "$pid" 2>/dev/null || true
    fi
    rm -rf -- "$tmp"
    if (( status )); then printf 'FAIL %s\n' "$step" >&2; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
pass() { printf 'PASS %s\n' "$step"; }

cd "$root/contracts"
scarb build
pass

step='Start local devnet and select funded account'
[[ $(starknet-devnet --version) == 'starknet-devnet 0.12.0' ]]
RUST_LOG=info starknet-devnet --host 127.0.0.1 --port 0 --seed 42 --chain-id TESTNET --accounts 1 >"$tmp/node.log" 2>&1 &
pid=$!
deadline=$((SECONDS + 15))
while (( SECONDS < deadline )); do
    kill -0 "$pid"
    port=$(sed -nE 's/.*Devnet listening on 127\.0\.0\.1:([0-9]+).*/\1/p' "$tmp/node.log")
    base="http://127.0.0.1:$port"
    if [[ -n $port ]] && curl -fsS --max-time 1 "$base/is_alive" >/dev/null; then break; fi
    sleep 0.1
done
[[ -n $port ]]
curl -fsS --max-time 1 "$base/is_alive" >/dev/null
rpc() {
    local payload
    payload=$(jq -cn --arg m "$1" --argjson p "$2" '{jsonrpc:"2.0",id:1,method:$m,params:$p}')
    curl -fsS --max-time 10 -H 'Content-Type: application/json' -d "$payload" "$base/rpc" |
        jq -e 'if .error then error(.error|tostring) else .result end'
}
rpc devnet_getPredeployedAccounts '{}' |
    jq -e '.[0] | select(.private_key and .address and .public_key)
        | {"alpha-sepolia":{"smoke":{address,private_key,public_key,type:"open_zeppelin",deployed:true,legacy:false}}}' \
        >"$tmp/accounts.json"
organizer=$(jq -er '."alpha-sepolia".smoke.address' "$tmp/accounts.json")
cast() {
    sncast --json --scarb-profile dev --account smoke --accounts-file "$tmp/accounts.json" \
        --wait --wait-retry-interval 1 "$@" --url "$base/rpc"
}
field() {
    jq -er --arg name "$1" 'if .error then error(.error) else select(.type == "response") | .[$name] end'
}
pass

step='Declare MockUSDC, CircleVault and CircleFactory'
declare_class() { cast declare --contract-name "$1" | field class_hash; }
token_class=$(declare_class MockUSDC)
vault_class=$(declare_class CircleVault)
factory_class=$(declare_class CircleFactory)
pass

step='Deploy factory and MockUSDC'
token=$(cast deploy --class-hash "$token_class" | field contract_address)
factory=$(cast deploy --class-hash "$factory_class" --constructor-calldata "$vault_class" "$token" | field contract_address)
pass

step='Create two distinct vaults'
create_circle() {
    local tx
    tx=$(cast invoke --contract-address "$factory" --function create_circle \
        --calldata 3 1250000 1 | field transaction_hash) || return 1
    rpc starknet_getTransactionReceipt "[\"$tx\"]" |
        jq -er --arg f "$factory" --arg o "$organizer" '
            def norm: ascii_downcase | sub("^0x0*"; "0x");
            [.events[] | select((.from_address|norm) == ($f|norm) and
                (.keys|length) == 3 and (.keys[1]|norm) == ($o|norm)) | .keys[2]|norm]
            | select(length == 1) | .[0]'
}
first=$(create_circle)
second=$(create_circle)
[[ $first != "$second" ]]
pass

step='Check vault config, Forming phase and round zero'
assert_call() {
    local address=$1 method=$2 expected=$3
    shift 3
    local result
    result=$(cast call --contract-address "$address" --function "$method" "$@" | field response_raw)
    python3 - "$result" "$expected" <<'PY'
import json
import sys

actual = [int(felt, 0) for felt in json.loads(sys.argv[1])]
expected = [int(felt, 0) for felt in sys.argv[2].split()]
if actual != expected:
    sys.exit(f"expected {expected}, got {actual}")
PY
}
assert_call "$factory" is_circle 1 --calldata "$first"
assert_call "$factory" is_circle 1 --calldata "$second"
assert_call "$factory" is_circle 0 --calldata "$token"
assert_call "$first" factory "$factory"
assert_call "$first" config "$organizer $token 3 1250000 1"
assert_call "$first" phase 0
assert_call "$first" current_round 0
pass

step='Mint mock USDC and verify balance and six decimals'
cast invoke --contract-address "$token" --function mint --calldata "$organizer" 1250000 0 | field transaction_hash >/dev/null
assert_call "$token" balance_of '1250000 0' --calldata "$organizer"
assert_call "$token" decimals 6
pass

step='Verify contribute reverts with NOT_IMPLEMENTED'
cast invoke --contract-address "$first" --function contribute --calldata 1 >"$tmp/revert.json" 2>&1 || :
jq -e '.error | contains("NOT_IMPLEMENTED")' "$tmp/revert.json" >/dev/null
pass

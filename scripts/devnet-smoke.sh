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
        # A TERM that lands between fork and exec is taken by this shell's trap and never
        # reaches the node, so stop it hard after 5 s instead of waiting forever.
        for _ in {1..50}; do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
        kill -9 "$pid" 2>/dev/null || true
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
# Create the log first: sed on a missing log would end the script (set -e) before the node
# has even started.
: >"$tmp/node.log"
RUST_LOG=info starknet-devnet --host 127.0.0.1 --port 0 --seed 42 --chain-id TESTNET --accounts 3 >"$tmp/node.log" 2>&1 &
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
    jq -e 'select(length == 3) | to_entries | map(.value as $a | select($a.private_key and $a.address and $a.public_key)
        | {key: "a\(.key)", value: ($a | {address,private_key,public_key,type:"open_zeppelin",deployed:true,legacy:false})})
        | {"alpha-sepolia": from_entries}' >"$tmp/accounts.json"
acct() { jq -er --arg n "$1" '."alpha-sepolia"[$n].address' "$tmp/accounts.json"; }
organizer=$(acct a0)
alice=$(acct a1)
bob=$(acct a2)
as=a0
cast() {
    sncast --json --scarb-profile dev --account "$as" --accounts-file "$tmp/accounts.json" \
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

step='Lifecycle: invite, approve, propose order, confirm and start'
# Every call below is signed by the member's own account; nobody signs for anyone else.
run() { local who=$1; shift; as=$who cast "$@" | field transaction_hash >/dev/null; }
call_raw() { cast call --contract-address "$1" --function "$2" "${@:3}" | field response_raw; }
c=1250000 # the circle contribution: 1.25 mock USDC
vault=$first
for who in a0 a1 a2; do run "$who" invoke --contract-address "$vault" --function request_join; done
for member in "$organizer" "$alice" "$bob"; do
    run a0 invoke --contract-address "$vault" --function approve_member --calldata "$member"
done
assert_call "$vault" approved_count 3
# Pin devnet time so the monthly schedule (period_kind 1) is deterministic: t0+2d, +30d, +30d.
t0=$(( $(date +%s) + 60 ))
set_time() { rpc devnet_setTime "{\"time\": $1, \"generate_block\": true}" >/dev/null; }
set_time "$t0"
d1=$((t0 + 2 * 86400)); d2=$((d1 + 2592000)); d3=$((d2 + 2592000))
run a0 invoke --contract-address "$vault" --function set_payout_order \
    --calldata 3 "$organizer" "$alice" "$bob" 3 "$d1" "$d2" "$d3"
version=$(call_raw "$vault" order_version | jq -er '.[0]')
assert_call "$vault" proposed_schedule "3 $organizer $alice $bob 3 $d1 $d2 $d3"
[[ $(call_raw "$vault" order_hash | jq -er '.[0]') != 0x0 ]]
for who in a0 a1 a2; do run "$who" invoke --contract-address "$vault" --function confirm_order --calldata "$version"; done
run a0 invoke --contract-address "$vault" --function start
assert_call "$vault" phase 1
assert_call "$vault" size 3
assert_call "$vault" current_round 1
pass

step='Round 1: approve + contribute multicall from each payer, pot released to organizer'
for who in a0 a1 a2; do
    addr=$(acct "$who")
    cast invoke --contract-address "$token" --function mint --calldata "$addr" 10000000 0 | field transaction_hash >/dev/null
done
assert_call "$token" balance_of '11250000 0' --calldata "$organizer"
pay() { # pay <account> <round>: exact single-contribution approve and contribute, one transaction
    as=$1 sncast --json --account "$1" --accounts-file "$tmp/accounts.json" multicall execute \
        --url "$base/rpc" \
        invoke --contract-address "$token" --function approve --calldata "$vault" "$c" 0 / \
        invoke --contract-address "$vault" --function contribute --calldata "$2" |
        field transaction_hash >/dev/null
}
pay a1 1
pay a2 1
assert_call "$vault" current_round 2
assert_call "$vault" payout_owed "$((2 * c)) 0" --calldata 1
run a2 invoke --contract-address "$vault" --function release_payout --calldata 1
assert_call "$token" balance_of "$((11250000 + 2 * c)) 0" --calldata "$organizer"
assert_call "$token" balance_of '0 0' --calldata "$vault"
pass

step='Round 2: bob does not pay, partial settlement after close'
set_time $((d1 + 3600))
pay a0 2
cast invoke --contract-address "$vault" --function settle_round --calldata 2 >"$tmp/early.json" 2>&1 || :
jq -se 'any(.[] | objects | .error | strings; contains("TOO_EARLY"))' "$tmp/early.json" >/dev/null
set_time $((d2 + 86400 + 60))
run a0 invoke --contract-address "$vault" --function settle_round --calldata 2
assert_call "$vault" payout_owed "$c 0" --calldata 2
assert_call "$vault" owes 1 --calldata 2 "$bob"
pass

step='Round 3: bob is recipient, his round-2 debt is netted (C-01), circle completes'
pay a0 3
pay a1 3
assert_call "$vault" phase 2
assert_call "$vault" current_round 0
assert_call "$vault" payout_owed "$c 0" --calldata 3
assert_call "$vault" payout_owed "$((2 * c)) 0" --calldata 2
assert_call "$vault" owes 0 --calldata 2 "$bob"
assert_call "$token" balance_of "$((3 * c)) 0" --calldata "$vault" # = payout_owed(2) + payout_owed(3)
cast invoke --contract-address "$vault" --function pay_arrears --calldata 2 >"$tmp/dup.json" 2>&1 || :
jq -se 'any(.[] | objects | .error | strings; contains("BAD_MEMBER") or contains("ALREADY_PAID"))' "$tmp/dup.json" >/dev/null
for r in 2 3; do run a0 invoke --contract-address "$vault" --function release_payout --calldata "$r"; done
pass

step='Final balances: no fee, nothing left in the vault'
assert_call "$token" balance_of '0 0' --calldata "$vault"
assert_call "$token" balance_of '11250000 0' --calldata "$organizer"
assert_call "$token" balance_of '10000000 0' --calldata "$alice"
assert_call "$token" balance_of '10000000 0' --calldata "$bob"
pass

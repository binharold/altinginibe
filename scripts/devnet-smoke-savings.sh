#!/usr/bin/env bash
# End-to-end smoke of the date-locked savings vault (second mode) on a local starknet-devnet.
# Spec: docs/CONTRACT_INTERFACE.md, "Date-locked savings vault". Same style as devnet-smoke.sh.
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
export NO_PROXY="127.0.0.1,${NO_PROXY:-}"
export no_proxy="127.0.0.1,${no_proxy:-}"
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$HOME/.altinginibe-secrets"
tmp=$(mktemp -d "$HOME/.altinginibe-secrets/devnet-savings.XXXXXXXX")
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

step='Start local devnet and select funded accounts'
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
call_raw() { cast call --contract-address "$1" --function "$2" "${@:3}" | field response_raw; }
# Every write below is signed by the member's own account; nobody signs for anyone else.
run() { local who=$1; shift; as=$who cast "$@" | field transaction_hash >/dev/null; }
# A write that must revert with the given contract error.
fails_with() {
    local who=$1 error=$2
    shift 2
    as=$who cast "$@" >"$tmp/revert.json" 2>&1 || :
    jq -se --arg e "$error" 'any(.[] | objects | .error | strings; contains($e))' "$tmp/revert.json" >/dev/null
}
pass

step='Declare MockUSDC, SavingsVault and the unchanged CircleFactory'
declare_class() { cast declare --contract-name "$1" | field class_hash; }
token_class=$(declare_class MockUSDC)
savings_class=$(declare_class SavingsVault)
factory_class=$(declare_class CircleFactory)
pass

step='Deploy MockUSDC and a savings factory (CircleFactory with the SavingsVault class)'
token=$(cast deploy --class-hash "$token_class" | field contract_address)
factory=$(cast deploy --class-hash "$factory_class" --constructor-calldata "$savings_class" "$token" | field contract_address)
assert_call "$factory" vault_class_hash "$savings_class"
pass

step='Create a savings circle and check its Forming state'
c=1250000 # 1.25 mock USDC per round, weekly (period_kind 0)
tx=$(cast invoke --contract-address "$factory" --function create_circle --calldata 3 "$c" 0 | field transaction_hash)
vault=$(rpc starknet_getTransactionReceipt "[\"$tx\"]" |
    jq -er --arg f "$factory" --arg o "$organizer" '
        def norm: ascii_downcase | sub("^0x0*"; "0x");
        [.events[] | select((.from_address|norm) == ($f|norm) and
            (.keys|length) == 3 and (.keys[1]|norm) == ($o|norm)) | .keys[2]|norm]
        | select(length == 1) | .[0]')
assert_call "$factory" is_circle 1 --calldata "$vault"
assert_call "$vault" factory "$factory"
assert_call "$vault" config "$organizer $token 3 $c 0"
assert_call "$vault" phase 0
assert_call "$vault" round_count 0
assert_call "$vault" total_saved '0 0'
pass

step='Invite, approve, propose deadlines and unlock date, every member confirms, start'
for who in a0 a1 a2; do run "$who" invoke --contract-address "$vault" --function request_join; done
for member in "$organizer" "$alice" "$bob"; do
    run a0 invoke --contract-address "$vault" --function approve_member --calldata "$member"
done
assert_call "$vault" approved_count 3
# Pin devnet time: weekly deadlines t0+2d, +7d, +7d; unlock two days after the last one.
t0=$(( $(date +%s) + 60 ))
set_time() { rpc devnet_setTime "{\"time\": $1, \"generate_block\": true}" >/dev/null; }
set_time "$t0"
d1=$((t0 + 2 * 86400)); d2=$((d1 + 604800)); d3=$((d2 + 604800)); unlock=$((d3 + 2 * 86400))
# A typo that would lock the money long after the schedule is refused.
fails_with a0 BAD_SCHEDULE invoke --contract-address "$vault" --function set_schedule \
    --calldata 3 "$d1" "$d2" "$d3" $((d3 + 30 * 86400))
run a0 invoke --contract-address "$vault" --function set_schedule --calldata 3 "$d1" "$d2" "$d3" "$unlock"
assert_call "$vault" proposed_schedule "3 $d1 $d2 $d3 $unlock"
assert_call "$vault" schedule_version 1
fails_with a0 UNCONFIRMED invoke --contract-address "$vault" --function start
for who in a0 a1 a2; do run "$who" invoke --contract-address "$vault" --function confirm_schedule --calldata 1; done
run a0 invoke --contract-address "$vault" --function start
assert_call "$vault" phase 1
assert_call "$vault" current_round 1
assert_call "$vault" unlock_at "$unlock"
pass

step='Round 1: approve + contribute multicall; bob pays one day late'
for who in a0 a1 a2; do
    cast invoke --contract-address "$token" --function mint --calldata "$(acct "$who")" 10000000 0 |
        field transaction_hash >/dev/null
done
pay() { # pay <account> <round>: exact single-contribution approve and contribute, one transaction
    sncast --json --account "$1" --accounts-file "$tmp/accounts.json" multicall execute \
        --url "$base/rpc" \
        invoke --contract-address "$token" --function approve --calldata "$vault" "$c" 0 / \
        invoke --contract-address "$vault" --function contribute --calldata "$2" |
        field transaction_hash >/dev/null
}
pay a0 1
pay a1 1
# Paying a round before it opens is refused.
fails_with a1 TOO_EARLY invoke --contract-address "$vault" --function contribute --calldata 2
set_time $((d1 + 86400))
pay a2 1
started=$(call_raw "$vault" started_at | jq -er '.[0]')
assert_call "$vault" round_info "$started $d1 3 $((3 * c)) 0" --calldata 1
assert_call "$vault" saved_of "$c 0" --calldata "$bob"
pass

step='Round 2: bob leaves (exempt from round 3); his savings stay locked'
pay a0 2
run a2 invoke --contract-address "$vault" --function leave
assert_call "$vault" exit_round 3 --calldata "$bob"
assert_call "$vault" is_member 1 --calldata "$bob"
# A round before the exit can still be paid; nothing is refunded early.
pay a2 2
assert_call "$token" balance_of "$((10000000 - 2 * c)) 0" --calldata "$bob"
pass

step='Round 3 and the late window: alice catches up, bob is exempt, no early release'
set_time $((d2 + 3600))
pay a0 3
fails_with a2 BAD_MEMBER invoke --contract-address "$vault" --function contribute --calldata 3
set_time $((unlock - 3600))
pay a1 2
pay a1 3
fails_with a2 TOO_EARLY invoke --contract-address "$vault" --function release_savings --calldata "$alice"
assert_call "$vault" total_saved "$((8 * c)) 0"
assert_call "$token" balance_of "$((8 * c)) 0" --calldata "$vault"
pass

step='Unlock: payments close; anyone releases, each member gets exactly their own savings'
set_time "$unlock"
assert_call "$vault" phase 2
fails_with a0 WRONG_PHASE invoke --contract-address "$vault" --function contribute --calldata 3
# bob's account triggers every release; the money goes only to each member.
for member in "$organizer" "$alice" "$bob"; do
    run a2 invoke --contract-address "$vault" --function release_savings --calldata "$member"
done
fails_with a2 NOTHING_OWED invoke --contract-address "$vault" --function release_savings --calldata "$alice"
pass

step='Final balances: no fee, everyone back to their own money, vault empty'
assert_call "$token" balance_of '0 0' --calldata "$vault"
assert_call "$vault" total_saved '0 0'
for member in "$organizer" "$alice" "$bob"; do
    assert_call "$token" balance_of '10000000 0' --calldata "$member"
done
pass

#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
# shellcheck source=scripts/lib/keeper-scan.sh
source "$root/scripts/lib/keeper-scan.sh"

state_dir=$(mktemp -d)
trap 'rm -rf -- "$state_dir"' EXIT
hex='^0x[0-9a-fA-F]{1,64}$'
uint='^[0-9]{1,15}$'
network=devnet
send=1
from_block=8
count=0
failed=0
VAULTS=
SEL_CREATED=0x1

rpc() {
    local address start token
    [[ $1 == starknet_getEvents ]] || return 1
    address=$(jq -r '.filter.address' <<<"$2")
    start=$(jq -r '.filter.from_block.block_number' <<<"$2")
    token=$(jq -r '.filter.continuation_token // ""' <<<"$2")
    jq -cn --arg address "$address" --arg token "$token" --argjson start "$start" '
        if $start > 8 then {events: []}
        elif $address == "0x2" then
            {events: [{block_number: 8, from_address: $address, keys: ["0x1","0xa","0xb"]}]}
        else
            (if $token == "" then 0 else 150 end) as $first
            | (if $token == "" then 150 else 210 end) as $last
            | {events: [range($first; $last) | {
                  block_number: 8, from_address: $address, keys: ["0x1","0xa", ("0x" + (100000 + . | tostring))]
                }],
                continuation_token: (if $token == "" then "next" else null end)}
        end'
}

num() { printf '%d\n' "$(( $1 ))"; }
wanted_vault=
wanted() { [[ -z $wanted_vault || $wanted_vault == "$1" ]]; }
visit() { printf '%s\n' "$1" >> "$state_dir/visits"; }
process_factory 0x1 visit
[[ $count == 200 && $(tail -n 1 "$state_dir/visits") == 0x100199 ]]
process_factory 0x2 visit
[[ $count == 201 && $(tail -n 1 "$state_dir/visits") == 0xb ]]
send=0
process_factory 0x1 visit
[[ $count == 211 && $(tail -n 1 "$state_dir/visits") == 0x100209 ]]
[[ $(cat "$state_dir/devnet-1.cursor") == "8 200" ]]
send=1
process_factory 0x1 visit
[[ $count == 221 && $(cat "$state_dir/devnet-1.cursor") == "8 0" ]]
VAULTS=0x100209
wanted_vault=$VAULTS
process_factory 0x1 visit
[[ $count == 222 && $(tail -n 1 "$state_dir/visits") == "$VAULTS" ]]
[[ $(cat "$state_dir/devnet-1.cursor") == "8 0" ]]

factory=0x1
rotating_class=0x10
savings_factory=0x2
savings_class=0x20
SEL_PHASE=phase
SEL_SIZE=size
SEL_ROUND_INFO=round_info
SEL_MEMBERS=members
SEL_SAVED_OF=saved_of
now=10
verify_vault() { [[ $1 != 0xff && -n $2 && -n $3 ]]; }
nonzero_u256() { (( $1 != 0 || $2 != 0 )); }
call() {
    case "$2" in
        phase) echo '["0x2"]' ;;
        size) echo '["0x3"]' ;;
        round_info)
            case "$3" in
                0x1) echo '["0x0","0x0","0x0","0xa","0x0","0x0","0x0","0x0","0x1","0x1","0x1","0x0"]' ;;
                *) echo '["0x0","0x0","0x0","0xa","0x0","0x0","0x0","0x0","0x1","0x0","0x1","0x0"]' ;;
            esac
            ;;
        members) echo '["0x2","0xa","0xb"]' ;;
        saved_of) echo '["0x1","0x0"]' ;;
        *) return 1 ;;
    esac
}
act() {
    printf '%s %s\n' "$2" "$3" >> "$state_dir/actions"
    [[ $3 != 2 && $3 != 0xa ]]
}
if process_rotating 0xff; then exit 1; fi
[[ ! -e $state_dir/actions ]]
process_rotating 0xaa
process_savings 0xbb
diff -u <(printf '%s\n' 'release_payout 2' 'release_payout 3' 'release_savings 0xa' 'release_savings 0xb') "$state_dir/actions"

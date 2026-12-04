#!/usr/bin/env bash
# Real Sepolia end-to-end run of one date-locked savings circle (SavingsVault, MockUSDC).
#
# Usage:
#   scripts/sepolia-savings-e2e.sh           # phase 1: declare (if needed), savings factory, circle, join,
#                                            # schedule, confirm, start, both members save 10 USDC
#   scripts/sepolia-savings-e2e.sh --resume  # from unlock_at on: release both members' savings, assert Completed
#
# Spec: docs/CONTRACT_INTERFACE.md, "Date-locked savings vault". A savings factory is a second
# deployment of the unchanged CircleFactory class, constructed with (SavingsVault class hash, MockUSDC).
# Organizer: sncast account `circle-f0`; member: `circle-m1` (both in
# ~/.altinginibe-secrets/sepolia-accounts.json, mode 600).
# Every tx hash goes to the gitignored contracts/target/deployments/sepolia-savings.json
# (override with SEPOLIA_SAVINGS_MANIFEST). Each write is saved as `pending` before it is sent; an
# interrupted run refuses to continue until the receipt has been checked on Sepolia (record the
# hash under .steps or clear .pending). Reruns skip recorded steps; a finished phase is
# re-verified read-only. Invokes and calls use ZAN; ZAN rejects `declare`, so the one-time
# SavingsVault declaration goes through SEPOLIA_DECLARE_URL (default: public dRPC, no key).
# shellcheck disable=SC2016 # jq filters passed to sset are intentionally single-quoted
set +x
set -euo pipefail
umask 077
export PATH="$HOME/.local/bin:$HOME/.asdf/shims:$PATH"

die() { echo "ERROR: $*" >&2; exit 1; }

mode=phase1
if [[ $# == 1 && $1 == --resume ]]; then
    mode=resume
elif [[ $# == 1 && ($1 == -h || $1 == --help) ]]; then
    echo "Usage: $0 [--resume]"
    exit 0
elif [[ $# != 0 ]]; then
    die "Usage: $0 [--resume]"
fi

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
url=https://api.zan.top/public/starknet-sepolia/rpc/v0_10
declare_url=${SEPOLIA_DECLARE_URL:-https://starknet-sepolia.drpc.org}
sepolia_chain=0x534e5f5345504f4c4941
strk=0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d
# Existing Sepolia deployment (docs/STATUS.md, "Sepolia deployment"); checked on-chain below.
token=${SEPOLIA_MOCKUSDC:-0x0073e6ca104bd1cb3ab249e3dfed9df99dd2e6869735cb776fa7c386610671d0}
token_class=0x0742d7d7e61bb81a2aac436d0e88f5ff71bee51162342e370f37cc3547dcc190
factory_class=0x03e20c2a8dd2c53ffe25cf550c410dd5bb0adb608f07ddae839d4694c17eb1a4
organizer_name='circle-f0'
member_name='circle-m1'
contribution=10000000 # 10 MockUSDC (6 decimals)
day=86400
max_weekly=$((7 * day + 3600))
deadline_margin=$((4 * 3600)) # first deadline = latest block + 1 day + 4 h
unlock_margin=1800            # unlock_at = deadline + 1 day + 30 min
min_organizer_fri=${SEPOLIA_MIN_FRI:-20000000000000000000}           # 20 test STRK
min_declare_fri=${SEPOLIA_DECLARE_MIN_FRI:-80000000000000000000}     # 80 test STRK
min_member_fri=200000000000000000                                    # 0.2 test STRK

[[ $declare_url == https://* ]] || die "SEPOLIA_DECLARE_URL must use https://"
rpc_at() {
    jq -cn --arg m "$2" --argjson p "$3" '{jsonrpc:"2.0",id:1,method:$m,params:$p}' |
        curl -q -fsS --max-time 60 --proto '=https' --tlsv1.2 -H 'Content-Type: application/json' --data-binary @- -- "$1" |
        jq -ce 'if .error then error(.error|tostring) else .result end'
}
rpc() { rpc_at "$url" "$@"; }
check_chain() {
    local c
    c=$(rpc_at "$1" starknet_chainId '[]' | jq -er 'select(type=="string")')
    [[ $c == "$sepolia_chain" ]] || die "Refusing chain ID $c from $1 (expected SN_SEPOLIA)"
}
field() { jq -er --arg k "$1" 'if .error then error(.error) else select(.type=="response") | .[$k] end'; }
selector() { sncast --json utils selector "$1" | field selector; }

check_chain "$url"
chain=$sepolia_chain

directory=$HOME/.altinginibe-secrets
account=${SNCAST_ACCOUNTS_FILE:-$directory/sepolia-accounts.json}
acct_dir=$(dirname "$account")
[[ ! -L $directory && "$acct_dir" == "$directory" && ! -L $account && -f $account && -O $account ]] ||
    die "Expected an owned regular file at $account"
perm=$(python3 -c 'import os,stat,sys; print(format(stat.S_IMODE(os.stat(sys.argv[1]).st_mode),"o"))' "$account")
[[ $perm == 600 ]] || die "Account file must have permissions 600"
acct_addr() {
    jq -er --arg n "$1" '."alpha-sepolia"[$n] | select(.deployed == true) | .address
        | select(type=="string" and test("^0x[0-9a-fA-F]{1,64}$"))' "$account" ||
        die "Sepolia account $1 is missing or not deployed in $account"
}
organizer=$(acct_addr "$organizer_name")
member=$(acct_addr "$member_name")

state=${SEPOLIA_SAVINGS_MANIFEST:-$ROOT/contracts/target/deployments/sepolia-savings.json}
mkdir -p "$(dirname "$state")"
git -C "$ROOT" check-ignore -q -- "$state" || die "Savings manifest path must be gitignored: $state"

cd "$ROOT/contracts"
cast() {
    local who=$1
    shift
    sncast --json --scarb-profile dev --accounts-file "$account" --account "$who" --wait "$@" --url "$url"
}
# Multicall tokens must come last, so --url goes before them.
mcast() {
    local who=$1
    shift
    sncast --json --accounts-file "$account" --account "$who" --wait multicall execute --url "$url" "$@"
}
call_raw() { cast "$organizer_name" call --contract-address "$1" --function "$2" "${@:3}" | field response_raw; }
# u256 / single-felt reads as decimal integers
read_int() {
    call_raw "$@" | python3 -c 'import sys,json; v=[int(x,0) for x in json.load(sys.stdin)]; print(v[0] + (v[1] << 128) if len(v) == 2 else v[0])'
}
token_balance() { read_int "$token" balance_of --calldata "$1" "${@:2}"; }
strk_balance() {
    local params
    params=$(jq -cn --arg a "$1" --arg t "$strk" --arg s "$(selector balanceOf)" \
        '[{contract_address:$t,entry_point_selector:$s,calldata:[$a]},"latest"]')
    rpc starknet_call "$params" | python3 -c 'import sys,json; lo,hi=map(lambda x:int(x,16),json.load(sys.stdin)); print(lo+(hi<<128))'
}
block_ts() {
    local ts
    ts=$(rpc starknet_getBlockWithTxHashes '["latest"]' |
        jq -er '.timestamp | select(type == "number" and . >= 0 and . == floor) | tostring')
    [[ $ts =~ ^[0-9]{1,15}$ ]] || die "Invalid block timestamp from RPC"
    echo "$ts"
}
state_uint() {
    local val
    val=$(jq -er "$1 | select(type == \"number\" and . >= 0 and . == floor) | tostring" "$state")
    [[ $val =~ ^[0-9]{1,15}$ ]] || die "Invalid integer for $1 in $state"
    echo "$val"
}
big_add() { python3 -c 'import sys; print(int(sys.argv[1]) + int(sys.argv[2]))' "$1" "$2"; }
equal_felt() { python3 -c 'import sys; sys.exit(int(sys.argv[1],16)!=int(sys.argv[2],16))' "$1" "$2"; }
fmt_time() {
    python3 - "$1" <<'PY'
import sys, datetime, zoneinfo
t = datetime.datetime.fromtimestamp(int(sys.argv[1]), datetime.timezone.utc)
ist = t.astimezone(zoneinfo.ZoneInfo("Europe/Istanbul"))
print(f"{t:%Y-%m-%d %H:%M:%S} UTC = {ist:%Y-%m-%d %H:%M:%S} Europe/Istanbul")
PY
}
class_at() { rpc starknet_getClassHashAt "$(jq -cn --arg a "$1" '["latest",$a]')" | jq -er 'select(type=="string")'; }
assert_class() { equal_felt "$(class_at "$1")" "$2" || die "Unexpected class at $1"; }
assert_eq() { [[ $2 == "$3" ]] || die "$1: expected $3, got $2"; }
assert_felt() { equal_felt "$2" "$3" || die "$1: expected $3, got $2"; }
is_declared() { rpc starknet_getClass "$(jq -cn --arg c "$1" '["latest",$c]')" >/dev/null 2>&1; }
local_class() { sncast --json --scarb-profile dev utils class-hash --contract-name "$1" | field class_hash; }

lock="$state.lock"
mkdir "$lock" 2>/dev/null || die "Savings E2E locked. Inspect $lock before retrying."
trap 'rm -f "$state.tmp"; rmdir "$lock"' EXIT
sset() { # sset <jq filter> [jq args...]
    local filter=$1
    shift
    jq "$@" "$filter" "$state" >"$state.tmp" && mv "$state.tmp" "$state"
}
if [[ -f $state ]]; then
    jq -e --arg c "$chain" --arg t "$token" --arg o "$organizer" --arg m "$member" \
        '.network == "sepolia" and .chain_id == $c and .token == $t and .organizer == $o and .member == $m' \
        "$state" >/dev/null || die "$state belongs to another deployment. Archive it before a fresh run."
    jq -e '.pending == null' "$state" >/dev/null ||
        die "Pending step $(jq -r .pending "$state"). Check the sender's latest receipt on Sepolia, record its hash under .steps or clear .pending, then rerun."
else
    [[ $mode == phase1 ]] || die "No $state yet. Run $0 without --resume first."
    jq -n --arg c "$chain" --arg t "$token" --arg fc "$factory_class" --arg o "$organizer" --arg m "$member" \
        --argjson c0 "$contribution" \
        '{network:"sepolia",chain_id:$c,token:$t,factory_class:$fc,organizer:$o,member:$m,contribution:$c0,steps:{}}' \
        >"$state.tmp"
    mv "$state.tmp" "$state"
fi

done_step() { jq -e --arg k "$1" '.steps[$k] != null' "$state" >/dev/null; }
at_least() { python3 -c 'import sys; sys.exit(int(sys.argv[1]) < int(sys.argv[2]))' "$1" "$2"; }
check_fee_balance() {
    local who=$1 addr bal min
    if [[ $who == "$organizer_name" ]]; then addr=$organizer min=$min_organizer_fri; else addr=$member min=$min_member_fri; fi
    bal=$(strk_balance "$addr")
    at_least "$bal" "$min" || die "$who holds $bal fri, below the $min fri minimum. Nothing sent."
    # The organizer pays most fees; never send while it is below the floor.
    if [[ $who != "$organizer_name" ]]; then
        bal=$(strk_balance "$organizer")
        at_least "$bal" "$min_organizer_fri" ||
            die "$organizer_name holds $bal fri, below the $min_organizer_fri fri minimum. Nothing sent."
    fi
}
receipt() { rpc starknet_getTransactionReceipt "$(jq -cn --arg t "$1" '[$t]')"; }
# send <key> <who> <sncast subcommand and args...>: send once, require success, record the hash.
# The full sncast reply is left in $reply for callers that need more than the hash.
reply=''
send() {
    local key=$1 who=$2 tx
    shift 2
    done_step "$key" && return 0
    check_chain "$url"
    check_fee_balance "$who"
    sset '.pending=$k' --arg k "$key"
    if [[ $1 == multicall ]]; then
        shift
        reply=$(mcast "$who" "$@") || die "Step $key failed; check its receipt before retrying."
    else
        reply=$(cast "$who" "$@") || die "Step $key failed; check its receipt before retrying."
    fi
    tx=$(field transaction_hash <<<"$reply") || die "Step $key: no transaction hash; check the receipt before retrying."
    receipt "$tx" | jq -e '.execution_status=="SUCCEEDED"' >/dev/null ||
        die "Step $key transaction $tx did not succeed; inspect it before retrying."
    sset '.steps[$k]=$v | del(.pending)' --arg k "$key" --arg v "$tx"
    echo "  $key: $tx"
}

# ------------------------------------------------------------------ shared reads
assert_saved() { # assert_saved <organizer saved> <member saved> <vault balance>
    assert_eq "saved_of(organizer)" "$(read_int "$vault" saved_of --calldata "$organizer")" "$1"
    assert_eq "saved_of(member)" "$(read_int "$vault" saved_of --calldata "$member")" "$2"
    assert_eq "total_saved" "$(read_int "$vault" total_saved)" "$(big_add "$1" "$2")"
    assert_eq "vault MockUSDC balance" "$(token_balance "$vault")" "$3"
}
# release_savings before unlock must fail with TOO_EARLY. Simulated with starknet_call only:
# no transaction is sent, so nothing can be paid for or recorded on-chain.
assert_release_too_early() {
    local params out
    params=$(jq -cn --arg v "$vault" --arg s "$(selector release_savings)" --arg m "$organizer" \
        '[{contract_address:$v,entry_point_selector:$s,calldata:[$m]},"latest"]')
    out=$(jq -cn --argjson p "$params" '{jsonrpc:"2.0",id:1,method:"starknet_call",params:$p}' |
        curl -q -fsS --max-time 60 --proto '=https' --tlsv1.2 -H 'Content-Type: application/json' --data-binary @- -- "$url")
    jq -e '.error != null' <<<"$out" >/dev/null || die "release_savings before unlock did not fail: $out"
    # 'TOO_EARLY' as a short string felt
    grep -qiE 'TOO_EARLY|544f4f5f4541524c59' <<<"$out" || die "release_savings failed without TOO_EARLY: $out"
}

# ------------------------------------------------------------------ phase 1
if [[ $mode == phase1 ]]; then
    if jq -e '.phase1_complete == true' "$state" >/dev/null; then
        factory=$(jq -er '.factory' "$state")
        vault=$(jq -er '.vault' "$state")
        savings_class=$(jq -er '.savings_class' "$state")
        assert_class "$factory" "$factory_class"
        assert_class "$vault" "$savings_class"
        unlock=$(state_uint '.unlock_at')
        if (($(block_ts) < unlock)); then
            assert_saved "$contribution" "$contribution" "$((2 * contribution))"
            assert_release_too_early
        fi
        echo "Phase 1 already complete for savings vault $vault (no transactions sent)."
        echo "Unlock at $(fmt_time "$unlock"). Then run: $0 --resume"
        exit 0
    fi
    echo "Organizer $organizer_name $organizer, member $member_name $member"
    echo "MockUSDC $token"
    assert_class "$token" "$token_class"

    # Local classes: CircleFactory must be the already declared, reviewed factory class.
    scarb --profile dev build >/dev/null
    local_factory=$(local_class CircleFactory)
    assert_felt "local CircleFactory class hash" "$local_factory" "$factory_class"
    savings_class=$(local_class SavingsVault)
    if jq -e '.savings_class' "$state" >/dev/null; then
        assert_felt "recorded SavingsVault class hash" "$(jq -er '.savings_class' "$state")" "$savings_class"
    else
        sset '.savings_class=$s' --arg s "$savings_class"
    fi
    is_declared "$factory_class" || die "CircleFactory class $factory_class is not declared on Sepolia"
    echo "SavingsVault class $savings_class, CircleFactory class $factory_class"

    # Declaring is idempotent on-chain (a second declaration of the same class is rejected), so
    # the presence check below replaces the pending guard for this one step.
    if ! is_declared "$savings_class"; then
        check_chain "$declare_url"
        bal=$(strk_balance "$organizer")
        at_least "$bal" "$min_declare_fri" ||
            die "$organizer_name holds $bal fri, below the $min_declare_fri fri declare minimum. Nothing sent."
        echo "Declaring SavingsVault through $declare_url (ZAN rejects declare)"
        if reply=$(sncast --json --scarb-profile dev --accounts-file "$account" --account "$organizer_name" --wait \
            declare --contract-name SavingsVault --url "$declare_url"); then
            tx=$(field transaction_hash <<<"$reply") || die "Declare reply without a transaction hash"
            assert_felt "declared class hash" "$(field class_hash <<<"$reply")" "$savings_class"
            sset '.steps.declare_savings=$v' --arg v "$tx"
            echo "  declare_savings: $tx"
        else
            echo "$reply" >&2
            is_declared "$savings_class" || die "SavingsVault declaration failed; see the error above."
        fi
        for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
            is_declared "$savings_class" && break
            sleep 10
        done
        is_declared "$savings_class" || die "SavingsVault class $savings_class not visible on ZAN yet; rerun later."
    fi

    # Savings factory = unchanged CircleFactory class with (SavingsVault class, MockUSDC).
    if ! jq -e '.factory' "$state" >/dev/null; then
        ! done_step deploy_factory ||
            die "deploy_factory is recorded without .factory; read the address from its receipt and record it in $state."
        send deploy_factory "$organizer_name" deploy --class-hash "$factory_class" \
            --constructor-calldata "$savings_class" "$token"
        sset '.factory=$f' --arg f "$(field contract_address <<<"$reply")"
    fi
    factory=$(jq -er '.factory' "$state")
    if ! jq -e '.factory_block' "$state" >/dev/null; then
        sset '.factory_block=$b' --argjson b "$(receipt "$(jq -er '.steps.deploy_factory' "$state")" | jq -er '.block_number')"
    fi
    assert_class "$factory" "$factory_class"
    assert_felt "factory.vault_class_hash" "$(call_raw "$factory" vault_class_hash | jq -er '.[0]')" "$savings_class"
    assert_felt "factory.token" "$(call_raw "$factory" token | jq -er '.[0]')" "$token"
    echo "Savings factory $factory (deploy block $(jq -er '.factory_block' "$state"))"

    # Mint only what is missing for one contribution each, and only before that member has paid.
    if ! done_step pay_organizer && ! at_least "$(token_balance "$organizer")" "$contribution"; then
        send mint_organizer "$organizer_name" invoke --contract-address "$token" --function mint --calldata "$organizer" "$contribution" 0
    fi
    if ! done_step pay_member && ! at_least "$(token_balance "$member")" "$contribution"; then
        send mint_member "$organizer_name" invoke --contract-address "$token" --function mint --calldata "$member" "$contribution" 0
    fi

    if ! jq -e '.vault' "$state" >/dev/null; then
        send create_circle "$organizer_name" invoke --contract-address "$factory" --function create_circle \
            --calldata 2 "$contribution" 0
        ev=$(selector CircleCreated)
        vault=$(receipt "$(jq -er '.steps.create_circle' "$state")" |
            jq -er --arg f "$factory" --arg a "$organizer" --arg e "$ev" '
            def norm: ascii_downcase | sub("^0x0*"; "0x");
            select(.execution_status=="SUCCEEDED") | [.events[] | select((.from_address|norm)==($f|norm)
            and (.keys|length)==3 and (.keys[0]|norm)==($e|norm) and (.keys[1]|norm)==($a|norm)) | .keys[2]]
            | select(length==1) | .[0]')
        sset '.vault=$v' --arg v "$vault"
    fi
    vault=$(jq -er '.vault' "$state")
    assert_class "$vault" "$savings_class"
    assert_eq "factory.is_circle" "$(read_int "$factory" is_circle --calldata "$vault")" 1
    echo "Savings vault $vault"

    send join_organizer "$organizer_name" invoke --contract-address "$vault" --function request_join
    send join_member "$member_name" invoke --contract-address "$vault" --function request_join
    send approve_organizer "$organizer_name" invoke --contract-address "$vault" --function approve_member --calldata "$organizer"
    send approve_member "$organizer_name" invoke --contract-address "$vault" --function approve_member --calldata "$member"

    # One deadline and one unlock date, from the latest Sepolia block time (not the local clock).
    # If start became impossible after an interruption, propose a fresh schedule (attempt n+1)
    # and collect both confirmations again; never force start.
    schedule_round() {
        local n=$1 d u now version
        if ! done_step "set_schedule_$n"; then
            now=$(block_ts)
            d=$((now + day + deadline_margin))
            u=$((d + day + unlock_margin))
            sset '.schedule_attempt=$n | .deadline=$d | .unlock_at=$u' --argjson n "$n" --argjson d "$d" --argjson u "$u"
        fi
        d=$(state_uint '.deadline')
        u=$(state_uint '.unlock_at')
        send "set_schedule_$n" "$organizer_name" invoke --contract-address "$vault" --function set_schedule \
            --calldata 1 "$d" "$u"
        version=$(read_int "$vault" schedule_version)
        call_raw "$vault" proposed_schedule | python3 -c '
import sys, json
v = [int(x, 0) for x in json.load(sys.stdin)]
sys.exit(v != [1, int(sys.argv[1]), int(sys.argv[2])])' "$d" "$u" || die "proposed_schedule does not match the recorded schedule"
        send "confirm_organizer_$n" "$organizer_name" invoke --contract-address "$vault" --function confirm_schedule --calldata "$version"
        send "confirm_member_$n" "$member_name" invoke --contract-address "$vault" --function confirm_schedule --calldata "$version"
    }
    attempt=$(state_uint '(.schedule_attempt // 1)')
    schedule_round "$attempt"
    if ! done_step start; then
        lead=$(($(state_uint '.deadline') - $(block_ts)))
        if ((lead < day + 300 || lead > max_weekly)); then
            echo "Deadline is ${lead}s ahead; start would fail. Proposing a fresh schedule."
            attempt=$((attempt + 1))
            schedule_round "$attempt"
            lead=$(($(state_uint '.deadline') - $(block_ts)))
            ((lead >= day + 300 && lead <= max_weekly)) || die "Fresh deadline is ${lead}s ahead; not starting."
        fi
    fi
    send start "$organizer_name" invoke --contract-address "$vault" --function start
    deadline=$(state_uint '.deadline')
    unlock=$(state_uint '.unlock_at')
    assert_eq "phase after start" "$(read_int "$vault" phase)" 1
    assert_eq "round_count" "$(read_int "$vault" round_count)" 1
    assert_eq "unlock_at" "$(read_int "$vault" unlock_at)" "$unlock"
    assert_eq "current_round" "$(read_int "$vault" current_round)" 1

    # Each member: approve exactly one contribution + contribute(1), one multicall.
    pay() { # pay <key> <name> <address>
        if ! done_step "$1"; then
            assert_eq "has_paid(1) before paying ($2)" "$(read_int "$vault" has_paid --calldata 1 "$3")" 0
        fi
        send "$1" "$2" multicall \
            invoke --contract-address "$token" --function approve --calldata "$vault" "$contribution" 0 / \
            invoke --contract-address "$vault" --function contribute --calldata 1
        assert_eq "has_paid(1) after paying ($2)" "$(read_int "$vault" has_paid --calldata 1 "$3")" 1
    }
    pay pay_organizer "$organizer_name" "$organizer"
    pay pay_member "$member_name" "$member"
    assert_saved "$contribution" "$contribution" "$((2 * contribution))"
    echo "  saved_of = $contribution each, total_saved = $((2 * contribution)), vault MockUSDC = $((2 * contribution))"
    (($(block_ts) < unlock)) || die "Unlock already passed; run $0 --resume"
    assert_release_too_early
    echo "  release_savings before unlock: TOO_EARLY (simulated with starknet_call, nothing sent)"
    sset '.phase1_complete=true'
    echo "PASS sepolia-savings-e2e phase 1. Hashes in $state"
    echo "Deadline $(fmt_time "$deadline")"
    echo "Unlock at $(fmt_time "$unlock"). Then run: $0 --resume"
    exit 0
fi

# ------------------------------------------------------------------ resume path
jq -e '.phase1_complete == true' "$state" >/dev/null || die "Phase 1 is not complete. Run $0 without --resume first."
vault=$(jq -er '.vault' "$state")
assert_class "$vault" "$(jq -er '.savings_class' "$state")"
unlock=$(state_uint '.unlock_at')
assert_eq "unlock_at" "$(read_int "$vault" unlock_at)" "$unlock"
check_final() {
    assert_saved 0 0 0
    assert_eq "phase" "$(read_int "$vault" phase)" 2
    assert_eq "current_round" "$(read_int "$vault" current_round)" 0
}
if jq -e '.resume_complete == true' "$state" >/dev/null; then
    check_final
    echo "Already complete: phase Completed, vault balance 0 (no transactions sent)."
    exit 0
fi
now=$(block_ts)
((now >= unlock)) ||
    die "Too early: latest Sepolia block time $(fmt_time "$now"); unlock at $(fmt_time "$unlock"). No transactions sent."
if ! jq -e '.before' "$state" >/dev/null; then
    # Pin both balances to the same block. If a third party already released savings,
    # use the last phase-1 payment block, when both contributions were still locked.
    baseline=$(rpc starknet_blockNumber '[]' | jq -er '.')
    owed=$(read_int "$vault" total_saved --block-id "$baseline")
    if [[ $owed != "$((2 * contribution))" ]]; then
        last_payment=$(jq -er '.steps.pay_member' "$state")
        baseline=$(receipt "$last_payment" | jq -er '.block_number')
    fi
    for m in "$organizer" "$member"; do
        assert_eq "saved at baseline" "$(read_int "$vault" saved_of --calldata "$m" --block-id "$baseline")" "$contribution"
    done
    before_o=$(token_balance "$organizer" --block-id "$baseline")
    before_m=$(token_balance "$member" --block-id "$baseline")
    sset '.before={organizer:$o,member:$m,block:$b}' --arg o "$before_o" --arg m "$before_m" --argjson b "$baseline"
fi
# Permissionless releases may already have paid either or both members.
if ! done_step release_both; then
    calls=()
    for m in "$organizer" "$member"; do
        owed=$(read_int "$vault" saved_of --calldata "$m")
        if [[ $owed != 0 ]]; then
            assert_eq "remaining savings" "$owed" "$contribution"
            ((${#calls[@]} == 0)) || calls+=(/)
            calls+=(invoke --contract-address "$vault" --function release_savings --calldata "$m")
        fi
    done
    if ((${#calls[@]} > 0)); then
        send release_both "$organizer_name" multicall "${calls[@]}"
    fi
fi
gain_since_snapshot() {
    local before after
    before=$(jq -er --arg k "$1" '.before[$k]' "$state") || return 1
    after=$(token_balance "$2") || return 1
    python3 -c 'import sys; print(int(sys.argv[2]) - int(sys.argv[1]))' "$before" "$after"
}
gain_o=$(gain_since_snapshot organizer "$organizer")
gain_m=$(gain_since_snapshot member "$member")
assert_eq "organizer MockUSDC gain" "$gain_o" "$contribution"
assert_eq "member MockUSDC gain" "$gain_m" "$contribution"
check_final
sset '.resume_complete=true | .gains={organizer:$o,member:$m}' --arg o "$gain_o" --arg m "$gain_m"
echo "  organizer +$gain_o, member +$gain_m base units; saved_of 0, total_saved 0"
echo "PASS sepolia-savings-e2e --resume: phase Completed, vault balance 0"

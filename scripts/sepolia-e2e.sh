#!/usr/bin/env bash
# Real Sepolia end-to-end run of one fresh 2-member weekly circle.
#
# Usage:
#   scripts/sepolia-e2e.sh           # create, join, order, confirm, start, pay and release round 1
#   scripts/sepolia-e2e.sh --resume  # once round 2 has opened: pay and release round 2, assert Completed
#
# Organizer: sncast account `circle-f0`; member: `circle-m1` (both in
# ~/.altinginibe-secrets/sepolia-accounts.json, mode 600).
# Reads contracts/target/deployments/sepolia.json and records every tx hash in the
# gitignored contracts/target/deployments/sepolia-e2e.json. Each write is saved as
# `pending` before it is sent; an interrupted run refuses to continue until the
# receipt has been checked on Sepolia (record the hash under .steps or clear .pending).
# Reruns skip recorded steps; a finished phase is re-verified read-only.
# shellcheck disable=SC2016 # jq filters passed to sset are intentionally single-quoted
set +x
set -euo pipefail
umask 077
export PATH="$HOME/.local/bin:$HOME/.asdf/shims:$PATH"

die() { echo "ERROR: $*" >&2; exit 1; }

mode=round1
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
strk=0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d
organizer_name='circle-f0'
member_name='circle-m1'
contribution=10000000 # 10 MockUSDC (6 decimals)
min_organizer_fri=${SEPOLIA_MIN_FRI:-20000000000000000000} # 20 test STRK
min_member_fri=200000000000000000                           # 0.2 test STRK

rpc() {
    jq -cn --arg m "$1" --argjson p "$2" '{jsonrpc:"2.0",id:1,method:$m,params:$p}' |
        curl -q -fsS --max-time 30 --proto '=https' --tlsv1.2 -H 'Content-Type: application/json' --data-binary @- -- "$url" |
        jq -ce 'if .error then error(.error|tostring) else .result end'
}
field() { jq -er --arg k "$1" 'if .error then error(.error) else select(.type=="response") | .[$k] end'; }
selector() { sncast --json utils selector "$1" | field selector; }

chain=$(rpc starknet_chainId '[]' | jq -er 'select(type=="string")')
[[ $chain == 0x534e5f5345504f4c4941 ]] || die "Refusing chain ID $chain (expected SN_SEPOLIA)"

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

deploy_manifest=$ROOT/contracts/target/deployments/sepolia.json
state=$ROOT/contracts/target/deployments/sepolia-e2e.json
[[ -f $deploy_manifest ]] || die "Missing $deploy_manifest (run scripts/deploy-testnet.sh --sepolia first)"
jq -e --arg c "$chain" '.chain_id == $c and (.pending == null) and .factory and .token and .vault_class' \
    "$deploy_manifest" >/dev/null || die "$deploy_manifest is not a complete SN_SEPOLIA deployment"
git -C "$ROOT" check-ignore -q -- "$state" || die "E2E manifest path must be gitignored: $state"
factory=$(jq -er '.factory' "$deploy_manifest")
token=$(jq -er '.token' "$deploy_manifest")
vault_class=$(jq -er '.vault_class' "$deploy_manifest")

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
token_balance() { read_int "$token" balance_of --calldata "$1"; }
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
big_sub() { python3 -c 'import sys; print(int(sys.argv[1]) - int(sys.argv[2]))' "$1" "$2"; }
big_mul() { python3 -c 'import sys; print(int(sys.argv[1]) * int(sys.argv[2]))' "$1" "$2"; }
# round_info fields: opens_at deadline closes_at recipient required_payers payers total_lo total_hi settled forfeited owed_lo owed_hi
round_info() { call_raw "$vault" round_info --calldata "$1" | python3 -c 'import sys,json; print(" ".join(str(int(x,0)) for x in json.load(sys.stdin)))'; }
equal_felt() { python3 -c 'import sys; sys.exit(int(sys.argv[1],16)!=int(sys.argv[2],16))' "$1" "$2"; }
fmt_time() {
    python3 - "$1" <<'PY'
import sys, datetime, zoneinfo
t = datetime.datetime.fromtimestamp(int(sys.argv[1]), datetime.timezone.utc)
ist = t.astimezone(zoneinfo.ZoneInfo("Europe/Istanbul"))
print(f"{t:%Y-%m-%d %H:%M:%S} UTC = {ist:%Y-%m-%d %H:%M:%S} Europe/Istanbul")
PY
}

assert_class() {
    local actual
    actual=$(rpc starknet_getClassHashAt "$(jq -cn --arg a "$1" '["latest",$a]')" | jq -er 'select(type=="string")')
    equal_felt "$actual" "$2" || die "Unexpected class at $1"
}
assert_eq() { [[ $2 == "$3" ]] || die "$1: expected $3, got $2"; }

lock="$state.lock"
mkdir "$lock" 2>/dev/null || die "E2E locked. Inspect $lock before retrying."
trap 'rm -f "$state.tmp"; rmdir "$lock"' EXIT
sset() { # sset <jq filter> [jq args...]
    local filter=$1
    shift
    jq "$@" "$filter" "$state" >"$state.tmp" && mv "$state.tmp" "$state"
}
if [[ -f $state ]]; then
    jq -e --arg c "$chain" --arg f "$factory" --arg t "$token" \
        '.network == "sepolia" and .chain_id == $c and .factory == $f and .token == $t' "$state" >/dev/null ||
        die "$state belongs to another deployment. Archive it before a fresh run."
    jq -e '.pending == null' "$state" >/dev/null ||
        die "Pending step $(jq -r .pending "$state"). Check the sender's latest receipt on Sepolia, record its hash under .steps or clear .pending, then rerun."
else
    [[ $mode == round1 ]] || die "No $state yet. Run $0 without --resume first."
    jq -n --arg c "$chain" --arg f "$factory" --arg t "$token" --arg o "$organizer" --arg m "$member" \
        --argjson c0 "$contribution" \
        '{network:"sepolia",chain_id:$c,factory:$f,token:$t,organizer:$o,member:$m,contribution:$c0,steps:{}}' \
        >"$state.tmp"
    mv "$state.tmp" "$state"
fi

done_step() { jq -e --arg k "$1" '.steps[$k] != null' "$state" >/dev/null; }
check_fee_balance() {
    local who=$1 addr bal min
    if [[ $who == "$organizer_name" ]]; then addr=$organizer min=$min_organizer_fri; else addr=$member min=$min_member_fri; fi
    bal=$(strk_balance "$addr")
    python3 -c 'import sys; sys.exit(int(sys.argv[1]) < int(sys.argv[2]))' "$bal" "$min" ||
        die "$who holds $bal fri, below the $min fri minimum. Nothing sent."
    # The organizer pays most fees; never send while it is below the floor.
    if [[ $who != "$organizer_name" ]]; then
        bal=$(strk_balance "$organizer")
        python3 -c 'import sys; sys.exit(int(sys.argv[1]) < int(sys.argv[2]))' "$bal" "$min_organizer_fri" ||
            die "$organizer_name holds $bal fri, below the $min_organizer_fri fri minimum. Nothing sent."
    fi
}
# send <key> <who> <sncast subcommand and args...>: send once, require success, record the hash.
send() {
    local key=$1 who=$2 tx
    shift 2
    done_step "$key" && return 0
    check_fee_balance "$who"
    sset '.pending=$k' --arg k "$key"
    if [[ $1 == multicall ]]; then
        shift
        tx=$(mcast "$who" "$@" | field transaction_hash) || die "Step $key failed; check its receipt before retrying."
    else
        tx=$(cast "$who" "$@" | field transaction_hash) || die "Step $key failed; check its receipt before retrying."
    fi
    rpc starknet_getTransactionReceipt "$(jq -cn --arg t "$tx" '[$t]')" | jq -e '.execution_status=="SUCCEEDED"' >/dev/null ||
        die "Step $key transaction $tx did not succeed; inspect it before retrying."
    sset '.steps[$k]=$v | del(.pending)' --arg k "$key" --arg v "$tx"
    echo "  $key: $tx"
}
# pay_round <round> <payer name> <payer address>: approve + contribute + release in one bundle
# (CONTRACT_INTERFACE predicate 6). If that bundle is confirmed reverted, fall back
# to approve + contribute, then a separate permissionless release_payout.
pay_round() {
    local r=$1 who=$2 addr=$3 owed
    if done_step "pay_round$r" || done_step "contribute_round$r"; then
        release_if_owed "$r"
        return 0
    fi
    assert_eq "has_paid before round $r payment" "$(read_int "$vault" has_paid --calldata "$r" "$addr")" 0
    check_fee_balance "$who"
    sset '.pending=$k' --arg k "pay_round$r"
    local reply tx status
    reply=$(mcast "$who" \
        invoke --contract-address "$token" --function approve --calldata "$vault" "$contribution" 0 / \
        invoke --contract-address "$vault" --function contribute --calldata "$r" / \
        invoke --contract-address "$vault" --function release_payout --calldata "$r") || die "Uncertain submission for round $r; reconcile the pending step."
    tx=$(field transaction_hash <<<"$reply") || die "Missing transaction hash; reconcile the pending step."
    status=$(rpc starknet_getTransactionReceipt "$(jq -cn --arg t "$tx" '[$t]')" | jq -er '.execution_status')
    if [[ $status == SUCCEEDED ]]; then
        sset '.steps[$k]=$v | del(.pending)' --arg k "pay_round$r" --arg v "$tx"
        echo "  pay_round$r (approve + contribute + release_payout): $tx"
        return 0
    fi
    [[ $status == REVERTED ]] || die "Unknown outcome for $tx; reconcile the pending step."
    # A confirmed revert cannot later settle as a successful payment.
    [[ $(read_int "$vault" has_paid --calldata "$r" "$addr") == 0 ]] ||
        die "Bundle for round $r reported failure but has_paid is true; reconcile $state manually."
    sset 'del(.pending) | .bundle_fallback[$k]=true' --arg k "round$r"
    echo "  bundle for round $r was rejected; resubmitting without release_payout"
    send "contribute_round$r" "$who" multicall \
        invoke --contract-address "$token" --function approve --calldata "$vault" "$contribution" 0 / \
        invoke --contract-address "$vault" --function contribute --calldata "$r"
    owed=$(read_int "$vault" payout_owed --calldata "$r")
    [[ $owed == 0 ]] || release_if_owed "$r"
}
release_if_owed() {
    local r=$1
    [[ $(read_int "$vault" payout_owed --calldata "$r") == 0 ]] && return 0
    send "release_round$r" "$organizer_name" invoke --contract-address "$vault" --function release_payout --calldata "$r"
}

# Assert a settled, fully paid, fully released round and the recipient's exact gain.
assert_round_released() {
    local r=$1 recipient=$2 before=$3 info after expected_total gain
    read -r -a info <<<"$(round_info "$r")"
    [[ ${#info[@]} == 12 ]] || die "round_info($r) has ${#info[@]} fields"
    python3 -c 'import sys; sys.exit(int(sys.argv[1]) != int(sys.argv[2], 16))' "${info[3]}" "$recipient" ||
        die "round $r recipient mismatch"
    assert_eq "round $r settled" "${info[8]}" 1
    assert_eq "round $r forfeited" "${info[9]}" 0
    assert_eq "round $r payers" "${info[5]}" "${info[4]}"
    expected_total=$(big_mul "${info[4]}" "$contribution")
    assert_eq "round $r total" "$(python3 -c 'import sys; print(int(sys.argv[1]) + (int(sys.argv[2]) << 128))' "${info[6]}" "${info[7]}")" "$expected_total"
    assert_eq "round $r payout_owed" "${info[10]}:${info[11]}" "0:0"
    after=$(token_balance "$recipient")
    gain=$(big_sub "$after" "$before")
    assert_eq "round $r recipient MockUSDC gain" "$gain" "$expected_total"
    assert_eq "vault MockUSDC balance after round $r" "$(token_balance "$vault")" 0
    sset '.rounds[$r]={recipient:$p,required_payers:$n,recipient_before:$b,recipient_after:$a,gain:$g}' \
        --arg r "$r" --arg p "$recipient" --argjson n "${info[4]}" --arg b "$before" --arg a "$after" \
        --arg g "$gain"
    echo "  round $r: settled, recipient +$gain base units (= ${info[4]} x $contribution), vault balance 0"
}

# ------------------------------------------------------------------ round 1 path
if [[ $mode == round1 ]]; then
    if jq -e '.round1_complete == true' "$state" >/dev/null; then
        vault=$(jq -er '.vault' "$state")
        echo "Round 1 already complete for $vault (no transactions sent)."
        echo "Round 2 opens at $(fmt_time "$(jq -er '.deadlines[0]' "$state")"). Then run: $0 --resume"
        exit 0
    fi
    echo "Organizer $organizer_name $organizer, member $member_name $member"
    echo "Factory $factory, MockUSDC $token"
    send mint_organizer "$organizer_name" invoke --contract-address "$token" --function mint --calldata "$organizer" "$((2 * contribution))" 0
    send mint_member "$organizer_name" invoke --contract-address "$token" --function mint --calldata "$member" "$((2 * contribution))" 0
    if ! jq -e '.vault' "$state" >/dev/null; then
        send create_circle "$organizer_name" invoke --contract-address "$factory" --function create_circle --calldata 2 "$contribution" 0
        ev=$(selector CircleCreated)
        vault=$(rpc starknet_getTransactionReceipt "$(jq -cn --arg t "$(jq -er '.steps.create_circle' "$state")" '[$t]')" |
            jq -er --arg f "$factory" --arg a "$organizer" --arg e "$ev" '
            def norm: ascii_downcase | sub("^0x0*"; "0x");
            select(.execution_status=="SUCCEEDED") | [.events[] | select((.from_address|norm)==($f|norm)
            and (.keys|length)==3 and (.keys[0]|norm)==($e|norm) and (.keys[1]|norm)==($a|norm)) | .keys[2]]
            | select(length==1) | .[0]')
        sset '.vault=$v' --arg v "$vault"
    fi
    vault=$(jq -er '.vault' "$state")
    assert_class "$vault" "$vault_class"
    assert_eq "factory.is_circle" "$(read_int "$factory" is_circle --calldata "$vault")" 1
    echo "Vault $vault"
    send join_organizer "$organizer_name" invoke --contract-address "$vault" --function request_join
    send join_member "$member_name" invoke --contract-address "$vault" --function request_join
    send approve_organizer "$organizer_name" invoke --contract-address "$vault" --function approve_member --calldata "$organizer"
    send approve_member "$organizer_name" invoke --contract-address "$vault" --function approve_member --calldata "$member"
    if ! done_step set_payout_order; then
        # First deadline: now + 1 day + 1 hour margin; weekly spacing (CONTRACT_INTERFACE predicate 1).
        d1=$(($(block_ts) + 86400 + 3600))
        sset '.deadlines=[$a,$b] | .order=[$o,$m]' --argjson a "$d1" --argjson b "$((d1 + 7 * 86400))" \
            --arg o "$organizer" --arg m "$member"
    fi
    d1=$(jq -er '.deadlines[0] | select(type == "number" and . >= 0 and . == floor) | tostring' "$state")
    d2=$(jq -er '.deadlines[1] | select(type == "number" and . >= 0 and . == floor) | tostring' "$state")
    [[ $d1 =~ ^[0-9]{1,15}$ && $d2 =~ ^[0-9]{1,15}$ ]] || die "Invalid deadlines in $state"
    send set_payout_order "$organizer_name" invoke --contract-address "$vault" --function set_payout_order \
        --calldata 2 "$organizer" "$member" 2 "$d1" "$d2"
    version=$(read_int "$vault" order_version)
    send confirm_organizer "$organizer_name" invoke --contract-address "$vault" --function confirm_order --calldata "$version"
    send confirm_member "$member_name" invoke --contract-address "$vault" --function confirm_order --calldata "$version"
    if ! done_step start; then
        lead=$((d1 - $(block_ts)))
        ((lead >= 86400 + 120)) || die "First deadline is only ${lead}s ahead; start would fail. Archive $state and run a fresh circle."
    fi
    send start "$organizer_name" invoke --contract-address "$vault" --function start
    assert_eq "phase after start" "$(read_int "$vault" phase)" 1
    if ! done_step pay_round1 && ! done_step contribute_round1; then
        assert_eq "current_round after start" "$(read_int "$vault" current_round)" 1
    fi

    # Round 1: recipient = organizer; the only eligible payer is the member.
    if ! jq -e '.round1_recipient_before' "$state" >/dev/null; then
        sset '.round1_recipient_before=$b' --arg b "$(token_balance "$organizer")"
    fi
    assert_eq "required_payers(1)" "$(read_int "$vault" required_payers --calldata 1)" 1
    assert_eq "organizer owes round 1" "$(read_int "$vault" owes --calldata 1 "$organizer")" 0
    pay_round 1 "$member_name" "$member"
    assert_round_released 1 "$organizer" "$(jq -er '.round1_recipient_before' "$state")"
    assert_eq "current_round after round 1" "$(read_int "$vault" current_round)" 2
    assert_eq "phase after round 1" "$(read_int "$vault" phase)" 1
    sset '.round1_complete=true'
    echo "PASS sepolia-e2e round 1. Hashes in $state"
    echo "Round 2 opens at $(fmt_time "$d1"). Then run: $0 --resume"
    exit 0
fi

# ------------------------------------------------------------------ resume path
jq -e '.round1_complete == true' "$state" >/dev/null || die "Round 1 is not complete. Run $0 without --resume first."
vault=$(jq -er '.vault' "$state")
if jq -e '.round2_complete == true' "$state" >/dev/null; then
    assert_eq "phase" "$(read_int "$vault" phase)" 2
    assert_eq "vault MockUSDC balance" "$(token_balance "$vault")" 0
    echo "Already complete: phase Completed, vault balance 0 (no transactions sent)."
    exit 0
fi
read -r -a r2 <<<"$(round_info 2)"
now=$(block_ts)
if ((now < r2[0])); then
    echo "Round 2 is not open yet. Latest block time: $(fmt_time "$now")."
    echo "Round 2 opens at $(fmt_time "${r2[0]}"). Rerun $0 --resume after that. No transactions sent."
    exit 0
fi
((now < r2[2])) || die "Round 2 closed at $(fmt_time "${r2[2]}"); contributions are no longer accepted."
if ! jq -e '.round2_recipient_before' "$state" >/dev/null; then
    sset '.round2_recipient_before=$b' --arg b "$(token_balance "$member")"
fi
pay_round 2 "$organizer_name" "$organizer"
assert_round_released 2 "$member" "$(jq -er '.round2_recipient_before' "$state")"
assert_eq "phase after round 2" "$(read_int "$vault" phase)" 2
assert_eq "current_round after completion" "$(read_int "$vault" current_round)" 0
sset '.round2_complete=true'
echo "PASS sepolia-e2e --resume: phase Completed, vault balance 0. Hashes in $state"

#!/usr/bin/env bash
# Seed MockUSDC balances and demo circles (forming, active, completed) on devnet,
# or check Sepolia balance and seed real-date circles when funded.
#
# Usage: scripts/demo-seed.sh [--sepolia]
#
# Rerun behavior:
#   On the same devnet node, if the demo manifest already exists and all recorded
#   vaults match the current factory/token on-chain, the script verifies every
#   circle state read-only and exits 0 without submitting new transactions (no-op).
set +x
set -euo pipefail
umask 077

export PATH="$HOME/.local/bin:$HOME/.asdf/shims:$PATH"

die() { echo "ERROR: $*" >&2; exit 1; }

network=devnet
if [[ $# == 1 && $1 == --sepolia ]]; then
    network=sepolia
elif [[ $# == 1 && ($1 == -h || $1 == --help) ]]; then
    echo "Usage: $0 [--sepolia]"
    exit 0
elif [[ $# != 0 ]]; then
    die "Usage: $0 [--sepolia]"
fi

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
FAUCET_URL="https://starknet-faucet.vercel.app/"

if [[ $network == devnet ]]; then
    port=${DEVNET_PORT:-5050}
    if ! [[ $port =~ ^[0-9]{1,5}$ ]] || (( port < 1 || port > 65535 )); then
        die "Invalid DEVNET_PORT: $port"
    fi
    url="http://127.0.0.1:$port/rpc"
    export NO_PROXY="127.0.0.1,${NO_PROXY:-}" no_proxy="127.0.0.1,${no_proxy:-}"
else
    url="https://api.zan.top/public/starknet-sepolia/rpc/v0_10"
fi

rpc() {
    jq -cn --arg m "$1" --argjson p "$2" '{jsonrpc:"2.0",id:1,method:$m,params:$p}' |
        curl -q -fsS --max-time 30 -H 'Content-Type: application/json' --data-binary @- "$url" |
        jq -ce 'if .error then error(.error|tostring) else .result end'
}

field() {
    jq -er --arg k "$1" 'if .error then error(.error) else select(.type=="response") | .[$k] end'
}

selector() {
    sncast --json utils selector "$1" | field selector
}

# ------------------------------------------------------------------ Sepolia path
if [[ $network == sepolia ]]; then
    chain=$(rpc starknet_chainId '[]' | jq -er '.')
    [[ $chain == 0x534e5f5345504f4c4941 ]] || die "Refusing chain ID $chain (expected SN_SEPOLIA)"

    directory=$HOME/.altinginibe-secrets
    account=${SNCAST_ACCOUNTS_FILE:-$directory/sepolia-accounts.json}
    acct_dir=$(dirname "$account")
    [[ ! -L $directory && ! -L $acct_dir && ! -L $account && -f $account && -O $account ]] ||
        die "Expected an owned regular file at $account"
    mode=$(python3 -c 'import os,stat,sys; print(format(stat.S_IMODE(os.stat(sys.argv[1]).st_mode),"o"))' "$account")
    [[ $mode == 600 ]] || die "Account file must have permissions 600"

    name='circle-f0'
    address=$(jq -er --arg n "$name" '."alpha-sepolia"[$n].address | select(type=="string" and test("^0x[0-9a-fA-F]{1,64}$"))' "$account")
    strk=0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d
    params=$(jq -cn --arg a "$address" --arg t "$strk" --arg s "$(selector balanceOf)" \
        '[{contract_address:$t,entry_point_selector:$s,calldata:[$a]},"latest"]')
    balance=$(rpc starknet_call "$params" | python3 -c 'import sys,json; lo,hi=map(lambda x:int(x,16),json.load(sys.stdin)); print(lo+(hi<<128))')
    echo "Sepolia deployer $address has $balance fri (10^18 fri per test STRK)."
    if [[ $balance == 0 ]]; then
        echo "Unfunded. Fund this address at $FAUCET_URL and rerun. No transactions submitted."
        exit 0
    fi

    deploy_manifest=${DEPLOY_MANIFEST:-$ROOT/contracts/target/deployments/sepolia.json}
    demo_manifest=${DEMO_MANIFEST:-$ROOT/contracts/target/deployments/demo-sepolia.json}
    [[ -f $deploy_manifest ]] || die "Deployment manifest not found: $deploy_manifest (run scripts/deploy-testnet.sh --sepolia first)"
    git check-ignore -q -- "$demo_manifest" || die "Demo manifest path must be gitignored: $demo_manifest"

    factory=$(jq -er '.factory' "$deploy_manifest")
    token=$(jq -er '.token' "$deploy_manifest")
    vault_class=$(jq -er '.vault_class' "$deploy_manifest")

    # Find a second Sepolia account if present so we can also start a 2-member circle.
    second_name=$(jq -r '."alpha-sepolia" | keys[] | select(. != "circle-f0")' "$account" | head -n 1)
    second_addr=""
    if [[ -n $second_name ]]; then
        second_addr=$(jq -er --arg n "$second_name" '."alpha-sepolia"[$n].address' "$account")
    fi

    cd "$ROOT/contracts"
    sepolia_cast() {
        local who=$1
        shift
        sncast --json --scarb-profile dev --accounts-file "$account" --account "$who" --wait "$@" --url "$url"
    }
    create_sepolia_circle() {
        local cap=$1 contrib=$2 kind=$3 tx ev
        tx=$(sepolia_cast "$name" invoke --contract-address "$factory" --function create_circle \
            --calldata "$cap" "$contrib" "$kind" | field transaction_hash)
        ev=$(selector CircleCreated)
        rpc starknet_getTransactionReceipt "[\"$tx\"]" | jq -er --arg f "$factory" --arg a "$address" --arg e "$ev" '
            def norm: ascii_downcase | sub("^0x0*"; "0x");
            select(.execution_status=="SUCCEEDED") | [.events[] | select((.from_address|norm)==($f|norm)
            and (.keys|length)==3 and (.keys[0]|norm)==($e|norm) and (.keys[1]|norm)==($a|norm)) | .keys[2]]
            | select(length==1) | .[0]'
    }

    sepolia_cast "$name" invoke --contract-address "$token" --function mint --calldata "$address" 1000000000 0 | field transaction_hash >/dev/null
    forming_vault=$(create_sepolia_circle 4 50000000 1)
    sepolia_cast "$name" invoke --contract-address "$forming_vault" --function request_join | field transaction_hash >/dev/null
    sepolia_cast "$name" invoke --contract-address "$forming_vault" --function approve_member --calldata "$address" | field transaction_hash >/dev/null

    circles_json=$(jq -cn \
        --arg v "$forming_vault" \
        --arg ic "$(python3 -c 'import secrets; print(secrets.token_hex(16))')" \
        --arg o "$address" \
        '[{key:"forming",vault:$v,name:"Sepolia Forming Circle",timezone:"Europe/London",invite_code:$ic,organizer:$o,members:[$o]}]')

    if [[ -n $second_name && -n $second_addr ]]; then
        sepolia_cast "$name" invoke --contract-address "$token" --function mint --calldata "$second_addr" 1000000000 0 | field transaction_hash >/dev/null
        active_vault=$(create_sepolia_circle 2 25000000 0)
        sepolia_cast "$name" invoke --contract-address "$active_vault" --function request_join | field transaction_hash >/dev/null
        sepolia_cast "$second_name" invoke --contract-address "$active_vault" --function request_join | field transaction_hash >/dev/null
        sepolia_cast "$name" invoke --contract-address "$active_vault" --function approve_member --calldata "$address" | field transaction_hash >/dev/null
        sepolia_cast "$name" invoke --contract-address "$active_vault" --function approve_member --calldata "$second_addr" | field transaction_hash >/dev/null
        now_ts=$(date +%s)
        sd1=$((now_ts + 2 * 86400))
        sd2=$((sd1 + 7 * 86400))
        sepolia_cast "$name" invoke --contract-address "$active_vault" --function set_payout_order \
            --calldata 2 "$address" "$second_addr" 2 "$sd1" "$sd2" | field transaction_hash >/dev/null
        ver=$(sepolia_cast "$name" call --contract-address "$active_vault" --function order_version | field response_raw | jq -er '.[0]')
        sepolia_cast "$name" invoke --contract-address "$active_vault" --function confirm_order --calldata "$ver" | field transaction_hash >/dev/null
        sepolia_cast "$second_name" invoke --contract-address "$active_vault" --function confirm_order --calldata "$ver" | field transaction_hash >/dev/null
        sepolia_cast "$name" invoke --contract-address "$active_vault" --function start | field transaction_hash >/dev/null
        circles_json=$(jq -cn --argjson base "$circles_json" \
            --arg v "$active_vault" \
            --arg ic "$(python3 -c 'import secrets; print(secrets.token_hex(16))')" \
            --arg o "$address" \
            --arg m2 "$second_addr" \
            '$base + [{key:"active",vault:$v,name:"Sepolia Active Circle",timezone:"Europe/London",invite_code:$ic,organizer:$o,members:[$o,$m2]}]')
    else
        echo "Note: only one Sepolia account ($name) found in $account; created forming circle only (starting requires >= 2 member accounts)."
    fi

    accounts_json=$(jq -cn --arg a0 "$address" --arg a1 "$second_addr" \
        '[{index:0,address:$a0,display_name:"Amina"}] + (if $a1 != "" then [{index:1,address:$a1,display_name:"Mateo"}] else [] end)')

    mkdir -p "$(dirname "$demo_manifest")"
    jq -n \
        --arg chain "$chain" \
        --arg factory "$factory" \
        --arg token "$token" \
        --arg vch "$vault_class" \
        --argjson accounts "$accounts_json" \
        --argjson circles "$circles_json" \
        '{network:"sepolia",chain_id:$chain,factory:$factory,token:$token,vault_class_hash:$vch,accounts:$accounts,circles:$circles}' \
        >"$demo_manifest.tmp"
    mv "$demo_manifest.tmp" "$demo_manifest"
    echo "Sepolia demo manifest written to $demo_manifest"
    exit 0
fi

# ------------------------------------------------------------------- Devnet path
chain=$(rpc starknet_chainId '[]' | jq -er '.')
[[ $chain == 0x534e5f5345504f4c4941 ]] || die "Refusing chain ID $chain (expected SN_SEPOLIA)"
rpc devnet_getConfig '{}' | jq -e '.chain_id == "SN_SEPOLIA" and (.fork_config | has("url") and .url == null)' >/dev/null ||
    die "Expected a standalone local devnet with --chain-id TESTNET"

deploy_manifest=${DEPLOY_MANIFEST:-$ROOT/contracts/target/deployments/devnet.json}
demo_manifest=${DEMO_MANIFEST:-$ROOT/contracts/target/deployments/demo-devnet.json}

[[ -f $deploy_manifest ]] || die "Deployment manifest not found: $deploy_manifest (run scripts/deploy-testnet.sh first)"
git check-ignore -q -- "$demo_manifest" || die "Demo manifest path must be gitignored: $demo_manifest"

factory=$(jq -er '.factory' "$deploy_manifest")
token=$(jq -er '.token' "$deploy_manifest")
vault_class=$(jq -er '.vault_class' "$deploy_manifest")

mkdir -p "$HOME/.altinginibe-secrets"
tmp=$(mktemp -d "$HOME/.altinginibe-secrets/demo-seed.XXXXXXXX")
cleanup() {
    rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Provision temp sncast accounts file for predeployed accounts 0..7.
rpc devnet_getPredeployedAccounts '{}' |
    jq -e 'select(length >= 8) | .[0:8] | to_entries | map(.value as $a | select($a.private_key and $a.address and $a.public_key)
        | {key: "a\(.key)", value: ($a | {address,private_key,public_key,type:"open_zeppelin",deployed:true,legacy:false})})
        | {"alpha-sepolia": from_entries}' >"$tmp/accounts.json"
chmod 600 "$tmp/accounts.json"

acct() { jq -er --arg n "$1" '."alpha-sepolia"[$n].address' "$tmp/accounts.json"; }
a0=$(acct a0); a1=$(acct a1); a2=$(acct a2); a3=$(acct a3)
a4=$(acct a4); a5=$(acct a5); a6=$(acct a6); a7=$(acct a7)

cd "$ROOT/contracts"

cast_as() {
    local who=$1
    shift
    sncast --json --scarb-profile dev --account "$who" --accounts-file "$tmp/accounts.json" \
        --wait --wait-retry-interval 1 "$@" --url "$url"
}

invoke_as() {
    local who=$1
    shift
    cast_as "$who" invoke "$@" | field transaction_hash >/dev/null
}

call_raw() {
    cast_as a0 call --contract-address "$1" --function "$2" "${@:3}" | field response_raw
}

assert_call() {
    local address=$1 method=$2 expected=$3
    shift 3
    local result
    result=$(call_raw "$address" "$method" "$@")
    python3 - "$result" "$expected" "$method" <<'PY'
import json
import sys

actual = [int(felt, 0) for felt in json.loads(sys.argv[1])]
expected = [int(felt, 0) for felt in sys.argv[2].split()]
if actual != expected:
    sys.exit(f"{sys.argv[3]}: expected {expected}, got {actual}")
PY
}

get_block_ts() {
    rpc starknet_getBlockWithTxHashes '["latest"]' | jq -er '.timestamp'
}

set_time() {
    rpc devnet_setTime "{\"time\": $1, \"generate_block\": true}" >/dev/null
}

create_circle() {
    local cap=$1 contrib=$2 kind=$3 tx ev
    tx=$(cast_as a0 invoke --contract-address "$factory" --function create_circle \
        --calldata "$cap" "$contrib" "$kind" | field transaction_hash)
    ev=$(selector CircleCreated)
    rpc starknet_getTransactionReceipt "[\"$tx\"]" | jq -er --arg f "$factory" --arg a "$a0" --arg e "$ev" '
        def norm: ascii_downcase | sub("^0x0*"; "0x");
        select(.execution_status=="SUCCEEDED") | [.events[] | select((.from_address|norm)==($f|norm)
        and (.keys|length)==3 and (.keys[0]|norm)==($e|norm) and (.keys[1]|norm)==($a|norm)) | .keys[2]]
        | select(length==1) | .[0]'
}

pay() {
    local who=$1 vault=$2 round=$3 amount=$4
    sncast --json --account "$who" --accounts-file "$tmp/accounts.json" multicall execute \
        --url "$url" \
        invoke --contract-address "$token" --function approve --calldata "$vault" "$amount" 0 / \
        invoke --contract-address "$vault" --function contribute --calldata "$round" |
        field transaction_hash >/dev/null
}

verify_demo_state() {
    local f_vault=$1 a_vault=$2 c_vault=$3 check_exact_balances=$4

    echo "Verifying forming circle ($f_vault)..."
    assert_call "$factory" is_circle 1 --calldata "$f_vault"
    assert_call "$f_vault" phase 0
    assert_call "$f_vault" current_round 0
    assert_call "$f_vault" approved_count 3
    assert_call "$f_vault" is_member 1 --calldata "$a0"
    assert_call "$f_vault" is_member 1 --calldata "$a1"
    assert_call "$f_vault" is_member 1 --calldata "$a2"
    assert_call "$f_vault" is_member 0 --calldata "$a3"
    assert_call "$f_vault" is_pending 1 --calldata "$a3"
    assert_call "$f_vault" is_confirmed 1 --calldata "$a0"
    assert_call "$f_vault" is_confirmed 1 --calldata "$a1"
    assert_call "$f_vault" is_confirmed 0 --calldata "$a2"
    assert_call "$token" balance_of "0 0" --calldata "$f_vault"

    echo "Verifying active circle ($a_vault)..."
    assert_call "$factory" is_circle 1 --calldata "$a_vault"
    assert_call "$a_vault" phase 1
    assert_call "$a_vault" size 4
    assert_call "$a_vault" current_round 2
    assert_call "$a_vault" has_paid 1 --calldata 1 "$a1"
    assert_call "$a_vault" has_paid 1 --calldata 1 "$a4"
    assert_call "$a_vault" has_paid 1 --calldata 1 "$a5"
    assert_call "$a_vault" has_paid 1 --calldata 2 "$a0"
    assert_call "$a_vault" has_paid 1 --calldata 2 "$a4"
    assert_call "$a_vault" has_paid 0 --calldata 2 "$a5"
    assert_call "$a_vault" owes 1 --calldata 2 "$a5"
    assert_call "$token" balance_of "200000000 0" --calldata "$a_vault"

    local r1_raw r2_raw now_ts
    r1_raw=$(call_raw "$a_vault" round_info --calldata 1)
    r2_raw=$(call_raw "$a_vault" round_info --calldata 2)
    now_ts=$(get_block_ts)
    python3 - "$r1_raw" "$r2_raw" "$a0" "$a1" "$now_ts" <<'PY'
import json
import sys

r1 = [int(x, 0) for x in json.loads(sys.argv[1])]
r2 = [int(x, 0) for x in json.loads(sys.argv[2])]
a0 = int(sys.argv[3], 0)
a1 = int(sys.argv[4], 0)
now_ts = int(sys.argv[5])

# RoundInfo fields: opens_at(0), deadline(1), closes_at(2), recipient(3),
# required_payers(4), payers(5), total_lo(6), total_hi(7), settled(8),
# forfeited(9), payout_owed_lo(10), payout_owed_hi(11)
assert len(r1) == 12, f"unexpected round_info(1) len {len(r1)}"
assert r1[3] == a0, f"round 1 recipient mismatch"
assert r1[4] == 3 and r1[5] == 3, f"round 1 payers {r1[5]}/{r1[4]}"
assert r1[6] == 300_000_000 and r1[7] == 0, f"round 1 total {r1[6]}"
assert r1[8] == 1 and r1[9] == 0, f"round 1 settled={r1[8]} forfeited={r1[9]}"
assert r1[10] == 0 and r1[11] == 0, f"round 1 payout_owed={r1[10]}"

assert len(r2) == 12, f"unexpected round_info(2) len {len(r2)}"
assert r2[3] == a1, f"round 2 recipient mismatch"
assert r2[4] == 3 and r2[5] == 2, f"round 2 payers {r2[5]}/{r2[4]}"
assert r2[6] == 200_000_000 and r2[7] == 0, f"round 2 total {r2[6]}"
assert r2[8] == 0 and r2[9] == 0, f"round 2 settled={r2[8]} forfeited={r2[9]}"
assert r2[10] == 0 and r2[11] == 0, f"round 2 payout_owed={r2[10]}"
assert r2[1] < now_ts < r2[2], f"expected deadline({r2[1]}) < now({now_ts}) < closes_at({r2[2]})"
PY

    echo "Verifying completed circle ($c_vault)..."
    assert_call "$factory" is_circle 1 --calldata "$c_vault"
    assert_call "$c_vault" phase 2
    assert_call "$c_vault" size 3
    assert_call "$c_vault" current_round 0
    assert_call "$token" balance_of "0 0" --calldata "$c_vault"

    local r r_raw
    for r in 1 2 3; do
        r_raw=$(call_raw "$c_vault" round_info --calldata "$r")
        python3 - "$r_raw" "$r" <<'PY'
import json
import sys

ri = [int(x, 0) for x in json.loads(sys.argv[1])]
r = int(sys.argv[2])
assert len(ri) == 12, f"round {r}: unexpected len {len(ri)}"
assert ri[4] == 2 and ri[5] == 2, f"round {r}: payers {ri[5]}/{ri[4]}"
assert ri[6] == 50_000_000 and ri[7] == 0, f"round {r}: total {ri[6]}"
assert ri[8] == 1 and ri[9] == 0, f"round {r}: settled={ri[8]} forfeited={ri[9]}"
assert ri[10] == 0 and ri[11] == 0, f"round {r}: payout_owed={ri[10]}"
PY
    done

    if [[ $check_exact_balances == 1 ]]; then
        echo "Verifying MockUSDC balances for accounts 0..7..."
        assert_call "$token" balance_of "1200000000 0" --calldata "$a0"
        assert_call "$token" balance_of "900000000 0" --calldata "$a1"
        assert_call "$token" balance_of "1000000000 0" --calldata "$a2"
        assert_call "$token" balance_of "1000000000 0" --calldata "$a3"
        assert_call "$token" balance_of "800000000 0" --calldata "$a4"
        assert_call "$token" balance_of "900000000 0" --calldata "$a5"
        assert_call "$token" balance_of "1000000000 0" --calldata "$a6"
        assert_call "$token" balance_of "1000000000 0" --calldata "$a7"
    fi
}

# Idempotent rerun check: if demo manifest matches this node and all vaults exist, verify and no-op.
if [[ -f $demo_manifest ]]; then
    if jq -e --arg c "$chain" --arg f "$factory" --arg t "$token" --arg v "$vault_class" \
        '.network == "devnet" and .chain_id == $c and .factory == $f and .token == $t and .vault_class_hash == $v and (.circles | length) == 3' \
        "$demo_manifest" >/dev/null 2>&1; then
        ef=$(jq -er '.circles[] | select(.key=="forming") | .vault' "$demo_manifest")
        ea=$(jq -er '.circles[] | select(.key=="active") | .vault' "$demo_manifest")
        ec=$(jq -er '.circles[] | select(.key=="completed") | .vault' "$demo_manifest")
        if assert_call "$factory" is_circle 1 --calldata "$ef" 2>/dev/null &&
           assert_call "$factory" is_circle 1 --calldata "$ea" 2>/dev/null &&
           assert_call "$factory" is_circle 1 --calldata "$ec" 2>/dev/null; then
            echo "Existing demo manifest matches live devnet. Verifying state (no-op)..."
            verify_demo_state "$ef" "$ea" "$ec" 0
            echo "PASS demo-seed (no-op, already seeded): $demo_manifest"
            exit 0
        fi
    fi
fi

# 1. Mint 1,000 MockUSDC (1_000_000_000 base units, 6 decimals) to accounts 0..7.
echo "Minting 1,000 MockUSDC to accounts 0..7..."
mint_amount=1000000000
for addr in "$a0" "$a1" "$a2" "$a3" "$a4" "$a5" "$a6" "$a7"; do
    invoke_as a0 --contract-address "$token" --function mint --calldata "$addr" "$mint_amount" 0
done

# 2. Seed 'completed' circle first so devnet time only moves forward across circles.
#    3 members (a0, a6, a7), 25 USDC/week (25_000_000), period_kind=0 (Weekly).
echo "Seeding 'completed' circle (3 members, 25 USDC/week)..."
c_contrib=25000000
completed_vault=$(create_circle 3 "$c_contrib" 0)
for who in a0 a6 a7; do
    invoke_as "$who" --contract-address "$completed_vault" --function request_join
done
for member in "$a0" "$a6" "$a7"; do
    invoke_as a0 --contract-address "$completed_vault" --function approve_member --calldata "$member"
done

cur_ts=$(get_block_ts)
sys_ts=$(date +%s)
t0=$(( (cur_ts > sys_ts ? cur_ts : sys_ts) + 60 ))
set_time "$t0"
cd1=$((t0 + 2 * 86400))
cd2=$((cd1 + 7 * 86400))
cd3=$((cd2 + 7 * 86400))

invoke_as a0 --contract-address "$completed_vault" --function set_payout_order \
    --calldata 3 "$a0" "$a6" "$a7" 3 "$cd1" "$cd2" "$cd3"
c_ver=$(call_raw "$completed_vault" order_version | jq -er '.[0]')
for who in a0 a6 a7; do
    invoke_as "$who" --contract-address "$completed_vault" --function confirm_order --calldata "$c_ver"
done
invoke_as a0 --contract-address "$completed_vault" --function start

# Round 1 (recipient a0): a6, a7 pay -> settles -> release_payout(1)
pay a6 "$completed_vault" 1 "$c_contrib"
pay a7 "$completed_vault" 1 "$c_contrib"
invoke_as a0 --contract-address "$completed_vault" --function release_payout --calldata 1

# Round 2 (recipient a6): a0, a7 pay -> settles -> release_payout(2)
set_time $((cd1 + 3600))
pay a0 "$completed_vault" 2 "$c_contrib"
pay a7 "$completed_vault" 2 "$c_contrib"
invoke_as a0 --contract-address "$completed_vault" --function release_payout --calldata 2

# Round 3 (recipient a7): a0, a6 pay -> settles -> release_payout(3) -> Completed
set_time $((cd2 + 3600))
pay a0 "$completed_vault" 3 "$c_contrib"
pay a6 "$completed_vault" 3 "$c_contrib"
invoke_as a0 --contract-address "$completed_vault" --function release_payout --calldata 3

# 3. Seed 'active' circle: 4 members (a0, a1, a4, a5), 100 USDC/month (100_000_000), period_kind=1 (Monthly).
#    Round 1 fully paid + released; Round 2 open with 2 payers paid, 1 unpaid past deadline inside grace.
echo "Seeding 'active' circle (4 members, 100 USDC/month)..."
a_contrib=100000000
active_vault=$(create_circle 4 "$a_contrib" 1)
for who in a0 a1 a4 a5; do
    invoke_as "$who" --contract-address "$active_vault" --function request_join
done
for member in "$a0" "$a1" "$a4" "$a5"; do
    invoke_as a0 --contract-address "$active_vault" --function approve_member --calldata "$member"
done

t1=$(( $(get_block_ts) + 60 ))
set_time "$t1"
ad1=$((t1 + 2 * 86400))
ad2=$((ad1 + 30 * 86400))
ad3=$((ad2 + 30 * 86400))
ad4=$((ad3 + 30 * 86400))

invoke_as a0 --contract-address "$active_vault" --function set_payout_order \
    --calldata 4 "$a0" "$a1" "$a4" "$a5" 4 "$ad1" "$ad2" "$ad3" "$ad4"
a_ver=$(call_raw "$active_vault" order_version | jq -er '.[0]')
for who in a0 a1 a4 a5; do
    invoke_as "$who" --contract-address "$active_vault" --function confirm_order --calldata "$a_ver"
done
invoke_as a0 --contract-address "$active_vault" --function start

# Round 1 (recipient a0): a1, a4, a5 pay -> settles -> release_payout(1)
pay a1 "$active_vault" 1 "$a_contrib"
pay a4 "$active_vault" 1 "$a_contrib"
pay a5 "$active_vault" 1 "$a_contrib"
invoke_as a0 --contract-address "$active_vault" --function release_payout --calldata 1

# Round 2 (recipient a1): opens at ad1; a0 pays on time; advance into grace (ad2 + 3600);
# a4 pays late (inside grace); a5 remains unpaid past deadline inside grace.
set_time $((ad1 + 3600))
pay a0 "$active_vault" 2 "$a_contrib"
set_time $((ad2 + 3600))
pay a4 "$active_vault" 2 "$a_contrib"

# 4. Seed 'forming' circle AFTER all time travel so its deadlines are cleanly in the future.
#    Capacity 4; 3 approved (a0, a1, a2); 1 pending (a3); payout order proposed; 2 of 3 confirmed (a0, a1).
echo "Seeding 'forming' circle (capacity 4, 3 approved, 1 pending, 2/3 confirmed)..."
f_contrib=50000000
forming_vault=$(create_circle 4 "$f_contrib" 1)
for who in a0 a1 a2 a3; do
    invoke_as "$who" --contract-address "$forming_vault" --function request_join
done
for member in "$a0" "$a1" "$a2"; do
    invoke_as a0 --contract-address "$forming_vault" --function approve_member --calldata "$member"
done

t2=$(get_block_ts)
fd1=$((t2 + 7 * 86400))
fd2=$((fd1 + 30 * 86400))
fd3=$((fd2 + 30 * 86400))

invoke_as a0 --contract-address "$forming_vault" --function set_payout_order \
    --calldata 3 "$a0" "$a1" "$a2" 3 "$fd1" "$fd2" "$fd3"
f_ver=$(call_raw "$forming_vault" order_version | jq -er '.[0]')
invoke_as a0 --contract-address "$forming_vault" --function confirm_order --calldata "$f_ver"
invoke_as a1 --contract-address "$forming_vault" --function confirm_order --calldata "$f_ver"

# 5. Verify every circle state and account token balance on-chain.
verify_demo_state "$forming_vault" "$active_vault" "$completed_vault" 1

# 6. Write demo manifest (no private keys).
ic_forming=$(python3 -c 'import secrets; print(secrets.token_hex(16))')
ic_active=$(python3 -c 'import secrets; print(secrets.token_hex(16))')
ic_completed=$(python3 -c 'import secrets; print(secrets.token_hex(16))')

mkdir -p "$(dirname "$demo_manifest")"
jq -n \
    --arg chain "$chain" \
    --arg factory "$factory" \
    --arg token "$token" \
    --arg vch "$vault_class" \
    --arg a0 "$a0" --arg a1 "$a1" --arg a2 "$a2" --arg a3 "$a3" \
    --arg a4 "$a4" --arg a5 "$a5" --arg a6 "$a6" --arg a7 "$a7" \
    --arg fv "$forming_vault" --arg av "$active_vault" --arg cv "$completed_vault" \
    --arg icf "$ic_forming" --arg ica "$ic_active" --arg icc "$ic_completed" \
    '{
        network: "devnet",
        chain_id: $chain,
        factory: $factory,
        token: $token,
        vault_class_hash: $vch,
        accounts: [
            {index: 0, address: $a0, display_name: "Amina"},
            {index: 1, address: $a1, display_name: "Mateo"},
            {index: 2, address: $a2, display_name: "Yuki"},
            {index: 3, address: $a3, display_name: "Sofia"},
            {index: 4, address: $a4, display_name: "Liam"},
            {index: 5, address: $a5, display_name: "Nadia"},
            {index: 6, address: $a6, display_name: "Tomas"},
            {index: 7, address: $a7, display_name: "Hana"}
        ],
        circles: [
            {
                key: "forming",
                vault: $fv,
                name: "Neighborhood Tanda",
                timezone: "America/Mexico_City",
                invite_code: $icf,
                organizer: $a0,
                members: [$a0, $a1, $a2]
            },
            {
                key: "active",
                vault: $av,
                name: "Monthly Savings Circle",
                timezone: "Europe/London",
                invite_code: $ica,
                organizer: $a0,
                members: [$a0, $a1, $a4, $a5]
            },
            {
                key: "completed",
                vault: $cv,
                name: "Weekly Team Circle",
                timezone: "Asia/Tokyo",
                invite_code: $icc,
                organizer: $a0,
                members: [$a0, $a6, $a7]
            }
        ]
    }' >"$demo_manifest.tmp"
mv "$demo_manifest.tmp" "$demo_manifest"

echo "PASS demo-seed: manifest written to $demo_manifest"

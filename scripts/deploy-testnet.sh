#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077
export PATH="$HOME/.local/bin:$HOME/.asdf/shims:$PATH"
die() { echo "$*" >&2; exit 1; }
network=devnet
if [[ $# == 1 && $1 == --sepolia ]]; then network=sepolia
elif [[ $# != 0 ]]; then die "Usage: $0 [--sepolia]"
fi
cd "$(dirname "$0")/../contracts"
if [[ $network == devnet ]]; then
    port=${DEVNET_PORT:-5050}
    [[ $port =~ ^[0-9]{1,5}$ ]] || die "Invalid DEVNET_PORT"
    url="http://127.0.0.1:$port/rpc"
    export NO_PROXY="127.0.0.1,${NO_PROXY:-}" no_proxy="127.0.0.1,${no_proxy:-}"
    name=local
else
    url=https://api.zan.top/public/starknet-sepolia/rpc/v0_10
    name='circle-f0'
fi

rpc() {
    jq -cn --arg m "$1" --argjson p "$2" '{jsonrpc:"2.0",id:1,method:$m,params:$p}' |
        curl -q -fsS --max-time 30 -H 'Content-Type: application/json' --data-binary @- "$url" |
        jq -ce 'if .error then error(.error|tostring) else .result end'
}
chain=$(rpc starknet_chainId '[]' | jq -er '.')
[[ $chain == 0x534e5f5345504f4c4941 ]] || die "Refusing chain ID $chain (expected SN_SEPOLIA)"
if [[ $network == devnet ]]; then
    rpc devnet_getConfig '{}' | jq -e '.chain_id == "SN_SEPOLIA" and (.fork_config | has("url") and .url == null)' >/dev/null ||
        die "Expected a standalone local devnet with --chain-id TESTNET"
fi

directory=$HOME/.altinginibe-secrets
account=${SNCAST_ACCOUNTS_FILE:-$directory/$network-accounts.json}
acct_dir=$(dirname "$account")
[[ ! -L $directory && ! -L $acct_dir && ! -L $account && -f $account && -O $account ]] || die "Expected an owned regular file at $account"
mode=$(python3 -c 'import os,stat,sys; print(format(stat.S_IMODE(os.stat(sys.argv[1]).st_mode),"o"))' "$account")
[[ $mode == 600 ]] || die "Account file must have permissions 600"
address=$(jq -er --arg n "$name" '."alpha-sepolia"[$n].address | select(type=="string" and test("^0x[0-9a-fA-F]{1,64}$"))' "$account")
cast() { sncast --json --scarb-profile dev --accounts-file "$account" --account "$name" --wait "$@" --url "$url"; }
field() { jq -er --arg k "$1" 'if .error then error(.error) else select(.type=="response") | .[$k] end'; }
selector() { sncast --json utils selector "$1" | field selector; }

if [[ $network == sepolia ]]; then
    strk=0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d
    params=$(jq -cn --arg a "$address" --arg t "$strk" --arg s "$(selector balanceOf)"         '[{contract_address:$t,entry_point_selector:$s,calldata:[$a]},"latest"]')
    balance=$(rpc starknet_call "$params" | python3 -c 'import sys,json; lo,hi=map(lambda x:int(x,16),json.load(sys.stdin)); print(lo+(hi<<128))')
    echo "Sepolia deployer $address has $balance fri (10^18 fri per test STRK)."
    if [[ $balance == 0 ]]; then echo "Unfunded. No transactions submitted."; exit 0; fi
fi

state=${DEPLOY_MANIFEST:-target/deployments/$network.json}
out=$(dirname "$state")
git check-ignore -q -- "$state" || die "Deployment path must be gitignored"
mkdir -p "$out"
mkdir "$state.lock" 2>/dev/null || die "Deployment locked. Inspect $state.lock before retrying."
trap 'rm -f "$state.tmp"; rmdir "$state.lock"' EXIT
save() { jq --arg k "$1" --arg v "$2" '.[$k]=$v' "$state" >"$state.tmp" && mv "$state.tmp" "$state"; }
if [[ -e $state ]]; then
    echo "Found $state. Checking saved deployment."
    jq -e --arg a "$address" --arg c "$chain" '.account==$a and .chain_id==$c and (.pending == null)' "$state" >/dev/null ||
        die "Account mismatch or pending transaction. Inspect the manifest before retrying."
else
    jq -n --arg a "$address" --arg c "$chain" '{account:$a,chain_id:$c}' >"$state.tmp"
    mv "$state.tmp" "$state"
fi

if [[ $network == sepolia ]] && jq -e --arg n "$name" '."alpha-sepolia"[$n].deployed == false' "$account" >/dev/null; then
    cast account deploy --name "$name" --silent | field transaction_hash
fi
scarb build
class() {
    local key=$1 contract=$2 value reply
    value=$(jq -r --arg k "$key" '.[$k] // empty' "$state")
    if [[ -z $value ]]; then
        if reply=$(cast declare --contract-name "$contract"); then
            value=$(field class_hash <<<"$reply") || return 1
        else
            value=$(jq -er 'select(.type=="error") | .error |
                capture("^Contract with class hash (?<hash>0x[0-9a-fA-F]+) is already declared$").hash' <<<"$reply") ||
                { echo "Declaration failed for $contract" >&2; return 1; }
            echo "Reusing declared $contract class $value" >&2
        fi
        save "$key" "$value" || return 1
    fi
    echo "$value"
}
token_class=$(class token_class MockUSDC)
vault_class=$(class vault_class CircleVault)
factory_class=$(class factory_class CircleFactory)

# Record intent before sending so an ambiguous submission cannot create a duplicate.
submit() {
    local key=$1 result_field=$2 value
    shift 2
    value=$(jq -r --arg k "$key" '.[$k] // empty' "$state")
    if [[ -z $value ]]; then
        save pending "$key" || return 1
        value=$(cast "$@" | field "$result_field") || return 1
        jq --arg k "$key" --arg v "$value" '.[$k]=$v | del(.pending)' "$state" >"$state.tmp" &&
            mv "$state.tmp" "$state" || return 1
    fi
    echo "$value"
}
token=$(submit token contract_address deploy --class-hash "$token_class")
factory=$(submit factory contract_address deploy --class-hash "$factory_class" --constructor-calldata "$vault_class" "$token")

equal_felt() { python3 -c 'import sys; sys.exit(int(sys.argv[1],16)!=int(sys.argv[2],16))' "$1" "$2"; }
assert_class() {
    local actual
    actual=$(rpc starknet_getClassHashAt "[\"latest\",\"$1\"]" | jq -er '.')
    equal_felt "$actual" "$2" || die "Unexpected class at $1"
}
assert_call() {
    local target=$1 method=$2 expected=$3 actual
    shift 3
    actual=$(cast call --contract-address "$target" --function "$method" "$@" | field response_raw | jq -er 'select(length==1) | .[0]')
    equal_felt "$actual" "$expected" || die "$method returned $actual, expected $expected"
}
assert_class "$token" "$token_class"
assert_class "$factory" "$factory_class"
assert_call "$factory" token "$token"
assert_call "$factory" vault_class_hash "$vault_class"
tx=$(submit circle_tx transaction_hash invoke --contract-address "$factory" --function create_circle --calldata 3 1250000 1)
event=$(selector CircleCreated)
circle=$(rpc starknet_getTransactionReceipt "[\"$tx\"]" | jq -er --arg f "$factory" --arg a "$address" --arg e "$event" '
    def norm: ascii_downcase | sub("^0x0*"; "0x");
    select(.execution_status=="SUCCEEDED") | [.events[] | select((.from_address|norm)==($f|norm)
    and (.keys|length)==3 and (.keys[0]|norm)==($e|norm) and (.keys[1]|norm)==($a|norm)) | .keys[2]]
    | select(length==1) | .[0]')
assert_class "$circle" "$vault_class"
assert_call "$factory" is_circle 0x1 --calldata "$circle"
save circle "$circle"
echo "Verified factory.token()=$token and factory.is_circle($circle)=true"

# Date-locked savings mode (docs/CONTRACT_INTERFACE.md): the SavingsVault class and a second,
# unchanged CircleFactory that deploys it. Local devnet only: Sepolia already has its savings
# factory (docs/STATUS.md), and a second one there would only cost test STRK.
if [[ $network == devnet ]]; then
    savings_class=$(class savings_vault_class SavingsVault)
    savings_factory=$(submit savings_factory contract_address deploy --class-hash "$factory_class" --constructor-calldata "$savings_class" "$token")
    assert_class "$savings_factory" "$factory_class"
    assert_call "$savings_factory" token "$token"
    assert_call "$savings_factory" vault_class_hash "$savings_class"
    echo "Verified savings factory $savings_factory (SavingsVault class $savings_class)."
    # V2 invite tickets (CircleVaultV2, behind NEXT_PUBLIC_INVITE_TICKETS): a third, unchanged
    # CircleFactory for the app's devnet ticket test. Local devnet only.
    ticket_class=$(class ticket_vault_class CircleVaultV2)
    ticket_factory=$(submit ticket_factory contract_address deploy --class-hash "$factory_class" --constructor-calldata "$ticket_class" "$token")
    assert_class "$ticket_factory" "$factory_class"
    assert_call "$ticket_factory" token "$token"
    assert_call "$ticket_factory" vault_class_hash "$ticket_class"
    echo "Verified ticket factory $ticket_factory (CircleVaultV2 class $ticket_class)."
fi
echo "Factory $factory. Deployment saved in contracts/$state."

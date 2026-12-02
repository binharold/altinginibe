#!/usr/bin/env bash
# Round keeper (docs/DEPLOY.md, "Round keeper"). When a payer never pays, a round stays open until
# someone settles it, because time alone cannot send a transaction (docs/CONTRACT_INTERFACE.md,
# predicate 6). This script does what any member can do from the app, without anyone
# pressing a button. It sends only permissionless calls:
#   settle_round(r)           a round whose deadline + grace has passed;
#   release_payout(r)         a settled round that still owes its fixed recipient;
#   release_savings(member)   an unlocked savings vault; pays that member their own total only.
# It cannot send money anywhere else and never signs for a user. The keeper account is a separate
# testnet account in ~/.altinginibe-secrets/ (mode 600). Testnet only, never mainnet.
#
# Usage: scripts/keeper.sh [--sepolia] [--send]     (default: devnet, dry run: lists, sends nothing)
# Env:   FACTORY=0x...          rotating circle factory (required)
#        SAVINGS_FACTORY=0x...  savings factory (optional)
#        FROM_BLOCK=N           first block to scan for circles (required on Sepolia)
#        VAULTS=0x..,0x..       only these circles (optional)
#        KEEPER_ACCOUNTS_FILE   sncast accounts file (default ~/.altinginibe-secrets/<network>-keeper.json)
#        KEEPER_ACCOUNT         account name in that file (default keeper)
#        DEVNET_PORT            local devnet port (default 5050); SEPOLIA_RPC_URL for --sepolia
set +x
set -euo pipefail
umask 077
export PATH="$HOME/.local/bin:$HOME/.asdf/shims:$PATH"
die() { echo "$*" >&2; exit 1; }

network=devnet
send=0
for arg in "$@"; do
    case $arg in
        --sepolia) network=sepolia ;;
        --send) send=1 ;;
        *) die "Usage: $0 [--sepolia] [--send]" ;;
    esac
done
cd "$(dirname "$0")/../contracts"

if [[ $network == devnet ]]; then
    port=${DEVNET_PORT:-5050}
    [[ $port =~ ^[0-9]{1,5}$ ]] || die "Invalid DEVNET_PORT"
    url="http://127.0.0.1:$port/rpc"
    export NO_PROXY="127.0.0.1,${NO_PROXY:-}" no_proxy="127.0.0.1,${no_proxy:-}"
else
    url=${SEPOLIA_RPC_URL:-https://api.zan.top/public/starknet-sepolia/rpc/v0_10}
fi

rpc() {
    jq -cn --arg m "$1" --argjson p "$2" '{jsonrpc:"2.0",id:1,method:$m,params:$p}' |
        curl -q -fsS --max-time 30 -H 'Content-Type: application/json' --data-binary @- "$url" |
        jq -ce 'if .error then error(.error|tostring) else .result end'
}
chain=$(rpc starknet_chainId '[]' | jq -er '.')
[[ $chain == 0x534e5f5345504f4c4941 ]] || die "Refusing chain ID $chain (expected SN_SEPOLIA)"

hex='^0x[0-9a-fA-F]{1,64}$'
factory=${FACTORY:-}
savings_factory=${SAVINGS_FACTORY:-}
from_block=${FROM_BLOCK:-}
[[ $factory =~ $hex ]] || die "Set FACTORY to the rotating circle factory address (0x...)"
[[ -z $savings_factory || $savings_factory =~ $hex ]] || die "SAVINGS_FACTORY must be a 0x hex address"
[[ -z $from_block || $from_block =~ ^[0-9]{1,15}$ ]] || die "FROM_BLOCK must be a block number"
[[ $network == devnet || -n $from_block ]] || die "Set FROM_BLOCK (the factory deploy block) on Sepolia"

if [[ $send == 1 ]]; then
    directory=$HOME/.altinginibe-secrets
    account=${KEEPER_ACCOUNTS_FILE:-$directory/$network-keeper.json}
    name=${KEEPER_ACCOUNT:-keeper}
    acct_dir=$(dirname "$account")
    [[ ! -L $acct_dir && ! -L $account && -f $account && -O $account ]] || die "Expected an owned regular file at $account"
    mode=$(python3 -c 'import os,stat,sys; print(format(stat.S_IMODE(os.stat(sys.argv[1]).st_mode),"o"))' "$account")
    [[ $mode == 600 ]] || die "Account file must have permissions 600"
    jq -e --arg n "$name" '."alpha-sepolia"[$n].address | test("^0x[0-9a-fA-F]{1,64}$")' "$account" >/dev/null ||
        die "No account named $name in $account"
fi

selector() { sncast --json utils selector "$1" | jq -er 'select(.type=="response") | .selector'; }
SEL_CREATED=$(selector CircleCreated)
SEL_PHASE=$(selector phase)
SEL_SIZE=$(selector size)
SEL_ROUND_INFO=$(selector round_info)
SEL_MEMBERS=$(selector members)
SEL_SAVED_OF=$(selector saved_of)

# call <contract> <selector> [calldata as 0x hex felts...] -> JSON array of felts
call() {
    local to=$1 sel=$2 data='[]'
    shift 2
    if [[ $# -gt 0 ]]; then data=$(printf '%s\n' "$@" | jq -R . | jq -cs .); fi
    rpc starknet_call "$(jq -cn --arg c "$to" --arg s "$sel" --argjson d "$data" \
        '[{contract_address:$c,entry_point_selector:$s,calldata:$d},"latest"]')"
}
num() { python3 -c 'import sys; print(int(sys.argv[1], 16))' "$1"; }
nonzero_u256() { python3 -c 'import sys; sys.exit(0 if int(sys.argv[1],16)+int(sys.argv[2],16) > 0 else 1)' "$1" "$2"; }

sent=0
failed=0
planned=0
# act <vault> <function> <argument>: dry run prints the call; --send submits it.
act() {
    local vault=$1 fn=$2 arg=$3
    planned=$((planned + 1))
    if [[ $send == 0 ]]; then
        echo "DRY RUN $vault $fn($arg)"
        return 0
    fi
    if sncast --json --accounts-file "$account" --account "$name" --wait invoke --url "$url" \
        --contract-address "$vault" --function "$fn" --calldata "$arg" |
        jq -e 'select(.type=="response") | .transaction_hash' >/dev/null; then
        echo "SENT $vault $fn($arg)"
        sent=$((sent + 1))
        return 0
    fi
    echo "FAILED $vault $fn($arg)" >&2
    failed=$((failed + 1))
    return 1
}

# Circles of one factory, oldest first, from a bounded event scan (50 pages of 500).
circles_of() {
    local f=$1 token='' page=0 filter result
    while ((page < 50)); do
        filter=$(jq -cn --arg a "$f" --arg k "$SEL_CREATED" --arg b "${from_block:-0}" --arg t "$token" \
            '{filter:({address:$a,keys:[[$k]],from_block:{block_number:($b|tonumber)},to_block:"latest",chunk_size:500}
              + (if $t == "" then {} else {continuation_token:$t} end))}')
        result=$(rpc starknet_getEvents "$filter")
        jq -r --arg f "$f" 'def norm: ascii_downcase | sub("^0x0*"; "0x");
            .events[] | select((.from_address|norm)==($f|norm) and (.keys|length)==3) | .keys[2]' <<<"$result"
        token=$(jq -r '.continuation_token // empty' <<<"$result")
        [[ -n $token ]] || break
        page=$((page + 1))
    done
}

now=$(rpc starknet_getBlockWithTxHashes '["latest"]' | jq -er '.timestamp')

process_rotating() {
    local vault=$1 phase size r info closes settled
    phase=$(num "$(call "$vault" "$SEL_PHASE" | jq -er '.[0]')")
    [[ $phase == 1 || $phase == 2 ]] || return 0
    size=$(num "$(call "$vault" "$SEL_SIZE" | jq -er '.[0]')")
    ((size >= 1 && size <= 30)) || return 0
    for ((r = 1; r <= size; r++)); do
        # RoundInfo: opens_at, deadline, closes_at, recipient, required_payers, payers,
        # total (low, high), settled, forfeited, payout_owed (low, high).
        info=$(call "$vault" "$SEL_ROUND_INFO" "$(printf '0x%x' "$r")")
        settled=$(num "$(jq -er '.[8]' <<<"$info")")
        if [[ $settled == 0 ]]; then
            closes=$(num "$(jq -er '.[2]' <<<"$info")")
            ((now >= closes)) || return 0
            act "$vault" settle_round "$r" || return 0
            [[ $send == 1 ]] || return 0
            info=$(call "$vault" "$SEL_ROUND_INFO" "$(printf '0x%x' "$r")")
        fi
        if nonzero_u256 "$(jq -er '.[10]' <<<"$info")" "$(jq -er '.[11]' <<<"$info")"; then
            act "$vault" release_payout "$r" || return 0
        fi
    done
}

process_savings() {
    local vault=$1 phase members n i m saved
    # A stored Active savings vault reads as Completed (2) from its unlock date on.
    phase=$(num "$(call "$vault" "$SEL_PHASE" | jq -er '.[0]')")
    [[ $phase == 2 ]] || return 0
    members=$(call "$vault" "$SEL_MEMBERS")
    n=$(num "$(jq -er '.[0]' <<<"$members")")
    ((n <= 30)) || return 0
    for ((i = 1; i <= n; i++)); do
        m=$(jq -er ".[$i]" <<<"$members")
        saved=$(call "$vault" "$SEL_SAVED_OF" "$m")
        if nonzero_u256 "$(jq -er '.[0]' <<<"$saved")" "$(jq -er '.[1]' <<<"$saved")"; then
            act "$vault" release_savings "$m" || true
        fi
    done
}

wanted() {
    [[ -z ${VAULTS:-} ]] && return 0
    python3 -c 'import sys; v=int(sys.argv[1],16); sys.exit(0 if any(int(x,16)==v for x in sys.argv[2].split(",") if x) else 1)' "$1" "$VAULTS"
}

count=0
while read -r vault; do
    [[ -n $vault ]] || continue
    wanted "$vault" || continue
    ((count < 200)) || break
    count=$((count + 1))
    process_rotating "$vault"
done < <(circles_of "$factory")
if [[ -n $savings_factory ]]; then
    while read -r vault; do
        [[ -n $vault ]] || continue
        wanted "$vault" || continue
        ((count < 200)) || break
        count=$((count + 1))
        process_savings "$vault"
    done < <(circles_of "$savings_factory")
fi

mode=$([[ $send == 1 ]] && echo send || echo "dry run")
echo "keeper ($network, $mode): $count circles, $planned calls planned, $sent sent, $failed failed"

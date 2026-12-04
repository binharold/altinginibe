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
    if ! [[ $port =~ ^[0-9]{1,5}$ ]] || ((10#$port < 1 || 10#$port > 65535)); then
        die "Invalid DEVNET_PORT"
    fi
    url="http://127.0.0.1:$port/rpc"
    curl_proto=(--proto '=http')
    export NO_PROXY="127.0.0.1,${NO_PROXY:-}" no_proxy="127.0.0.1,${no_proxy:-}"
else
    url=${SEPOLIA_RPC_URL:-https://api.zan.top/public/starknet-sepolia/rpc/v0_10}
    [[ $url == https://* ]] || die "SEPOLIA_RPC_URL must use https://"
    curl_proto=(--proto '=https' --tlsv1.2)
fi

rpc() {
    jq -cn --arg m "$1" --argjson p "$2" '{jsonrpc:"2.0",id:1,method:$m,params:$p}' |
        curl -q -fsS --max-time 30 "${curl_proto[@]}" -H 'Content-Type: application/json' --data-binary @- -- "$url" |
        jq -ce 'if .error then error(.error|tostring) else .result end'
}
chain=$(rpc starknet_chainId '[]' | jq -er 'select(type=="string")')
[[ $chain == 0x534e5f5345504f4c4941 ]] || die "Refusing chain ID $chain (expected SN_SEPOLIA)"
if [[ $network == devnet ]]; then
    rpc devnet_getConfig '{}' | jq -e '.chain_id == "SN_SEPOLIA" and (.fork_config | has("url") and .url == null)' >/dev/null ||
        die "Expected a standalone local devnet with --chain-id TESTNET"
fi

hex='^0x[0-9a-fA-F]{1,64}$'
uint='^[0-9]{1,15}$'
factory=${FACTORY:-}
savings_factory=${SAVINGS_FACTORY:-}
from_block=${FROM_BLOCK:-}
[[ $factory =~ $hex ]] || die "Set FACTORY to the rotating circle factory address (0x...)"
[[ -z $savings_factory || $savings_factory =~ $hex ]] || die "SAVINGS_FACTORY must be a 0x hex address"
[[ -z $from_block || $from_block =~ $uint ]] || die "FROM_BLOCK must be a block number"
[[ $network == devnet || -n $from_block ]] || die "Set FROM_BLOCK (the factory deploy block) on Sepolia"
if [[ -n ${VAULTS:-} ]]; then
    IFS=',' read -r -a _vault_filter <<<"$VAULTS"
    for _v in "${_vault_filter[@]}"; do
        [[ -z $_v || $_v =~ $hex ]] || die "VAULTS contains invalid address: $_v"
    done
fi

if [[ $send == 1 ]]; then
    directory=$HOME/.altinginibe-secrets
    account=${KEEPER_ACCOUNTS_FILE:-$directory/$network-keeper.json}
    name=${KEEPER_ACCOUNT:-keeper}
    acct_dir=$(dirname "$account")
    [[ ! -L $directory && ! -L $acct_dir && ! -L $account && -f $account && -O $account ]] ||
        die "Expected an owned regular file at $account"
    mode=$(python3 -c 'import os,stat,sys; print(format(stat.S_IMODE(os.stat(sys.argv[1]).st_mode),"o"))' "$account")
    [[ $mode == 600 ]] || die "Account file must have permissions 600"
    jq -e --arg n "$name" '."alpha-sepolia"[$n].address | select(type=="string" and test("^0x[0-9a-fA-F]{1,64}$"))' "$account" >/dev/null ||
        die "No account named $name in $account"
fi

selector() { sncast --json utils selector "$1" | jq -er 'select(.type=="response") | .selector'; }
SEL_CREATED=$(selector CircleCreated)
SEL_IS_CIRCLE=$(selector is_circle)
SEL_VAULT_CLASS_HASH=$(selector vault_class_hash)
SEL_FACTORY=$(selector factory)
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
num() {
    [[ $1 =~ $hex ]] || die "Expected hex felt from RPC, got: $1"
    python3 -c 'import sys; print(int(sys.argv[1], 16))' "$1"
}
equal_felt() {
    [[ $1 =~ $hex && $2 =~ $hex ]] || return 1
    python3 -c 'import sys; sys.exit(int(sys.argv[1], 16) != int(sys.argv[2], 16))' "$1" "$2"
}
nonzero_u256() {
    [[ $1 =~ $hex && $2 =~ $hex ]] || die "Expected hex u256 limbs from RPC"
    python3 -c 'import sys; sys.exit(0 if int(sys.argv[1],16)+int(sys.argv[2],16) > 0 else 1)' "$1" "$2"
}

factory_class_of() {
    local cls
    cls=$(call "$1" "$SEL_VAULT_CLASS_HASH" | jq -er '.[0] | select(type=="string" and test("^0x[0-9a-fA-F]{1,64}$"))')
    echo "$cls"
}

verify_vault() {
    local vault=$1 expected_factory=$2 expected_class=$3 is_c actual_class back_factory
    [[ $vault =~ $hex ]] || return 1
    is_c=$(num "$(call "$expected_factory" "$SEL_IS_CIRCLE" "$vault" | jq -er '.[0]')") || return 1
    [[ $is_c == 1 ]] || return 1
    actual_class=$(rpc starknet_getClassHashAt "$(jq -cn --arg v "$vault" '["latest",$v]')" |
        jq -er 'select(type=="string" and test("^0x[0-9a-fA-F]{1,64}$"))') || return 1
    equal_felt "$actual_class" "$expected_class" || return 1
    back_factory=$(call "$vault" "$SEL_FACTORY" | jq -er '.[0] | select(type=="string" and test("^0x[0-9a-fA-F]{1,64}$"))') || return 1
    equal_felt "$back_factory" "$expected_factory" || return 1
}

sent=0
failed=0
planned=0
# act <vault> <function> <argument>: dry run prints the call; --send submits it.
act() {
    local vault=$1 fn=$2 arg=$3
    [[ $vault =~ $hex ]] || die "Refusing invalid vault address: $vault"
    [[ $arg =~ $uint || $arg =~ $hex ]] || die "Refusing invalid calldata argument: $arg"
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
        # Command substitution clears errexit, so every step checks its own status: a failed
        # RPC call must stop the run instead of reading as "no circles" and exiting 0.
        result=$(rpc starknet_getEvents "$filter") || {
            echo "ERROR: event scan for factory $f failed (RPC error)" >&2
            return 1
        }
        jq -r --arg f "$f" 'def norm: ascii_downcase | sub("^0x0*"; "0x");
            if (.events | type) != "array" then error("events is not an array") else .events[] end
            | select((.from_address|type=="string") and (.from_address|norm)==($f|norm) and (.keys|length)==3)
            | .keys[2] | select(type=="string" and test("^0x[0-9a-fA-F]{1,64}$"))' <<<"$result" || {
            echo "ERROR: malformed event page for factory $f" >&2
            return 1
        }
        token=$(jq -r '.continuation_token // empty' <<<"$result") || return 1
        [[ -n $token ]] || break
        page=$((page + 1))
    done
    if [[ -n $token ]]; then
        echo "WARN: event scan for factory $f hit the 50-page limit; newer circles may not be scanned" >&2
    fi
}

now=$(rpc starknet_getBlockWithTxHashes '["latest"]' |
    jq -er '.timestamp | select(type == "number" and . >= 0 and . == floor) | tostring')
[[ $now =~ $uint ]] || die "Invalid latest block timestamp from RPC"

rotating_class=$(factory_class_of "$factory")
savings_class=''
if [[ -n $savings_factory ]]; then
    savings_class=$(factory_class_of "$savings_factory")
fi

process_rotating() {
    local vault=$1 phase size r prev info prev_info closes settled
    verify_vault "$vault" "$factory" "$rotating_class" || {
        echo "SKIP unverified rotating vault $vault" >&2
        return 1
    }
    phase=$(num "$(call "$vault" "$SEL_PHASE" | jq -er '.[0]')") || return 1
    [[ $phase == 1 || $phase == 2 ]] || return 0
    size=$(num "$(call "$vault" "$SEL_SIZE" | jq -er '.[0]')") || return 1
    [[ $size =~ $uint ]] && ((size >= 1 && size <= 30)) || return 0
    for ((r = 1; r <= size; r++)); do
        # RoundInfo: opens_at, deadline, closes_at, recipient, required_payers, payers,
        # total (low, high), settled, forfeited, payout_owed (low, high).
        info=$(call "$vault" "$SEL_ROUND_INFO" "$(printf '0x%x' "$r")") || return 1
        settled=$(num "$(jq -er '.[8]' <<<"$info")") || return 1
        if [[ $settled == 0 ]]; then
            closes=$(num "$(jq -er '.[2]' <<<"$info")") || return 1
            [[ $closes =~ $uint ]] || return 1
            ((now >= closes)) || return 0
            act "$vault" settle_round "$r" || return 0
            [[ $send == 1 ]] || return 0
            info=$(call "$vault" "$SEL_ROUND_INFO" "$(printf '0x%x' "$r")") || return 1
            # Settling round r can net recipient arrears into earlier rounds (C-01).
            for ((prev = 1; prev < r; prev++)); do
                prev_info=$(call "$vault" "$SEL_ROUND_INFO" "$(printf '0x%x' "$prev")") || break
                if nonzero_u256 "$(jq -er '.[10]' <<<"$prev_info")" "$(jq -er '.[11]' <<<"$prev_info")"; then
                    act "$vault" release_payout "$prev" || true
                fi
            done
        fi
        if nonzero_u256 "$(jq -er '.[10]' <<<"$info")" "$(jq -er '.[11]' <<<"$info")"; then
            # A reverting recipient must never block settling or releasing later rounds.
            act "$vault" release_payout "$r" || true
        fi
    done
}

process_savings() {
    local vault=$1 phase members n i m saved
    verify_vault "$vault" "$savings_factory" "$savings_class" || {
        echo "SKIP unverified savings vault $vault" >&2
        return 1
    }
    # A stored Active savings vault reads as Completed (2) from its unlock date on.
    phase=$(num "$(call "$vault" "$SEL_PHASE" | jq -er '.[0]')") || return 1
    [[ $phase == 2 ]] || return 0
    members=$(call "$vault" "$SEL_MEMBERS") || return 1
    n=$(num "$(jq -er '.[0]' <<<"$members")") || return 1
    [[ $n =~ $uint ]] && ((n <= 30)) || return 0
    for ((i = 1; i <= n; i++)); do
        m=$(jq -er ".[$i] | select(type==\"string\" and test(\"^0x[0-9a-fA-F]{1,64}\$\"))" <<<"$members") || return 1
        saved=$(call "$vault" "$SEL_SAVED_OF" "$m") || return 1
        if nonzero_u256 "$(jq -er '.[0]' <<<"$saved")" "$(jq -er '.[1]' <<<"$saved")"; then
            act "$vault" release_savings "$m" || true
        fi
    done
}

wanted() {
    [[ -z ${VAULTS:-} ]] && return 0
    python3 -c 'import sys; v=int(sys.argv[1],16); sys.exit(0 if any(int(x,16)==v for x in sys.argv[2].split(",") if x) else 1)' "$1" "$VAULTS"
}

# At most KEEPER_CAP circles per factory and run. When a factory has more, the window starts at
# an offset that moves every hour, so every circle is reached over a few runs instead of the
# newest ones never being processed.
KEEPER_CAP=200
# select_window <list>: print the wanted circles of this run's window, one per line.
select_window() {
    local -a all=()
    local vault total start i
    while IFS= read -r vault; do
        [[ -n $vault ]] || continue
        wanted "$vault" || continue
        all+=("$vault")
    done <<<"$1"
    total=${#all[@]}
    ((total > 0)) || return 0
    start=0
    if ((total > KEEPER_CAP)); then
        start=$(((now / 3600 * KEEPER_CAP) % total))
        echo "NOTE: $total circles; this run takes $KEEPER_CAP from position $start" >&2
    fi
    for ((i = 0; i < total && i < KEEPER_CAP; i++)); do
        echo "${all[$(((start + i) % total))]}"
    done
}

rot_vaults=$(circles_of "$factory") || die "Could not list rotating circles; nothing was processed"
rot_window=$(select_window "$rot_vaults") || die "Could not select rotating circles"
rot_count=0
while IFS= read -r vault; do
    [[ -n $vault ]] || continue
    rot_count=$((rot_count + 1))
    if ! process_rotating "$vault"; then
        echo "FAILED processing rotating vault $vault" >&2
        failed=$((failed + 1))
    fi
done <<<"$rot_window"

sav_count=0
if [[ -n $savings_factory ]]; then
    sav_vaults=$(circles_of "$savings_factory") || die "Could not list savings circles"
    sav_window=$(select_window "$sav_vaults") || die "Could not select savings circles"
    while IFS= read -r vault; do
        [[ -n $vault ]] || continue
        sav_count=$((sav_count + 1))
        if ! process_savings "$vault"; then
            echo "FAILED processing savings vault $vault" >&2
            failed=$((failed + 1))
        fi
    done <<<"$sav_window"
fi

count=$((rot_count + sav_count))
mode=$([[ $send == 1 ]] && echo send || echo "dry run")
echo "keeper ($network, $mode): $count circles, $planned calls planned, $sent sent, $failed failed"
((failed == 0)) || exit 1

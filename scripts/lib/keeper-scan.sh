#!/usr/bin/env bash
# Loaded by keeper.sh, which supplies the guarded RPC and transaction functions.

# Read up to 200 events after a block/index cursor. An index counts eligible events
# within its block, independently of the RPC provider's page boundaries.
circles_of() {
    local f=$1 start=$2 skip=$3 token='' next page=0 filter result events block vault
    local latest_block='' index=0 count=0
    while ((page < 50)); do
        filter=$(jq -cn --arg a "$f" --arg k "$SEL_CREATED" --arg b "$start" --arg t "$token" \
            '{filter:({address:$a,keys:[[$k]],from_block:{block_number:($b|tonumber)},to_block:"latest",chunk_size:500}
              + (if $t == "" then {} else {continuation_token:$t} end))}') || return 1
        result=$(rpc starknet_getEvents "$filter") || return 1
        events=$(jq -r --arg f "$f" 'def norm: ascii_downcase | sub("^0x0*"; "0x");
            .events[] | select((.from_address|type=="string") and (.from_address|norm)==($f|norm) and (.keys|length)==3)
            | select((.block_number|type)=="number" and (.keys[2]|type)=="string")
            | select(.keys[2]|test("^0x[0-9a-fA-F]{1,64}$"))
            | [.block_number, .keys[2]] | @tsv' <<<"$result") || return 1
        while IFS=$'\t' read -r block vault; do
            [[ $block =~ $uint && $vault =~ $hex ]] || continue
            if [[ $block != "$latest_block" ]]; then
                latest_block=$block
                index=0
            fi
            index=$((index + 1))
            if [[ $block == "$start" ]] && ((index <= skip)); then continue; fi
            wanted "$vault" || continue
            printf '%s\t%s\t%s\n' "$block" "$index" "$vault"
            count=$((count + 1))
            if ((count == 200)); then return 0; fi
        done <<<"$events"
        next=$(jq -r '.continuation_token // empty' <<<"$result") || return 1
        if [[ -z $next ]]; then
            printf 'end\n'
            return 0
        fi
        [[ $next != "$token" ]] || return 1
        token=$next
        page=$((page + 1))
    done
    echo "WARN: event scan for factory $f reached its 50-page limit" >&2
}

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
        [[ $(num "$(jq -er '.[9]' <<<"$info")") == 0 ]] || continue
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

process_factory() {
    local f=$1 process=$2 identity cursor start skip events block index vault cursor_tmp
    local first=${from_block:-0}
    first=$((10#$first))
    start=$first
    skip=0
    identity=$(num "$f") || return 1
    cursor="$state_dir/$network-$identity.cursor"
    if [[ -z ${VAULTS:-} && -f $cursor && ! -L $cursor ]]; then
        read -r start skip < "$cursor" || return 1
        [[ $start =~ $uint && $skip =~ $uint ]] || return 1
        start=$((10#$start))
        skip=$((10#$skip))
        if ((start < first)); then
            start=$first
            skip=0
        fi
    fi
    events=$(circles_of "$f" "$start" "$skip") || return 1
    if [[ $events == end && ( $start != "$first" || $skip != 0 ) ]]; then
        events=$(circles_of "$f" "$first" 0) || return 1
    fi
    while IFS=$'\t' read -r block index vault; do
        if [[ $block == end ]]; then
            start=$first
            skip=0
            break
        fi
        [[ -n $vault ]] || continue
        start=$block
        skip=$index
        count=$((count + 1))
        if ! "$process" "$vault"; then
            echo "FAILED processing $vault" >&2
            failed=$((failed + 1))
        fi
    done <<<"$events"
    if [[ $send == 1 && -z ${VAULTS:-} ]]; then
        cursor_tmp=$(mktemp "$state_dir/.cursor.XXXXXXXX") || return 1
        if ! printf '%s %s\n' "$start" "$skip" > "$cursor_tmp" || ! mv -f -- "$cursor_tmp" "$cursor"; then
            rm -f -- "$cursor_tmp"
            return 1
        fi
    fi
}


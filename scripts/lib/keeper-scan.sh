#!/usr/bin/env bash
# Loaded by keeper.sh, which supplies the guarded RPC and transaction functions.
# keeper.sh (and scripts/tests/keeper.test.sh) also set the shared variables (network, send, now, ...).
# shellcheck disable=SC2154

# Scan limits, per factory and run. Pages are bounded, and a block range counts as read only when the
# provider returned its last page for that exact range.
scan_page_limit=50    # starknet_getEvents calls per scan
scan_batch=200        # circles handed to the processor per scan
scan_empty_pages=10   # consecutive empty pages with a token before the block window is halved
scan_window_first=1000
scan_window_max=128000

scan_error() { echo "FAILED event scan for factory $1: $2" >&2; }

# circles_of <factory> <block> <skip> <head>
# Reads the factory's CircleCreated events from position (block, skip) up to the verified head block.
# An index counts this factory's CircleCreated events within one block, so a position does not depend
# on the provider's page boundaries; skip events of <block> were already handled. Every request names
# a fixed window [from, to] with to <= head, every event must lie in that window and in block order,
# and continuation tokens are used only within one window and never stored.
# Output lines (tab separated):
#   E block index vault       an event to process (VAULTS-filtered)
#   P block skip              every event before this position has been read
#   S end|batch|partial block skip
#                             end: read up to head; batch: $scan_batch circles; partial: page limit
#                             reached after some progress (a warning goes to stderr)
# Returns 1 with a message on stderr after an RPC error, a malformed response, a repeated token, an
# unreadable block, or when the page limit is reached without progress. Lines printed before a failure
# stay valid: they describe events that were completely read.
circles_of() {
    local f=$1 pos=$2 skip=$3 head=$4 start_pos start_skip window=$scan_window_first pages=0 count=0
    if ! [[ $f =~ $hex && $SEL_CREATED =~ $hex && $pos =~ $uint && $skip =~ $uint && $head =~ $uint ]]; then
        scan_error "$f" "invalid scan arguments"
        return 1
    fi
    pos=$((10#$pos))
    skip=$((10#$skip))
    head=$((10#$head))
    start_pos=$pos
    start_skip=$skip
    local to from from_skip next seen empty attempt complete filter result parsed rows block vault cur index last
    while ((pos <= head)); do
        to=$((pos + window - 1))
        ((to <= head)) || to=$head
        from=$pos
        from_skip=$skip
        seen=$'\n'
        empty=0
        attempt=0
        complete=0
        cur=''
        index=0
        last=$from
        # All four values were checked against $hex / $uint above, so printf builds valid JSON.
        filter=$(printf '{"filter":{"address":"%s","keys":[["%s"]],"from_block":{"block_number":%d},"to_block":{"block_number":%d},"chunk_size":500}}' \
            "$f" "$SEL_CREATED" "$from" "$to")
        while ((pages < scan_page_limit)); do
            pages=$((pages + 1))
            attempt=$((attempt + 1))
            if ! result=$(rpc starknet_getEvents "$filter"); then
                scan_error "$f" "RPC error reading blocks $from-$to"
                return 1
            fi
            # First line: "<token>\t<request for the next page>" or empty; then "<block>\t<vault>" rows.
            if ! parsed=$(jq -r --arg f "$f" --arg k "$SEL_CREATED" --argjson from "$from" --argjson to "$to" --argjson req "$filter" '
                def norm: ascii_downcase | sub("^0x0*"; "0x");
                def felt: type == "string" and test("^0x[0-9a-fA-F]{1,64}$");
                if type != "object" or (.events | type) != "array" then error("events is not an array")
                elif .continuation_token != null and ((.continuation_token | type) != "string"
                    or (.continuation_token | test("^[!-~]{1,1024}$") | not))
                then error("invalid continuation token")
                else
                    (.continuation_token as $tok
                     | if $tok == null then "" else "\($tok)\t\($req | .filter.continuation_token = $tok | tojson)" end),
                    (.events[]
                    | if type != "object" then error("invalid event")
                      elif (.from_address | felt | not) or (.from_address | norm) != ($f | norm) then error("event from another contract")
                      elif (.keys | type) != "array" or (.keys | length) != 3 or (.keys | map(felt) | all | not)
                          or (.keys[0] | norm) != ($k | norm) then error("unexpected event keys")
                      elif (.block_number | type) != "number" or .block_number != (.block_number | floor)
                          or .block_number < $from or .block_number > $to then error("event outside the requested blocks")
                      else "\(.block_number)\t\(.keys[2])" end)
                end' <<<"$result" 2>&1); then
                scan_error "$f" "malformed getEvents response for blocks $from-$to (${parsed:0:200})"
                return 1
            fi
            next=${parsed%%$'\n'*}
            rows=''
            if [[ $parsed == *$'\n'* ]]; then rows=${parsed#*$'\n'}; fi
            if [[ -z $rows ]]; then empty=$((empty + 1)); else empty=0; fi
            while IFS=$'\t' read -r block vault; do
                [[ -n $block ]] || continue
                if ! [[ $block =~ $uint && $vault =~ $hex ]] || ((block < last)); then
                    scan_error "$f" "events out of order in blocks $from-$to"
                    return 1
                fi
                last=$block
                if [[ $block != "$cur" ]]; then
                    cur=$block
                    index=0
                fi
                index=$((index + 1))
                if ((block == from && index <= from_skip)); then continue; fi
                pos=$block
                skip=$index
                if wanted "$vault"; then
                    printf 'E\t%s\t%s\t%s\n' "$block" "$index" "$vault"
                    count=$((count + 1))
                    if ((count >= scan_batch)); then
                        printf 'S\tbatch\t%s\t%s\n' "$pos" "$skip"
                        return 0
                    fi
                else
                    printf 'P\t%s\t%s\n' "$block" "$index"
                fi
            done <<<"$rows"
            if [[ -z $next ]]; then
                complete=1
                break
            fi
            filter=${next#*$'\t'}
            next=${next%%$'\t'*}
            if [[ $seen == *$'\n'"$next"$'\n'* ]]; then
                scan_error "$f" "the provider repeated a continuation token for blocks $from-$to"
                return 1
            fi
            seen+="$next"$'\n'
            ((empty < scan_empty_pages)) || break
        done
        if ((complete)); then
            # The whole window [from, to] was read: the next position starts after it.
            pos=$((to + 1))
            skip=0
            printf 'P\t%s\t0\n' "$pos"
            if ((attempt == 1 && window < scan_window_max)); then window=$((window * 2)); fi
            continue
        fi
        ((pages < scan_page_limit)) || break
        # Only empty pages and no end: retry from the last read event with a smaller window.
        if ((window == 1)); then
            scan_error "$f" "block $pos could not be read completely (empty pages without an end)"
            return 1
        fi
        window=$((window / 2))
    done
    if ((pos > head)); then
        printf 'S\tend\t%s\t%s\n' "$pos" "$skip"
        return 0
    fi
    if ((pos == start_pos && skip == start_skip)); then
        scan_error "$f" "no progress within $scan_page_limit pages from block $start_pos (+$start_skip)"
        return 1
    fi
    echo "WARN: event scan for factory $f reached its $scan_page_limit-page limit; it resumes at block $pos (+$skip)" >&2
    printf 'S\tpartial\t%s\t%s\n' "$pos" "$skip"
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

# process_factory <factory> <processor>: scans one factory from its cursor and processes each circle.
# The cursor ("block skip") moves only to positions whose events were completely read and handed to
# the processor; it is written atomically with --send and without VAULTS. Returns 1 when the scan
# failed, after processing and saving everything read before the failure.
process_factory() {
    local f=$1 process=$2 identity cursor first start skip head out rc=0 status=failed kind block index vault cursor_tmp
    head=${scan_head:-}
    if ! [[ $head =~ $uint ]]; then
        scan_error "$f" "no verified head block"
        return 1
    fi
    head=$((10#$head))
    first=${from_block:-0}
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
    out=$(circles_of "$f" "$start" "$skip" "$head") || rc=$?
    if ((rc == 0)) && [[ $'\n'$out != *$'\nE\t'* && $'\n'$out == *$'\nS\tend\t'* ]] && ((start != first || skip != 0)); then
        # Nothing after the cursor up to head: wrap to FROM_BLOCK and start the next lap in this run.
        start=$first
        skip=0
        out=$(circles_of "$f" "$first" 0 "$head") || rc=$?
    fi
    while IFS=$'\t' read -r kind block index vault; do
        case $kind in
            E)
                start=$block
                skip=$index
                count=$((count + 1))
                if ! "$process" "$vault"; then
                    echo "FAILED processing $vault" >&2
                    failed=$((failed + 1))
                fi
                ;;
            P)
                start=$block
                skip=$index
                ;;
            S)
                status=$block
                if [[ $status == end ]]; then
                    start=$first
                    skip=0
                fi
                ;;
        esac
    done <<<"$out"
    if ((rc == 0)); then
        echo "SCAN $f: $status, next start block $start (+$skip)"
    else
        echo "SCAN $f: failed, next start block $start (+$skip)" >&2
    fi
    if [[ $send == 1 && -z ${VAULTS:-} ]]; then
        cursor_tmp=$(mktemp "$state_dir/.cursor.XXXXXXXX") || return 1
        if ! printf '%s %s\n' "$start" "$skip" > "$cursor_tmp" || ! mv -f -- "$cursor_tmp" "$cursor"; then
            rm -f -- "$cursor_tmp"
            return 1
        fi
    fi
    ((rc == 0))
}

# process_factories: the rotating factory, then the savings factory. A failure in one is counted and
# does not stop the other.
process_factories() {
    if ! process_factory "$factory" process_rotating; then
        echo "FAILED scanning rotating factory $factory" >&2
        failed=$((failed + 1))
    fi
    if [[ -n ${savings_factory:-} ]] && ! process_factory "$savings_factory" process_savings; then
        echo "FAILED scanning savings factory $savings_factory" >&2
        failed=$((failed + 1))
    fi
}

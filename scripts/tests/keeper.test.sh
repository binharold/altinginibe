#!/usr/bin/env bash
# Offline tests for the round keeper's factory scan and per-vault actions (no devnet, no sncast).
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
scan_head=1000
count=0
failed=0
VAULTS=
SEL_CREATED=0x1
passed=0
mock=data
page_sizes=500
rpc_fail_at=
rpc_fail_address=

fail() {
    echo "FAIL: $*" >&2
    exit 1
}
ok() {
    passed=$((passed + 1))
    echo "ok $passed - $*"
}
lines() { wc -l | tr -d ' '; } # BSD wc pads its output
num() { printf '%d\n' "$(($1))"; }
wanted_vault=
test_wanted() { [[ -z $wanted_vault || $wanted_vault == "$1" ]]; }
wanted() { test_wanted "$@"; }
visit() { printf '%s\n' "$1" >>"$state_dir/visits"; }
visits() { cat "$state_dir/visits" 2>/dev/null || true; }
cursor_of() { cat "$state_dir/devnet-$1.cursor" 2>/dev/null || echo none; }
calls() { cat "$state_dir/calls" 2>/dev/null || echo 0; }
reset() {
    rm -f -- "$state_dir"/visits "$state_dir"/*.cursor "$state_dir"/calls "$state_dir"/chain-* \
        "$state_dir"/actions "$state_dir"/settled "$state_dir"/paid
    count=0
    failed=0
    send=1
    scan_head=1000
    VAULTS=
    wanted_vault=
    mock=data
    page_sizes=500
    rpc_fail_at=
    rpc_fail_address=
}
# chain <factory> <block:count>... : CircleCreated events; vault ids are 0x<factory><block><n>.
chain() {
    local f=$1 spec b n i
    shift
    : >"$state_dir/chain-$f"
    for spec in "$@"; do
        b=${spec%%:*}
        n=${spec##*:}
        for ((i = 1; i <= n; i++)); do
            printf '%s\t{"block_number":%s,"from_address":"%s","keys":["0x1","0xa","0x%s%04d%04d"],"data":[]}\n' \
                "$b" "$b" "$f" "${f#0x}" "$b" "$i" >>"$state_dir/chain-$f"
        done
    done
}

chain_vaults() { sed -E 's/.*"keys":\["0x1","0xa","([^"]+)"\].*/\1/' "$state_dir/chain-$1"; }

# Mock starknet_getEvents. Modes:
#   data          events from chain-<factory> within [from_block, to_block]; the token is an offset;
#                 the page size cycles through $page_sizes per call (providers change page sizes).
#   empty-tokens  every page is empty with a fresh continuation token (the stalled provider).
#   cycle         empty pages with tokens A -> B -> A.
#   stuck-token   empty pages that always return the same token.
#   bad-shape     events is not an array.
#   out-of-range  returns an event outside the requested block range.
#   ignore-range  the original fixture: block 8 only, regardless of to_block.
rpc() {
    local address from to token n size offset sizes
    [[ $1 == starknet_getEvents ]] || return 1
    n=0
    [[ -f $state_dir/calls ]] && read -r n <"$state_dir/calls"
    n=$((n + 1))
    echo "$n" >"$state_dir/calls"
    # The keeper builds these requests with jq (compact JSON); parse them without forking.
    [[ $2 =~ \"address\":\"([^\"]*)\" ]] && address=${BASH_REMATCH[1]}
    [[ $2 =~ \"from_block\":\{\"block_number\":([0-9]+)\} ]] && from=${BASH_REMATCH[1]}
    to=latest
    [[ $2 =~ \"to_block\":\{\"block_number\":([0-9]+)\} ]] && to=${BASH_REMATCH[1]}
    token=''
    [[ $2 =~ \"continuation_token\":\"([^\"]*)\" ]] && token=${BASH_REMATCH[1]}
    if [[ -n $rpc_fail_at ]] && ((n >= rpc_fail_at)); then return 1; fi
    if [[ -n $rpc_fail_address && $address == "$rpc_fail_address" ]]; then return 1; fi
    case $mock in
        empty-tokens) printf '{"events":[],"continuation_token":"page-%s"}\n' "$n" ;;
        cycle)
            case $token in
                '' | B) echo '{"events":[],"continuation_token":"A"}' ;;
                A) echo '{"events":[],"continuation_token":"B"}' ;;
            esac
            ;;
        stuck-token) echo '{"events":[],"continuation_token":"same"}' ;;
        bad-shape) echo '{"events":{}}' ;;
        out-of-range) printf '{"events":[{"block_number":5,"from_address":"%s","keys":["0x1","0xa","0xb"]}]}\n' "$address" ;;
        ignore-range)
            if ((from > 8)); then
                echo '{"events":[]}'
            elif [[ $address == 0x2 ]]; then
                jq -cn --arg a "$address" '{events: [{block_number: 8, from_address: $a, keys: ["0x1","0xa","0xb"]}]}'
            else
                jq -cn --arg address "$address" --arg token "$token" '
                    (if $token == "" then 0 else 150 end) as $first
                    | (if $token == "" then 150 else 210 end) as $last
                    | {events: [range($first; $last) | {
                          block_number: 8, from_address: $address, keys: ["0x1","0xa", ("0x" + (100000 + . | tostring))]
                        }],
                        continuation_token: (if $token == "" then "next" else null end)}'
            fi
            ;;
        data)
            read -r -a sizes <<<"$page_sizes"
            size=${sizes[$(((n - 1) % ${#sizes[@]}))]}
            offset=${token#o:}
            offset=${offset:-0}
            [[ $to == latest ]] && to=999999999
            # No mapfile: the suite (like the keeper) also runs on macOS's bash 3.2.
            local row block event out='' i=0 shown=0
            while IFS= read -r row; do
                block=${row%%$'\t'*}
                event=${row#*$'\t'}
                ((block >= from && block <= to)) || continue
                i=$((i + 1))
                ((i > offset)) || continue
                if ((shown == size)); then
                    printf '{"events":[%s],"continuation_token":"o:%s"}\n' "$out" "$((offset + size))"
                    return 0
                fi
                [[ -z $out ]] || out+=,
                out+=$event
                shown=$((shown + 1))
            done <"$state_dir/chain-$address"
            printf '{"events":[%s]}\n' "$out"
            ;;
    esac
}

# --- 1. The stalled provider: empty pages, each with a new token. --------------------------------
reset
mock='empty-tokens'
echo '8 0' >"$state_dir/devnet-1.cursor"
if process_factory 0x1 visit >/dev/null 2>"$state_dir/err"; then fail "an empty 50-page scan must not report success"; fi
grep -q 'no progress' "$state_dir/err" || fail "stalled scan must say why: $(cat "$state_dir/err")"
[[ $(visits) == '' && $(cursor_of 1) == '8 0' && $(calls) -le 50 ]] || fail "stalled scan: $(cursor_of 1) $(calls)"
ok "50 empty pages with fresh tokens fail visibly, keep the cursor at 8 0 and stop at $(calls) calls"
rm -f "$state_dir/calls"
# The remaining limit tests use a 20-page limit to keep this suite fast; the logic does not depend on it.
scan_page_limit=20
if process_factory 0x1 visit >/dev/null 2>&1; then fail "the second stalled run must fail too"; fi
[[ $(cursor_of 1) == '8 0' && $(calls) == 20 ]] || fail "second stalled run"
ok "a second stalled run fails again instead of passing as an empty scan"

reset
mock='empty-tokens'
scan_empty_pages=1
if process_factory 0x1 visit >/dev/null 2>"$state_dir/err"; then fail "an unreadable block must fail"; fi
grep -q 'block 8 could not be read completely' "$state_dir/err" || fail "single block: $(cat "$state_dir/err")"
[[ $(cursor_of 1) == '8 0' && $(calls) -lt 50 ]] || fail "single block cursor"
scan_empty_pages=10
ok "a single block that never reaches its last page fails, without skipping it ($(calls) calls)"

# --- 2. Token loops and stuck tokens. -------------------------------------------------------------
reset
mock=cycle
if process_factory 0x1 visit >/dev/null 2>"$state_dir/err"; then fail "A->B->A must fail"; fi
grep -q 'repeated' "$state_dir/err" || fail "cycle message: $(cat "$state_dir/err")"
[[ $(calls) == 3 && $(cursor_of 1) == '8 0' ]] || fail "cycle calls $(calls)"
ok "an A->B->A token loop fails after 3 calls"
reset
mock=stuck-token
if process_factory 0x1 visit >/dev/null 2>&1; then fail "a stuck token must fail"; fi
[[ $(calls) == 2 ]] || fail "stuck calls $(calls)"
ok "an unchanged token fails after 2 calls"

# --- 3. Malformed responses and RPC errors. --------------------------------------------------------
for m in bad-shape out-of-range; do
    reset
    mock=$m
    if process_factory 0x1 visit >/dev/null 2>&1; then fail "$m must fail"; fi
    [[ $(visits) == '' && $(cursor_of 1) == '8 0' ]] || fail "$m cursor $(cursor_of 1)"
    ok "a $m response fails and keeps the cursor"
done
reset
rpc_fail_at=1
if process_factory 0x1 visit >/dev/null 2>&1; then fail "RPC error must fail"; fi
[[ $(cursor_of 1) == '8 0' ]] || fail "rpc error cursor"
ok "an RPC error fails and keeps the cursor"

# --- 4. A real end, and real events. ---------------------------------------------------------------
reset
chain 0x1
echo '20 3' >"$state_dir/devnet-1.cursor"
process_factory 0x1 visit >"$state_dir/out" || fail "an empty finished scan is a success"
[[ $(visits) == '' && $(cursor_of 1) == '8 0' ]] || fail "empty end cursor $(cursor_of 1)"
grep -q ': end' "$state_dir/out" || fail "end status: $(cat "$state_dir/out")"
ok "an empty, finished scan succeeds and wraps the cursor to FROM_BLOCK"
reset
chain 0x1 12:1 700:2
process_factory 0x1 visit >/dev/null || fail "events"
[[ $(visits | tr '\n' ' ') == '0x100120001 0x107000001 0x107000002 ' && $count == 3 ]] || fail "events: $(visits)"
[[ $(cursor_of 1) == '8 0' ]] || fail "events cursor $(cursor_of 1)"
ok "real events in two blocks are processed once, in order"

# --- 5. The 200-circle batch: 200 and 201 events. ---------------------------------------------------
reset
chain 0x1 9:200
process_factory 0x1 visit >"$state_dir/out" || fail "200"
grep -q ': batch' "$state_dir/out" || fail "batch status"
[[ $count == 200 && $(cursor_of 1) == '9 200' ]] || fail "200 cursor $(cursor_of 1)"
process_factory 0x1 visit >/dev/null || fail "200 next"
# Nothing is left after the cursor, so the same run wraps to FROM_BLOCK and starts the next lap.
[[ $count == 400 && $(cursor_of 1) == '9 200' ]] || fail "200 wrap $count $(cursor_of 1)"
ok "exactly 200 circles: one batch, then the next run wraps"
reset
chain 0x1 9:200 10:1
process_factory 0x1 visit >/dev/null || fail "201"
[[ $count == 200 && $(tail -n 1 "$state_dir/visits") == 0x100090200 && $(cursor_of 1) == '9 200' ]] || fail "201 first"
process_factory 0x1 visit >/dev/null || fail "201 second"
[[ $count == 201 && $(tail -n 1 "$state_dir/visits") == 0x100100001 && $(cursor_of 1) == '8 0' ]] || fail "201 second $(cursor_of 1)"
ok "201 circles: the 201st is processed by the next run, then the cursor wraps"

# --- 6. One block split over pages whose sizes change between runs. ---------------------------------
reset
chain 0x1 9:250 10:10
page_sizes='37 3 64 41'
process_factory 0x1 visit >/dev/null || fail "split 1"
[[ $(cursor_of 1) == '9 200' ]] || fail "split cursor 1 $(cursor_of 1)"
page_sizes='50 7 23'
process_factory 0x1 visit >/dev/null || fail "split 2"
[[ $(visits | lines) == 260 && $(visits | sort -u | lines) == 260 ]] || fail "split: $(visits | lines) $(visits | sort -u | lines)"
diff <(visits) <(chain_vaults 0x1) >/dev/null || fail "split order"
[[ $(cursor_of 1) == '8 0' ]] || fail "split cursor"
ok "a 250-event block over changing page sizes loses and repeats nothing"

# --- 7. Page limit with progress, interruption and resume. --------------------------------------------
reset
# shellcheck disable=SC2046
chain 0x1 $(for ((b = 10; b < 1000; b += 10)); do printf '%s:1 ' "$b"; done)
page_sizes=1
process_factory 0x1 visit >"$state_dir/out" 2>"$state_dir/err" || fail "a partial scan with progress is not an error"
grep -q 'page limit' "$state_dir/err" || fail "partial warning: $(cat "$state_dir/err")"
grep -q ': partial' "$state_dir/out" || fail "partial status"
first_run=$(visits | lines)
read -r cb cs <"$state_dir/devnet-1.cursor"
[[ $(calls) == 20 && $first_run -gt 0 && $cb -gt 8 && $(tail -n 1 "$state_dir/visits") == "0x1$(printf '%04d' "$cb")0001" && $cs == 1 ]] ||
    fail "partial: $(calls) $first_run $cb $cs"
ok "the page limit after progress saves the last processed event ($first_run circles, cursor $cb $cs)"
rm -f "$state_dir/calls"
rpc_fail_at=4
if process_factory 0x1 visit >/dev/null 2>&1; then fail "an interrupted run must fail"; fi
read -r cb2 cs2 <"$state_dir/devnet-1.cursor"
[[ $cb2 -gt $cb && $cs2 == 1 && $(tail -n 1 "$state_dir/visits") == "0x1$(printf '%04d' "$cb2")0001" ]] ||
    fail "interrupted run keeps processed progress: $cb2 $cs2"
ok "an RPC failure mid-scan saves only processed progress ($cb2 $cs2) and fails"
rpc_fail_at=
page_sizes='500 40'
for _ in 1 2 3; do process_factory 0x1 visit >/dev/null 2>&1 || fail "resume"; done
[[ $(visits | sort -u | lines) == 99 ]] || fail "resume lost events: $(visits | sort -u | lines)"
diff <(visits | head -n 99) <(chain_vaults 0x1) >/dev/null || fail "resume repeated or reordered events"
ok "resuming after the limit and the interruption reaches all 99 circles once, in order"

# --- 8. Long empty ranges are proven window by window. ---------------------------------------------------
reset
chain 0x1 400000:1
scan_head=500000
process_factory 0x1 visit >/dev/null 2>&1 || fail "long range"
[[ $(visits) == 0x14000000001 && $(calls) -le 20 ]] || fail "long range event $(visits) $(calls)"
ok "an event 400000 blocks after FROM_BLOCK is reached in $(calls) calls"
reset
chain 0x1 700:1
echo '700 0' >"$state_dir/devnet-1.cursor"
scan_head=650
process_factory 0x1 visit >/dev/null || fail "cursor past head"
[[ $(visits) == '' && $(cursor_of 1) == '8 0' ]] || fail "cursor past head $(cursor_of 1)"
ok "a cursor past the verified head (a restarted devnet) rescans from FROM_BLOCK"

# --- 9. Dry run, VAULTS, and two factories. --------------------------------------------------------------
reset
chain 0x1 9:5
send=0
process_factory 0x1 visit >/dev/null || fail "dry"
mock=cycle
if process_factory 0x1 visit >/dev/null 2>&1; then fail "dry stall"; fi
[[ $(cursor_of 1) == none ]] || fail "dry run wrote a cursor"
if compgen -G "$state_dir/.cursor.*" >/dev/null; then fail "dry run left a temporary cursor"; fi
ok "a dry run writes no cursor, even when the scan fails"
reset
chain 0x1 9:5
echo '9 2' >"$state_dir/devnet-1.cursor"
VAULTS=0x100090001
wanted_vault=$VAULTS
process_factory 0x1 visit >/dev/null || fail "vaults"
[[ $(visits) == 0x100090001 && $(cursor_of 1) == '9 2' ]] || fail "vaults cursor $(cursor_of 1)"
ok "VAULTS reads from FROM_BLOCK and leaves the cursor alone"
reset
chain 0x1 9:2
chain 0x2 9:3
factory=0x1
savings_factory=0x2
# shellcheck disable=SC2329 # called by process_factories
process_rotating() { visit "$1"; }
# shellcheck disable=SC2329
process_savings() { visit "$1"; }
rpc_fail_address=0x1
process_factories >/dev/null 2>&1
[[ $failed == 1 && $(visits | lines) == 3 && $(cursor_of 1) == '8 0' && $(cursor_of 2) == '8 0' ]] ||
    fail "two factories: $failed $(visits | lines)"
ok "a failing factory does not block the other, and the failure is counted"
reset
chain 0x1 9:2
chain 0x2 9:3
process_factories >/dev/null 2>&1
[[ $failed == 0 && $count == 5 ]] || fail "two healthy factories"
ok "two healthy factories are both scanned"
source "$root/scripts/lib/keeper-scan.sh"
wanted() { test_wanted "$@"; }

# --- 10. The original fixture (a provider that ignores to_block). -----------------------------------------
reset
mock=ignore-range
process_factory 0x1 visit >/dev/null
[[ $count == 200 && $(tail -n 1 "$state_dir/visits") == 0x100199 ]]
process_factory 0x2 visit >/dev/null
[[ $count == 201 && $(tail -n 1 "$state_dir/visits") == 0xb ]]
send=0
process_factory 0x1 visit >/dev/null
[[ $count == 211 && $(tail -n 1 "$state_dir/visits") == 0x100209 ]]
[[ $(cat "$state_dir/devnet-1.cursor") == "8 200" ]]
send=1
process_factory 0x1 visit >/dev/null
[[ $count == 221 && $(cat "$state_dir/devnet-1.cursor") == "8 0" ]]
VAULTS=0x100209
wanted_vault=$VAULTS
process_factory 0x1 visit >/dev/null
[[ $count == 222 && $(tail -n 1 "$state_dir/visits") == "$VAULTS" ]]
[[ $(cat "$state_dir/devnet-1.cursor") == "8 0" ]]
ok "original cursor fixture: 200 batch, dry-run preview, wrap and VAULTS"

# --- 11. Per-vault actions (unchanged rules). ---------------------------------------------------------------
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
nonzero_u256() { (($1 != 0 || $2 != 0)); }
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
    printf '%s %s\n' "$2" "$3" >>"$state_dir/actions"
    [[ $3 != 2 && $3 != 0xa ]]
}
rm -f "$state_dir/actions"
if process_rotating 0xff; then exit 1; fi
[[ ! -e $state_dir/actions ]]
process_rotating 0xaa
process_savings 0xbb
diff -u <(printf '%s\n' 'release_payout 2' 'release_payout 3' 'release_savings 0xa' 'release_savings 0xb') "$state_dir/actions"
ok "unverified vaults are skipped; a failing payout does not stop other recipients"

# --- 12. Actions at the 200/201 boundary: which vault, round and call. -------------------------------------
# Each vault has one round (recipient 0xa) that closed at t=5 unsettled. At t=10 the keeper settles
# it, then releases the payout owed to that round's fixed recipient. A later pass owes nothing. The
# vaults around the boundary go through the real process_rotating; the others are only counted.
call() {
    local s=0 owed=0
    grep -qx "$1" "$state_dir/settled" 2>/dev/null && s=1
    [[ $s == 1 ]] && ! grep -qx "$1" "$state_dir/paid" 2>/dev/null && owed=1
    case "$2" in
        phase | size) echo '["0x1"]' ;;
        round_info) printf '["0x0","0x0","0x5","0xa","0x0","0x0","0x0","0x0","0x%s","0x0","0x%s","0x0"]\n' "$s" "$owed" ;;
        *) return 1 ;;
    esac
}
act() {
    printf '%s %s %s\n' "$1" "$2" "$3" >>"$state_dir/actions"
    case $2 in
        settle_round) echo "$1" >>"$state_dir/settled" ;;
        release_payout) echo "$1" >>"$state_dir/paid" ;;
    esac
}
boundary() {
    case $1 in
        0x100090001 | 0x100090199 | 0x100090200 | 0x100100001) process_rotating "$1" ;;
        *) visit "$1" ;;
    esac
}
reset
chain 0x1 9:200 10:1
process_factory 0x1 boundary >/dev/null || fail "boundary 1"
diff "$state_dir/actions" <(printf '%s\n' '0x100090001 settle_round 1' '0x100090001 release_payout 1' \
    '0x100090199 settle_round 1' '0x100090199 release_payout 1' '0x100090200 settle_round 1' '0x100090200 release_payout 1') >/dev/null ||
    fail "first run actions: $(cat "$state_dir/actions")"
[[ $count == 200 && $(cursor_of 1) == '9 200' ]] || fail "boundary cursor $(cursor_of 1)"
: >"$state_dir/actions"
process_factory 0x1 boundary >/dev/null || fail "boundary 2"
diff "$state_dir/actions" <(printf '%s\n' '0x100100001 settle_round 1' '0x100100001 release_payout 1') >/dev/null ||
    fail "201st vault actions: $(cat "$state_dir/actions")"
[[ $count == 201 && $(cursor_of 1) == '8 0' ]] || fail "boundary wrap"
: >"$state_dir/actions"
process_factory 0x1 boundary >/dev/null || fail "boundary 3"
[[ ! -s $state_dir/actions ]] || fail "a later pass must not pay again: $(head -n 2 "$state_dir/actions")"
[[ $(sort -u "$state_dir/paid" | lines) == 4 && $(lines <"$state_dir/paid") == 4 ]] || fail "each round paid once"
ok "boundary: vault 200 settles and pays round 1 in run 1, vault 201 in run 2, run 3 pays nothing"
now=4
reset
chain 0x1 9:1
process_factory 0x1 boundary >/dev/null || fail "grace"
[[ ! -e $state_dir/actions ]] || fail "a partial round must not close before deadline + grace"
ok "a partial round is not settled before its closes_at"

# --- 13. Unattended mode (--loop). ----------------------------------------------------------------------------
# shellcheck source=scripts/lib/keeper-loop.sh
source "$root/scripts/lib/keeper-loop.sh"
for bad in '' 0 5 59 86401 -60 060 1e3 60s abc 999999999999; do
    if valid_loop_interval "$bad"; then fail "interval '$bad' accepted"; fi
done
for good in 60 300 3600 86400; do valid_loop_interval "$good" || fail "interval $good refused"; done
ok "--loop accepts 60 to 86400 seconds only"

# wait_for <seconds> <command...>: polls until the command succeeds.
wait_for() {
    local deadline=$((SECONDS + $1))
    shift
    until "$@"; do
        ((SECONDS < deadline)) || return 1
        sleep 0.1
    done
}
lines_at_least() { [[ -f $1 && $(wc -l <"$1") -ge $2 ]]; }
gone() { ! kill -0 "$1" 2>/dev/null; }
# A stand-in for one pass: logs its number, fails on the 2nd one, and hangs with a child on the 4th.
cat >"$state_dir/pass.sh" <<'PASS'
echo x >>"$1/passes"
n=$(wc -l <"$1/passes")
if ((n == 2)); then echo "RPC error" >&2; exit 7; fi
if ((n == 4)); then
    sleep 300 &
    echo $! >"$1/grandchild"
    wait
fi
PASS
loop_poll_seconds=0.1
for signal in TERM INT HUP; do
    rm -f "$state_dir"/passes "$state_dir"/grandchild
    # Job control, so that the background loop does not start with SIGINT ignored.
    set -m
    (keeper_loop 0.1 "$BASH" "$state_dir/pass.sh" "$state_dir") >"$state_dir/loop.out" 2>"$state_dir/loop.err" &
    loop=$!
    set +m
    wait_for 30 lines_at_least "$state_dir/grandchild" 1 || fail "loop stopped early: $(cat "$state_dir/loop.err")"
    grep -q 'pass 2 FAILED with exit code 7 (1 in a row)' "$state_dir/loop.err" || fail "failure not reported"
    grep -q 'RPC error' "$state_dir/loop.err" || fail "the pass's own error is hidden"
    grep -q 'pass 3 ok' "$state_dir/loop.out" || fail "loop did not go on after a failure"
    kill "-$signal" "$loop"
    wait_for 8 gone "$loop" || fail "SIG$signal did not stop the loop"
    rc=0
    wait "$loop" || rc=$?
    [[ $rc == 0 ]] || fail "SIG$signal exit code $rc"
    wait_for 5 gone "$(cat "$state_dir/grandchild")" || fail "SIG$signal left a process of the pass running"
    grep -q "stopped by SIG$signal after 4 passes" "$state_dir/loop.out" || fail "stop not logged"
done
ok "a failed pass is reported and the loop goes on; TERM, INT and HUP stop it and its running pass cleanly"

rm -f "$state_dir/passes"
printf 'x\nx\nx\n' >"$state_dir/passes" # the next pass is the 4th: it hangs
(loop_pass_limit=1 && keeper_loop 0.1 "$BASH" "$state_dir/pass.sh" "$state_dir") >"$state_dir/loop.out" 2>"$state_dir/loop.err" &
loop=$!
wait_for 20 lines_at_least "$state_dir/passes" 5 || fail "a hung pass blocked the loop"
kill -TERM "$loop"
wait "$loop" || fail "loop exit after a hung pass"
grep -q 'pass 1 FAILED: stopped after 1s' "$state_dir/loop.err" || fail "hang not reported"
ok "a pass that hangs is stopped at the time limit and the next one runs"

# The real script: wrong settings stop at once; an unreachable node only fails the pass.
keeper=$root/scripts/keeper.sh
closed_port=1 # nothing listens on 127.0.0.1:1
run_keeper() { exec env -u VAULTS -u SAVINGS_FACTORY -u FROM_BLOCK HOME="$state_dir/home" DEVNET_PORT="$closed_port" "$@"; }
mkdir -p "$state_dir/home"
for args in '--loop' '--loop 59' '--loop abc' '--loop 300 --mainnet' '--loop --send'; do
    # shellcheck disable=SC2086
    if (run_keeper FACTORY=0x1 "$BASH" "$keeper" $args >"$state_dir/out" 2>&1); then fail "accepted: $args"; fi
    grep -q 'Usage' "$state_dir/out" || fail "no usage for: $args"
done
if (run_keeper FACTORY=oops "$BASH" "$keeper" --loop 60 >"$state_dir/out" 2>&1); then fail "bad FACTORY looped"; fi
grep -q 'Set FACTORY' "$state_dir/out" || fail "FACTORY error: $(cat "$state_dir/out")"
if (run_keeper FACTORY=0x1 "$BASH" "$keeper" --loop 60 --send >"$state_dir/out" 2>&1); then fail "looped without an account"; fi
grep -q 'Expected an owned regular file' "$state_dir/out" || fail "account error: $(cat "$state_dir/out")"
set -m
run_keeper FACTORY=0x1 "$BASH" "$keeper" --loop 60 >"$state_dir/loop.out" 2>"$state_dir/loop.err" &
loop=$!
set +m
wait_for 20 grep -q 'pass 1 FAILED with exit code' "$state_dir/loop.err" || fail "unreachable node: $(cat "$state_dir/loop.err")"
kill -0 "$loop" || fail "an unreachable node ended the loop"
kill -TERM "$loop"
wait "$loop" || fail "keeper.sh --loop exit code after SIGTERM"
grep -q 'stopped by SIGTERM after 1 passes' "$state_dir/loop.out" || fail "keeper.sh stop: $(cat "$state_dir/loop.out")"
ok "keeper.sh --loop refuses wrong settings, survives an unreachable node and stops on SIGTERM"

echo "keeper tests: $passed passed"

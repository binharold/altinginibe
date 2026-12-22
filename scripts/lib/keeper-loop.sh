#!/usr/bin/env bash
# Loaded by keeper.sh for its unattended mode (--loop). Each pass is a separate process, so nothing
# that goes wrong inside one pass (RPC down, a reverted call, a crash, a hang) ends the loop.

loop_min_seconds=60      # below this the passes would only hammer the RPC node
loop_max_seconds=86400   # a round should not wait longer than a day for its keeper
loop_pass_limit=3600     # a pass that runs longer than this is stopped and counted as failed
loop_poll_seconds=1      # how often a running pass is checked
loop_kill_after=10       # seconds a stopped pass gets before it is killed

valid_loop_interval() {
    [[ $1 =~ ^[1-9][0-9]{0,5}$ ]] && (($1 >= loop_min_seconds && $1 <= loop_max_seconds))
}

loop_log() { printf '%s keeper loop: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

# Ends the running pass and everything it started (its own process group). Stopping in the middle
# is safe: a transaction already sent stays valid on-chain, the cursor is written atomically, and
# the next pass reads the chain again before it plans any call.
stop_pass() {
    local pid=$1 deadline=$((SECONDS + loop_kill_after))
    kill -TERM -- "-$pid" 2>/dev/null || true
    while kill -0 "$pid" 2>/dev/null && ((SECONDS < deadline)); do sleep 0.2 || true; done
    kill -KILL -- "-$pid" 2>/dev/null || true
}

# keeper_loop <seconds> <command...>: runs the command, waits <seconds>, and starts again until
# SIGINT, SIGTERM or SIGHUP. Returns 0 after a signal; it never ends for any other reason.
keeper_loop() {
    local interval=$1 pass=0 failures=0 pid started rc hung stop=''
    shift
    trap 'stop=INT' INT
    trap 'stop=TERM' TERM
    trap 'stop=HUP' HUP
    loop_log "started, one pass every ${interval}s (stop with Ctrl-C or SIGTERM)"
    while [[ -z $stop ]]; do
        pass=$((pass + 1))
        started=$SECONDS
        hung=0
        rc=0
        # Job control gives the pass its own process group: Ctrl-C reaches only this loop, which
        # then stops the whole pass. stdin is closed so that a pass can never wait for a terminal.
        set -m
        "$@" </dev/null &
        pid=$!
        set +m
        while [[ -z $stop ]] && kill -0 "$pid" 2>/dev/null; do
            if ((SECONDS - started >= loop_pass_limit)); then
                hung=1
                break
            fi
            sleep "$loop_poll_seconds" || true
        done
        if [[ -n $stop || $hung == 1 ]]; then stop_pass "$pid"; fi
        wait "$pid" 2>/dev/null || rc=$?
        [[ -z $stop ]] || break
        if ((hung)); then
            failures=$((failures + 1))
            loop_log "pass $pass FAILED: stopped after ${loop_pass_limit}s ($failures in a row); next try in ${interval}s" >&2
        elif ((rc != 0)); then
            failures=$((failures + 1))
            loop_log "pass $pass FAILED with exit code $rc ($failures in a row); next try in ${interval}s" >&2
        else
            failures=0
            loop_log "pass $pass ok; next in ${interval}s"
        fi
        sleep "$interval" &
        pid=$!
        # A signal interrupts wait at once, so stopping never waits for the interval.
        [[ -n $stop ]] || wait "$pid" 2>/dev/null || true
        kill "$pid" 2>/dev/null || true
    done
    trap - INT TERM HUP
    loop_log "stopped by SIG$stop after $pass passes"
}

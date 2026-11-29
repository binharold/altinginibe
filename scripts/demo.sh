#!/usr/bin/env bash
# One-command local demo: starts starknet-devnet (seed 42, 10 accounts), deploys
# contracts, seeds demo circles, writes app/.env.development.local, and starts
# the Next.js dev server. Runs on local devnet only (never Sepolia or mainnet).
#
# Usage: scripts/demo.sh
# Env overrides:
#   DEMO_APP_PORT   Next.js dev server port (default: 3000)
#   DEVNET_PORT     Local starknet-devnet port (default: 5050)
set +x
set -euo pipefail
umask 077

export PATH="$HOME/.local/bin:$HOME/.asdf/shims:$PATH"

die() { echo "ERROR: $*" >&2; exit 1; }
usage() {
    cat <<'EOF'
Usage: scripts/demo.sh

Starts a local starknet-devnet, deploys contracts, seeds three demo circles,
and launches the Next.js app on http://127.0.0.1:${DEMO_APP_PORT:-3000}.
Devnet only (never Sepolia or mainnet). Press Ctrl-C to stop everything.
EOF
}

if [[ $# -gt 0 ]]; then
    case "$1" in
        -h | --help) usage; exit 0 ;;
        *) usage >&2; exit 2 ;;
    esac
fi

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

app_port=${DEMO_APP_PORT:-3000}
devnet_port=${DEVNET_PORT:-5050}

if ! [[ $app_port =~ ^[0-9]{1,5}$ ]] || (( app_port < 1 || app_port > 65535 )); then
    die "Invalid DEMO_APP_PORT: $app_port"
fi
if ! [[ $devnet_port =~ ^[0-9]{1,5}$ ]] || (( devnet_port < 1 || devnet_port > 65535 )); then
    die "Invalid DEVNET_PORT: $devnet_port"
fi

# ---------------------------------------------------------------- prerequisites
command -v starknet-devnet >/dev/null 2>&1 || die "starknet-devnet is missing (run scripts/setup.sh)"
devnet_ver=$(starknet-devnet --version)
[[ $devnet_ver == 'starknet-devnet 0.12.0' ]] ||
    die "Expected starknet-devnet 0.12.0, got: $devnet_ver (run scripts/setup.sh)"

command -v scarb >/dev/null 2>&1 || die "scarb is missing (run scripts/setup.sh)"
command -v node >/dev/null 2>&1 || die "node is missing (run scripts/setup.sh)"
command -v npm >/dev/null 2>&1 || die "npm is missing (run scripts/setup.sh)"
command -v jq >/dev/null 2>&1 || die "jq is missing (install jq, e.g. brew install jq)"
command -v curl >/dev/null 2>&1 || die "curl is missing (install curl)"
for cmd in sncast python3; do
    command -v "$cmd" >/dev/null 2>&1 || die "$cmd is missing (run scripts/setup.sh)"
done
[[ -d $ROOT/app/node_modules ]] || die "app/node_modules is missing (run scripts/setup.sh)"

export NO_PROXY="127.0.0.1,${NO_PROXY:-}"
export no_proxy="127.0.0.1,${no_proxy:-}"

app_url="http://127.0.0.1:$app_port"
# Any listener counts as busy: lsof LISTEN check when available, otherwise any
# curl result other than exit 7 (connection refused) means something answers.
port_busy=0
if command -v lsof >/dev/null 2>&1; then
    if lsof -nP -iTCP:"$app_port" -sTCP:LISTEN >/dev/null 2>&1; then
        port_busy=1
    fi
else
    curl_status=0
    curl -q -sS --max-time 1 -o /dev/null "$app_url/" >/dev/null 2>&1 || curl_status=$?
    if [[ $curl_status != 7 ]]; then
        port_busy=1
    fi
fi
if [[ $port_busy == 1 ]]; then
    die "A service is already listening on $app_url. Stop it first or set DEMO_APP_PORT."
fi

# ---------------------------------------------------------------- state & cleanup
app_env="$ROOT/app/.env.development.local"
had_app_env=0
if [[ -e $app_env ]]; then
    had_app_env=1
fi

secrets_dir="$HOME/.altinginibe-secrets"
mkdir -p "$secrets_dir"
chmod 700 "$secrets_dir"
demo_tmp=$(mktemp -d "$secrets_dir/demo.XXXXXXXX")
chmod 700 "$demo_tmp"
app_env_backup="$demo_tmp/env.bak"
if [[ $had_app_env == 1 ]]; then
    cp -p -- "$app_env" "$app_env_backup"
fi

devnet_pid=""
devnet_run_dir=""
app_pid=""
cleaned_up=0

kill_tree() {
    local root_pid=$1
    local child
    for child in $(pgrep -P "$root_pid" 2>/dev/null || true); do
        kill_tree "$child"
    done
    kill "$root_pid" 2>/dev/null || true
}

cleanup() {
    local status=$?
    if [[ $cleaned_up == 1 ]]; then
        return "$status"
    fi
    cleaned_up=1

    if [[ -n $app_pid ]]; then
        kill_tree "$app_pid"
        wait "$app_pid" 2>/dev/null || true
        app_pid=""
    fi
    if [[ -n $devnet_pid ]]; then
        kill "$devnet_pid" 2>/dev/null || true
        wait "$devnet_pid" 2>/dev/null || true
        devnet_pid=""
    fi
    if [[ -n $devnet_run_dir && $devnet_run_dir == "$secrets_dir"/devnet-up.* && -d $devnet_run_dir ]]; then
        rm -rf -- "$devnet_run_dir"
        devnet_run_dir=""
    fi
    if [[ $had_app_env == 0 && -f $app_env ]]; then
        rm -f -- "$app_env"
    elif [[ $had_app_env == 1 && -f $app_env_backup ]]; then
        cp -p -- "$app_env_backup" "$app_env"
    fi
    if [[ -d $demo_tmp ]]; then
        rm -rf -- "$demo_tmp"
    fi
    return "$status"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# ---------------------------------------------------------------- start devnet
up_log="$demo_tmp/devnet-up.log"
echo "Starting local devnet and seeding demo circles (port $devnet_port)..."
DEVNET_PORT="$devnet_port" bash "$ROOT/scripts/devnet-up.sh" --seed-demo --write-app-env | tee "$up_log"

devnet_pid=$(sed -nE 's/^[[:space:]]*Node PID:[[:space:]]*([0-9]+).*/\1/p' "$up_log" | tail -n 1)
devnet_run_dir=$(sed -nE 's/^[[:space:]]*Stop node:[[:space:]]*kill [0-9]+ && rm -rf "([^"]+)".*/\1/p' "$up_log" | tail -n 1)
[[ -n $devnet_pid ]] || die "Could not determine starknet-devnet PID from devnet-up.sh output"

demo_manifest="$ROOT/contracts/target/deployments/demo-devnet.json"
[[ -f $demo_manifest ]] || die "Expected demo manifest at $demo_manifest"

# ---------------------------------------------------------------- start Next.js app
app_log="$demo_tmp/next-dev.log"
echo ""
echo "Starting Next.js dev server on $app_url ..."
NEXT_TELEMETRY_DISABLED=1 npm --prefix "$ROOT/app" run dev -- -H 127.0.0.1 -p "$app_port" \
    >"$app_log" 2>&1 &
app_pid=$!

deadline=$((SECONDS + 60))
ready=0
while (( SECONDS < deadline )); do
    if ! kill -0 "$app_pid" 2>/dev/null; then
        echo "Next.js dev server exited prematurely. Last log lines:" >&2
        tail -n 40 "$app_log" >&2 || true
        exit 1
    fi
    if curl -q -fsS --max-time 2 "$app_url/" >/dev/null 2>&1; then
        ready=1
        break
    fi
    sleep 0.5
done
if [[ $ready != 1 ]]; then
    echo "Timed out waiting for $app_url. Last log lines:" >&2
    tail -n 40 "$app_log" >&2 || true
    exit 1
fi

# ---------------------------------------------------------------- summary
echo ""
echo "================================================================"
echo "Savings Circle local demo is ready (devnet only, test tokens)"
echo "================================================================"
echo "  App URL:        $app_url"
echo "  Demo manifest:  contracts/target/deployments/demo-devnet.json"
echo ""
echo "Demo circles:"
while IFS=$'\t' read -r key name vault invite_code; do
    printf '  [%s] %s\n' "$key" "$name"
    printf '    Dashboard: %s/?circle=%s\n' "$app_url" "$vault"
    printf '    Invite:    %s/join/%s#t=%s\n' "$app_url" "$vault" "$invite_code"
done < <(jq -r '.circles[] | [.key, .name, .vault, .invite_code] | @tsv' "$demo_manifest")

echo ""
echo "Switching personas:"
echo "  Use the 'Acting as' dropdown in the header (Local test wallet (devnet))."
echo "  Seeded accounts: #0 Amina (organizer), #1 Mateo, #2 Yuki, #3 Sofia,"
echo "                   #4 Liam, #5 Nadia, #6 Tomas, #7 Hana."
echo ""
echo "Press Ctrl-C to stop the app and starknet-devnet."
echo "================================================================"

wait "$app_pid"

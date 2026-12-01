#!/usr/bin/env bash
# Install project dependencies into the user's home directory (no sudo).
# Idempotent: re-running only installs what is missing or at the wrong version.
#
# Toolchain resolution order:
#   1. contracts/.tool-versions pins (scarb, starknet-foundry, starknet-devnet):
#      asdf if available, otherwise the official scarb / snfoundryup installers.
#   2. No pins: starkup (https://github.com/software-mansion/starkup), only if a tool is missing.
#   3. starknet-devnet: asdf/starkup result, else `cargo install starknet-devnet --locked`.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TOOL_VERSIONS="$ROOT/contracts/.tool-versions"
NODE_MIN_MAJOR=20

export PATH="$HOME/.local/bin:$HOME/.asdf/shims:$HOME/.cargo/bin:$PATH"

log() { printf '[setup] %s\n' "$*"; }
warn() { printf '[setup] WARN: %s\n' "$*" >&2; }
have() { command -v "$1" >/dev/null 2>&1; }

if [ "$(id -u)" -eq 0 ]; then
  warn "do not run as root; this script installs into \$HOME only"
  exit 1
fi

# Read a pinned version from contracts/.tool-versions ("" if absent).
pin() {
  [ -f "$TOOL_VERSIONS" ] || { echo ""; return; }
  awk -v t="$1" '$1 == t { print $2; exit }' "$TOOL_VERSIONS"
}

# Installed version of a tool ("" if missing). Second field of `<tool> --version`.
installed() {
  have "$1" || { echo ""; return; }
  "$1" --version 2>/dev/null | head -n1 | awk '{ print $2 }'
}

install_scarb() {
  local want="$1"
  if have asdf; then
    asdf plugin add scarb >/dev/null 2>&1 || true
    asdf install scarb "$want"
  else
    curl --proto '=https' --tlsv1.2 -sSf https://docs.swmansion.com/scarb/install.sh | sh -s -- -v "$want"
  fi
}

install_snfoundry() {
  local want="$1"
  if have asdf; then
    asdf plugin add starknet-foundry >/dev/null 2>&1 || true
    asdf install starknet-foundry "$want"
  else
    if ! have snfoundryup; then
      curl -L https://raw.githubusercontent.com/foundry-rs/starknet-foundry/master/scripts/install.sh | sh
    fi
    snfoundryup -v "$want"
  fi
}

install_devnet_prebuilt() {
  local want="$1" os arch target url tmp
  [ -n "$want" ] || return 1
  os="$(uname -s 2>/dev/null || true)"
  arch="$(uname -m 2>/dev/null || true)"
  case "$os:$arch" in
    Linux:x86_64) target="x86_64-unknown-linux-gnu" ;;
    Linux:aarch64|Linux:arm64) target="aarch64-unknown-linux-gnu" ;;
    Darwin:arm64|Darwin:aarch64) target="aarch64-apple-darwin" ;;
    Darwin:x86_64) target="x86_64-apple-darwin" ;;
    *) return 1 ;;
  esac
  url="https://github.com/0xSpaceShard/starknet-devnet/releases/download/v${want}/starknet-devnet-${target}.tar.gz"
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/starknet-devnet.XXXXXXXX")"
  if curl --proto '=https' --tlsv1.2 -fsSL --max-time 60 "$url" | tar -xz -C "$tmp" &&
    [ -f "$tmp/starknet-devnet" ]; then
    mkdir -p "$HOME/.local/bin"
    install -m 0755 "$tmp/starknet-devnet" "$HOME/.local/bin/starknet-devnet"
    rm -rf -- "$tmp"
    return 0
  fi
  rm -rf -- "$tmp"
  return 1
}

install_devnet() {
  local want="$1"
  if have asdf && [ -n "$want" ]; then
    asdf plugin add starknet-devnet >/dev/null 2>&1 || true
    asdf install starknet-devnet "$want"
  elif install_devnet_prebuilt "$want"; then
    return 0
  elif have cargo; then
    if [ -n "$want" ]; then
      cargo install starknet-devnet --locked --version "$want"
    else
      cargo install starknet-devnet --locked
    fi
  else
    warn "starknet-devnet missing and neither asdf, prebuilt release, nor cargo is available."
    warn "Install manually: https://starknet-io.github.io/starknet-devnet/docs/running/install"
    return 0
  fi
}

# ---------------------------------------------------------------- Starknet toolchain
SCARB_PIN="$(pin scarb)"
SNF_PIN="$(pin starknet-foundry)"
DEVNET_PIN="$(pin starknet-devnet)"

if [ -n "$SCARB_PIN$SNF_PIN" ]; then
  log "using pins from contracts/.tool-versions"
  if [ -n "$SCARB_PIN" ] && [ "$(installed scarb)" != "$SCARB_PIN" ]; then
    log "installing scarb $SCARB_PIN"
    install_scarb "$SCARB_PIN"
  fi
  if [ -n "$SNF_PIN" ] && [ "$(installed snforge)" != "$SNF_PIN" ]; then
    log "installing starknet-foundry $SNF_PIN"
    install_snfoundry "$SNF_PIN"
    SNF_INSTALLED=1
  fi
elif ! have scarb || ! have snforge || ! have sncast; then
  log "no pins found; installing toolchain via starkup"
  curl --proto '=https' --tlsv1.2 -sSf https://sh.starkup.sh | sh
  SNF_INSTALLED=1
  export PATH="$HOME/.local/bin:$HOME/.asdf/shims:$PATH"
fi

if ! have starknet-devnet || { [ -n "$DEVNET_PIN" ] && [ "$(installed starknet-devnet)" != "$DEVNET_PIN" ]; }; then
  log "installing starknet-devnet ${DEVNET_PIN:-latest}"
  install_devnet "$DEVNET_PIN"
fi

# snforge needs a universal-sierra-compiler that understands the Sierra version emitted by
# the installed Scarb. A stale USC fails with "No matching ContractClass ... found for version".
# Install it if missing, or refresh it when starknet-foundry was (re)installed in this run
# or SETUP_UPDATE_USC=1 is set.
if ! have universal-sierra-compiler || [ "${SNF_INSTALLED:-0}" = 1 ] || [ "${SETUP_UPDATE_USC:-0}" = 1 ]; then
  log "installing/updating universal-sierra-compiler"
  curl --proto '=https' --tlsv1.2 -sSfL \
    https://raw.githubusercontent.com/software-mansion/universal-sierra-compiler/master/scripts/install.sh | sh
fi

for t in scarb snforge sncast universal-sierra-compiler starknet-devnet; do
  if have "$t"; then log "$t $(installed "$t")"; else warn "$t not found on PATH"; fi
done

# ---------------------------------------------------------------- Node / app
if ! have node; then
  warn "Node.js >= $NODE_MIN_MAJOR is required (https://nodejs.org or nvm). Skipping app deps."
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt "$NODE_MIN_MAJOR" ]; then
  warn "Node.js $(node -v) found; >= $NODE_MIN_MAJOR required."
  exit 1
fi
log "node $(node -v)"

if [ -f "$ROOT/app/package.json" ]; then
  if [ -f "$ROOT/app/package-lock.json" ]; then
    log "app: npm ci"
    (cd "$ROOT/app" && npm ci --no-audit --no-fund)
  else
    log "app: npm install (no lockfile yet)"
    (cd "$ROOT/app" && npm install --no-audit --no-fund)
  fi
  log "app: install Playwright Chromium headless shell"
  (cd "$ROOT/app" && npx --no-install playwright install --only-shell chromium)
else
  log "SKIP app deps: app/package.json not found"
fi

log "done"

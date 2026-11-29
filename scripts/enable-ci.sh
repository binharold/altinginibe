#!/usr/bin/env bash
# Publish the staged CI template from a clean main checkout.
# Compatible with macOS /bin/bash 3.2. Needs git and GitHub CLI (gh); no jq.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT=$(pwd -P)
SRC=scripts/ci/github-ci.yml
DEST=.github/workflows/ci.yml
RETRY=refs/enable-ci/pending

# Lifecycle state read by the EXIT handler.
tmp=
stopped=
pushed=

die() {
  stopped=1
  echo "STOP: $*" >&2
  exit 1
}

cleanup() {
  local code=$?
  trap - EXIT
  trap '' INT TERM HUP
  cd "$ROOT" || true
  if [[ -n $tmp ]]; then
    if [[ -e $tmp/tree/.git ]]; then
      git worktree remove --force "$tmp/tree" >/dev/null 2>&1 || true
    fi
    rm -rf -- "$tmp"
    git worktree prune >/dev/null 2>&1 || true
  fi
  if [[ $code != 0 && -z $stopped ]]; then
    if [[ -n $pushed ]]; then
      echo "STOP: The workflow reached GitHub, but a final local step failed (see above). Nothing else is needed for CI." >&2
    else
      echo "STOP: enable-ci did not finish. Nothing was pushed to GitHub. Fix the problem shown above and run scripts/enable-ci.sh again." >&2
    fi
  fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

show_result() {
  local url
  echo "To update your own copy afterwards, run: git pull --ff-only origin main"
  echo "If that refuses (your main has commits GitHub does not), ask a reviewer to compare: git log --left-right --oneline main...origin/main"
  echo "Recent CI runs (the first run can take a minute to appear):"
  gh run list --workflow "${DEST##*/}" --branch main --limit 3 ||
    echo "CI runs are not available yet. Check the repository's Actions page."
  url=$(gh repo view --json url -q .url 2>/dev/null) || url=
  echo "Actions page: ${url:-https://github.com/binharold/altinginibe}/actions"
}

check_auth() {
  local help account scopes source masked
  help=$(gh auth status --help)
  if [[ $help != *--active* ]]; then
    echo "Active account metadata unavailable in this gh version. Git will check push permission."
    return
  fi
  masked=
  if [[ $help == *--json* ]]; then
    # gh's built-in --jq: no separate jq install needed (macOS 14 and older lack jq).
    # '|' separates fields so that empty values do not shift positions.
    account=$(gh auth status --active -h github.com --json hosts --jq \
      '.hosts["github.com"][]? | select(.active == true and .state == "success") | "ok|\(.scopes // "")|\(.tokenSource // "")"') ||
      account=
    [[ $account == 'ok|'* && $account != *$'\n'* ]] ||
      die "GitHub CLI has no working login for github.com. Run: gh auth login -h github.com -s workflow   then run this script again."
    account=${account#ok|}
    scopes=${account%%|*}
    source=${account#*|}
  else
    masked=$(gh auth status --active -h github.com 2>&1) ||
      die "GitHub CLI has no working login for github.com. Run: gh auth login -h github.com -s workflow   then run this script again."
    scopes=$(sed -n "s/.*Token scopes: //p" <<<"$masked" | tr -d "'")
    source=$(sed -n 's/.*Logged in to github.com account .* (\(.*\))$/\1/p' <<<"$masked")
  fi
  if [[ -z $scopes ]]; then
    echo "Workflow permission is undetermined. Git will check push permission."
    return
  fi
  if [[ ,${scopes//[[:space:]]/}, == *,workflow,* ]]; then
    return
  fi
  # JSON omits the token type. For stored credentials only, inspect the
  # default masked OAuth prefix so a PAT never gets browser-refresh advice.
  case "$source" in
    keyring|*/hosts.yml)
      if [[ -z $masked ]]; then
        masked=$(gh auth status --active -h github.com 2>&1) || masked=
      fi
      if [[ $masked == *'Token: gho_'* || $masked == *'Expiring token that gh refreshes automatically'* ]]; then
        die "Your GitHub login may not change workflow files. Run: gh auth refresh -h github.com -s workflow   then run this script again."
      fi
      ;;
  esac
  die "The active GitHub token lacks the workflow scope. Use a credential with workflow write access, then run this script again."
}

command -v git >/dev/null || die "Install Git first (macOS: run xcode-select --install)."
command -v gh >/dev/null || die "Install GitHub CLI from https://cli.github.com/ (macOS: brew install gh), then run this script again."
[[ $(git branch --show-current) == main ]] ||
  die "Switch to the main branch first: git switch main   then run this script again."
status=$(git status --porcelain)
if [[ -n $status ]]; then
  git status --short >&2
  die "Your checkout has unsaved changes (listed above). Commit them, or set them aside with: git stash push -u -m enable-ci   then rerun (restore later with: git stash pop)."
fi

echo "Fetching the latest main from GitHub..."
git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main ||
  die "Could not fetch main from GitHub. Check your internet connection and login, then run this script again."
base=$(git rev-parse 'refs/remotes/origin/main^{commit}')
template=$(git rev-parse --verify --quiet "HEAD:$SRC") ||
  die "The CI template $SRC is missing from your main. Update main (git pull --ff-only origin main) and run this script again."
if remote_template=$(git rev-parse --verify --quiet "$base:$SRC") &&
  [[ $remote_template != "$template" ]] && ! git merge-base --is-ancestor "$base" HEAD; then
  die "GitHub has a newer $SRC than your main. Update first: git pull --ff-only origin main   then run this script again."
fi
if existing=$(git rev-parse --verify --quiet "$base:$DEST"); then
  entry=$(git ls-tree "$base" -- "$DEST")
  [[ $entry == '100644 blob '* || $entry == '100755 blob '* ]] && [[ $existing == "$template" ]] ||
    die "Workflow mismatch: GitHub already has a different $DEST. Nothing was changed. Ask a reviewer to compare: git diff origin/main:$DEST HEAD:$SRC"
  git update-ref -d "$RETRY" 2>/dev/null || true
  echo "DONE: The identical CI workflow is already on GitHub. Nothing to push."
  show_result
  exit 0
fi
check_auth

tmp=$(mktemp -d "$(git rev-parse --absolute-git-dir)/enable-ci.XXXXXXXX")
git worktree add --detach "$tmp/tree" "$base"
cd "$tmp/tree"
for parent in .github .github/workflows; do
  [[ ! -L $parent ]] || die "GitHub's main has a symlink at $parent. Ask a reviewer before publishing."
done
mkdir -p .github/workflows
git cat-file blob "$template" > "$DEST"
git update-index --add --cacheinfo "100644,$template,$DEST"
expected=$(git write-tree)
[[ $(git diff --cached --name-only "$base") == "$DEST" ]] || die "Unexpected staged paths."

# Fresh checkout: install its own locked dependencies before verification.
echo "Running all project checks in a temporary copy (this can take several minutes)..."
if [[ -f app/package-lock.json ]]; then
  (cd app && npm ci --no-audit --no-fund)
fi
scripts/verify.sh

previous=$(git rev-parse --verify --quiet "$RETRY" || true)
is_candidate() {
  [[ $(git show -s --format=%P "$1") == "$base" && $(git rev-parse "$1^{tree}") == "$expected" ]]
}
if [[ -n $previous ]] && is_candidate "$previous"; then
  candidate=$previous
  echo "Retrying verified workflow commit $candidate."
else
  git commit -m "Enable GitHub Actions CI from the staged workflow template"
  candidate=$(git rev-parse HEAD)
  is_candidate "$candidate" || die "Commit differs from the intended workflow-only change."
  git update-ref "$RETRY" "$candidate" "$previous"
fi
echo "Publishing the CI workflow to GitHub main..."
if ! git -c push.followTags=false push --recurse-submodules=no origin "$candidate:refs/heads/main"; then
  die "GitHub did not accept the push (see the message above), so nothing changed on GitHub. The prepared commit is saved on this computer at $RETRY. If the message says 'fetch first' or 'non-fast-forward', just run this script again. If it mentions workflow permission, run: gh auth refresh -h github.com -s workflow   then run this script again."
fi
pushed=1
git update-ref -d "$RETRY" "$candidate"
cd "$ROOT"
echo "DONE: CI workflow published to GitHub main (commit $candidate)."
show_result

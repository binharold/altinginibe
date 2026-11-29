#!/usr/bin/env bash
# Publish the staged CI template from a clean main checkout.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT=$(pwd -P)
SRC=scripts/ci/github-ci.yml
DEST=.github/workflows/ci.yml
RETRY=refs/enable-ci/pending

die() { echo "STOP: $*" >&2; exit 1; }

show_result() {
  local url
  echo "To sync local main, run git fetch origin and git merge --ff-only origin/main."
  echo "If the branches have diverged, review git log --left-right --oneline main...origin/main before merging."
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
    account=$(gh auth status --active -h github.com --json hosts |
      jq -ce '.hosts["github.com"][] | select(.active == true and .state == "success")') ||
      die "Check the active GitHub login with gh auth status --active -h github.com."
    scopes=$(jq -r '.scopes // ""' <<<"$account")
    source=$(jq -r '.tokenSource // ""' <<<"$account")
  else
    masked=$(gh auth status --active -h github.com 2>&1) || die "Check the active GitHub login."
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
        die "Active OAuth login lacks workflow scope. Run gh auth refresh -h github.com -s workflow and retry."
      fi
      ;;
  esac
  die "The active token lacks the workflow scope. Use a credential with workflow write access."
}

command -v gh >/dev/null || die "Install GitHub CLI from https://cli.github.com/."
[[ $(git branch --show-current) == main ]] || die "Run this from main."
status=$(git status --porcelain)
[[ -z $status ]] || die "Commit or set aside local changes first."

git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main
base=$(git rev-parse 'refs/remotes/origin/main^{commit}')
template=$(git rev-parse "HEAD:$SRC")
if existing=$(git rev-parse --verify "$base:$DEST" 2>/dev/null); then
  entry=$(git ls-tree "$base" -- "$DEST")
  [[ $entry == '100644 blob '* || $entry == '100755 blob '* ]] && [[ $existing == "$template" ]] ||
    die "Workflow mismatch at origin/main:$DEST. Review it against $SRC."
  echo "The identical workflow is already published."
  show_result
  exit 0
fi
check_auth

tmp=
cleanup() {
  local code=$?
  trap - EXIT
  trap '' INT TERM
  cd "$ROOT"
  if [[ -n $tmp ]]; then
    if [[ -f $tmp/tree/.git ]]; then
      git worktree remove --force "$tmp/tree" || exit 1
    fi
    rm -rf -- "$tmp"
  fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
tmp=$(mktemp -d "$(git rev-parse --absolute-git-dir)/enable-ci.XXXXXXXX")
git worktree add --detach "$tmp/tree" "$base"
cd "$tmp/tree"
for parent in .github .github/workflows; do
  [[ ! -L $parent ]] || die "Review symlink at $parent before publishing."
done
mkdir -p .github/workflows
git cat-file blob "$template" > "$DEST"
git update-index --add --cacheinfo "100644,$template,$DEST"
expected=$(git write-tree)
[[ $(git diff --cached --name-only "$base") == "$DEST" ]] || die "Unexpected staged paths."

# Fresh checkout: install its own locked dependencies before verification.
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
git -c push.followTags=false push --recurse-submodules=no origin "$candidate:refs/heads/main" ||
  die "Push failed. Workflow commit $candidate is saved at $RETRY. Resolve the error above and rerun."
git update-ref -d "$RETRY" "$candidate"
cd "$ROOT"
show_result

#!/usr/bin/env bash
# Turn on GitHub Actions CI for this repo (owner-only, one command).
#
# Usage (from the repo root, on branch main, with a clean working tree):
#   scripts/enable-ci.sh
#
# What it does, in order:
#   1. Aborts unless the working tree is clean and the current branch is main.
#   2. Runs `git fetch origin`. If origin/main already has .github/workflows/ci.yml,
#      prints the latest runs and exits 0 (safe to run again).
#      Aborts unless local main can be pushed as a fast-forward (if local main is
#      only behind origin/main, it is fast-forwarded first; nothing is ever forced).
#   3. Runs `gh auth refresh -h github.com -s workflow` (approve in the browser)
#      unless the token already has the `workflow` scope, then re-checks the scope.
#   4. Copies scripts/ci/github-ci.yml to .github/workflows/ci.yml.
#   5. Runs scripts/verify.sh (on failure the copied file is removed again).
#   6. Commits the workflow and runs `git push origin main` (never --force).
#   7. Prints `gh run list --limit 3` and the Actions URL.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SRC="scripts/ci/github-ci.yml"
DEST=".github/workflows/ci.yml"

say() { printf '\n==> %s\n' "$*"; }
die() {
  printf '\nSTOP: %s\n' "$*" >&2
  exit 1
}

actions_url() {
  local url
  url="$(gh repo view --json url -q .url 2>/dev/null || true)"
  [ -n "$url" ] || url="https://github.com/binharold/altinginibe"
  printf '%s/actions\n' "$url"
}

show_runs() {
  say "Latest CI runs"
  gh run list --limit 3 || echo "(could not list runs yet; open the URL below)"
  echo
  echo "Actions page: $(actions_url)"
}

has_workflow_scope() {
  gh auth status -h github.com 2>&1 | grep -i 'token scopes' | grep -q "'workflow'"
}

command -v git >/dev/null || die "git is not installed."
command -v gh >/dev/null || die "GitHub CLI (gh) is not installed. Install it: https://cli.github.com/"
[ -f "$SRC" ] || die "$SRC not found. Run this from an up-to-date checkout of main."

# ---- 1. clean tree on main
say "1/7 Checking branch and working tree"
branch="$(git rev-parse --abbrev-ref HEAD)"
[ "$branch" = "main" ] || die "current branch is '$branch'. Run: git switch main   then run this script again."
[ -z "$(git status --porcelain)" ] || die "the working tree has uncommitted changes (see 'git status'). Commit or remove them first, or ask an agent."
echo "OK: on main, working tree clean."

# ---- 2. fetch, idempotency, fast-forward check
say "2/7 Fetching origin"
git fetch origin
if git cat-file -e "origin/main:$DEST" 2>/dev/null; then
  echo "CI is already enabled: $DEST exists on origin/main. Nothing to do."
  show_runs
  exit 0
fi
if git merge-base --is-ancestor HEAD origin/main && [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  echo "Local main is behind origin/main; fast-forwarding (no merge, no force)."
  git merge --ff-only origin/main
fi
git merge-base --is-ancestor origin/main HEAD ||
  die "local main and origin/main have diverged, so a normal push would be rejected. Ask an agent to reconcile main; nothing was changed."
ahead="$(git rev-list --count origin/main..HEAD)"
echo "OK: main can be pushed as a fast-forward (local commits not yet on origin: $ahead)."

# ---- 3. workflow scope
say "3/7 Checking GitHub permission (workflow scope)"
gh auth status -h github.com >/dev/null 2>&1 || die "gh is not logged in. Run: gh auth login -h github.com   then run this script again."
if has_workflow_scope; then
  echo "OK: token already has the workflow scope."
else
  echo "A browser window (or a one-time code) will ask you to approve the 'workflow' permission."
  gh auth refresh -h github.com -s workflow
  has_workflow_scope || die "the token still has no 'workflow' scope (check: gh auth status). Nothing was committed."
  echo "OK: workflow scope granted."
fi

# ---- 4. copy the workflow
say "4/7 Copying $SRC -> $DEST"
created=0
if [ ! -f "$DEST" ]; then
  created=1
fi
mkdir -p "$(dirname "$DEST")"
cp "$SRC" "$DEST"

# ---- 5. local checks
say "5/7 Running scripts/verify.sh (a few minutes)"
if ! scripts/verify.sh; then
  if [ "$created" -eq 1 ]; then
    rm -f "$DEST"
    rmdir .github/workflows .github 2>/dev/null || true
  fi
  die "scripts/verify.sh failed, so nothing was committed or pushed. Tell an agent: 'enable-ci.sh verify adımında durdu' and paste the output."
fi

# ---- 6. commit and push (never force)
say "6/7 Committing and pushing to origin main"
git add "$DEST"
if git diff --cached --quiet; then
  echo "Workflow already committed locally; nothing new to commit."
else
  git commit -m "Enable GitHub Actions CI from scripts/ci/github-ci.yml"
fi
git push origin main || die "git push was rejected (see the message above). Nothing was forced. Tell an agent: 'enable-ci.sh push adımında durdu' and paste the output."

# ---- 7. show the result
say "7/7 Done. GitHub starts the checks in a few seconds."
sleep 5
show_runs
echo "Success = the newest run turns green (status 'completed', conclusion 'success') in about 5-10 minutes."

#!/usr/bin/env bash
# Exercise the owner command with Git file transport and a simulated gh login.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd -P)
suite=$(mktemp -d "$root/.enable-ci-test.XXXXXXXX")
trap 'rm -rf -- "$suite"' EXIT
export GIT_ALLOW_PROTOCOL=file GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME=Test GIT_COMMITTER_NAME=Test
export GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_EMAIL=test@example.invalid
REAL_JQ=$(command -v jq) || { echo "SKIP: the offline suite needs jq for its gh stub" >&2; exit 1; }
export REAL_JQ GH_LOG="$suite/gh.log" PATH="$suite/bin:$PATH"
mkdir "$suite/bin"
# The script must not depend on jq (absent on macOS 14 and older): any jq call fails.
printf '#!/bin/sh\necho "jq: command not found" >&2\nexit 127\n' > "$suite/bin/jq"
chmod +x "$suite/bin/jq"
cat > "$suite/bin/gh" <<'STUB'
#!/usr/bin/env bash
set -eu
echo "$*" >> "$GH_LOG"
case "$*" in
  'auth status --help')
    if [[ $AUTH == legacy ]]; then echo '--active'; else echo '--json --active'; fi ;;
  'auth status --active -h github.com --json hosts --jq '*)
    for expr; do :; done
    scopes='repo, workflow'
    source=keyring
    state=success
    case "$AUTH" in
      inactive|missing|pat) scopes='repo, workflow_admin' ;;
      env) scopes='repo'; source=GH_TOKEN ;;
      unknown) scopes=''; source=GH_TOKEN ;;
      invalid) state=failed ;;
    esac
    if [[ $AUTH == none ]]; then
      echo 'You are not logged into any GitHub hosts. To log in, run: gh auth login' >&2
      echo '{"hosts":{}}' | "$REAL_JQ" -r "$expr"
      exit 0
    fi
    "$REAL_JQ" -n --arg scopes "$scopes" --arg source "$source" --arg state "$state" \
      --arg mode "$AUTH" \
      '{hosts:{"github.com":[(if $mode == "inactive" then {active:false,state:"success",scopes:"workflow"} else empty end),
        {active:true,state:$state,scopes:$scopes,tokenSource:$source}]}}' |
      "$REAL_JQ" -r "$expr"
    ;;
  'auth status --active -h github.com')
    echo 'Logged in to github.com account owner (keyring)'
    echo "Token scopes: 'repo', 'workflow'"
    if [[ $AUTH == pat ]]; then echo 'Token: ghp_****'; else echo 'Token: gho_****'; fi ;;
  'repo view --json url -q .url') echo 'https://example.invalid/owner/project' ;;
  'run list --workflow ci.yml --branch main --limit 3') ;;
  *) echo "Unexpected gh invocation: $*" >&2; exit 98 ;;
esac
STUB
chmod +x "$suite/bin/gh"

dest=.github/workflows/ci.yml
src=scripts/ci/github-ci.yml
cmp "$root/$src" "$root/$dest"
uses_line='^[[:space:]]*(-[[:space:]]*)?uses[[:space:]]*:'
pinned_action="${uses_line}[[:space:]]+[^[:space:]@]+@[[:xdigit:]]{40}[[:space:]]+# v[0-9]+[.][0-9]+[.][0-9]+[[:space:]]*$"
while IFS= read -r line; do
  if [[ $line =~ $uses_line && ! $line =~ $pinned_action ]]; then
    echo "FAIL: expected a commit SHA and release comment in $dest: $line" >&2
    exit 1
  fi
done < "$root/$dest"
echo "PASS workflow parity and action pins"

retry=refs/enable-ci/pending
seed="$suite/seed"
git init -q -b main "$seed"
mkdir -p "$seed/scripts/ci"
cp "$root/scripts/enable-ci.sh" "$seed/scripts/"
echo 'name: CI' > "$seed/$src"
cat > "$seed/scripts/verify.sh" <<'STUB'
#!/usr/bin/env bash
set -eu
grep -Fxq 'name: CI' .github/workflows/ci.yml
if [[ ${SIGNAL:-} ]]; then kill -s "$SIGNAL" "$PPID"; fi
if [[ ${VERIFY_FAIL:-} ]]; then echo "simulated check failure" >&2; exit 1; fi
STUB
chmod +x "$seed/scripts/verify.sh"
git -C "$seed" add .
git -C "$seed" commit -qm "Seed offline fixture"

setup_case() {
  cd "$suite"
  case_dir="$suite/$1"
  origin="$case_dir/origin.git"
  mkdir "$case_dir"
  git clone -q --bare "$seed" "$origin"
  git clone -q "$origin" "$case_dir/owner"
  cd "$case_dir/owner"
  export AUTH=ok SIGNAL='' VERIFY_FAIL=''
  owner_head=$(git rev-parse HEAD)
  base=$owner_head
  : > "$GH_LOG"
}

fail() {
  cat "$suite/output" >&2
  echo "FAIL ($case_dir): $*" >&2
  exit 1
}

run_ci() {
  local rc=0
  scripts/enable-ci.sh > "$suite/output" 2>&1 || rc=$?
  [[ $rc == "$1" ]] || fail "expected exit $1, got $rc"
  [[ $(git rev-parse HEAD) == "$owner_head" && $(git status --porcelain) == '' ]] ||
    fail "owner main or working tree changed"
  if grep -Eq 'gh[op]_|Token:' "$suite/output"; then fail "token material printed"; fi
  [[ -z $(git --git-dir="$origin" tag) ]] || fail "tag pushed"
  [[ $(git worktree list --porcelain | grep -c '^worktree ') == 1 ]] || fail "registered worktree left behind"
  if compgen -G '.git/enable-ci.*' >/dev/null; then fail "temporary directory left behind"; fi
}

remote_tip() { git --git-dir="$origin" rev-parse main; }
check_runs() { grep -Fxq 'run list --workflow ci.yml --branch main --limit 3' "$GH_LOG" || fail "missing filtered run list"; }
published() {
  local tip
  tip=$(remote_tip)
  [[ $(git rev-parse "$tip^") == "$base" ]] || fail "incorrect parent"
  [[ $(git diff --name-only "$base" "$tip") == "$dest" ]] || fail "unexpected published paths"
  [[ $(git rev-parse "$tip:$dest") == "$(git rev-parse "$owner_head:$src")" ]] || fail "incorrect workflow blob"
  if git rev-parse --verify --quiet "$retry" >/dev/null; then fail "stale retry ref"; fi
  check_runs
}
case_pass() { echo "PASS ${case_dir##*/}"; }

setup_case local-ahead
git tag before-draft
git config push.followTags true
echo private > unpublished
echo "# intended local template" >> "$src"
git add unpublished "$src"
git commit -qm "Local draft"
git tag -a -m draft draft-tag
owner_head=$(git rev-parse HEAD)
run_ci 0
published
if git --git-dir="$origin" cat-file -e "$owner_head" 2>/dev/null; then fail "local draft sent"; fi
case_pass

for AUTH_CASE in missing inactive pat env invalid none; do
  setup_case "auth-$AUTH_CASE"
  export AUTH=$AUTH_CASE
  run_ci 1
  [[ $(remote_tip) == "$base" ]] || fail "unexpected push"
  if [[ $AUTH == missing || $AUTH == inactive ]]; then
    grep -Fq 'gh auth refresh -h github.com -s workflow' "$suite/output" || fail "missing OAuth guidance"
  elif [[ $AUTH == invalid || $AUTH == none ]]; then
    grep -Fq 'gh auth login' "$suite/output" || fail "missing login guidance"
  elif grep -Fq 'gh auth refresh' "$suite/output"; then
    fail "incorrect refresh advice"
  fi
  case_pass
done

setup_case legacy-active-status
export AUTH=legacy
run_ci 0
published
case_pass

setup_case commit-hook
printf '#!/bin/sh\nexit 1\n' > .git/hooks/pre-commit
chmod +x .git/hooks/pre-commit
run_ci 1
[[ $(remote_tip) == "$base" ]] || fail "unexpected push"
rm .git/hooks/pre-commit
run_ci 0
published
case_pass

for sig in INT TERM HUP; do
  setup_case "interrupt-$sig"
  export SIGNAL=$sig
  case $sig in INT) run_ci 130 ;; TERM) run_ci 143 ;; HUP) run_ci 129 ;; esac
  grep -Fq 'Nothing was pushed' "$suite/output" || fail "missing next-step message"
  [[ $(remote_tip) == "$base" ]] || fail "unexpected push"
  case_pass
done

for variant in identical different; do
  setup_case "$variant-existing"
  git clone -q "$origin" "$case_dir/other"
  mkdir -p "$case_dir/other/.github/workflows"
  cp "$src" "$case_dir/other/$dest"
  if [[ $variant == different ]]; then echo '# remote edit' >> "$case_dir/other/$dest"; fi
  git -C "$case_dir/other" add "$dest"
  git -C "$case_dir/other" commit -qm "Existing workflow"
  git -C "$case_dir/other" push -q origin main
  before=$(remote_tip)
  if [[ $variant == identical ]]; then
    git update-ref "$retry" HEAD
    run_ci 0
    if git rev-parse --verify --quiet "$retry" >/dev/null; then fail "stale retry ref kept"; fi
    check_runs
  else
    run_ci 1
    grep -Fiq mismatch "$suite/output" || fail "missing mismatch"
    [[ ! -s $GH_LOG ]] || fail "unexpected gh call"
  fi
  [[ $(remote_tip) == "$before" ]] || fail "existing workflow changed"
  case_pass
done

for retry_case in same-base advanced-base; do
  setup_case "rejected-push-$retry_case"
  export AUTH=unknown
  printf '#!/bin/sh\necho "simulated permission rejection" >&2\nexit 1\n' > "$origin/hooks/pre-receive"
  chmod +x "$origin/hooks/pre-receive"
  run_ci 1
  grep -Fq 'simulated permission rejection' "$suite/output" || fail "lost Git error"
  grep -Fq 'undetermined' "$suite/output" || fail "missing scope metadata mishandled"
  [[ $(remote_tip) == "$base" ]] || fail "unexpected remote change"
  retained=$(git rev-parse "$retry")
  rm "$origin/hooks/pre-receive"
  if [[ $retry_case == advanced-base ]]; then
    git clone -q "$origin" "$case_dir/other"
    git -C "$case_dir/other" commit -q --allow-empty -m "Advance remote"
    git -C "$case_dir/other" push -q origin main
    base=$(remote_tip)
  else
    # Even a same-second replacement could have the same object ID. Forbid a second commit.
    printf '#!/bin/sh\nexit 1\n' > .git/hooks/pre-commit
    chmod +x .git/hooks/pre-commit
  fi
  run_ci 0
  published
  if [[ $retry_case == same-base && $(remote_tip) != "$retained" ]]; then fail "retry replaced commit"; fi
  case_pass
done

setup_case wrong-branch
git switch -q -c feature
owner_head=$(git rev-parse HEAD)
run_ci 1
grep -Fq 'git switch main' "$suite/output" || fail "missing branch guidance"
[[ ! -s $GH_LOG && $(remote_tip) == "$base" ]] || fail "acted on a non-main branch"
case_pass

setup_case dirty-tree
echo note > untracked-note
run_ci_dirty() {
  local rc=0
  scripts/enable-ci.sh > "$suite/output" 2>&1 || rc=$?
  [[ $rc == 1 ]] || fail "expected exit 1, got $rc"
}
run_ci_dirty
grep -Fq 'untracked-note' "$suite/output" || fail "dirty files not listed"
grep -Fq 'git stash push -u' "$suite/output" || fail "missing dirty-tree guidance"
[[ -f untracked-note && $(remote_tip) == "$base" && ! -s $GH_LOG ]] || fail "dirty tree touched"
case_pass

setup_case stale-local-template
git clone -q "$origin" "$case_dir/other"
echo '# newer remote template' >> "$case_dir/other/$src"
git -C "$case_dir/other" commit -qam "Update template"
git -C "$case_dir/other" push -q origin main
before=$(remote_tip)
run_ci 1
grep -Fq 'git pull --ff-only origin main' "$suite/output" || fail "missing update guidance"
[[ $(remote_tip) == "$before" ]] || fail "stale template published"
case_pass

setup_case verify-failure
export VERIFY_FAIL=1
run_ci 1
grep -Fq 'simulated check failure' "$suite/output" || fail "lost check output"
grep -Fq 'Nothing was pushed to GitHub' "$suite/output" || fail "missing next-step message"
[[ $(remote_tip) == "$base" ]] || fail "unexpected push"
case_pass

setup_case success-message
run_ci 0
published
grep -Fq 'DONE: CI workflow published' "$suite/output" || fail "missing success line"
case_pass

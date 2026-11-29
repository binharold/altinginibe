# R6 · Independent review of `scripts/enable-ci.sh` (commit 09c56f1)

Reviewer: worker 4-4 (not the author). Scope: `scripts/enable-ci.sh` and
`scripts/tests/enable-ci.test.sh` at `09c56f1`, checked against R5-C-06..C-09 in
`docs/reviews/R5-crosscheck.md` and `docs/archive/notes/r6-enable-ci.md`. Offline only. The real
script was never run against `origin`, and nothing was pushed.

Line numbers in the "Where" column refer to `09c56f1`. Fixed lines are in the current file.

## Verdict

**Merge after this review's fixes (included in the same commit).** The R5 fixes are correct:

- **R5-C-06 (closed).** The candidate is built in a detached worktree at the fetched
  `origin/main`. Before the push, its parent and full tree are checked. The push is
  non-forced, names only `refs/heads/main`, and sets `push.followTags=false`. Local drafts and
  tags stay local. The suite now also covers `push.followTags=true` in the owner's config and
  an annotated tag on the draft.
- **R5-C-07 (closed).** Commit hooks, `npm ci` and verification all run in the temporary
  worktree. The owner's `HEAD`, index and working tree are never touched, and every test
  scenario asserts this. `refs/enable-ci/pending` is reused only when its parent and tree
  still match.
- **R5-C-08 (closed).** The script reads the active account only, matches whole scope names,
  treats missing scopes as undetermined, and suggests refresh only for a stored OAuth login.
- **R5-C-09 (closed).** An identical remote file is a no-op. A different file stops the
  script. Run listing is filtered to `ci.yml` on `main`.

Safety checklist (a), confirmed by reading the code and by tests:

- It can never force-push (no `+`, no `--force*`).
- It pushes only `<sha>:refs/heads/main`, a single commit whose sole parent is the freshly
  fetched tip. If the remote moves during verification, the push is rejected as
  non-fast-forward.
- It never pushes tags.
- It never changes local `main`, the index or the working tree. It only updates
  `refs/remotes/origin/main` and `refs/enable-ci/pending`.
- It never prints tokens: `gh` output is captured and only fixed strings are echoed, and Git
  anonymizes URLs in push output. The suite now fails if `gho_`, `ghp_` or `Token:` appears.

## Findings

| ID | Severity | Where (09c56f1) | Status |
| --- | --- | --- | --- |
| R6-E-01 | medium | `scripts/enable-ci.sh:31-35` | fixed |
| R6-E-02 | medium | `scripts/enable-ci.sh:70` | fixed |
| R6-E-03 | medium | `scripts/enable-ci.sh:10,33,37,64,66,68,74,129-133` | fixed |
| R6-E-04 | low | `scripts/enable-ci.sh:82-97` | fixed |
| R6-E-05 | low | `scripts/enable-ci.sh:75-77` | fixed |
| R6-E-06 | low | `scripts/enable-ci.sh:68` | documented, not changed |
| R6-E-07 | info | `scripts/verify.sh`, `scripts/ci/github-ci.yml` | recommendation |

**R6-E-01 · medium · Hidden `jq` dependency breaks the run on older Macs.**

- **Scenario.** `check_auth` pipes `gh auth status --json` into `jq`. Apple ships
  `/usr/bin/jq` only from macOS 15. Homebrew `gh` does not install `jq`. On macOS 14 or older,
  `jq` is missing, the pipeline fails, and the owner sees "Check the active GitHub login…"
  even though the login is fine. There is no way forward without installing an extra tool.
  This was confirmed by running the new suite, whose `jq` stub always fails, against
  `09c56f1`: the script stopped with that misleading message.
- **Fix.** Use the `--jq` filter built into `gh` (`gh auth status --help` in gh 2.106 lists
  `--json`/`--jq`). The output is `ok|scopes|source` with a non-whitespace separator, so an
  empty field cannot shift the others. In the test suite, a failing `jq` stub sits first on
  `PATH`, and the `gh` stub uses the real `jq` by absolute path.

**R6-E-02 · medium · A stale local template can be published.**

- **Scenario.** The template blob always comes from the local `HEAD`. Suppose someone updates
  `scripts/ci/github-ci.yml` on GitHub and the owner's local main is behind. The script then
  publishes the older workflow on top of the newer main. The tree check passes because it
  only proves "base plus this blob".
- **Fix.** If `origin/main` has a different `$SRC` and `origin/main` is not an ancestor of
  `HEAD` (that is, the remote has commits the owner lacks), stop with
  "GitHub has a newer … Update first: git pull --ff-only origin main". When local main is
  strictly ahead, the local template is used as before (the `local-ahead` test).
- **New test.** `stale-local-template`.

**R6-E-03 · medium · Messages do not tell a non-technical owner what to do next.**

- **Scenario.** Failures in `git fetch`, `npm ci` or `scripts/verify.sh` ended with raw
  tool output only. The owner could not tell whether anything had reached GitHub. A
  successful push printed no clear success line. The branch, dirty-tree, login and mismatch
  messages named no command to run.
- **Fix.**
  - An EXIT handler, installed at the start, adds
    "STOP: enable-ci did not finish. Nothing was pushed to GitHub. Fix the problem shown above
    and run scripts/enable-ci.sh again." to any unexpected failure. After a successful push it
    states that the workflow is already on GitHub.
  - Each `die` now names a concrete command: `git switch main`, `git stash push -u -m
    enable-ci`, `gh auth login -h github.com -s workflow`, `git pull --ff-only origin main`,
    and the `git diff` to show a reviewer.
  - The dirty-tree stop lists the files.
  - A failed push explains the two common causes (remote moved: just rerun; workflow
    permission: `gh auth refresh …`).
  - Progress lines appear before the fetch, the checks and the push.
  - Success ends with "DONE: CI workflow published to GitHub main (commit …)".
- **New tests.** `wrong-branch`, `dirty-tree`, `auth-none`, `verify-failure`,
  `success-message`, and next-step checks in the interrupt cases.

**R6-E-04 · low · Cleanup gaps.**

- **Scenario.** `SIGHUP` (closing the Terminal window) was not trapped. If
  `git worktree remove` failed, `|| exit 1` skipped `rm -rf`. That left the temporary
  checkout, including `app/node_modules`, inside `.git/`. A signal during `git worktree add`
  could also leave a stale worktree registration.
- **Fix.** `trap 'exit 129' HUP`. Removal failures fall through to `rm -rf` of the `.git/`
  temporary directory, followed by `git worktree prune`.
- **New test.** `interrupt-HUP`.

**R6-E-05 · low · Stale retry ref after a "lost" success.**

- **Scenario.** If GitHub accepted a push but the connection dropped before Git reported
  success, the next run takes the "identical workflow already published" path. That path
  exits without deleting `refs/enable-ci/pending`.
- **Fix.** The ref is deleted on that path.
- **Test.** `identical-existing` now seeds the ref.

**R6-E-06 · low · Fetch into the tracking ref is not forced.**

- **Scenario.** `git fetch … refs/heads/main:refs/remotes/origin/main` is refused if GitHub's
  main was rewritten, so the script stops. This is a safe failure, and it is arguably correct
  because a rewritten main needs a human. It now ends with the "Could not fetch…" next step.
  The message does not name the rewrite case.
- **Recommendation.** Leave as is.

**R6-E-07 · info · The offline suite is not part of `scripts/verify.sh` or CI.**

- **Recommendation.** In a later round, add `bash scripts/tests/enable-ci.test.sh` to
  `verify.sh` (it runs in about 10 s and needs only git and jq).
- **Note.** Outside this task's file scope, so not changed. `scripts/ci/github-ci.yml` was not
  edited; nothing in this review showed it to be broken.

### macOS / bash 3.2 audit (c)

- No `mapfile`/`readarray`, `declare -A`, `${v,,}`/`${v^^}`, negative array indexes,
  `wait -n`, `|&`, `&>>` or `${v@Q}` in either file.
- `sed -n 's/…/p'` uses only POSIX BRE. `mktemp -d <dir>/name.XXXXXXXX` works on BSD.
  `tr -d`, `compgen -G` and here-strings are all available in bash 3.2.
- `git branch --show-current` needs Git 2.22 or later. Apple's Command Line Tools ship a
  newer version.
- This machine's `/bin/bash` and default `bash` are both 3.2.57. No bash 5 is installed, so
  the "default bash" run is also 3.2.
- `shellcheck` (Homebrew) reports nothing for either file.

## Verification

- `/bin/bash scripts/tests/enable-ci.test.sh`: 21 scenarios, all PASS (14 original + 7 new; 3 existing
  extended).
- `bash scripts/tests/enable-ci.test.sh`: all PASS.
- `shellcheck scripts/enable-ci.sh scripts/tests/enable-ci.test.sh`: clean.
- The new suite run against `09c56f1` fails at the first scenario with the misleading login
  message (R6-E-01).
- `scripts/verify.sh`: `RESULT: OK` on two consecutive runs (76 contract tests, 226 app
  tests, lint, typecheck and build). The first run, before `npm ci`, failed only because
  `app/node_modules` was missing.

### Out-of-scope observation: flaky app test (from branch 3-1, not changed here)

`app/src/lib/__tests__/r6ChainFixes.test.ts:540` and `:569` (R5-C-03, `issued_at`
serialization) are timing-dependent. One full `verify.sh` run failed with
`expected ['second','first'] to deeply equal ['first','second']`. Running the file alone
failed once in three tries. The test waits on microtask counts and a 10 ms `setTimeout`, not
on an explicit signal. Recommendation for the 3-1 owner: wait on a deferred promise that the
first `onClaim` resolves, instead of fixed ticks or timeouts. Also check that `claimName`
really chains writes per slot under load. If the ordering bug is real, it is a correctness
issue, not just a flaky test.

## Proposed DECISIONS.md line

R6: enable-ci.sh needs only git and gh (uses gh's built-in --jq, no jq), refuses to publish a CI template older than GitHub's, and ends every run with a plain DONE/STOP next step.

## Proposed MORNING.md wording (Turkish, for the owner)

CI'yi açmak için: Terminal'de proje klasöründe `git switch main` ve ardından
`scripts/enable-ci.sh` çalıştırın. Betik önce GitHub'daki son `main`'i indirir, tüm testleri
geçici bir kopyada çalıştırır (birkaç dakika sürebilir) ve yalnızca CI dosyasını yayımlar.
Sizin dosyalarınıza ve yerel `main`'inize dokunmaz. Sonunda ya `DONE:` ya da `STOP:` satırı
görürsünüz. `STOP:` satırı ne yapmanız gerektiğini tek komutla söyler (ör. `gh auth login`,
`gh auth refresh -h github.com -s workflow`, `git pull --ff-only origin main`). O komutu
çalıştırıp betiği yeniden başlatın. "Workflow mismatch" görürseniz GitHub'da zaten farklı bir
CI dosyası var demektir. Hiçbir şey değişmemiştir; bir inceleyiciye gösterin.

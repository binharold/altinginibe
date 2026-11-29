# R5: owner guide, grant prefill and one-command CI (2026-11-29)

Branch `ai-panel/47b5a601-1-4` from `main` (`1ef5fe8`). No push, no merge, no GitHub setting changed, no Sepolia transaction.

## CI

- `gh auth status` (read-only): scopes `gist`, `read:org`, `repo`. No `workflow` scope, so `.github/workflows/ci.yml` was **not** added.
- New `scripts/enable-ci.sh` for the owner, run on `main` in `~/Desktop/altinginibe`:
  1. aborts unless the branch is `main` and the tree is clean;
  2. `git fetch origin`; exits 0 with `gh run list` if `origin/main:.github/workflows/ci.yml` already exists; fast-forwards local `main` if it is only behind; aborts if diverged;
  3. `gh auth refresh -h github.com -s workflow` only if the scope is missing, then re-checks it;
  4. copies `scripts/ci/github-ci.yml` to `.github/workflows/ci.yml`;
  5. runs `scripts/verify.sh` (on failure removes the copied file, so the tree stays clean);
  6. commits (skips if already committed) and `git push origin main`, never forced;
  7. prints `gh run list --limit 3` and the Actions URL.
- Tested here: shellcheck clean; on this branch it stops at step 1 with exit 1 and changes nothing. Steps 3–7 were not run, as instructed.
- Not done by the script: the `AGENTS.md` layout row and `docs/STATUS.md`/`docs/DECISIONS.md` mentions of the staged path (listed in the `ci/enable-actions` branch's `docs/notes/ci-enable.md`). An agent updates them after CI is live.

## GRANT_DRAFT.md

Filled only facts from `docs/STATUS.md` on `main`: repo URL (marked private), app tests 183 / 19 files (was 146 / 16), Voyager links for factory, MockUSDC, vault class, E2E vault and round-1 payout tx, 35 Sepolia transactions all `SUCCEEDED`, XC-02 closed (`docs/reviews/F3-xc02-review.md`), R2 and R4 reviews, demo-video line with an `[OWNER]` link field, round-2 window in the checklist. Every personal, team, budget, target, contact and decision field stays `[OWNER: ...]`.

Seed Grant page (https://www.starknet.io/grants/seed-grants/, read 2026-11-29) still says: up to $25,000 in STRK, no stated minimum, MVP or PoC, three-month plan, KYC/KYB required, decisions in about four weeks, form at a tinyurl link (destination not resolved). Payout tranches not stated.

## MORNING.md

Rewritten in plain Turkish: what is done, seven owner steps ranked by importance (each marked "hibe için gerekli" or "isteğe bağlı", with command or clicks, success sign, time and the sentence to tell an agent), a table of every `[OWNER]` field with labelled suggestions, visibility/license/brand options with a recommendation, the `scripts/demo.sh` one-liner and open items.

## Proposed DECISIONS.md lines

- R5: CI activation is owner-run via `scripts/enable-ci.sh` (fast-forward push to `main`, never forced) because only the owner can grant the `workflow` OAuth scope.
- R5: MORNING recommends (owner decides) a public repo after a secret scan, Apache-2.0, and applying under the working name `altinginibe`; agents add no LICENSE file and change no GitHub setting.

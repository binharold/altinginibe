# Tooling notes (F0-A)

Owner: F0-A worker. Files: `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.gitignore`,
`scripts/setup.sh`, `scripts/verify.sh`, `.github/workflows/ci.yml`, this file.

## Decisions

- `setup.sh` prefers pins in `contracts/.tool-versions` (asdf if present, else the official Scarb installer and `snfoundryup`); it falls back to starkup (`curl --proto '=https' --tlsv1.2 -sSf https://sh.starkup.sh | sh`) only when no pins exist and a tool is missing.
- `setup.sh` installs/refreshes `universal-sierra-compiler` when missing, when Starknet Foundry was (re)installed, or with `SETUP_UPDATE_USC=1`, because a stale USC breaks `snforge test` after a Scarb upgrade.
- starknet-devnet falls back to `cargo install starknet-devnet --locked` when neither asdf nor starkup provides it.
- `verify.sh` takes an optional target (`all` | `contracts` | `app`) so CI jobs reuse exactly the same checks as local runs.
- `verify.sh` reports a missing app npm script (`lint`, `typecheck`, `test`, `build`) as SKIP, not FAIL, so partial merges stay green; the summary makes the skip visible.
- `verify.sh` runs `npm test -- --run` when the test script calls vitest without `run`, to avoid watch mode.
- `verify.sh` fails (does not auto-install) when `app/node_modules` is missing, to stay fast and deterministic; run `scripts/setup.sh` first.
- CI uses `software-mansion/setup-scarb@v1` and `foundry-rs/setup-snfoundry@v4` with `tool-versions: contracts/.tool-versions` when present, otherwise the actions' latest-stable default.
- CI uses Node 22 with npm cache only when `app/package-lock.json` exists (setup-node cache errors without a lockfile).
- CI has a third job running `bash -n` and shellcheck on `scripts/*.sh`; no secrets are used anywhere.
- `.gitignore` ignores `*account*.json` and `*keystore*.json` as requested; app files with such names (e.g. mock data) must use a different name.

## Status

- Done: agent files, `.gitignore`, `setup.sh`, `verify.sh`, CI workflow.
- Checked: `bash -n` and shellcheck pass on both scripts; `scripts/verify.sh` prints SKIP for contracts and app on this branch and exits 0; bad target exits 2.
- Fixture test (temporary Scarb project + fake app, deleted afterwards): unformatted Cairo → `scarb fmt --check` FAIL; failing `build` script → FAIL; vitest script → ran with `--run`; missing `typecheck` → SKIP; overall exit 1. After `scarb fmt`, contracts fmt/build/snforge test all PASS.
- Local toolchain at time of writing: scarb 2.22.0, snforge/sncast 0.65.0, universal-sierra-compiler 2.11.0 (refreshed from 2.10.3 by `setup.sh`), starknet-devnet 0.12.0, node v26.13.1.
- Branch not pushed (missing `workflow` token scope, see Morning todo). CI workflow has not run on GitHub yet; YAML parses, but `actionlint` was not available locally.

## Morning todo

- **Push blocked:** GitHub rejected the push because the OAuth token lacks the `workflow` scope (needed for any file under `.github/workflows/`). The branch `ai-panel/f0-a-tooling` is committed locally only. Fix: run `gh auth refresh -h github.com -s workflow` (browser login), then `git push -u origin ai-panel/f0-a-tooling`. Docs: https://cli.github.com/manual/gh_auth_refresh
- Check the first GitHub Actions run on branch `ai-panel/f0-a-tooling`: https://github.com/binharold/altinginibe/actions
- If action major versions are outdated (`setup-scarb@v1`, `setup-snfoundry@v4`, `actions/checkout@v4`, `actions/setup-node@v4`), bump them after checking each action's README.

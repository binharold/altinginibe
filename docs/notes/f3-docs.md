# F3-DOCS Notes: README, Demo Script, and One-Command Local Demo

## Files added

- `scripts/demo.sh` — one-command local devnet demo runner (prerequisite checks, `devnet-up.sh --seed-demo --write-app-env`, Next.js dev server on `DEMO_APP_PORT` / `3000`, prints app URL + seeded circle URLs/invite links from `contracts/target/deployments/demo-devnet.json` + persona switcher guide, cleans up devnet, app, and only self-created `app/.env.development.local` on Ctrl-C/exit).
- `README.md` — plain English overview, 7 RFP red lines mapped to concrete enforcement file paths, architecture, quickstart, repo layout, docs index, current status (sourced strictly from `docs/STATUS.md` on `main`), security model with links to `docs/reviews/`, and license placeholder.
- `docs/DEMO_SCRIPT.md` — 2:40 demo video script with scene table (timestamps, exact devnet UI actions, voiceover, captions), recording checklist, honesty note, and UI rehearsal notes.

`scripts/devnet-up.sh` required no changes (`--seed-demo`, `--write-app-env`, `--foreground` unchanged).

## Proposed `docs/DECISIONS.md` one-liners

- `2026-11-29` — **One-command demo (`scripts/demo.sh`):** devnet-only wrapper over `scripts/devnet-up.sh --seed-demo --write-app-env` + `npm --prefix app run dev` (`DEMO_APP_PORT`, default `3000`); never targets Sepolia or mainnet, and removes `app/.env.development.local` on exit only when created by that run.
- `2026-11-29` — **License placeholder (`README.md`):** no `LICENSE` file exists yet, so `README.md` states `License: to be decided by the owner` without adding a license file.

## UI rehearsal notes (`docs/DEMO_SCRIPT.md`)

Verified against the app components (`create/page.tsx`, `InviteView.tsx`, `join/[id]/page.tsx`, `FormingConfirmationPanel.tsx`, `HomeDashboard.tsx`, `WalletBar.tsx`, `messages/en.json`) and live `scripts/demo.sh` HTTP responses:

1. On `/create` in chain/devnet mode, `First round deadline date` and `Payout order` are intentionally hidden; members join via the invite link first, and the organizer proposes the order and deadlines in `FormingConfirmationPanel`.
2. In chain mode, `Set payout order & dates` in `FormingConfirmationPanel.tsx` proposes the approved members in their current approval order (there is no drag/reorder widget in chain mode yet). The demo script reflects this accurately.
3. Clicking `Share on WhatsApp` opens `https://wa.me/?text=...` in a new tab; the script notes flashing the share tab and using `Copy link` / `Preview join page` to continue the local devnet walkthrough.

## Verification results (2026-11-29)

- `shellcheck scripts/*.sh`: **CLEAN** (0 findings).
- `scripts/verify.sh`: **RESULT: OK** (28 s) — `contracts`: `scarb fmt --check`, `scarb build`, `snforge test` (`74 passed, 0 failed, 0 ignored`); `app`: `lint`, `typecheck`, `npm test` (`14 files, 136 tests passed`), `build` PASS.
- `scripts/demo.sh` end-to-end checks:
  - Prerequisite guard: verified `ERROR: app/node_modules is missing (run scripts/setup.sh)` before `scripts/setup.sh`.
  - Clean run (`DEVNET_PORT=5067 DEMO_APP_PORT=3067`): `GET /` → `200`, `GET /?circle=<active_vault>` → `200`, `GET /join/<forming_vault>` → `200`; shutdown closed both ports, removed self-created `app/.env.development.local`, and left no temp dirs in `~/.altinginibe-secrets/`.
  - Real `Ctrl-C` via `pty.fork()` (`DEVNET_PORT=5068 DEMO_APP_PORT=3068`): `GET /`, `/create`, `/invite` → `200`; `\x03` exited cleanly (`rc=130`), closed both ports, and preserved a pre-existing `app/.env.development.local`.

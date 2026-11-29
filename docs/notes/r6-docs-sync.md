# R6 · Doc sync for nav Invite (N-03) and read-only dry run of `sepolia-e2e.sh --resume`

## Part 1: Doc sync (N-03 & N-01)

- Merged `ai-panel/47b5a601-2-1` (fast-forward `1ef5fe8..db548ff`).
- Copied review reports into this branch:
  - `docs/reviews/R5-navinvite-review.md` from `ai-panel/47b5a601-2-3`
  - `docs/reviews/R5-crosscheck.md` from `ai-panel/47b5a601-2-2`
- Updated `docs/STATUS.md`:
  - Marked `R4-09` fixed in both the Round 5 integration section and the Round 4 open-items list, noting that the bottom-nav `Invite` tab now appears only for the connected organizer of a circle in the `Forming` phase and is hidden while loading, on read errors, when signed out, and after start.
  - Added one line noting the open low-priority follow-up **N-01** (nav visibility currently relies on a DOM link scan; later replace with an explicit data attribute or context).
- Updated `docs/DEMO_SCRIPT.md`:
  - Updated the viewport note and home-screen gating bullet (lines 22 and 38) so the bottom-nav `Invite` tab is documented as shown only to the connected organizer while `Forming` (hidden while loading, on read errors, when signed out, for non-organizer members, and after start). Scene table untouched.
- Checked `docs/DECISIONS.md`:
  - Line 197 already contains the nav-invite decision line from `docs/notes/r5-nav-invite.md` (added during `ai-panel/47b5a601-2-1` integration), so no duplicate line was added.
- Updated `docs/MORNING.md`:
  - Removed the struck-through sentence saying the `Invite` tab was visible to everyone (line 163) and updated it in plain Turkish to state that R4-09 is fixed and reviewed. Numbered owner steps, dates, and commands were not changed.

## Part 2: Read-only dry run of `scripts/sepolia-e2e.sh --resume`

### Static safety check (`scripts/sepolia-e2e.sh`)

Confirmed from `scripts/sepolia-e2e.sh` (identical to `/Users/akay/Desktop/altinginibe/scripts/sepolia-e2e.sh`, `diff -u` empty) that in `--resume` mode the time check happens before any state write or on-chain transaction:

- Lines 24–25: sets `mode=resume`.
- Lines 50–76: read-only `starknet_chainId` check (`SN_SEPOLIA`), mode-600 check on `~/.altinginibe-secrets/sepolia-accounts.json` (addresses only, never printed), and read-only validation of `sepolia.json`.
- Lines 122–143: acquires temporary `$state.lock` (removed by `trap` on `EXIT`), validates existing `sepolia-e2e.json` (`network == "sepolia"`, `.pending == null`), and never creates or edits `$state` when `mode == resume`.
- Line 241: skips the `round1` block.
- Lines 311–318: verifies `.round1_complete == true` and reads `.vault` (if `.round2_complete == true`, re-verifies read-only and exits 0).
- Lines 319–325: calls read-only `round_info(2)` (`sncast call`) and `starknet_getBlockWithTxHashes ["latest"]`; when `now < r2[0]`, prints `"Round 2 is not open yet..."` and `"No transactions sent."` and runs `exit 0`.
- The first state write (`sset` at line 328) and first on-chain write (`pay_round 2` at line 330) are strictly after line 325.

### Dry-run result

Executed once against the deployment checkout (`/Users/akay/Desktop/altinginibe`, where the gitignored `contracts/target/deployments/sepolia.json` and `sepolia-e2e.json` live) with `HOME=/Users/akay`:

```text
Round 2 is not open yet. Latest block time: 2026-11-29 09:37:31 UTC = 2026-11-29 12:37:31 Europe/Istanbul.
Round 2 opens at 2026-11-30 05:42:01 UTC = 2026-11-30 08:42:01 Europe/Istanbul. Rerun /Users/akay/Desktop/altinginibe/scripts/sepolia-e2e.sh --resume after that. No transactions sent.
```

Exit code: `0`. No transactions were sent, no deployment state file was modified, and nothing from `~/.altinginibe-secrets` was printed or copied.

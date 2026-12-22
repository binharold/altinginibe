# Archive (read-only)

Finished round notes and the old status history, kept for reference only.

- [STATUS-history.md](STATUS-history.md): the full `docs/STATUS.md` as it stood on 2026-11-30 (every phase and round, all Sepolia transaction tables), copied verbatim; only relative links were adjusted for this folder. A dated appendix at its end keeps text later removed from `docs/STATUS.md`: every later removal or replacement is copied there verbatim in its own dated subsection (latest: the 2026-12-01 general cleanup after PR #20, with the long "Current state" bullets and the PR #18 and #19 result lines).
- [MORNING-history.md](MORNING-history.md): the old full `docs/MORNING.md` as of 2026-11-30, then later status sections in their own dated parts (latest: the 2026-12-01 evening status, moved in the general cleanup), copied verbatim; only relative links were adjusted.
- [notes/](notes/): per-round worker notes from finished phases and rounds (F2, F3, R3, R5, R6, R7), plus the owner's Turkish STRK20 private-mode report [notes/YAPTIKLARIM.md](notes/YAPTIKLARIM.md), the F3 grant source and number audit [notes/f3-grant.md](notes/f3-grant.md) and the 2026-11-29 Sepolia read check [notes/sepolia-passkey-and-ui.md](notes/sepolia-passkey-and-ui.md) (all moved from `docs/` on 2026-12-01).
- [notes/netlify-hosting-2026-11-29.md](notes/netlify-hosting-2026-11-29.md) and [notes/netlify-local-smoke-2026-11-29.md](notes/netlify-local-smoke-2026-11-29.md): the 2026-11-29 Netlify research, design reviews and local smoke runs (moved from `docs/notes/` on 2026-12-20; the current short note is [../notes/netlify-hosting.md](../notes/netlify-hosting.md)).
- [research/R4_CHECKS.md](research/R4_CHECKS.md): round-4 check list, finished.
- [branches.md](branches.md): every branch checked for removal in the 2026-12-01 cleanup (still on GitHub, waiting for the owner), with its head commit, pull request and the command to restore it.

Rules:

- Do not append new work here. Current state lives in [../STATUS.md](../STATUS.md); live guides stay in [../notes/](../notes/); security reviews stay in [../reviews/](../reviews/README.md).
- Files were moved with `git mv`; nothing was deleted. Git history has everything (`git log --follow <file>`).
- Paths and line numbers inside these files describe the tree at the time they were written.

# R5 review · Bottom-nav Invite gating (branch `ai-panel/47b5a601-1-1`)

Reviewer: independent agent (not the author). Scope: `git diff main...ai-panel/47b5a601-1-1`
(commit `997a570`): `app/src/components/AppShell.tsx`, `app/src/components/navInvite.tsx`,
`app/src/lib/navInvite.ts`, `app/src/lib/__tests__/navInvite.test.ts`, `app/e2e/circle.spec.ts`,
`docs/archive/notes/r5-nav-invite.md`. No code was edited by the reviewer.

## Checklist

| Requirement | Result | Evidence |
| ----------- | ------ | -------- |
| Shown only for connected organizer of the selected circle **and** phase `Forming` | OK | Home: tab mirrors the dashboard link rendered only under `circle.phase === "Forming" && actions.canInvite` (`HomeDashboard.tsx:466-471`, `canInvite = isOrganizer && phase === "Forming"` in `homeActions.ts:155`). Invite screen: `canShowNavInvite` (`navInvite.ts:9`) on a fresh config + phase read. |
| Hidden while loading | OK | Home: no link in the DOM until details load. Invite: `InvitePermission` starts with `circle = null` and is re-keyed per `[id, address]` (`navInvite.tsx:41,45`), so a wallet switch resets to hidden. |
| Hidden on read errors | OK | `readInviteCircle` returns `null` on any throw (`navInvite.ts:19-21`); unit test covers a rejected `readPhase`. |
| Hidden when signed out | OK | `address` is `null` unless `wallet.status === "connected"` (`navInvite.tsx:21`); snapshot returns `null` and `canShowNavInvite(null, …)` is false. |
| Hidden after start | OK | Dashboard link disappears when phase leaves `Forming`; MutationObserver re-reads the snapshot. E2E asserts `toHaveCount(0)` after start (`circle.spec.ts:110`). |
| Felt-normalized address compare | OK | Reuses `sameAddress` (`homeActions.ts:80-87`, `BigInt` compare, lowercase fallback). Test: `0xABC` vs `0x000abc`. |
| No extra RPC polling / leaks | OK | No interval or event scan. One `readVaultConfig` + `readPhase` per `(id, address)` on the invite screen only. Effect cleanup sets `current = false` (`navInvite.tsx:51`); observer is disconnected in the subscribe cleanup (`navInvite.tsx:32`); subscribe is a no-op off `/` and `/invite*` and when signed out. |
| Bottom-nav safe-area layout unchanged | OK | `bottom-nav`, `bottom-nav-row`, `pb-bottom-nav` classes untouched (`AppShell.tsx:64-71`); only the grid changes from `grid-cols-3` to `grid-flow-col auto-cols-fr` (2 or 3 equal columns). `e2e/safeArea.ts` iterates over whatever links exist, so it stays valid. |
| Invite-only (red line 4) not weakened | OK | The tab only carries `/invite/<id>` (vault address, already in the URL bar of anyone who joined); never the `#t=` invite token. The invite screen still shows the code only on the device that holds it. Members are asserted to see no tab (`circle.spec.ts:82`). |

Reviewer verification: `scripts/verify.sh` on this branch → `RESULT: OK` (contracts fmt/build/snforge,
app lint/typecheck/test/build). Branch 1-1 sources checked out temporarily: `navInvite.test.ts`
9/9 pass, `typecheck` clean, `lint` 0 errors (2 pre-existing warnings, also on `main`). Browser e2e
was not re-run by the reviewer (the author's note reports it passing).

## Findings

| ID | Severity | File:line | Scenario | Fix |
| -- | -------- | --------- | -------- | --- |
| N-01 | low | `app/src/components/navInvite.tsx:24,34` | Gating is derived from the DOM: on `/` *any* `a[href^="/invite/"]` inside `<main>` enables the tab, on `/invite*` *any* `a[href^="/?circle="]` picks the circle. A future link with that prefix (e.g. a member row or a "share" shortcut visible to members) would silently show the tab to non-organizers. No leak today (only one such link each: `HomeDashboard.tsx:471`, `InviteView.tsx:280`), and the tab never carries the invite token. | Mark the source links explicitly (e.g. `data-nav-invite` attribute and select on it), or expose `canInvite` + circle id through a small context instead of DOM scraping. Can be a follow-up. |
| N-02 | info | `app/src/components/navInvite.tsx:46-52` | On the invite screen the phase is read once. If the circle is started from another device while the organizer stays on `/invite/<id>`, the tab stays until navigation. Harmless (it links to the page already open), and avoids polling as required. | None needed; document only. |
| N-03 | info | `docs/STATUS.md:27`, `docs/DEMO_SCRIPT.md:38`, `docs/DECISIONS.md` | Branch fixes R4-09 but STATUS/DEMO_SCRIPT still say "Invite tab visible to everyone", and the DECISIONS line is only proposed in `docs/archive/notes/r5-nav-invite.md`. | Integrator: mark R4-09 fixed in STATUS, update DEMO_SCRIPT line 38, append the proposed DECISIONS line. |

No critical, high or medium findings.

## Verdict

**merge OK.** N-01 is a low-severity robustness follow-up; N-03 is a docs step for the integrator
at merge time.

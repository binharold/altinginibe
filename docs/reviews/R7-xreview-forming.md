# R7 Cross-Review: Forming UI (U-2, O-2, T-2, T-5)

- **Reviewer account:** Antigravity (R7 cross-review worker on branch `ai-panel/e95d89ce-2-4`; different account from the author)
- **Reviewed branch / commit:** `ai-panel/e95d89ce-1-4` @ `d52736e` (author: `antigravity2`)
- **Scope:** Forming order/date editor, re-propose flow, Forming cancel dialog, O-2/T-2 identity badges and warnings, client-side schedule validation against `docs/CONTRACT_INTERFACE.md`, DST handling, accessibility, and `docs/archive/notes/r7-forming-ui.md`.
- **Method:** Full code review of all files in `d52736e` against the owner audit (`docs/reviews/R7-owner-audit.tr.md`, sections U-2, O-2, T-2, T-5) and `contracts/src/circle_vault.cairo` (`validate_schedule`, `start`, `cancel`), followed by targeted fixes and unit tests.

## Owner requirement matrix

| Owner requirement | Status | Evidence (`file:line`) |
|---|---|---|
| Chain-mode order up/down, date picker, re-proposing | **Met** | `app/src/components/forming/OrderScheduleEditor.tsx:241-304`, `app/src/components/FormingConfirmationPanel.tsx:166-184`, `app/src/components/FormingConfirmationPanel.tsx:252-277`, `app/src/components/FormingConfirmationPanel.tsx:314-326` |
| `set_payout_order` and `cancel` call the real service (`circleService.setPayoutOrder` / `cancelCircle`) | **Met** | `app/src/components/FormingConfirmationPanel.tsx:95`, `172-177`, `570-577`; backed by `app/src/lib/chain/starknetCircleService.ts:883-887`, `903-905` |
| Cancel button visible ONLY to the organizer, ONLY during Forming | **Met** | `app/src/components/HomeDashboard.tsx:505`, `app/src/components/FormingConfirmationPanel.tsx:547`, `570`; `app/src/components/forming/formingModel.ts:93-98` (`canShowCancelCircle`) |
| Client-side validation matches `BAD_SCHEDULE` rules in `docs/CONTRACT_INTERFACE.md` (strictly increasing, weekly `[7d-1h, 7d+1h]`, monthly `[28d-1h, 31d+1h]`, first deadline in `[24h, max spacing]`) | **Met** | `app/src/lib/schedule.ts:452-546` (`validateProposalDeadlines`); verified against `contracts/src/circle_vault.cairo:376-392`, `606-609`; exact inclusive boundary tests added in `app/src/lib/__tests__/formingPanel.test.ts:190-255` |
| Dates use circle's home IANA timezone and also show viewer's local time; DST transitions correct | **Met** (after R7-XF-02 & R7-XF-04) | `app/src/components/forming/OrderScheduleEditor.tsx:210-212`, `278-320`; `app/src/components/FormingConfirmationPanel.tsx:338-371`; DST round-trip & viewer-time tests added in `app/src/lib/__tests__/formingPanel.test.ts:257-320` |
| After re-proposing, "everyone must confirm again" message appears | **Met** (after R7-XF-01) | Pre-submit note in `app/src/components/forming/OrderScheduleEditor.tsx:180-187`; post-submit `role="status"` banner (`repropose-confirm-again-notice`) added in `app/src/components/FormingConfirmationPanel.tsx:184-194`, `288-296` |
| Short address and Verified/Unverified badge next to every name in BOTH organizer approval and member confirmation screens | **Met** | `app/src/components/forming/MemberIdentityBadge.tsx:15-71`; rendered in order list (`FormingConfirmationPanel.tsx:354`), editor (`OrderScheduleEditor.tsx:245`), and pending requests (`FormingConfirmationPanel.tsx:477`) |
| "Do you know this person?" warning before approval & confirmation | **Met** | `app/src/components/FormingConfirmationPanel.tsx:413-419` (`confirm-identity-warning`) and `462-470` (`approval-identity-warning`); `app/messages/en.json:134-135` |
| Warning when an unverified member is placed first in the order (both proposing & confirming) | **Met** | `app/src/components/forming/OrderScheduleEditor.tsx:189-197` (`slot-one-unverified-propose-warning`) and `app/src/components/FormingConfirmationPanel.tsx:420-428` (`slot-one-unverified-confirm-warning`) |
| Accessibility: aria labels, keyboard usability | **Met** (after R7-XF-04) | 44x44px reorder buttons with `aria-label` (`OrderScheduleEditor.tsx:247-269`), descriptive address reveal `aria-label` + `aria-controls` (`MemberIdentityBadge.tsx:50-66`), `role="alertdialog"` + `aria-describedby` + `Escape` close (`CancelCircleDialog.tsx:32-47`) |
| No personal home-directory paths or local file URI links in `docs/archive/notes/r7-forming-ui.md` | **Met** | Verified clean via grep across `docs/archive/notes/r7-forming-ui.md` and all forming UI files |

## Findings

### R7-XF-01 (Medium) — Post-re-propose "everyone must confirm again" banner disappeared on submit
- **Location:** `app/src/components/FormingConfirmationPanel.tsx:166-176`, `app/src/components/forming/OrderScheduleEditor.tsx:178-185`
- **Issue:** `reproposeResetNote` was rendered only inside `OrderScheduleEditor` while editing. As soon as `setPayoutOrder` succeeded, `setEditingOrder(false)` unmounted the editor and no post-submit message remained to confirm that the order version bumped and everyone must confirm again.
- **Status:** **Fixed** — Added `reproposedBanner` state in `FormingConfirmationPanel.tsx` when `hasProposedOrder` was true prior to `setPayoutOrder`, rendering a `role="status"` banner (`data-testid="repropose-confirm-again-notice"`) with `forming.reproposeSuccessNotice` ("Order v{version} proposed. All previous confirmations were cleared — everyone must confirm again before the circle can start.").

### R7-XF-02 (Medium) — Missing DST transition and monthly/weekly boundary unit tests
- **Location:** `app/src/lib/__tests__/formingPanel.test.ts:84-197`
- **Issue:** The original test suite checked `unixSecondsToZonedDateTimeStrings` / `zonedDateTimeStringsToUnixSeconds` only on a single non-DST date (`2027-03-01`) and did not assert exact inclusive weekly `[7d-1h, 7d+1h]` or monthly `[28d-1h, 31d+1h]` bounds, DST spring-forward/fall-back transitions, nonexistent spring-forward gap hours, or dual home/viewer time rendering across DST.
- **Status:** **Fixed** — Added tests in `app/src/lib/__tests__/formingPanel.test.ts` covering exact weekly and monthly inclusive bounds (`min-1`, `min`, `max`, `max+1`), `Europe/London` spring-forward, `America/New_York` fall-back and spring-forward gap hour (`02:30` -> `03:30`), and `formatDeadlineForViewer` across BST.

### R7-XF-03 (Low) — Unhandled rejection in `handleResetDates` on RPC error
- **Location:** `app/src/components/forming/OrderScheduleEditor.tsx:157-169`
- **Issue:** `handleResetDates` awaited `onFetchSuggestedDeadlines()` (which calls `circleService.getChainTime()` in chain mode) inside `try ... finally` with no `catch`, causing an unhandled promise rejection and no user-facing error if the RPC failed.
- **Status:** **Fixed** — Added `catch (err)` calling an `onResetError` callback wired in `FormingConfirmationPanel.tsx` to set `errorKey` (`err instanceof CircleTxError ? err.key : "NETWORK"`).

### R7-XF-04 (Low) — Accessibility and timezone clarity gaps in forming subcomponents
- **Location:** `app/src/components/forming/CancelCircleDialog.tsx:32-44`, `app/src/components/forming/MemberIdentityBadge.tsx:48-62`, `app/src/components/forming/OrderScheduleEditor.tsx:203-318`
- **Issue:**
  1. `CancelCircleDialog` used `role="dialog"` + `aria-modal="true"` on an inline non-modal card without `aria-describedby` or `Escape` key handling.
  2. `MemberIdentityBadge` set `aria-label={t("tapToRevealAddress")}` on the address toggle button, overriding the visible short address and omitting the member name for screen readers, and omitted `aria-controls`.
  3. `OrderScheduleEditor` placed the home timezone only in `aria-label` on date/time inputs with no visible caption directly in the editor.
- **Status:** **Fixed** — Switched `CancelCircleDialog` to `role="alertdialog"` with `aria-describedby` and `Escape` dismissal; updated `MemberIdentityBadge` to include `{name}` and `{address}` in `aria-label` plus `aria-controls`; added visible `forming.editorTimezoneHint` in `OrderScheduleEditor`.

### R7-XF-05 (Info) — Personal path check in `docs/archive/notes/r7-forming-ui.md`
- **Location:** `docs/archive/notes/r7-forming-ui.md`
- **Issue:** Audited for personal home-directory paths or local file URI links.
- **Status:** **Not an issue** — Zero personal paths or local file URI links found.

## Changes needed outside my files

- None. (Server-side duplicate display-name rejection in metadata API is handled in the separate metadata branch.)

## DECISIONS lines

- None needed for forming UI review fixes (all fixes stay within existing contract interface and R7 design).

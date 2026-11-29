# R7 Forming UI — Order/Date Editor, Cancel, and Identity Warnings (U-2, O-2, T-2)

## Changes

- **`app/src/lib/schedule.ts`**: Added `unixSecondsToZonedDateTimeStrings`, `zonedDateTimeStringsToUnixSeconds`, `validateProposalDeadlines`, `FIRST_DEADLINE_CLOSE_WARNING_SECONDS`, and `formatCountdown` to convert per-round deadlines to/from the circle's home IANA timezone, enforce `docs/CONTRACT_INTERFACE.md` rules (count, strictly increasing dates, 24h minimum lead time for round #1, weekly/monthly spacing bounds), and flag close start cutoffs with a countdown.
- **`app/src/components/forming/formingModel.ts`**: Added pure helpers for address matching, short address formatting (`0x1234…abcd`), immutable list reordering, `Member.nameVerified` / `nameSource` badge derivation, slot-1 unverified checks, organizer-first-slot tip checks, Forming-only organizer cancel gating, and initial draft order/deadline builders for both chain and demo/mock modes.
- **`app/src/components/forming/MemberIdentityBadge.tsx`**: Renders member display name, Verified/Unverified badge (with source-specific tooltip), and short address (`0x1234…abcd`) with full address on hover (`title`) and tap-to-reveal for mobile.
- **`app/src/components/forming/OrderScheduleEditor.tsx`**: Organizer order and per-round date/time editor for Forming. Provides accessible, keyboard-usable 44×44px up/down reorder buttons, home-timezone date/time pickers with viewer local time beside each round, "Fill later rounds from #1" and "Reset to suggested dates" helpers, live validation errors, close-deadline countdown warning, slot-1 unverified warning, organizer late-slot hint, and re-propose confirmation-reset note.
- **`app/src/components/forming/CancelCircleDialog.tsx`**: Confirmation dialog explaining that `cancel()` permanently moves the circle to the terminal `Cancelled` state during Forming with no funds collected, wired to `circleService.cancelCircle`.
- **`app/src/components/FormingConfirmationPanel.tsx`**: Integrated the order/date editor (for initial proposal and re-proposing), `CancelCircleDialog` (organizer-only in Forming), `MemberIdentityBadge` on all order and pending-request rows, "Do you know this person? Check by phone before approving." before pending approvals, "Do you know everyone in this order?" before order confirmation, and slot-1 unverified warnings for both proposing and confirming. Preserved demo/mock mode and persona switching.
- **`app/messages/en.json`**: Appended new English copy keys strictly at the end of the `forming` namespace.

## Tests

- **`app/src/lib/__tests__/formingPanel.test.ts`**: Added unit tests covering `reorderList`, home-timezone date/time round-trips, `validateProposalDeadlines` (count, invalid timestamps, strictly increasing, T-5 24h boundary and close-deadline countdown warning, first-too-far, weekly/monthly spacing), `formatCountdown`, `formatShortAddress`, `getMemberVerificationInfo`, every O-2/T-2 warning condition in `getFormingWarnings`, `canShowCancelCircle` (Forming + organizer only), and chain/mock draft initialization.
- Verified with full `scripts/verify.sh` (contracts + app lint, typecheck, unit tests including `i18n.test.ts`, and Next.js production build).

## Decisions

- Show the "Do you know this person? Check by phone before approving." and "Do you know everyone in this order?" warnings inline directly above the Approve and Confirm actions (without adding blocking extra-click modals) so the warnings remain prominent while keeping single-click E2E flows in `app/e2e/circle.spec.ts` intact.
- Warn with a live countdown (`FIRST_DEADLINE_CLOSE_WARNING_SECONDS`) when fewer than 12 hours remain before the contract's 24-hour `start()` cutoff (`first_deadline - 86400 - now <= 12h`), and show an expired-cutoff error if the window has already passed.
- Treat a member as Verified only when `nameVerified === true` and `nameSource !== "unverifiable"`, displaying an Unverified badge (with source-specific tooltip) otherwise, including when an unverified member is placed in slot #1.
- Allow the organizer to edit and re-propose order/dates in Forming in both chain mode and demo/mock mode, keyed by roster/version/deadlines so draft state resets cleanly without `useEffect` state mutations.

## Finding status

- **U-2**: **Fixed** — Organizer can reorder approved members with accessible mobile-friendly up/down controls, edit per-round dates/times in the circle's home timezone with viewer local time beside each row, validate against interface rules (including the 24h lead-time rule and countdown warning), re-propose with a confirmation-reset notice, and cancel the circle in Forming via a confirmation dialog calling `circleService.cancelCircle`.
- **O-2 (UI part)**: **Fixed** — Approval and order-confirmation screens display short addresses (`0x1234…abcd`, full address on hover or tap), Verified/Unverified badges from `Member.nameVerified` and `nameSource`, pre-approval ("Do you know this person? Check by phone before approving.") and pre-confirmation ("Do you know everyone in this order?") warnings, and slot-1 unverified warnings. (Server-side duplicate-name enforcement in metadata API is outside this UI slice.)
- **T-2**: **Fixed** — Unverified member in slot #1 triggers an explicit warning both to the organizer while proposing/reordering and to members before confirming the order, alongside an optional tip encouraging organizers to take a later slot.

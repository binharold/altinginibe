# R7 Payment Reminders — Calendar (.ics) and WhatsApp (8a)

## Design

- **`app/src/lib/reminders.ts`** (pure, browser-only logic, no server or email):
  - `getNextDueRoundForMember(details, memberAddress)`: Finds the earliest upcoming unpaid round (`>= currentRound`) owed by a connected member in an `Active` circle, skipping settled/forfeited rounds, the member's own payout slot, already-paid rounds, and rounds exempt after an Active exit (`r >= exitEffectiveRound`). Returns `null` outside `Active`, for non-members, or when no future contribution is due.
  - `buildRoundReminderIcs(input)`: Generates an RFC 5545 `.ics` file for a single round:
    - Strictly CRLF (`\r\n`) line endings with trailing CRLF.
    - `foldIcsLine`: Folds lines at 75 UTF-8 octets (counting the leading space on continuation lines) without splitting multi-byte UTF-8 characters.
    - `escapeIcsText`: Escapes `\`, `;`, `,`, and newlines in `SUMMARY` and `DESCRIPTION`.
    - `DTSTART` / `DTEND` (`+30m`) / `DTSTAMP` formatted in UTC (`YYYYMMDDTHHMMSSZ`) directly from the on-chain Unix deadline.
    - Stable `UID`: `<lowercase-vault>-round-<round>@altinginibe.app`.
    - `VALARM` with `ACTION:DISPLAY` and `TRIGGER:-P1D` (1 day before the deadline).
    - `SUMMARY` and `DESCRIPTION` include the circle name, formatted amount + token symbol, round number, deadline in the circle's home IANA timezone, and the grace period note.
  - `buildWhatsAppReminderUrl(input)` / `buildWhatsAppReminderText(input)`: Reuses `buildWhatsAppShareUrl` from `app/src/lib/share.ts` to produce `https://wa.me/?text=...` with circle name, round, amount, deadline + home timezone, and grace period note.
  - **Privacy / red-line guard (`buildSafeCirclePageUrl`)**: Only includes `${origin}/?circle=${encodeURIComponent(circleId)}` (stripping any path, query params, or `#t=...` invite fragment). Neither `.ics` nor WhatsApp text ever receives or emits the invite code, member addresses, organizer address, or member list.
- **`app/src/components/PaymentReminderCard.tsx`** & **`app/src/components/HomeDashboard.tsx`**:
  - Shown on the home dashboard for an `Active` circle whenever the signed-in member has an upcoming due round (`nextDueRound !== null`).
  - **Add to calendar (.ics)**: Generates a `Blob` (`text/calendar;charset=utf-8`) and downloads it completely client-side via `URL.createObjectURL` / `URL.revokeObjectURL`.
  - **WhatsApp reminder**: External link (`target="_blank" rel="noopener noreferrer"`) to `https://wa.me/?text=...`.
- **`app/messages/en.json`**:
  - Added the new `reminders` namespace (all existing keys preserved untouched).

## Tests

- **`app/src/lib/__tests__/reminders.test.ts`** (10 tests):
  - RFC 5545 escaping (`\`, `;`, `,`, `\n`, `\r\n`, `\r`).
  - 75-octet UTF-8 line folding (ASCII + multi-byte Turkish, Urdu, Arabic, and 4-byte emoji) with exact unfold round-trip.
  - UTC `DTSTART` / `DTEND` / `DTSTAMP` formatting and case-insensitive stable `UID`.
  - Full `.ics` validation: CRLF-only endings, `<= 75` octets per line, `VALARM` with `TRIGGER:-P1D`, grace period note, safe circle URL.
  - DST transitions (`Europe/London` GMT -> BST) verifying exact UTC `DTSTART` shift (`12:00Z` -> `11:00Z`) while preserving `12:00 PM` local wall time.
  - WhatsApp URL encoding with special characters (`&`, `?`, `%`).
  - Explicit no-leak assertions verifying `#t=...`, `inviteCode`, organizer/member addresses, and member names never appear in `.ics`, WhatsApp text, or encoded/decoded WhatsApp URLs — even when a dirty invite URL with `#t=...` is passed as `appOrigin`.
  - `getNextDueRoundForMember` across Active/Forming/Completed, recipient skip, paid skip, exited-member exemption, and non-members.
  - Filename sanitization (`buildReminderFilename`).

## Limits

- Reminders cover the member's **next due round** one at a time (no recurring `RRULE`, because on-chain deadlines are explicit per-round timestamps that may clamp month-end dates and cross DST boundaries).
- Calendar export relies on browser `Blob` download; push notifications and email reminders are intentionally out of scope for MVP (no server-side user email store).

## Changes needed outside my files

- None.

## DECISIONS lines

- `D-R7-8a: Payment reminders generate single-round RFC 5545 .ics files (30m block, UTC DTSTART/DTEND, -P1D VALARM) and wa.me links purely in the browser for the signed-in member's next due round, stripping any #t= invite fragment and omitting all member addresses/lists.`

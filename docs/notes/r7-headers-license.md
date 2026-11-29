# R7 browser headers, country gate and license

## Changes

The Next.js catch-all header rule covers application routes. Netlify mirrors the seven header values for static files. The country gate adds them directly to its own redirect and API denial responses. Netlify documents that custom CDN headers apply to files in its backing store and that functions and edge functions must supply headers on the responses they generate. [Netlify custom headers](https://docs.netlify.com/manage/routing/headers/#limitations)

The installed Controller 0.13.16 defines the keychain, profile and API origins in `@cartridge/controller/src/constants.ts`. Its keychain iframe delegates WebAuthn creation and authentication in `src/iframe/security.ts`. The parent Permissions Policy allows both operations for the app and the keychain origin.

## Tests

Full verification passed all eight checks, including 76 contract tests and 291 app tests. A local production Next.js server returned all seven expected headers on a page (200), a country redirect (307), and a blocked API request (451).

- The header tests check the Next.js catch-all rule, the Netlify CDN mirror, the WebAuthn origins, the enforced policy and extraction of a custom RPC origin.
- Country-gate tests cover blocked and exempt Next.js paths and the headers on Netlify 307 and 451 responses.
- The license body matches the MIT clauses shipped with Next.js, ignoring line wrapping. The copyright notice names the project contributors.
- A targeted tracked-file scan found zero personal Mac home paths, worktree paths or occurrences of the local username. The requested case-insensitive regex scan also matches historical branch references and a lowercase URL segment in the Turnkey documentation link.

## Decisions

- CSP is Report-Only until the passkey flow is tested on a phone. The three directives that restrict embedding, base URLs and plug-ins are already enforced.
- The static policy includes the documented Sepolia RPC and local devnet origins. Next.js also includes the origin from `NEXT_PUBLIC_STARKNET_RPC_URL`. When changing the hosted RPC, update the static source list and its TOML mirror.
- The broader policy has no remote reporting endpoint. Verify passkey creation and sign-in on a phone against an HTTPS Netlify preview before enforcing it.

## Finding status

| Finding | Status | Evidence |
| --- | --- | --- |
| O-3, missing headers | Fixed | Both hosting configurations lacked the headers. Application, CDN and country-gate responses now supply them. |
| D-2 | Fixed | The shared gate had a prefix exemption for the entire Next.js namespace. It now exempts static assets under `/_next/static/` and the exact image endpoint. |
| D-7 | Fixed | Removed the personal paths from both notes and the local Git identity from the review. |
| LICENSE | Fixed | Added the standard MIT license at the repository root. |

## Owner action

git commit history still has author name/email metadata; removing it needs a history rewrite + force-push (banned for agents); owner decides before making the repo public.

## Cross-review addendum (R7 X)

Reviewed in `docs/reviews/R7-xreview-server-headers.md`. Changes:

- `https://static.cartridge.gg` was added to the report-only `connect-src` and `img-src` (H-2).
- `/icons` is exempt only as `/icons/` (H-3).
- New tests:
  - parity between the toml `excludedPath` and the allowed paths
  - a single `[[headers]]` rule
  - Cartridge WebAuthn delegation, checked against the installed controller bundle

# White-label guide

The StarkWare RFP describes this app as "a white-label rail for the companies that survived": a licensed single-country circle company keeps its users, its brand and its home license, and the international circle runs on a vault the organizer holds, so the company never touches the pooled money.

This page covers what a partner can change today without touching the code. Everything else stays the same for every deployment.

## What a partner sets

Both settings are read when the app is built. See `app/.env.example`.

| Setting | Example | Effect |
|---|---|---|
| `NEXT_PUBLIC_BRAND_NAME` | `Oraan Circles` | Product name in the header, browser tab, home-screen app (`/manifest.webmanifest`), blocked page, invite warnings and calendar reminders. It must be 1 to 40 characters: letters of any script, digits, spaces and `. ' & -`. Leave it empty to use the default name, Crewturn (the same in every language). An invalid value falls back to the default. |
| `NEXT_PUBLIC_BRAND_COLOR` | `#1d4ed8` | Primary colour, which becomes the app's accent. The other shades are mixed from it. It must be `#rrggbb`; anything else falls back to the default `#0f766e`. |

A partner can also:
- replace the app icons in `app/public/icons/`;
- choose its own domain;
- set the blocked-country list (`BLOCKED_COUNTRIES`, see `docs/DEPLOY.md`). A valid list replaces the default `IN,GH,ZA`, so a partner must keep those three and add the countries its own legal review requires.

## What never changes

These are the red lines in `AGENTS.md`:
- **No custody.** The partner never holds or moves the pooled money and has no admin key, sweep or rescue path. The vault contracts are the same for every partner.
- **Flat software fee.** A partner may charge a flat software fee, never a percentage of the pot.
- **Payout order is fixed by the group.**
- **Invite-only.** There is no public list, search or matching of circles.
- **No bidding, yield, interest or convertible points.**
- **Country blocking.** India, Ghana and South Africa are blocked by default; the RFP calls this list a start, not a complete map.

## What the partner brings

- **Licensed bank-to-digital-dollar conversion and identity checks** in its own country (see `docs/RAMPS.md`). This app does not provide them.
- **Its own legal review** for each country it serves (see `docs/LEGAL_QUESTIONS.md`).
- **Its own hosting account and environment values** (network, factory address, metadata store), following `docs/DEPLOY.md`.

## Partner client and ramp partner

- A partner's own app or backend can use the typed partner client (`app/src/lib/partner`, API version 2). It offers pinned reads, unsigned calls that the member's wallet signs, and a check for a record a member chose to share: [PARTNER_SDK.md](PARTNER_SDK.md).
- A licensed ramp partner plugs into the ramp rail (`NEXT_PUBLIC_RAMP_PROVIDER`): [RAMPS.md section 5](RAMPS.md#5-app-integration-applibramps-2026-12-02).

## Not covered yet

The following are not configurable yet:
- per-partner fonts or layouts;
- a partner logo inside the header (the round mark uses the brand colour);
- translated legal pages.

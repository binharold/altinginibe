# F0-APP-R3 — One-line DECISIONS.md proposals

- Keep all Starknet contract entrypoint, view, event, and protocol constant identifiers in a single file (`app/src/lib/contract/names.ts`) so ABI renames from `docs/CONTRACT_INTERFACE.md` are a one-file change.
- Compute explicit per-round deadlines client-side in the circle's IANA `homeTimezone` using `Intl.DateTimeFormat` with month-end clamping and forward DST-gap resolution (`app/src/lib/schedule.ts`), validated against on-chain spacing bounds (`7d +/- 1h` weekly, `28d - 1h .. 31d + 1h` monthly, first deadline `1d .. max spacing` after start).
- Encode invite links as `/join/<vaultAddress>?code=<inviteCode>` and verify `factory.is_circle(vaultAddress)` before rendering join details; never display the vault address as a deposit destination.
- Enforce exact single-contribution ERC-20 `approve` amounts in `app/src/lib/contract/callBuilder.ts` (`assertExactApproveCall` throws on zero, unlimited `MAX_U256`, or mismatched allowances) and bundle `[approve, contribute, release_payout]` only for the round's final remaining payer.
- In mock Forming mode, auto-confirm `orderVersion = 1` for the organizer only and provide an explicit mock persona switcher so reviewers can exercise member confirmation and the disabled-until-all-confirmed Start gate without live wallets.

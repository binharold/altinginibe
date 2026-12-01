# F3-GRANT notes: sources, open questions, number audit

Author: F3-GRANT worker, branch `ai-panel/2efaa880-1-4`, started from `main` `86f29aa`. Output: [docs/GRANT_DRAFT.md](../../GRANT_DRAFT.md).
Web pages were read only (no sign-up, login or submission). Any instructions found on them were ignored.

## Sources (accessed 2026-11-29)

| Source | URL / file | Used for |
|---|---|---|
| Starknet grants overview | https://www.starknet.io/grants/ | Link to Seed Grants program |
| Seed Grants program page | https://www.starknet.io/grants/seed-grants/ | Max amount (up to $25,000 in STRK), eligibility, KYC/KYB, 3-month plan, post-grant check-in after 3 months, evaluation criteria, ~4 weeks response, rolling applications |
| Seed Grant application link | https://tinyurl.com/starknet-seed-grants | **Not opened** (link shortener); destination and form fields UNVERIFIED |
| RFP / idea page | https://strk20.starknet.io/rfp/savings-circle-vaults | Requirements, first corridors, IN/GH/ZA "a start, not a complete map", published 2026-07-08, community idea not a funding commitment |
| Repo docs on `main` | `docs/STATUS.md`, `docs/PLAN.md`, `docs/CONTRACT_INTERFACE.md`, `docs/DECISIONS.md`, `docs/RAMPS.md`, `docs/LEGAL_QUESTIONS.md`, `docs/reviews/F0-contracts-review.md`, `docs/reviews/F1-vault-review.md`, `docs/reviews/F2-app-review.md` | All project facts |
| Code (paths cited in the RFP-fit table) | `contracts/src/*.cairo`, `contracts/tests/*.cairo`, `contracts/Scarb.toml`, `app/package.json`, `app/src/proxy.ts`, `app/src/lib/countryBlock.ts`, `app/src/lib/countryGate.ts`, `app/src/lib/share.ts`, `app/src/lib/paymasterHandler.ts`, `app/src/lib/paymasterPolicy.ts`, `app/src/lib/wallets/`, `app/src/app/api/circles/` | Existence checked with `ls`/`grep`; function names checked against `contracts/src/interfaces.cairo` |

## UNVERIFIED / open questions

1. Seed Grant **milestone/tranche payment structure**: not on the public page. Only "after KYC and signing a grant agreement, you will receive funds" and a 3-month check-in are stated.
2. Seed Grant **form questions**: not public. The draft follows the FAQ topics (overview and objectives, impact, ecosystem fit, unique value, team, use of funds).
3. Seed Grant **minimum amount**: not stated.
4. Repo is **PRIVATE** (`gh repo view` read-only, 2026-11-29). Reviewers need access; the owner decides (agents must not change GitHub settings).
5. No `LICENSE` file in the repo; the owner should decide before presenting the contracts as an open rail.
6. Phase 3 browser E2E and contract security review results: not yet on `main`; marked "in progress, to update before submission".
7. Market size: no reputable cited source gathered, so omitted.

## Number audit (every number in GRANT_DRAFT.md)

| Number in draft | Meaning | Source |
|---|---|---|
| $25,000 (in STRK) | Seed Grant maximum | https://www.starknet.io/grants/seed-grants/ |
| three months / 3 months | Plan horizon and post-grant check-in | https://www.starknet.io/grants/seed-grants/ |
| 2026-07-08 | RFP publish date | https://strk20.starknet.io/rfp/savings-circle-vaults |
| 2026-11-29 | Access / fact date | This task; `docs/STATUS.md` last updated |
| `86f29aa` | `main` commit the draft is based on | `git log` |
| 74 snforge tests | Contract tests, all passing | `docs/archive/STATUS-history.md` (Phase 2 finish step table) |
| 136 app unit tests | App tests, all passing | `docs/archive/STATUS-history.md` (Phase 2 finish step table) |
| 12/12 steps | Devnet smoke test | `docs/archive/STATUS-history.md` (Phase 2 on `main`) |
| 30-member maximum | Max circle capacity used in gas tests | `docs/archive/STATUS-history.md` (gas table), `docs/PLAN.md` 3.1 (capacity 2 to 30), `contracts/src/circle_vault.cairo` (`MAX_MEMBERS`) |
| 24 h grace | Late-payment grace window | `docs/PLAN.md` 3.4/3.5, `contracts/src/circle_vault.cairo` (`GRACE_SECONDS`) |
| 0 high, 0 medium (F1) | F1 vault review result | `docs/archive/STATUS-history.md` (Phase 1 table), `docs/reviews/F1-vault-review.md` |
| Scarb 2.22.0 | Cairo toolchain | `contracts/Scarb.toml`, `docs/archive/STATUS-history.md` |
| OpenZeppelin Cairo 4.0.1 | Dependency | `contracts/Scarb.toml` |
| IN, GH, ZA | Default blocked countries | `AGENTS.md`, `app/src/lib/countryBlock.ts` |
| UK, PK, AE/SA/QA/KW/BH/OM, PH | First corridors | `docs/RAMPS.md`, RFP page |
| F0, F1, F2; F2R-12; C-04; D11 | Review / finding / decision IDs | `docs/archive/STATUS-history.md`, `docs/DECISIONS.md`, `docs/CONTRACT_INTERFACE.md` |
| legal question 11 | Frozen pots under issuer controls | `docs/LEGAL_QUESTIONS.md` section 2 |
| 2–3 minutes | Demo video length | Owner's Phase 3 request (c) |
| Months 1/2/3, Milestones 1–3, sections 1–13 | Document structure | Task brief |

No user counts, pilot counts, success rates or market figures appear; all such targets are `[OWNER: set target]`, and all budget amounts are `[OWNER: amount]`.

## Consistency check

- `docs/STATUS.md`: test counts, Sepolia NOT deployed, open items (email login, metadata store, Playwright E2E) match.
- `docs/PLAN.md`: architecture, flows, recipient-risk options, next version (date-locked mode, STRK20 privacy) match; PLAN Phase 5 "draft ready for the owner to review and submit personally" is respected.
- `AGENTS.md`: red lines 1–7 each appear in the RFP-fit table and section 10; no mainnet; no personal data; no invented metrics.

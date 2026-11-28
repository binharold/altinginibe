# Phase 0 contract author response

The authoritative ABI and Phase 1 semantics are in [the contract interface](../CONTRACT_INTERFACE.md). Acceptance below applies to the specification. Only the registry, constructors, views, events ABI and mock token are executable in Phase 0. All thirteen lifecycle writes reject calls.

| Finding | Decision | Reason and resolution |
|---|---|---|
| F-01 | changed | Close records the debt without interacting with the token. Release runs in its own transaction so even an atomic account multicall cannot roll back settlement on a failed payout. |
| F-02 | accepted | Independent round maps accept overlapping payments. A fully funded successor waits until its predecessor settles, then closes in the same ordered advance. |
| F-03 | changed | Confirmations bind to a version covering the roster, order and dates. Only an approved Forming departure invalidates consent: allowing a pending applicant to request and leave repeatedly would let outsiders block start. |
| F-04 | accepted | Organizer-only configuration ends at start. Users retain signing authority, the paymaster sponsors only, and signer selection awaits research. |
| F-05 | accepted | The constructor enforces 2–30 and OrderSet carries a Poseidon hash. Phase 1 will measure gas at 30; protocol limits are TO VERIFY. |
| F-06 | accepted | A factory fixes its token once and passes it to every vault. |
| F-07 | accepted | The factory records successful deployments, vaults expose their deployer, and the invite client must check registry and class. |
| F-08 | accepted | Explicit calendar deadlines in the home timezone, validated spacing and first-deadline bounds replace a constant monthly duration. |
| F-09 | changed | Count active nonrecipients or zero for forfeitures. Exit starts after the latest scheduled opening so an already collecting round cannot lose its payer or recipient. |
| F-10 | accepted | Organizer may reject and remove while Forming and start with a confirmed roster below capacity. |
| F-11 | changed | Bounded roster, consent and round views plus indexed events cover the app. Actual deadlines replace a period-seconds view. |
| F-12 | accepted | An unprivileged keeper may settle and release; bounded advancement skips consecutive forfeitures in the same call. |
| F-13 | accepted | The window includes opening, excludes close and counts the deadline itself as on time. |
| F-14 | accepted | All round numbers and effective exits use u16 with zero as the unset sentinel. |
| F-15 | accepted | Off-chain invite verification plus organizer approval is the MVP. SRC-6 signed invites are a later option. |
| F-16 | accepted | The recipient is exempt from their own round and never owes a self-transfer. |
| F-17 | accepted | Collection, release and arrears each specify exact source and destination deltas and atomic rollback. |
| F-18 | accepted | Guard round bounds before arithmetic, use checked u64 timestamps and reject deadlines that overflow grace. |
| F-19 | accepted | Require snake_case ERC-20 selectors and exact single-contribution approvals. Real-token compatibility is TO VERIFY. |
| F-20 | accepted | Foundry covers review tests 1–7, including the raw event keys and all thirteen failing writes. |
| F-21 | accepted | Clients extract the deployed address from CircleCreated on the factory receipt. |
| F-22 | accepted | Document per-network factory and vault-class pins, release provenance and development-only scaffold. |
| F-23 | accepted | Client must never display a vault as a deposit address. Direct transfers are untracked and irrecoverable. |
| F-24 | deferred to Phase 1 | The contract spec fixes no refunds and an exact-amount leave disclosure. UI implementation and jurisdiction-specific counsel follow-up belong to their respective owners. |

The ordered advancement rule reconciles early full funding with strict settlement order. The latest scheduled opening defines the exit boundary even if the settlement cursor lags. Neither decision requires changing dates or refunding already collected funds. TO VERIFY items for the external researcher include issuer controls, protocol calldata/event limits and failed inner-call handling.

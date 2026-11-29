# Independent Sepolia branch review

Codex reviewed `70be062..532e363` on 29 November 2026. The deployment commit credits Claude. The local Git author field uses the shared workstation identity. The diff contains no contract changes. Review queries submitted no Sepolia transactions.

## Findings and fixes

- The account file override accepted files outside the secrets directory. Both scripts now require a direct child of the expected directory, reject symlinks and require ownership and mode 600. The local devnet seed also rejects a symlinked secrets directory. Both scripts disable shell tracing and use strict shell flags. Their chain-ID checks precede account reads and writes. Devnet also checks for a standalone node on loopback.
- A timeout while waiting for a payment receipt could trigger a second submission. The script now preserves the pending step on ambiguous outcomes, checks on-chain payment state before sending and only takes the fallback after a confirmed revert. The state lock excludes concurrent runs on the same manifest. Round 2 uses the latest block timestamp and the on-chain opening and closing times. A local harness exercised early, closed and repeated completed resumes without signing. The live round-2 outcome remains pending.
- The home screen could display the saved circle for a missing explicit vault or retain the previous vault after a read failure. The requested vault now determines the lookup and the component resets with the vault or wallet. Event scan errors propagate to the network error screen. Tests cover missing explicit vaults, failed event scans, config and read errors, block parsing and creation-block precedence. The bounded decimal parser accepts zero. Without either block hint the provider uses its existing default. An existing limitation in the shared vault pin check classifies a failed class-hash lookup as an undeployed contract, including a provider outage at that specific lookup.
- Scanned tracked paths, the reviewed diff and tracked contents for key material, environment files, account files and public secret variables. Compared local account private-key values in memory without printing them. No matches. The tracked environment template contains public configuration and server-side placeholders.
- Reconciled README, STATUS and grant claims against the test summaries, prior Phase 3 reviews, deployment manifest and receipts. The CircleVault declaration fee was 49.936035683638329088 test STRK. Corrected the published 49.70 to 49.94. The 35 receipts total 69.516208915454721168 test STRK. The roughly 169 STRK top-up is a balance inference. The sender has not been attributed. Pilot targets and budget blanks are proposals.

## Receipt evidence

All 35 hashes in STATUS returned matching transaction hashes and SUCCEEDED execution status via read-only Sepolia RPC. Three checkpoints:

| Transaction | Block | Receipt |
|---|---:|---|
| Factory deployment | 18866511 | [Voyager](https://sepolia.voyager.online/tx/0x01a39cd28c707f012d9a2b1578fe54657067097e77e6b9ea56e3597e9de7807c) |
| Demo active circle start | 18866759 | See the active_start transaction in [STATUS](../STATUS.md) |
| E2E round 1 payout | 18866946 | [Voyager](https://sepolia.voyager.online/tx/0x06a47912b6490f8feec10dfb2f8965354819449a957bb6b18461412ef6dc512a) |

Local verification passed all seven checks including 76 contract tests and 142 app tests. ShellCheck passed for every shell script in scripts/.

The separate devnet E2E run also passed smoke, deploy, seed, app integration (3 passed, 1 skipped) and the Chromium lifecycle (1 passed).

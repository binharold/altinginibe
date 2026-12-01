# R11 independent Sepolia savings script review

Codex reviewed the Claude-authored script at `306b350` against the R10 interface at `d7f8cfb`, the Cairo source and the public phase-1 receipts. The two branches merged at `2247b7f`.

**Verdict.** The corrected `--resume` is approved for this MockUSDC vault once the latest Sepolia block reaches 1796302416 (3 December 2026 at 12:53:36 UTC, 15:53:36 in Turkey). The live release remains pending.

- **Medium, fixed.** A permissionless release before the first balance snapshot blocked the remaining payment. If both members had been paid, the empty multicall also stopped verification. The script now pins both opening balances to one block. If a payout has already occurred, it uses the last phase-1 payment block and checks both savings there. It submits only outstanding releases. Completion requires both exact 10,000,000-unit gains, zero savings, an empty vault, phase 2 and round 0. Balance reads propagate failures and subtraction preserves u256 precision.
- **Info, recovery.** Each invoke records a pending marker under a manifest lock before submission. A competing release after call selection can revert the atomic multicall. On interruption or revert, reconcile the sender, calls and receipt before clearing the marker or recording a successful hash. An unrelated MockUSDC transfer during the measurement window can invalidate the exact gain check and require manual reconciliation. Fees use STRK.
- **Info, guards.** Each write checks its destination RPC for `SN_SEPOLIA`. The default floors are 20 test STRK for the organizer, 0.2 for the member and 80 for declaration. The script requires an owned, regular mode-600 accounts file and rejects symlinks at the configured directory and file. It selects only public account addresses for the manifest. Use a public declaration URL because the script logs it. The early-release probe uses only `starknet_call`.

The Cairo enum encodes Completed as felt 2. At unlock the derived phase changes and the round becomes 0. Any caller can release only the named member's recorded savings to that member. The two-call form uses the same slash separator as both successful phase-1 payment multicalls.

All 13 receipt hashes and the published addresses matched the manifest. The historical organizer savings read at block 18970392 returned 10,000,000. Offline Bash checks covered early refusal, both releases outstanding, either member already paid, both paid and completed reruns. ShellCheck, `bash -n` and `scripts/verify.sh` passed (106 contract tests, 971 app tests).

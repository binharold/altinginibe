# Branches ready for removal (checked 2026-12-04)

On the owner's request ("15i yap", 2026-12-04), every branch except `main` and the working branch
`claude/friendly-heisenberg-ogufcr` was checked for removal: 50 branches. **They are still on GitHub:**
this session's GitHub access refuses branch deletion (HTTP 403 on every one), so the owner removes
them on https://github.com/binharold/altinginibe/branches. Removing them loses nothing:

- 48 were fully merged: their head commits are part of `main`'s history (checked with
  `git merge-base --is-ancestor` on a full, unshallowed clone).
- The other two belong to the closed pull requests #11 and #14. GitHub keeps their commits as
  `refs/pull/11/head` and `refs/pull/14/head` (checked: the same commits as below).

Restore any branch from the table (needs push access):

```bash
git push origin <head commit>:refs/heads/<branch>
```

| Last commit | Branch | Head commit | In `main` | Pull request |
|---|---|---|---|---|
| 2026-11-28 | `ai-panel/eae63fec-2-1` | `1c6a9bd628d846eefa6a1621d562bdbdfdaaed9d` | yes | none |
| 2026-11-28 | `ai-panel/eae63fec-2-2` | `e44e01e4e8661e0cc38ed126cdd187e2231c0699` | yes | none |
| 2026-11-28 | `ai-panel/eae63fec-2-3` | `d956644ebee40bab9e70f6c0c90439d05d836949` | yes | none |
| 2026-11-28 | `ai-panel/eae63fec-2-4` | `62de7856097f6da34baa0192fdc261e37aa5f1ee` | yes | none |
| 2026-11-28 | `ai-panel/f0-b-docs` | `16fe076179228cc94f074b174717a160284a5475` | yes | none |
| 2026-11-28 | `ai-panel/f0-c-contracts` | `c8b790969cd893d950c6b086f81948247a9db1f7` | yes | none |
| 2026-11-28 | `ai-panel/f0-d-app` | `7a997204022c1fb687afe12a59cc9aa634df9c2e` | yes | none |
| 2026-11-29 | `ai-panel/973520a9-1-1` | `7c1e08ef93ed7094a4ad0d91c08dd3b5ce3d7704` | yes | none |
| 2026-11-29 | `ai-panel/973520a9-4-1` | `f6b435c562c6eb98d275a5ebd0923b900e8a665b` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-3-1` | `616be024692e9be7e2fdf1d842f56760c4cee318` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-3-2` | `b903994d2808a954447e7e4e6b3627846872e2c9` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-3-3` | `6b3abb4b6f6ee3101e6c55f04e6742ac1dd60be0` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-3-4` | `6f2a8a73a823fd33ecfbe68df4f1e1593fc8eff1` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-4-1` | `c5588972ca748ccb781bff85ce01a2989f982abb` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-4-3` | `4c00645d6083a074853c345c7c8540c837075bea` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-4-4` | `d6705e90153bb0ccc9a3cb79725427517c65a790` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-4-5` | `d094dc9f0b7c2d6c617c79675a820abb59b14a63` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-5-1` | `66dc312934a896c06c54d7a02fd5f2cb4551144f` | yes | none |
| 2026-11-30 | `claude/corridor-languages` | `9f4466201e379acfcef71f39ec0e06b80f6373de` | yes | #3 (merged) |
| 2026-11-30 | `claude/date-locked-savings` | `060a1c7908d345e278247f587c65a9be8607cfe4` | yes | #4 (merged) |
| 2026-11-30 | `claude/docs-refresh` | `af0de49e4b79a49f2fc2fced4a874ae68dbac324` | yes | #8 (merged) |
| 2026-11-30 | `claude/e2e-fixes` | `bda512f7948ef76999cfa393d73030771ca2ae31` | yes | #7 (merged) |
| 2026-11-30 | `claude/paymaster-account-quota` | `1a57e6cd112d07e75fabaac19bba04f7b7b84145` | yes | #6 (merged) |
| 2026-11-30 | `claude/security-review-r9` | `43ea5a3f1a35292b43b7f888c1fa555cd23254f3` | yes | #9 (merged) |
| 2026-11-30 | `claude/strk20-private-mode` | `ac28bde40db76967a2fc1e5e4e36f3d64dfba96a` | yes | #1 (merged) |
| 2026-11-30 | `claude/white-label` | `80b9080000a1e23cb004de07b631abb6d7c80346` | yes | #5 (merged) |
| 2026-11-30 | `codex/altinginibe-audit-fixes` | `bb4caaa5fcd69a897b200c46fb3cbf8a29b4e6f9` | yes | #2 (merged) |
| 2026-12-01 | `audit/code-review-fixes` | `18f5731b50ac00d223367bb4ed2d5e26c98e6b1f` | yes | #20 (merged) |
| 2026-12-01 | `brand/crewturn` | `964aecd32b905e61f781044a0c5db3669cffd78b` | yes | #19 (merged) |
| 2026-12-01 | `chore/cleanup-archive` | `577352a9519a1dabe9be614198cfa61f39dbbda8` | yes | #21 (merged) |
| 2026-12-01 | `claude/audit-2026-12-01-fixes` | `640566fc004fb9fc05f97c4dd65a53e1402ffd6e` | yes | #12 (merged) |
| 2026-12-01 | `claude/codex-findings` | `3eb71bd1cb7b8eae60dbfb77a760b00ef967cbe8` | yes | #10 (merged) |
| 2026-12-01 | `claude/r12-unique-fixes` | `56e464cea69695b1e628cc0ea7c68cc4108baddc` | yes | #16 (merged) |
| 2026-12-01 | `codex/audit-followup-dec1` | `f509eecdd3d1758ca7a29a6b6a3ed77cf48e44aa` | no | #11 (closed) |
| 2026-12-01 | `codex/security-deep-followup` | `4bc86fffec99f80a0a9d66d2c847a2e1e105cac2` | yes | #13 (merged) |
| 2026-12-01 | `redteam/security-hardening-optimizations` | `5ef9e72f3048421be26ebd1897f406694fce2cb6` | yes | #15 (merged) |
| 2026-12-01 | `security/dec1-main-review` | `1734fbe9901332fabd9c16dd6054d0b68924149d` | yes | #18 (merged) |
| 2026-12-01 | `security/deep-audit-and-optimizations` | `50bc2b0cefe1f69863f9c1c116a519b7d53f3a29` | no | #14 (closed) |
| 2026-12-01 | `ui/modern-ux-redesign` | `00694c95a1570757b87f2872a6973b8919fe3d2c` | yes | #17 (merged) |
| 2026-12-02 | `chore/remove-vercel` | `97c75f296c0513c7c6a418297e65a3be80429f88` | yes | #30 (merged) |
| 2026-12-02 | `codex/crewturn-readme` | `5c8d8384abd72e7b0816dcd74d90dbc3ad1c5b13` | yes | #24 (merged) |
| 2026-12-02 | `docs/day-2-refresh` | `9e201b07814d7fc99f155210a3e9570088874465` | yes | #29 (merged) |
| 2026-12-02 | `feature/csp-nonce-exact-once` | `46efeeda772146cdaa3210d22c8c78c2185c8ac1` | yes | #25 (merged) |
| 2026-12-02 | `feature/money-display` | `c29d0d116443660f58acf4fa2172c73cc5e7d639` | yes | #26 (merged) |
| 2026-12-02 | `feature/ramp-partner-signin` | `481ab28a6289024677f791cca1eb788ec0413a47` | yes | #27 (merged) |
| 2026-12-02 | `feature/round-keeper` | `8133252bd27d7ef2c776edcffa7bd47c5505c7bd` | yes | #23 (merged) |
| 2026-12-02 | `feature/savings-mode` | `b0cd856c5918ac288d6c45e1cad1aa2390fd7f1b` | yes | #22 (merged) |
| 2026-12-04 | `feature/vault-v2-invites` | `78a767cd95df8e776501ab54a82828bcdec3f15e` | yes | #28 (merged) |
| 2026-12-04 | `fix/audit-follow-up` | `f39dc95cd76eb3b9f8e040e7eb1cd826026b61b4` | yes | #32 (merged) |
| 2026-12-04 | `fix/security-audit-hardening` | `397d29aa1124af95cec9e31044e25311f12f644d` | yes | #31 (merged) |

The older list below (2026-12-01) is kept as history.

# Branches to archive (2026-12-01)

On the owner's request (general cleanup), every branch except `main` was checked for removal from GitHub
on 2026-12-01: 39 branches. **They are still on GitHub:** the removal was stopped by the session's safety
check and waits for the owner. Removing them would lose nothing:

- 37 of them were fully merged: their head commits are part of `main`'s history.
- The other two belong to the closed pull requests #11 and #14. GitHub keeps their commits as
  `refs/pull/11/head` and `refs/pull/14/head` (the same commits as below).
- A branch that had a pull request can also be restored from that pull request's page ("Restore branch").

Restore any branch from the table (needs push access):

```bash
git push origin <head commit>:refs/heads/<branch>
```

Tags were not used for this: this session's GitHub access allows branch pushes but refused tag pushes
(HTTP 403).

| Last commit | Branch | Head commit | In `main` | Pull request |
|---|---|---|---|---|
| 2026-11-28 | `ai-panel/eae63fec-2-1` | `1c6a9bd628d846eefa6a1621d562bdbdfdaaed9d` | yes | none |
| 2026-11-28 | `ai-panel/eae63fec-2-2` | `e44e01e4e8661e0cc38ed126cdd187e2231c0699` | yes | none |
| 2026-11-28 | `ai-panel/eae63fec-2-3` | `d956644ebee40bab9e70f6c0c90439d05d836949` | yes | none |
| 2026-11-28 | `ai-panel/eae63fec-2-4` | `62de7856097f6da34baa0192fdc261e37aa5f1ee` | yes | none |
| 2026-11-28 | `ai-panel/f0-b-docs` | `16fe076179228cc94f074b174717a160284a5475` | yes | none |
| 2026-11-28 | `ai-panel/f0-c-contracts` | `c8b790969cd893d950c6b086f81948247a9db1f7` | yes | none |
| 2026-11-28 | `ai-panel/f0-d-app` | `7a997204022c1fb687afe12a59cc9aa634df9c2e` | yes | none |
| 2026-11-29 | `ai-panel/973520a9-1-1` | `7c1e08ef93ed7094a4ad0d91c08dd3b5ce3d7704` | yes | none |
| 2026-11-29 | `ai-panel/973520a9-4-1` | `f6b435c562c6eb98d275a5ebd0923b900e8a665b` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-3-1` | `616be024692e9be7e2fdf1d842f56760c4cee318` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-3-2` | `b903994d2808a954447e7e4e6b3627846872e2c9` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-3-3` | `6b3abb4b6f6ee3101e6c55f04e6742ac1dd60be0` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-3-4` | `6f2a8a73a823fd33ecfbe68df4f1e1593fc8eff1` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-4-1` | `c5588972ca748ccb781bff85ce01a2989f982abb` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-4-3` | `4c00645d6083a074853c345c7c8540c837075bea` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-4-4` | `d6705e90153bb0ccc9a3cb79725427517c65a790` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-4-5` | `d094dc9f0b7c2d6c617c79675a820abb59b14a63` | yes | none |
| 2026-11-29 | `ai-panel/eae63fec-5-1` | `66dc312934a896c06c54d7a02fd5f2cb4551144f` | yes | none |
| 2026-11-30 | `claude/corridor-languages` | `9f4466201e379acfcef71f39ec0e06b80f6373de` | yes | [#3](https://github.com/binharold/altinginibe/pull/3) (merged) |
| 2026-11-30 | `claude/date-locked-savings` | `060a1c7908d345e278247f587c65a9be8607cfe4` | yes | [#4](https://github.com/binharold/altinginibe/pull/4) (merged) |
| 2026-11-30 | `claude/docs-refresh` | `af0de49e4b79a49f2fc2fced4a874ae68dbac324` | yes | [#8](https://github.com/binharold/altinginibe/pull/8) (merged) |
| 2026-11-30 | `claude/e2e-fixes` | `bda512f7948ef76999cfa393d73030771ca2ae31` | yes | [#7](https://github.com/binharold/altinginibe/pull/7) (merged) |
| 2026-11-30 | `claude/paymaster-account-quota` | `1a57e6cd112d07e75fabaac19bba04f7b7b84145` | yes | [#6](https://github.com/binharold/altinginibe/pull/6) (merged) |
| 2026-11-30 | `claude/security-review-r9` | `43ea5a3f1a35292b43b7f888c1fa555cd23254f3` | yes | [#9](https://github.com/binharold/altinginibe/pull/9) (merged) |
| 2026-11-30 | `claude/strk20-private-mode` | `ac28bde40db76967a2fc1e5e4e36f3d64dfba96a` | yes | [#1](https://github.com/binharold/altinginibe/pull/1) (merged) |
| 2026-11-30 | `claude/white-label` | `80b9080000a1e23cb004de07b631abb6d7c80346` | yes | [#5](https://github.com/binharold/altinginibe/pull/5) (merged) |
| 2026-11-30 | `codex/altinginibe-audit-fixes` | `bb4caaa5fcd69a897b200c46fb3cbf8a29b4e6f9` | yes | [#2](https://github.com/binharold/altinginibe/pull/2) (merged) |
| 2026-12-01 | `audit/code-review-fixes` | `18f5731b50ac00d223367bb4ed2d5e26c98e6b1f` | yes | [#20](https://github.com/binharold/altinginibe/pull/20) (merged) |
| 2026-12-01 | `brand/crewturn` | `964aecd32b905e61f781044a0c5db3669cffd78b` | yes | [#19](https://github.com/binharold/altinginibe/pull/19) (merged) |
| 2026-12-01 | `chore/cleanup-archive` | `577352a9519a1dabe9be614198cfa61f39dbbda8` | yes | [#21](https://github.com/binharold/altinginibe/pull/21) (merged) |
| 2026-12-01 | `claude/audit-2026-12-01-fixes` | `640566fc004fb9fc05f97c4dd65a53e1402ffd6e` | yes | [#12](https://github.com/binharold/altinginibe/pull/12) (merged) |
| 2026-12-01 | `claude/codex-findings` | `3eb71bd1cb7b8eae60dbfb77a760b00ef967cbe8` | yes | [#10](https://github.com/binharold/altinginibe/pull/10) (merged) |
| 2026-12-01 | `claude/r12-unique-fixes` | `56e464cea69695b1e628cc0ea7c68cc4108baddc` | yes | [#16](https://github.com/binharold/altinginibe/pull/16) (merged) |
| 2026-12-01 | `codex/audit-followup-dec1` | `f509eecdd3d1758ca7a29a6b6a3ed77cf48e44aa` | no | [#11](https://github.com/binharold/altinginibe/pull/11) (closed) |
| 2026-12-01 | `codex/security-deep-followup` | `4bc86fffec99f80a0a9d66d2c847a2e1e105cac2` | yes | [#13](https://github.com/binharold/altinginibe/pull/13) (merged) |
| 2026-12-01 | `redteam/security-hardening-optimizations` | `5ef9e72f3048421be26ebd1897f406694fce2cb6` | yes | [#15](https://github.com/binharold/altinginibe/pull/15) (merged) |
| 2026-12-01 | `security/dec1-main-review` | `1734fbe9901332fabd9c16dd6054d0b68924149d` | yes | [#18](https://github.com/binharold/altinginibe/pull/18) (merged) |
| 2026-12-01 | `security/deep-audit-and-optimizations` | `50bc2b0cefe1f69863f9c1c116a519b7d53f3a29` | no | [#14](https://github.com/binharold/altinginibe/pull/14) (closed) |
| 2026-12-01 | `ui/modern-ux-redesign` | `00694c95a1570757b87f2872a6973b8919fe3d2c` | yes | [#17](https://github.com/binharold/altinginibe/pull/17) (merged) |

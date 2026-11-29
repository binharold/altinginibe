# Phase 3 Contract Security Review Notes (`F3-SEC`)

## Decision one-liners for `docs/DECISIONS.md`

- `2026-11-29 | contracts | Phase 3 independent security review (F3-contract-security-review.md): 0 High, 0 Medium; applied local defense-in-depth in settle_round (F3C-01/F1-04), cached contribution in close_round netting loop (F3C-02/F1-02), and added fast-fail INVALID_CONFIG check in CircleFactory::create_circle (F3C-03) with zero ABI changes.`

## Updated Class Hashes (`scarb 2.22.0` / `sncast utils class-hash`, identical in `dev` and `release`)

- `CircleVault`: `0x0168e23a400cdb271fd4f48d61ac29d0e313cce851c9385bc1c5dd712f41a75f`
- `CircleFactory`: `0x03e20c2a8dd2c53ffe25cf550c410dd5bb0adb608f07ddae839d4694c17eb1a4`
- `MockUSDC`: `0x0742d7d7e61bb81a2aac436d0e88f5ff71bee51162342e370f37cc3547dcc190` (unchanged)

## Gas Table Changes (`contracts/tests/gas.cairo`, 30 members, Sierra gas)

| Benchmark | Before (`86f29aa`) | After (`edcda0c`: F3C-01 settlement guard + F3C-02 cache) | Delta |
|---|---:|---:|---:|
| `settle_round(15) + drain 15 full rounds + 225 nettings + Completed` | 166,658,920 | 137,425,530 | -29,233,390 (-17.5%) |
| `settle_round(1) + drain 29 full rounds + 29 nettings + Completed` | 105,258,530 | 101,353,240 | -3,905,290 (-3.7%) |
| `contribute + 29 netted debts + Completed` | 20,974,430 | 17,205,980 | -3,768,450 (-18.0%) |
| `set_payout_order(30, replacing)` | 16,770,062 | 16,770,062 | 0 |
| `contribute + 28 skips + Completed` | 10,382,690 | 10,382,290 | -400 |
| `start(30)` | 4,951,320 | 4,951,320 | 0 |
| `leave recomputing 28 future rounds` | 4,650,060 | 4,650,060 | 0 |
| `contribute closing a 29-payer round` | 3,366,380 | 3,366,480 | +100 |
| `release_payout(29 x max u128)` | 1,843,050 | 1,843,050 | 0 |

The after column includes both fixes. The F3C-02 cache lowers gas, while the F3C-01 settlement guard adds gas: per the isolated revert measurements in `docs/reviews/F3-fix-crosscheck.md` (XC-03), the guard alone adds 63,260 Sierra gas to the first row (137,362,270 without it), so the cache alone saves 29,296,650 there.

All benchmarks remain well below the 500,000,000 Sierra gas test budget (max 27.5%).

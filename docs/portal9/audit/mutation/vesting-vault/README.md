# Vesting vault V4: mutation lists and results

Design §F.2 V4 (`VAULT_AND_LANE_REMOVAL_DESIGN.md`), run in the test-hardening window of 2026-10-12.

| File | What |
|---|---|
| `vault.json` | 58 mutants of `src/ArgusV6VestingVault.sol`: release math (`vestedAt` / `releasable`, the exact last-tranche remainder), `released` written before the transfer, `lockedTotal`, the re-read, the beneficiary default and the self refusal, the measured delta and `AmountTooLarge`, the sweep bound and its re-read, every `checkSchedule` limit edge in both directions (E8), `nonReentrant` on each state-changing function |
| `devlock.json` | 17 mutants of the dev lock in `src/ArgusV6Portal.sol` and `src/libraries/ArgusV6LaunchMath.sol`: the `BadDevLock` shape check, `DevLockWithoutBuy`, the floor split (locked / liquid), the exact approval and the allowance back to 0, beneficiary = `openingBuyRecipient`, a vault refusal reverting the launch; plus `P23r`, `portal.json`'s P23 re-anchored |
| `RESULTS.md` | every mutant with its verdict and killing tests, in the format of `../SUMMARY.md` (written by `tools/mutate/mutate.py`'s own `write_summary`); X35 / X36 of `tools/mutate/mutants/executor.json` (lane removal, first run) included |

**Why the lists are here and not in `tools/mutate/mutants/`.** The window that ran them could not change `tools/`. The
lists use the runner's exact format (`id`, `desc`, `find`, `replace`, optional `file`, `equivalent`), and every
`find` matches its source exactly once (checked with the runner's `check`). They were run by the unmodified runner
with its list directory pointed here:

```python
import sys; sys.path.insert(0, "../tools/mutate"); import mutate
mutate.LISTS = "../docs/portal9/audit/mutation/vesting-vault"
sys.argv = ["mutate.py", "--target", "vault", "--jobs", "1"]; mutate.main()   # from contracts-portal9/
```

**To do in a window that may change `tools/`:**
- move both lists to `tools/mutate/mutants/` (then `make mutate-check` and `make mutate` include them);
- replace `portal.json`'s stale P23 (its `find` still names `w.lockVault`, renamed `w.vestingVault` in V2) with `P23r`.

`make mutate-check` fails at this commit on two stale `find`s, neither from this window: `deploygates` G37 (stale at
the lane-removal base, `LANE_REMOVAL.md`) and `portal` P23 (stale since V2's rename, `81ff841`).

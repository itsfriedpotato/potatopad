# Vesting vault V4: mutation lists and results

Design §F.2 V4 (`VAULT_AND_LANE_REMOVAL_DESIGN.md`), run in the test-hardening window of 2026-10-12.

| File | What |
|---|---|
| [`tools/mutate/mutants/vault.json`](../../../../../tools/mutate/mutants/vault.json) | 58 mutants of `src/ArgusV6VestingVault.sol`: release math (`vestedAt` / `releasable`, the exact last-tranche remainder), `released` written before the transfer, `lockedTotal`, the re-read, the beneficiary default and the self refusal, the measured delta and `AmountTooLarge`, the sweep bound and its re-read, every `checkSchedule` limit edge in both directions (E8), `nonReentrant` on each state-changing function |
| [`tools/mutate/mutants/devlock.json`](../../../../../tools/mutate/mutants/devlock.json) | 16 mutants of the dev lock in `src/ArgusV6Portal.sol` and `src/libraries/ArgusV6LaunchMath.sol`: the `BadDevLock` shape check, `DevLockWithoutBuy`, the floor split (locked / liquid), the exact approval and the allowance back to 0, beneficiary = `openingBuyRecipient`, a vault refusal reverting the launch |
| `RESULTS.md` | every mutant with its verdict and killing tests, in the format of `../SUMMARY.md` (written by `tools/mutate/mutate.py`'s own `write_summary`); X35 / X36 of `tools/mutate/mutants/executor.json` (lane removal, first run) included. `devlock` ran with 17: `P23r` was in it then |
| `RESULTS_EXECUTOR_DEPLOYGATES.md` | session (af), 2026-10-13, sources at `f23cfd8b`: the lists (ad) could not fit, each run in full alone: `executor` 31 / 31 KILLED (X20 by fuzz tests only, seed recorded); `deploygates` 62 KILLED + G19 EQUIVALENT (as listed); `deploygates-bundle` 2 / 2, `deploygates-predictline` 1 / 1, `deploygates-predictportal` 1 / 1. No survivor, no new test |
| `RESULTS_REAUDIT.md` | session (ai), 2026-10-13, sources at `618640bb` (the re-audit's tooling fixes; no `src/` change, RA-C-1 STOPPED): new forge lists `ra-t5-*` 16 / 16 KILLED alone; re-run because Part 3 changed their functions: `canary-devlock` 12, `deploygates-r2-rehearsal` 10, `deploygates-r2-standins` 2, `prewire-check` 5, `deploygates-predictportal` E2, `deploygates` G14 / G20 / G37, all KILLED (49 / 49). Python: new `deploytools-ra` (54) and `eventscan-ra` (2); the full `pymutate` run 218: 206 KILLED, 6 SURVIVED and 4 TIMEOUT closed by tests, re-run 10 / 10 KILLED; final 216 KILLED, 2 EQUIVALENT (D13, F21), 0 survivors |
| `RESULTS_BOND_RESERVE.md` | session (ah), 2026-10-13, sources at `7aad7604` (R2-C-2: the reserve 204,000): the new list `bondreserve` (BR1 187,000, BR2 203,000) 2 / 2 KILLED alone (by the two Portal-9-first `BondReadMultiHop` tests); the taxhook list `hook` 3 / 3 and every list whose tests cover the bond-read path, each alone: `quoteregistry` 20 / 20, `token` 3 / 3, `feemath` 16 + 3 equivalent (as listed), `basket` 16 / 16, `zap` 16 / 16, `devlock` 16 / 16, `portal` 26 / 26. 121 mutants: 118 KILLED, 3 EQUIVALENT, 0 survivors |

**The lists are in `tools/mutate/mutants/` since V5 (2026-10-12).** The V4 window could not change `tools/`, so it kept
them here and ran them with the runner's list directory pointed at this folder. V5 moved them unchanged (the runner's
format: `id`, `desc`, `find`, `replace`, optional `file`, `equivalent`), and moved `P23r` (`portal.json`'s P23
re-anchored after V2 renamed `w.lockVault` to `w.vestingVault`) into `portal.json` in place of the stale P23, so
`devlock.json` holds 16. `make mutate-check` checks them with every other list; to run one:

```sh
make mutate TARGET=vault JOBS=1          # from contracts-portal9/; TARGET=devlock, or TARGET=portal ONLY=P23r
```

`RESULTS.md` is the V4 run (2026-10-12, sources at `05299dc1`) and was not re-run for the move: the mutants, their
files and test sets are the same (P23r's test set is now `portal.json`'s, a superset of the one that killed it).
V5 also re-anchored `deploygates` G37 (stale since `d6027722` reworded the comment it matched); with `make
mutate-check` it was the other stale `find`.

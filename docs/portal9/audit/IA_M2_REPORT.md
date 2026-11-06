# IA-M2: the IA-F branches merged into `portal9/ia-fixed`, and the full gate

Window W3, worktree `argus-portal9-w3`, 2026-10-05. Another window (W1) ran forge builds on `ia-base` at the same time,
so every forge step here ran one at a time (fork suites `--threads 1`). Not pushed.

## Heads

| Ref | Head | Notes |
|---|---|---|
| `portal9/iaf-3` (after Part A) | `2ca3f6e6` | was `a074059d`; Part A adds one commit |
| `portal9/iaf-2` | `d0defad5` | base `fe2b10ad`, an ancestor of `75feed18` |
| `portal9/iaf-1` | `f5f66c25` | base `75feed18` |
| `portal9/p7-eventscan` | `8d6ca669` | base `75feed18` |
| `portal9/ia-fixed` before | `75feed18` | = `origin/portal9/ia-fixed` (checked) |
| `portal9/ia-fixed` after | see the last commit on the branch | IA-M2's commits below |

## Part A: IA-F3b follow-ups (`portal9/iaf-3`, `2ca3f6e6`, one commit)

The full text is in `IA_R3_REPORT.md`, "IA-F3b follow-ups (IA-M2 Part A)". In short:

- **Q1.** `Portal9Cfg.safeCreationTx`. `_loadConfig` refuses a config that sets `addresses.safe` with a null
  `addresses.safeCreationTx`, so all 12 script entry points refuse it. `_requireNonNull` repeats the check for configs
  built in memory. The decoder admits only null or a 32-byte hash (both cases measured with forge).
  `test_IAM2_refusesANullSafeCreationTxWhereverTheSafeIsSet` runs each of the 12 entry points against the anvil config,
  which now carries `"safeCreationTx": null`; each reverts with the exact message. The four deploy fork suites get a
  stand-in hash in `setUp`. `test_deployScripts_refuseNullOrCodeless` adds the case.
- **Q6.** `test_safe_creation.py::RefusedCases.test_hiddenOwnerThroughSetupDelegatecall` (36 Python tests).
- **Q2.** `make pytests` is run by `make ci`. It runs `unittest discover` per directory and fails when a directory runs
  0 tests (measured). **`measure.py` has 0 unit tests of its own.**
- **Q3, Q4, Q5** are recorded.
- **Found:** two IA-F3b test helpers were `view` over a `pure` override, solc warning 2018, which `-D warnings` makes an
  error. A warm cache hid it at `a074059d`; a forced build shows it. Fixed (test only).
- Results: `IA3DeployChecks` 38 / 38; `test/deploy/fork/*` 32 / 32; pytests 36; a forced `-D warnings` build of the
  changed files is clean.

## Part B: the merges (`portal9/ia-fixed`)

`git switch portal9/ia-fixed` (`75feed18`), then `git merge --no-ff` in the order given:

| # | Merge commit | Branch (head) |
|---|---|---|
| 1 | `5c2c8936` | `portal9/iaf-2` (`d0defad5`) |
| 2 | `6bd4cb3f` | `portal9/iaf-1` (`f5f66c25`) |
| 3 | `ca9bd4ba` | `portal9/iaf-3` (`2ca3f6e6`) |
| 4 | `ac1733c1` | `portal9/p7-eventscan` (`8d6ca669`) |

**No conflicts in any merge**, in docs or in contract src. The only `src/` changes are IA-F2's (the token,
RewardAccounting, `IArgusV6Token`) and IA-F1's NatSpec line in `IArgusV6TaxHook.sol`, in different files.

**IA-F1's tests under deny-by-default:** none broke. All three `IAVB` tests, CreditProbe and the A5 checks pass on the
merged tree (`make ci` and the 512 × 500 invariant run below). No test fix was needed, so the changelog logs none.

IA-M2's own commits after the merges:

| Commit | What |
|---|---|
| `02ba7e87` | `make pytests` also runs `tools/portal9-eventscan/tests` (33), now merged |
| `c01c91e6` | The audit record: index (342 rows), changelog (IA-V master rows, five entries), `check.py` for Python rows, runbook event scan |
| `04a7c19e` | Index run commands: `'^name\('` (finding below) |
| this commit | IA-M2 entry, this report, `mutation/SUMMARY.md`, index §5 |

## Part C: the gate (merged head; `src/` identical from `ac1733c1` on)

`forge clean` first, then everything below on one tree. `ARC_RPC_URL` was unset for `make ci` and set to
`https://5042.rpc.thirdweb.com` (read-only) for the fork steps.

| Step | Result | Wall |
|---|---|---|
| `forge clean` + `make build` (`-D warnings`) | exit 0 | 1,112 s (W1 building in parallel) |
| `make sizes` | OK: 75 gated, none at or above 24,000 | 2 s |
| `env -u ARC_RPC_URL make ci` | **exit 0. 559 passed, 0 failed, 61 suites**; size gate OK; reqs 107 / 107 MUST cited; `audit-index --strict` **342 / 342, 0 misses**; pytests **36 + 33** | 187 s |
| `FORK_THREADS=1 make ci-fork` | **145 / 146, 23 suites**. One failure, `test_fork_fullLine_e2e_basket`: `EvmError: Revert` at 2,215,250 gas, from **HTTP 429** on a PoolManager storage read in the same suite ("public-good RPC with strict rate limits", logged). Re-run alone: **PASS** (139,726,509 gas). A test-only (infrastructure) explanation | 705 s + 40 s |
| `FOUNDRY_PROFILE=ci make fullline-invariants` | **18 / 18, 512 runs × 500 depth (256,000 calls each), 0 reverts** | 1,072 s |
| `make mutate-check` | 14 lists, **245 mutants**, all valid | < 1 s |
| `make mutate` (`JOBS=2`, `ARC_RPC_URL` set for the `portal` and `zap` fork suites) | **245 generated, 236 killed, 0 survived, 9 equivalent, 0 stillborn**; `mutation/SUMMARY.md` regenerated | 11,027 s |

**The 559 reconciles.** IA-M had 539. IA-F2 adds 8 offline tests (547, its own figure); IA-F1 adds 3 (542 on its
branch); IA-F3, IA-F3b and Part A add 9 offline (4 + 4 + 1). 539 + 8 + 3 + 9 = 559.

### Sizes (runtime bytes; every `src` contract with code, 29; EIP-170 = 24,576, the gate's own limit 24,000)

| Contract | Bytes | Margin to 24,576 | Margin to 24,000 |
|---|---|---|---|
| ArgusV6PartsFactory | 22,992 | 1,584 | 1,008 |
| ArgusV6Portal | 22,279 | 2,297 | 1,721 |
| ArgusV6LaneExecutor | 20,011 | 4,565 | 3,989 |
| ArgusV6HookFactory | 18,350 | 6,226 | 5,650 |
| ArgusV6TaxHook | 15,425 | 9,151 | 8,575 |
| ArgusV6Escrow | 14,962 | 9,614 | 9,038 |
| ArgusV6QuoteRegistry | 13,688 | 10,888 | 10,312 |
| ArgusV6IdentityClaims | 12,079 | 12,497 | 11,921 |
| ArgusV6CreatorRegistry | 12,022 | 12,554 | 11,978 |
| ArgusV6TokenFactory | 11,806 | 12,770 | 12,194 |
| ArgusV6TakeoverDesk | 9,643 | 14,933 | 14,357 |
| ArgusV6BasketFactory | 9,209 | 15,367 | 14,791 |
| ArgusV6LaunchMath | 8,264 | 16,312 | 15,736 |
| ArgusV6Zap | 7,886 | 16,690 | 16,114 |
| ArgusV6Token | 7,853 | 16,723 | 16,147 |
| ArgusV6Locker | 5,639 | 18,937 | 18,361 |
| ArgusV6FeeRouter | 5,112 | 19,464 | 18,888 |
| ArgusV6Basket | 4,383 | 20,193 | 19,617 |
| ArgusV6UniV3TwapReader | 3,917 | 20,659 | 20,083 |
| ArgusV6AeroLiteTwapReader | 3,913 | 20,663 | 20,087 |
| ArgusV6UniV4SpotReader | 1,966 | 22,610 | 22,034 |
| ArgusV6LineControl | 1,878 | 22,698 | 22,122 |
| 7 libraries (FeeMath, Fees, PriceMath, PriceVenueKinds, RewardAccounting, SwapCases, SwapHandshake) | 57 each | 24,519 | 23,943 |

The smallest margin is PartsFactory's: 1,008 bytes to the 24,000 gate, unchanged since IA-M. IA-F2's token change
(+61 B) shows in Token and TokenFactory only.

### Gas

Rule (M, IA-M): typical ≤ 12,500,000 **hard**, worst ≤ 15,000,000 **hard**; a typical launch above 12,000,000 logs
`TARGET EXCEEDED`. **No hard limit is exceeded.**

**Launch** (isolated suites; the max over `launch` / `launchWithPermit` and the payout modes):

| Figure | Unit (`test/fullline/ArgusV6FullLine.t.sol`) | Fork (Arc, block 23,926,200) | Margin to the hard limit (larger column) |
|---|---|---|---|
| Typical, USDC (max: SPLIT(10) permit) | 11,888,014 | 11,918,283 | 581,717 |
| Typical, EURC (fork only) | — | **12,016,053** (SPLIT(10) permit): **TARGET EXCEEDED** by 16,053 | 483,947 |
| Typical, basket (max: SPLIT(10) permit) | **11,942,627** | 12,011,983 (the re-run): **TARGET EXCEEDED** by 11,983 | 488,017 |
| **Typical max** | **11,942,627** (57,373 under the 12M target) | **12,016,053** | **483,947** |
| Worst case (max of four) | **13,061,875** | **13,162,923** | **1,837,077** |
| `test/p1d` `test_launchGas` typical / worst | 11,489,899 / 12,916,768 | — | |
| `test/p1d` `test_launchGasWithPermit` typical / worst | 11,497,668 / 12,985,458 | — | |

**Against IA-F2** (the only branch that changed deployed bytecode; IA-F1 changed NatSpec, IA-F3 scripts and tests):
- the unit typical (11,942,627), the unit worst (13,061,875) and the fork worst (13,162,923) equal IA-F2's to the gas;
- the fork EURC typical is 12,016,053, against IA-F2's 12,016,041 (+12);
- the fork basket typical is 12,011,983, against IA-F2's 12,007,563 (+4,420). That figure comes from the basket's
  re-run alone, after the 429.

I did not find the cause of the two fork differences. Neither is near a hard limit.

**Per transaction: the isolated column is the record** (M's answer to IA-F1 Q1). From `IAR1Gas`, `IA2R2Gas`, `IAVAInflowGas`:

| Transaction | Isolated gas (IA-M2) | IA-F1 / IA-F2 isolated |
|---|---|---|
| public buy, 100 USDC exact-in | 202,910 | 202,624 (IA-F1, before IA-F2's marker) |
| public sell, exact-in | 201,494 | 201,539 |
| `crankLiquidity` (executed) | 671,769 | 671,838 |
| `crank` (BUY + LIQUIDITY) | 1,000,871 | 1,000,977 |
| `crankBuy` (executed) | 550,439 | 550,496 |
| transfer, holder → new holder / → holder | 97,477 / 57,979 | 97,477 / 57,979 (IA-F2) |
| buy 500 USDC (first / again) | 238,117 / 195,357 | 238,129 / 195,369 |
| sell ¼ of balance (first / again) | 197,631 / 198,514 | 197,643 / 198,526 |
| a later buy after n inflow holders listed (5th buy), n = 0 / 10 / 100 / 500 | 86,685 / 109,005 / 309,887 / 1,202,697 | identical (IA-F2) |
| per listed holder per later accrual | 2,232 | 2,232 |

The full-line suites' cranks (one transaction, not isolated per call) stay in the logs only: `crankBuy` 529,713-548,294,
`crankLiquidity` 637,835-639,055 (unit); 553,193-570,281 and 664,800-665,449 (fork).

### Mutation

`make mutate` on the merged tree, sources `04a7c19e` (= the gate's tree plus doc-only commits), invariant suites at
the runner's 32 × 100 override, `JOBS=2`. **0 survivors, so no non-equivalent survivor: no STOP.**

| List | Generated | Killed | Survived | Equivalent | Score |
|---|---|---|---|---|---|
| basket | 16 | 16 | 0 | 0 | 16/16 |
| escrow | 20 | 20 | 0 | 0 | 20/20 |
| executor | 34 | 34 | 0 | 0 | 34/34 |
| feemath | 19 | 16 | 0 | 3 (F6, F15, F19) | 16/16 |
| feerouter | 24 | 23 | 0 | 1 (R6) | 23/23 |
| hook | 3 | 3 | 0 | 0 | 3/3 |
| inflow | 22 | 19 | 0 | 3 (I13, I16, I18) | 19/19 |
| locker | 9 | 9 | 0 | 0 | 9/9 (K9 killed) |
| portal | 26 | 26 | 0 | 0 | 26/26 |
| quoteregistry | 20 | 20 | 0 | 0 | 20/20 |
| reward_accounting | 17 | 16 | 0 | 1 (A3) | 16/16 |
| takeoverdesk | 16 | 15 | 0 | 1 (D1) | 15/15 |
| token | 3 | 3 | 0 | 0 | 3/3 |
| zap | 16 | 16 | 0 | 0 | 16/16 |
| **total** | **245** | **236** | **0** | **9** | **236/236** |

Every equivalent's reason is in its list. That includes IA-F2's I13 and I18 (flags 2 and 3 are labels only).

**Fuzz-only and fork-only killers.** They are named in `SUMMARY.md`'s appended section, which a regeneration drops, so
copy it forward.
- **Fuzz-only (seed-dependent):**
  - X20 by `testFuzz_I_12_perGroupLevels`;
  - P26 by `testFuzz_IAR1_zeroNotReservedForANonLaunch`;
  - D13 by four `invariant_R_CTO_*`.
  - Each seed is recorded.
- **Fork-only:**
  - Z13 and Z16 by the five zap fork tests;
  - Z3-Z9 each by the fork test of its property.
  - The zap log has 0 lines with `429` and its unmutated baseline was green, so these are real kills, not rate limits.

The brief named Z13 and Z16 among the "fuzz-only" kills. Measured, they are fork-only: no offline test kills them.


## Finding: the index's run commands matched no test

Every one of the index's 271 `--match-test '^<name>$'` commands ran **0 tests and exited 0** ("No tests found"). Forge
1.7.1 matches the pattern against the signature (`name()`, `name(uint256)`), so `$` never matches. Found when the
basket fork re-run passed with nothing run. Measured with the same test three ways:

- `'^name$'`: no tests;
- `'^name\(\)$'`: 1;
- `'^name\('`: 1, and it also covers fuzz signatures.

All 271 were rewritten to `'^name\('` (`04a7c19e`). Six sampled at random each ran exactly 1 test, including an
invariant and a fuzz test. `check.py` never runs commands, so it could not see this.

## Part D: the audit record

- **`AUDIT_CHANGELOG.md`.**
  - Master table: a new IA-V / IA-F block of **19 rows** (V-A-01 … V-A-10, N1 … N8, IA-F3-Q1): 1 High, 2 Medium, 1 Low,
    15 Info. Status: 14 Fixed-pending-verify, 1 Carried (N6), 4 not fixed in code (V-A-05, V-A-08, N4, N7).
  - IA2-003 and IA3-005 note IA-V-A's "not fixed" and their re-fix.
  - Entries: IA-F1, IA-F2, IA-F3, IA-F3b, P7-EVENTSCAN, IA-M2.
- **`AUDIT_TEST_INDEX.md`.** 238 → **342 rows**, 39 → 48 files:
  - the renamed IA-F2 row (`test_IAF2_everyExcludedSenderIsAnInflowSource`);
  - the 29 `IA3DeployChecks` rows reworded "real SafeProxy runtime over a stand-in singleton" (IA-F3 Q3);
  - §2.2: 35 rows for the IA-V findings and every new Solidity test of the IA-F round, plus the existing invariants they
    extend;
  - §6: **69 Python rows** (36 `safe_creation`, 33 eventscan);
  - 14 evidence codes;
  - the run-command fix above;
  - §5: the mutation table.
- **`tools/audit-log/check.py`** resolves `../tools/<dir>/test_<x>.py::<Class>.<method>` rows (`def <method>(`; paths
  normalized). Negative control: a wrong method and a missing file both gave misses, exit 1. `snapshot.sh` normalizes
  the same paths.
- **M's answers recorded:**
  - IA-F1: the isolated gas column is the record; the trader-funded credits stay.
  - IA-F3b: Q1–Q6, as in Part A.
  - Event scan:
    - the report is committed on deploy day;
    - it runs at runbook §5.3 step 10 (`--stage configured`) and at 12.11 (`--stage final`), each time twice, against
      two different RPCs;
    - the recovery dry-runs stay read-only;
    - the keccak import is fine.
- **Runbook** (`PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3):
  - step 10 and step 12.11 run the scan twice, with one `--to-block`, against `$ARC_RPC_URL` and `$ARC_RPC_URL_2`;
  - each run must be `CLEAN`, and the two runs' `logs.total` must be equal;
  - the four reports are committed under `docs/portal9/deploy/`;
  - at 12.11, nothing may run between the scan and the unpause;
  - §5.1's `safeCreationTx` row says forge refuses a null value;
  - the eventscan README points to the runbook.
- **Snapshot:** `tools/audit-log/snapshot.sh dca2acad ~/Desktop/"Agent Mac"/outputs/portal9-audit-log/ia-m2`: `audit-snapshot-dca2acad.zip`, **62 files** (docs, 46 test files, 2 Python test files), **531,743 bytes**, sha256 `5b78f7ff4cd7682072c25e609530785228daa553123a99ae99399a13e79f1010`; `MANIFEST.txt` beside it; every index row's home commit is in `dca2acad`. Cut at `dca2acad`, the commit before the one recording this line. The outputs mirror (`outputs/portal9-audit-log/AUDIT_CHANGELOG.md`, `AUDIT_TEST_INDEX.md`) is refreshed from the recording commit.

## Questions

1. **Fork-only zap kills.** Z3-Z9, Z13 and Z16 have no offline killer. A `make ci` run (no network) would let all nine
   survive. Add unit killers in `test/p2b/ArgusV6Zap.t.sol` at the post-verify round, or accept fork-only?
2. **The fork basket figure moved +4,420** against IA-F2 (12,011,983 vs 12,007,563), and EURC +12. The unit figures are
   identical, and nothing in IA-F1 or IA-F3 changes deployed bytecode. I did not find the cause. Investigate, or record
   it as fork-run variance?
3. **Still open from the IA-F reports** (not in this brief):
   - IA-F3 Q2: add `IA3_003_build_env.sh` to `make ci`? ~70 s, needs rsync.
   - IA-F2 Q1: keep flags 2 and 3, or drop to one flag?
   - IA-F2 Q2: confirm `test/p1b/ArgusV6Escrow.t.sol`'s isolate header.
4. **`measure.py` has 0 unit tests.** Q2 named it. `make pytests` will pick one up; do you want some written (it is the
   source of the config's code hashes)?
5. **V-A-08 and N7** are recorded as not fixed, with no acceptance carrying a §15 reference. Accept both in writing (a
   §15 ref each), or leave them open?
6. **The public RPC throttled again** (one 429 in `ci-fork`). IA-V-C should use a keyed RPC, as M ruled at IA-R1 Q9.
   The runbook's second endpoint `$ARC_RPC_URL_2` is new: name it.
7. **Push.** Nothing is pushed. `portal9/iaf-3` (`2ca3f6e6`) and `portal9/ia-fixed` (IA-M2 head) are ready. The
   commands are in the hand-off.


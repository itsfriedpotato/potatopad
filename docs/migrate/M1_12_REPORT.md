# Argus Migrate M1.12: HH5 (C2 fixed with a late reserve bought at launch) and HH6 (the lowest-balance checkpoint)

**NOT READY FOR LAUNCH until Andrew's contract audit round on this head passes. Not pushed.** Branch `feat/argus-migrate-m18`, from `32a53fd8`. PRD: `ARGUS_MIGRATE_PRD_FINAL_v2.2_2026-11-21.md` (v2.1 kept). Every count below is from runs from clean at `0ca0ef81`, the last code commit; this report's commit changes only documents and screenshots.

## 1. Owner rulings (verbatim in PRD v2.2 and the hand-off)

- **HH5 (M, 2026-11-20):** C2 is fixed with Andrew's recommended fix from Review 10, as written. Late claims are paid from new tokens reserved at launch, at the on-time rate less the 25% penalty. The reserve is sized from the sale checkpoint: L = the total KAIRO held through the sale and not deposited. With D the KAIRO deposited on time and C the new tokens the opening buy delivered to the migration, the on-time rate is C / (D + L), the same for every KAIRO held through the sale. The reserve covers every late quota in full, so late claims are never first come, first served. A late claimer is paid 75% of the on-time rate; the 25% penalty stays in the contract. The late claimer's KAIRO goes to 0x000000000000000000000000000000000000dEaD; there are no swaps in a late claim. At day 90 burnAll burns whatever is left: unclaimed reserve and held penalties. The dev buy is unchanged: all of the sale's USDC (less the fee, 0 for KAIRO) goes into the launch. This supersedes HH4.
- **HH6 (M, 2026-11-20):** the C1 checkpoint uses Andrew's rule. Each address's checkpoint amount is the lowest KAIRO it held between the start of the checkpoint window and the Safe's sale transaction (exclusive), plus what it deposited on time. The window starts at the block of the Safe's withdrawDeposits unless the operator states an earlier block. The contract mechanism from HH3 stays: addEligibilityRoot, append-only, and the contract enforces the minimum across roots, which is stronger than Review 10's single overwritten root; record this as a deliberate variant for Andrew to rule on.
- **Accepted by the owner (2026-11-20, from Review 10):** holders who move KAIRO between their own wallets after the snapshot lose late-claim rights for what they moved; an untouched LP position can lose quota as its KAIRO amount moves with price. The page tells holders to keep KAIRO in the snapshot wallet until the sale.

## 2. The contract

| | Before (`32a53fd8`, M1.11) | After (M1.12) |
|---|---|---|
| `contracts-migrate/src/ArgusMigration.sol` sha256 | `fc2b0960da71989185d11daef56c4352d40860efb1487e9b02ed3bd1364edead` (35,569 bytes) | `cfcc00430d3712317869fdcde96d9e39ebbbfddde24b9c58aa48b18e35d1320c` |
| Runtime bytecode | 16,762 bytes, 43 immutable references in 10 groups | 13,144 bytes, 26 references in 8 groups |
| Creation bytecode | 18,515 bytes | 14,754 bytes |

Both measured: the "before" figures from `git show 32a53fd8:tools/migrate-checks/src/argus-migration.pin.json`, the "after" ones from `scripts/pin-migration-code.ts` on the new build (it rewrote the pin).

**The API that changed (HH5):**
- `addEligibilityRoot(bytes32 root, uint64 checkpointBlock, uint256 lateTotal)` (was 2 arguments). A root after the first may not state a larger `lateTotal` (`LateTotalRises(previous, stated)`). `eligibilityRoots(i)` returns `(root, checkpointBlock, lateTotal)`; `EligibilityRootAdded(index, root, checkpointBlock, lateTotal)`.
- `depositNewToken(address newToken, uint256 amount, uint256 rateWad)` (same shape): needs a root (`NoEligibilityRoot`); L = the latest root's `lateTotal`; D + L > 0 (`NothingToMigrate`); `rate = floor(C × 1e18 / (D + L))` from the pulled amount, > 0 (`ZeroRate`), and the stated `rateWad` must equal it (`RateMismatch(stated, computed)`); sets `outstanding = floor(D × rate)`, `lateTotal`, `lateReserveInitial = lateReserve = floor(L × rate)`.
- `lateDepositAndClaim(uint256 amount, uint256 snapshotBalance, bytes32[] proof, EligibilityProof[] eligibility)` (was 7 arguments): the HH3 proofs and limit exactly as before, then `gross = floor(credited × rate)`, `payout = floor(gross × 7,500 / 10,000)` (> 0, `ZeroPayout`), `gross ≤ lateReserve` (`LateReserveExhausted(remaining, required)`), the state written, then the KAIRO to dEaD and the payout to the caller. `LateClaimed(holder, oldIn, gross, payout, penalty)`.
- `burnAll()` also zeroes `lateReserve`. `rescue` no longer refuses `quoteToken`.
- New views: `lateTotal()`, `lateReserveInitial()`, `lateReserve()`, `latePayoutOf(uint256)` → `(gross, payout, penalty)`, `latestLateTotal()`.
- **Removed:** `_sellOldTokens`, `_buyAndPay`, `uniswapV3SwapCallback`, `unlockCallback`, `minUsdcOut`, `minNewOut`, `deadline`, the `poolManager` and `_sellIsZeroForOne` immutables, the `newTokenPoolKey` storage, `MAX_INITIAL_SURPLUS_BPS`, `InsufficientCoverage`, `ExcessiveSurplus`, `DeadlineExpired`, `UsdcOutTooLow`, `NewOutTooLow`, `NotSourcePool`, `NotPoolManager`, `NoSwapInFlight`, `PartialSell`, `PartialBuy`, `TokensLeftBehind`, the V3/V4 swap interfaces and `V4SwapParams`, the price-limit constants, the `SafeCast` import.
- **Kept, and why:** `sourcePool` (the constructor's pool-shape check binds the migration to KAIRO's USDC pool, and the tools' sale checks read it); `quoteToken` (the launch's quote check in R-5); the constructor's `portal.poolManager()` code check (cheap proof the address is a Portal, beside the deploy script's pin); `V4PoolKey` (R-5 rebuilds the key to check the launch's pool id). `cancel`, `cancelStale` and `refund` are byte-for-byte unchanged and return what they returned before (`test_R4_*`, 15 tests, and `testFuzz_refund_exactAndOnce`).

**Decisions this session made (for Andrew to review):**
1. **The stated `rateWad` must equal the computed rate** (`RateMismatch`) rather than being dropped, so the transaction the signers sign states the rate in full, and a mistyped amount reverts instead of setting a lower rate for good.
2. **`MAX_INITIAL_SURPLUS_BPS`, `InsufficientCoverage` and `ExcessiveSurplus` are removed.** With the rate computed on chain from C, coverage always holds and the unreserved remainder is rounding only: `C − floor(D × r) − floor(L × r) ≤ floor((D + L) / 1e18) + 2` base units (`testFuzz_rateBoundary`, `testFuzz_lifecycle_*`). It stays in the contract and burns at day 90, as dust did before.
3. **The deadline is removed** with the min-outs. The payout is fixed when `depositNewToken` runs, so a late claim that lands later pays the same or reverts (after `burnAt`, `ClaimWindowClosed`; a lowered root, `ExceedsEligibleBalance`), losing nothing. There is nothing for a deadline to protect.
4. **"A late claim when the reserve can't cover it must be impossible by construction":** every draw is checked against what is left (`LateReserveExhausted`), so the reserve is never overdrawn and never touches on-time tokens. With an honest L every quota fits: the sum of per-claim floors is at most the floor of the sum, and a later root only lowers quotas. Proven by `test_HH5_everyQuotaFitsTheReserve_andOnlyRoundingIsLeft`, `test_HH5_aReserveTooSmall_refusesTheClaimThatWouldOverdrawIt` and `invariant_HH5_reserveNeverShort` (with roots that lower amounts added after launch).
5. **`quoteToken` is rescuable.** v1.4 protected it because R-7 held USDC mid-swap. With the swaps gone, USDC sent by mistake would otherwise be stranded for good (`test_R9_quoteToken_isRescuable_inEveryPhase`).
6. **The penalty share is `floor(gross × 7,500 / 10,000)` of `gross = floor(credited × rate)`**, so the reserve loses exactly `gross` and pays out at most 75% of it.
7. **HH6's variant:** the contract keeps HH3's append-only roots and enforces the minimum across all of them (O18 for Andrew).

## 3. The checkpoint (HH6), the tools and the page

**`tools/migrate-snapshot checkpoint --sale-tx <hash>`** (no `--block`). It reads the sale's receipt: the sale's block and its first log index. It requires a KAIRO Transfer from the migration's owner to its `sourcePool`, and exactly one `DepositsWithdrawn`, either inside the sale or before its block (the sell-floor fallback). Each snapshot account's leaf is computed as follows:
- **Wallet:** the lowest balance from the end of the block before the window to the sale's first log, exclusive. Every Transfer is replayed in order and the replay stops there (`src/window.ts` `lowestWalletBalances`).
- **V3 LP (include):** the lower of the window start and the end of the block before the sale's block. A position the NonfungiblePositionManager touched anywhere in the window before the sale is credited 0 (`touchedBeforeSale`, `lpByOwner`).
- **Then:** the on-time deposit is added. The sum is capped at the snapshot amount and at every earlier root's amount (`cappedBySnapshot`, `cappedByPrevious`).
- **The window:** it starts at `withdrawDeposits`' block, or at an earlier `--window-start`. A later start is refused.

`lateTotal` = Σ max(0, leaf − deposited − lateDeposited). The manifest records `windowStart`, `saleTx`, `saleFirstLogIndex`, `lateTotal`, `previousRoots` and both caps. The sale block is reconciled: every snapshot account's replayed balance must equal `balanceOf` at the end of the block before the sale, read through Multicall3.

**`tools/migrate-checks`:**
- **`eligibility-root`:**
  - It applies the same sale rule as the checkpoint, from a shared `saleProblem`.
  - It recomputes `lateTotal` and refuses `CHECKPOINT_LATE_TOTAL`, `CALLDATA_LATE_TOTAL` and `LATE_TOTAL_RISES`.
  - With `--previous`, the earlier roots are read back and must have been built at this sale.
  - It prints that the leaf amounts are checked only by a second person's re-run.
- **`plan-step10`:** 12 checks, with the roots and `latestLateTotal` read at its read block. It prints `rateWad`, `outstanding`, `lateReserve` and the dust bound.
- **`late-quote`:** prints a fixed payout. There is no `--slippage-bps`, and the contract's `latePayoutOf` must agree to the raw unit. It refuses `LATE_LIMIT` and `LATE_RESERVE`, and refuses after `burnAt`.
- **`migration-checks`:** no longer reads `poolManager`.
- **The pin:** `argus-migration.pin.json` is regenerated.

**`migrate-web`:**
- The late form shows "You will receive <n> new tokens, 75% of the on-time rate". The call has 4 arguments.
- `quoteLateClaim` is re-checked at the head before sending. The approval comes first, then the reserve simulation.
- In Claiming, the sentence uses the chain's rate. `KEEP_LP_WARNING` and `sharedRateWarning` are added.
- There are now 43 decoded errors. `VITE_LATE_RATE_TEXT` comes from the rehearsal.
- Screenshots are regenerated in `docs/migrate/ui/`. New: `11-holder-late-fixed-amount.png` and `29-holder-late-reserve-spent.png`. `11-holder-late-quote.png` is kept, superseded.

## 4. Each requirement and its test

| Requirement | Test(s) |
|---|---|
| HH5 rate = floor(C·1e18/(D+L)), same for on time and late less the penalty | `test_HH5_rateIsCOverDPlusL_andBothShareAreRingFenced`, `test_HH5_onTimeAndLateRatesAreTheSameRateLessThePenalty_atEveryTurnout`, `testFuzz_HH5_exactSplit`; tools `HH5: rate and amount follow the runbook's formula exactly` |
| Stated rate must equal the computed one | `test_HH5_rateMismatch_eitherWay_isRefused`; tools `HH5: the contract no longer has MAX_INITIAL_SURPLUS_BPS, and computes the rate itself (RateMismatch)` |
| Needs a root; D + L > 0; rate > 0 | `test_HH5_depositNewToken_needsARoot`, `test_HH5_nothingToMigrate_isRefused`, `test_HH5_zeroRate_isRefused`; page `HH5: before any balance check is uploaded, no late claim exists` |
| Late payout is 75% of the on-time rate, fixed, from the reserve | `test_HH5_lateClaim_paysExactly75PercentOfTheOnTimeRate`, `test_HH5_late_payoutIsTheFixedRate`; tools `HH5: the payout is fixed …`, `HH5: the contract's own latePayoutOf must agree, to the raw unit`; page `HH5: the late payout is the contract's latePayoutOf, to the raw unit` |
| No swaps; KAIRO to dEaD | `test_HH5_lateClaim_touchesNoPoolAndNoUsdc` |
| The reserve covers every quota, and a short one refuses the overdraw | `test_HH5_everyQuotaFitsTheReserve_andOnlyRoundingIsLeft`, `test_HH5_aReserveTooSmall_refusesTheClaimThatWouldOverdrawIt`, `test_HH5_aFullyClaimedReserve_refusesTheNextLateClaim`, `invariant_HH5_reserveNeverShort`; tools `HH5: a draw above the remaining reserve is refused, LATE_RESERVE`; page `HH5: a late-claim reserve that is fully claimed refuses the next late claim` |
| On-time and late shares ring-fenced | `test_HH5_onTimeClaimsNeverDrawTheReserve`, `test_HH5_lateClaimsNeverDrawOnTimeTokens`, `invariant_HH5_onTimeRingFence`, `invariant_HH5_lateRingFence` |
| `lateTotal` may not rise; the latest root's is used | `test_HH5_lateTotalRises_isRefused_equalAndLowerAreNot`, `test_HH5_usesTheLatestRootsLateTotal`, `test_HH5_aRootAfterLaunch_lowersLimits_andChangesNothingReserved` |
| Day 90 burns the unclaimed reserve, the penalties and the dust | `test_HH5_burnAll_burnsTheUnclaimedReserve_thePenalties_andTheDust_exactly`, `test_HH5_lastSecond_andAtBurnAt`; page `HH5: past burnAt the late claim is refused` |
| HH3's limit unchanged under HH5 | `test_HH5_cap_onePastIt_countingOnTimeAndEarlierLate`, `test_HH5_cap_onTimeDepositorMayLateDepositTheRest`, `testFuzz_HH5_capAcrossOnTimeAndLate` |
| Reentrancy, fee-on-transfer, wrong phases, zero payout | `test_HH5_reentrantNewToken_onThePayout_blockedByGuard`, `test_HH5_reentrantOldToken_blockedByGuard_onBothTransfers`, `test_HH5_feeOnTransferOldToken_isCreditedWhatArrived`, `test_HH5_revert_wrongPhases`, `test_HH5_revert_zeroPayout`, `test_HH5_revert_invalidProof_and_zeroAmount` |
| On real Arc state | `test_fork_HH5_turnout10`, `test_fork_HH5_turnout50`, `test_fork_HH5_surchargeWindow_changesNothing`; `rehearse:live` (§6) |
| HH6: lowest balance up to the sale's first log; the same-block gap closed | `HH6 (the M1.11 known gap): selling before the sale transaction and buying back after it, in the sale's block, is capped` (failed against the end-of-block rule, passes now); `HH6: the sale transaction and every log after it are not seen …`; rehearsal attacker (§6) |
| HH6: window start; earlier `--window-start` only | `HH6: a dump and rebuy entirely before the window start is not penalised beyond the window rule`; `HH6: a file without windowStart … a window outside snapshot..checkpoint is refused` |
| HH6: LP rule | `HH6: the LP credit is the lower of the window start and immediately before the sale`, `HH6: an LP holder who removes liquidity and sells it before the sale transaction …`, `tools audit round 1, L-1: …multi-block window…` |
| HH6 accepted risk (own wallets) | `HH6 (accepted by the owner): a holder moving KAIRO between its own wallets inside the window is capped for what it moved` |
| Caps and `lateTotal` | `HH6: no leaf rises above the snapshot amount or an earlier root's amount, and lateTotal is the sum …`; `HH5: lateTotal is the sum of max(0, leaf - deposits), recomputed …`; `HH6: no quota rises above the snapshot or an earlier root` |
| Determinism and refusal of bad logs | `HH6: the same window replay twice gives byte-identical files`, `HH6: a log outside the window, a repeated log, or a balance going negative is refused` |
| Page wording | `HH5: holders are told the on-time rate is shared with everyone who holds through the sale …`, `HH5: the late share is 75% at the pinned penalty`, `HH5: a zero payout and a draw above the reserve left are refused before the wallet is asked` |
| Mutation coverage | `mutants.py --check`: 119 mutants, all matching the source (52 retired with the swap code, 31 HH5 added). The HH5 group was **not run**, only checked (§8) |

## 5. Gates, from clean at `0ca0ef81` (the last code commit)

`scratchpad/gates.sh`, one at a time. `forge clean` first, with `ARC_RPC_URL` set, so the fork lane ran.

| Gate | Result |
|---|---|
| `forge test` (contracts-migrate) | 250 passed, 0 failed, 0 skipped, 16 suites |
| tools/migrate-checks `npm test` + `tsc --noEmit` | 363 pass, 0 fail; tsc exit 0 |
| tools/migrate-snapshot `npm test` + `tsc --noEmit` | 81 pass, 0 fail; tsc exit 0 |
| migrate-web vitest + `npm run build` | 112 passed; build exit 0 |
| Playwright | 29 passed |
| prove:local | PASSED |
| prove:step10 | PASSED, 51 cases |
| prove:sell-floor | PASSED, 55 cases |
| prove:late-quote | PASSED, 20 cases |
| prove:own-launch | PASSED, 50 cases |
| prove:build-launch | 34 of 34 |
| prove:bundle-sell | 24 of 24 |
| prove:check-launch | 66 of 66 |
| prove:audit-fixes | 20 of 20 |
| prove:fee | 32 of 32 |
| prove:open-check | PASSED, 75 cases |
| migrate-snapshot prove:local | exit 0 |
| rehearse:live ×3 | §6 |

Against M1.11 (`378ce42f`): forge 254 → 250, tools 371 → 363, snapshot 69 → 81, page 112 → 112, Playwright 27 → 29. The decreases come from deleting the swap path's tests along with the swap code. In the test files' diff since `32a53fd8`, 53 forge test/invariant declarations are removed or rewritten and 43 are added or rewritten; in tools/migrate-checks it is 23 removed or rewritten and 16 added; tools/migrate-snapshot adds 12. Each total above is a measured run, not that arithmetic. In an earlier, non-gate run of the proofs in this session, `prove:audit-fixes` went 19 of 20, then 20 of 20 in the gate run from clean. This matches the receipt timeout M1.11 recorded.

## 6. The three rehearsals and the measured table

All three from clean at `0ca0ef81`, one at a time (`scratchpad/reh.sh`, `rehC.sh`):

- **A, `--fee-bps 0 --block 32112712`:** REHEARSAL PASSED at Arc block 32112712: every runbook step through the tools, every pass line printed, and every wrong input refused. The launch used 11372288 gas, 67.78% of Arc's cap. STATED BY HAND, not verified by this run: the fork's clock was moved forward 135394 s to now: the state is block 32
- **B, `--fee-bps 0 --block 32119482`:** REHEARSAL PASSED at Arc block 32119482: every runbook step through the tools, every pass line printed, and every wrong input refused. The launch used 11372288 gas, 67.78% of Arc's cap. STATED BY HAND, not verified by this run: the fork's clock was moved forward 144417 s to now: the state is block 32
- **C, `--fee-bps 250 --block 32119482`:** REHEARSAL PASSED at Arc block 32119482: every runbook step through the tools, every pass line printed, and every wrong input refused. The launch used 11372260 gas, 67.78% of Arc's cap. STATED BY HAND, not verified by this run: the fork's clock was moved forward 168269 s to now: the state is block 32

C's first attempt stopped at step 6a: `REHEARSAL FAILED: the checkpoint: exit 2`. The endpoint, reached through anvil, answered "receipt not found" 8 times for `0x9d52c6ce…f7cd`, a Mint mined in Arc block 22,700,867. Read afterwards through `ARC_RPC_URL`, that receipt exists with status 1. This is the endpoint flake M1.8 Step 7 recorded. No code changed, and the second attempt passed. In C, step 7 sent 405.277191 USDC (2.5% of 16,211.08764) to the test fee wallet, and the money reconciled to the raw unit.

**Run C's table (`--fee-bps 250`, same block):**

| d | Recovered (USDC) | 2.5% fee | Net into the dev buy | Dev buy, share of supply | FDV | HH5 on time | HH5 late |
|---|---|---|---|---|---|---|---|
| 10% | 10,724.833138 | 268.120828 | 10,456.71231 | 80.35% | $65,000 | 1.0235 | 0.7676 |
| 25% | 17,872.223318 | 446.805582 | 17,425.417736 | 87.20% | $154,000 | 1.1108 | 0.8331 |
| 50% | 22,976.277636 | 574.40694 | 22,401.870696 | 89.75% | $241,000 | 1.1433 | 0.8575 |
| 75% | 25,393.63158 | 634.840789 | 24,758.790791 | 90.64% | $288,000 | 1.1546 | 0.8659 |
| 100% | 26,803.649004 | 670.091225 | 26,133.557779 | 91.08% | $318,000 | 1.1603 | none |


**The table at block 32,119,482, `--fee-bps 0`** (new tokens per KAIRO, worst case: every KAIRO not deposited is held through the sale, so L = depositable − D):

| d (of 785,037,066 KAIRO) | Recovered (USDC) | Dev buy, share of supply | FDV | HH5 on time | HH5 late | M1.11 C/D |
|---|---|---|---|---|---|---|
| 10% | 10,724.833138 | 80.75% | $68,000 | 1.0286 | 0.7714 | 10.2863 |
| 25% | 17,872.223318 | 87.48% | $161,000 | 1.1144 | 0.8358 | 4.4576 |
| 50% | 22,976.277636 | 89.98% | $252,000 | 1.1462 | 0.8597 | 2.2925 |
| 75% | 25,393.63158 | 90.85% | $302,000 | 1.1573 | 0.8679 | 1.5430 |
| 100% | 26,803.649004 | 91.29% | $333,000 | 1.1629 | none | 1.1629 |

**Against Review 10's table:**

| d | HH5 on time (measured) | Review 10 on time | HH5 late (measured) | Review 10 late |
|---|---|---|---|---|
| 10% | 1.0286 | 1.03 | 0.7714 | 0.77 |
| 25% | 1.1144 | 1.11 | 0.8358 | 0.84 |
| 50% | 1.1462 | 1.15 | 0.8597 | 0.86 |
| 75% | 1.1573 | 1.16 | 0.8679 | 0.87 |
| 100% | 1.1629 | 1.16 | none | none |

**Every difference is rounding.** Each measured value, rounded to two decimals, is Review 10's figure. The largest gap is 0.0049 (late at 25%: 0.8358 against 0.84), and every gap is under the 0.005 that two-decimal rounding allows. No difference exceeds rounding, so none needs explaining. The late column is exactly 75.00% of the on-time column at every turnout (`table.json` `lateRange.pct`).

**Blocks 32,112,712 and 32,119,482 give the same numbers to the raw unit.** This was checked, not assumed. Read through `ARC_RPC_URL`, KAIRO emitted 0 logs in blocks 32,112,713 to 32,119,482, and the KAIRO pool's `slot0` and `liquidity` are identical at both blocks. The two forks start from the same KAIRO state.

`VITE_LATE_RATE_TEXT` from run B (in `page.env`): "75% of the on-time rate: about 0.77 to 0.87 new tokens per KAIRO (on time about 1.03 to 1.16), from 10% to 75% turnout, if everyone who didn't deposit holds through the sale". `VITE_CARRY_OVER_TEXT`: "about $10.7k (10% turnout) to $26.8k (100% turnout) of USDC carries over into the new token's dev buy". Both measured at 2026-11-19T21:58Z (the fork block's time).

**The rehearsal's own lifecycle at block 32,119,482, fee 0:**
- **Deposits and sale:** 5 holders deposited D = 159,477,833.68 KAIRO, which the sale sold for 16,211.08764 USDC.
- **Checkpoint:** L = 616,525,414.97 KAIRO. The window was the sale's own block, stopping at log index 1, and 0 leaves were capped at the snapshot amount.
- **Launch and rate:** C = 863,780,835.40 new tokens, so `rateWad` = 1,113,114,973,282,515,591 (1.113 on time, 0.835 late), with `outstanding` 177,517,164.58, `lateReserve` 686,263,670.82 and dust 264,778,652 raw.
- **Honest late claimer:** paid exactly what `late-quote` printed, 75% of its on-time amount.
- **HH6 attacker:**
  - It moved 3/4 of its KAIRO away in the sale's block before the sale, and got it back after.
  - Its whole-balance late claim reverted, and `late-quote` refused `LATE_LIMIT`.
  - Its claim of exactly the 3,011,272.46 KAIRO it kept passed.
- **Day 90:** `burnAll` burned 667,050,915.44 new tokens: 1 raw unit of unclaimed on-time entitlement, the unclaimed reserve 660,646,663.65, the penalties 6,404,251.79 and the dust. Every token was reconciled to the raw unit. Both late claims' KAIRO went to `0x…dEaD`.

The launch used 11,372,288 gas, 67.78% of Arc's cap.

## 7. Audit rounds

Each round was run by an agent that had not written the code, with the code and no conclusions. Severity is the auditor's.

**Contract, round 1** (on `08c6d393`): 0 High, 0 Medium.
- L-1: `LateTotalRises` before launch makes a too-low L uncorrectable.
- L-2: `RateMismatch` is coarse: it pins the rate, not L.
- I-1: a post-launch root can block late claims.
- I-2: a post-launch checkpoint double-counts late deposits.
- I-3: donations of the new token are stuck until the burn.
- I-4: the rescue wording.

**Contract, round 2** (on `08c6d393`, fresh auditor): 0 High, 0 Medium.
- L-1: a post-launch zero root (owner-only).
- L-2: an early low root caps L.
- Infos: decimals precision; invariant 12 relies on honest roots; the wording of invariants 7 and 9 under donations; doc drift.

None was fixed in the contract: every one is owner-only or wording. They are recorded in PRD v2.2 AR-16 with its runbook rule ("no root before step 6a; after launch, a root only to lower a quota for a reason published beforehand"), and are left for Andrew.

**Tools and page, round 1** (on `f01cb97a`): 0 High, 1 Medium.
- **M-1:** the sell-floor fallback could not be signed, because `eligibility-root`'s sale rule required the withdrawal inside the sale. Fixed in `893b7740`: both tools now use one `saleProblem`. The test `tools audit round 1, M-1: …` fails against the old rule and passes now.
- L-1: an LP removed, sold, rebought and re-added across several blocks of the window kept its quota. Fixed: a position touched anywhere in the window before the sale is credited 0 (test `tools audit round 1, L-1: …`). The same review recorded a consequence of the same family as the owner's accepted risk: the wallet and LP minimums are taken separately, so an LP holder who removes liquidity into the same wallet inside the window loses the removed amount's quota (PRD v2.2 ACC row and AR-15).
- L-2: only some accounts were reconciled. Fixed: all snapshot accounts.
- L-3: a price move on a boundary LP position. Recorded (AR-15).
- L-4: the page's late-rate estimate in Claiming. Fixed: it uses the chain's rate.
- L-5: the LP sentence. Fixed.
- Infos, all fixed:
  - `plan-step10` head reads (fixed in round 2 as L-3).
  - The deposit read block comment.
  - A `--previous` root built at another sale is now refused.
  - `late-quote`'s hard-coded 75% is now read from `latePenaltyBps`.

**Tools and page, round 2** (on `893b7740`, fresh auditor): 0 High, 0 Medium.
- L-1: a withdrawal in an earlier transaction of the sale's own block. Fixed in `0ca0ef81` with `withdrawnEarlierInBlock` and a test.
- L-2: the PRD and the code disagreed on the touched rule. Fixed in the PRD.
- L-3: `plan-step10` reads roots at the head. Fixed: at its read block.
- L-4: `eligibility-root` does not re-derive the leaves. Fixed with a printed "NOT VERIFIED HERE: the leaf amounts" line.
- I-1 to I-6: I-2 and I-3 fixed (wording, dead code); the rest recorded.

Round 2 in both scopes found no High or Medium. Under the two-round rule, the Lows are logged and the work ships to Andrew's review.

## 8. Not proven

- **Andrew's contract audit round on `cfcc0043…320c`.** It has not happened, and nothing may be deployed before it passes.
- **An LP position's price moving inside the sale's block, before the sale.** The LP credit uses block-boundary reads, and a position the manager touched is credited 0, but a price move inside a block without a manager touch is not replayed (recorded, AR-15).
- **The sell-floor fallback through both tools.** It is proven by unit tests only. The rehearsal uses `bundle-sell`.
- **No real Safe signature:** every Safe transaction is executed on a fork by impersonated owners.
- **dEaD's direct pool position** is covered by unit tests only. No live dEaD direct position exists to replay.
- **`--move-safe-usdc-out`** was not exercised.
- **`measure:z3`** was not run.
- **`mutants.py`'s HH5 group** was checked against the source (`--check`) but not run.
- **`11-holder-late-quote.png`** is kept in `docs/migrate/ui/` only as the superseded M1.11 screen.
- **The fork's clock** is moved forward to now by each rehearsal (stated in each verdict). The state is the fork block's.

## 9. Commits

Every commit after `32a53fd8`:

- `786e20bd` tools/migrate-snapshot: HH6, the checkpoint window (Andrew's lowest-balance rule) and lateTotal
- `08c6d393` contract: HH5, late claims paid from a reserve bought at launch (Andrew's fix for C2)
- `f01cb97a` tools, page: HH5 and HH6 through the operator tools, the proofs, the rehearsal and the holder page
- `893b7740` tools, page: audit round 1 (tools and page) fixes: M-1 and L-1, L-2, L-4, L-5
- `0ca0ef81` tools: audit round 2 (tools and page) Lows L-1, L-3, L-4, I-2, I-3
- (this documents commit) docs: M1.12 report, PRD v2.2, session log and regenerated screenshots

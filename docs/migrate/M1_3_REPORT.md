# Argus Migrate M1.3 report

**Date:** 2026-11-02. **Branch:** `feat/argus-migrate`, from `8d899a79`. Nothing was deployed, broadcast or pushed. No key was used. Mainnet was only read, through `ARC_RPC_URL`.

## 1. Status

**Ready to push.** R-7 now swaps inside the contract, per PRD v1.4. Two fresh audit rounds on this source found no High or Medium, and the suite is green with the fork lane running: 213 passed, 0 failed, 0 skipped.

The full migration ran against the real Portal 9 line on an Arc fork. On 800M real KAIRO sold into its real pool, it recovered 48,191 USDC. The opening buy took 94.83% of supply and did not latch the bond.

**Three things to read before launch, none of them blocking this push:**

- **R-5 can't tell the Safe's launch from a stranger's.** It proves "a Portal 9 launch quoted in USDC", as the PRD asks. A look-alike launch sent to the Safe passes if the signers sign its address, and it can't be undone (section 8, L-1).
- **Portal 9's Arc address isn't pinned.** The deploy script refuses Arc until `ARC_PORTAL` is set in a reviewed commit (section 10, question 2).
- **Y7's "creator of record" is wrong for this launch.** A contract launcher naming a payout wallet makes that wallet the creator, so it would be the KAIRO team (section 2).

## 2. Spec and Portal 9 pin

**Spec:** `ARGUS_MIGRATE_PRD_FINAL_v1.4_2026-11-02.md`, sha256 `821e77d25db47ecdb0ab69f8d865f3ac864bef383a57829dbe42d21ff339d3f9`, rulings Y1 to Y7 present. Copied unchanged (`cmp` exit 0).

**Pin:** commit `da459cd130e0a6a9d356b2676fbcfae370a5104e`. Its `contracts-portal9/src` tree is `1d6915f47453d1771aa2f73c0d3de6ca67608b45`, verified with `git rev-parse`. All reads below are from an archive of that commit.

| Question | Answer | Where |
|---|---|---|
| How a launch's pool is read | `launches(token)` returns `hook`, `quote`, `poolId`, `tokenIsToken0`. The key isn't stored: it is `(sorted quote and token, DYNAMIC_FEE_FLAG, 200, hook)` | `src/ArgusV6Portal.sol:660`, `:464`; `src/types/ArgusV6Types.sol:136` |
| How a public exact-input buy is called | `sender` is anyone but the Portal, escrow, executor or router. `hookData` counts only when `sender == portal`, so it is empty. `amountSpecified < 0`, `zeroForOne == quoteIsToken0`. The hook takes the tax from the input in `beforeSwap`: `ceil(gross * pips / 1e6)` | `src/ArgusV6TaxHook.sol:564-580`, `src/libraries/ArgusV6SwapCases.sol`, `src/libraries/ArgusV6FeeMath.sol` |
| How to settle it | swap, sync, pay, settle, take. Copied from the Portal's own `unlockCallback` | `src/ArgusV6Portal.sol:532-561` |
| Any rule refusing a contract swapping through `unlock` | None. No `code.length` or origin check on the swap path. `tx.origin` only matters for the snipe list while the surcharge is live | `src/ArgusV6TaxHook.sol:308`. Proven by real swaps in section 5 |
| What can refuse it | `PartialFill` if the pool stops early, `InvalidAmount` on dust. Both revert cleanly | `src/libraries/ArgusV6SwapCases.sol:90` |
| The opening buy is uncapped | Yes. `c3981e95` (AF-100) is an ancestor of the pin and deleted `BundleCrossedTheBond`. Only `minTokensOut` bounds it | `src/ArgusV6Portal.sol:519` |
| The opening buy never latches the bond | Yes. `OPENING` is surcharge-only, so `publicClass` is false, and only public-class swaps reach `_bondCheck` | `src/ArgusV6TaxHook.sol:315`, `:356`. Measured in section 5 |

**The first public swap does latch it.** A late claim is public-class, so the first one can be the swap that sets the bonded flag. The test asserts this. Y3 only says the dev buy never does.

**Y7 against the code.** `launch` makes a contract launcher's `p.payout.wallet` the creator of record (`src/ArgusV6Portal.sol:194`). With runbook step 8's payout to the KAIRO team, the Safe is the launcher and the team is the creator. Y7's text says the Safe is both.

## 3. Diff summary

**`contracts-migrate/src/ArgusMigration.sol`:** 604 lines, 14,834 bytes of runtime code (limit 24,576).
- **Constructor:** adds `quoteToken`, `sourcePool` and `portal`, and reads `poolManager` from the Portal. Refuses a pool whose tokens aren't exactly `oldToken` and `quoteToken`, in either order.
- **R-5:** reads the launch record, refuses no record or a non-USDC quote, rebuilds the key and requires it to hash to the recorded pool id, stores it. The 20% bound is unchanged.
- **R-7:** the v1.4 signature and steps 1 to 7. State is written before any swap, and the sell and buy go through the pinned pools with their two callbacks. Every amount is a balance delta. Pays 75% (floor) and counts the rest in `totalPenaltyHeld`.
- **Removed:** `topUp`, `lateReserve`, `LateReserveExhausted`, `totalToppedUp` and `lateQuote`.
- **`lateQuote` removed, not replaced (R-12):** a quote depends on two live pools, and an on-chain estimate would be read as a promise. The site uses `late-quote`.
- **R-9:** rescue refuses `quoteToken`. **R-8:** `burnAll` zeroes `totalPenaltyHeld`.

**No router.** I did not conclude a router was safer. Both direct paths ran against the real venues in section 5, with no caller-supplied pool, path or calldata.

**`script/DeployArgusMigration.s.sol` (R-13):** requires `MIGRATE_OWNER == MIGRATE_OWNER_SAFE`, code at that address on every chain, and the expected quote, pool and Portal. On Arc those are constants the env can't change, and the Portal must answer with Arc's PoolManager. V3 bounds unchanged.

**`tools/migrate-checks`:**
- **`plan-step10`:** no reserve, `topUpLater` or `--operator`. `amount` is every new token the Safe holds and `rateWad = floor(amount * 1e18 / totalDeposited)`. Keeps the 70% check (X2) and the fork simulation asserting `outstanding`.
- **`late-quote`, `v4-math` (new):** section 5.
- **`sell-floor`:** unchanged. The contract change doesn't touch it, and its proof still passes.
- **`mutants.py`, `build-portal9-fixture.sh` (new):** M1's mutant lists only existed in session scratch space, and the fixture needs a way to be rebuilt.

**`contracts-migrate/test/fixtures/portal9/`:** creation bytecode for 15 contracts, 404 KB, built with Portal 9's own settings (via-IR). `build-portal9-fixture.sh --check` rebuilt it byte for byte.

## 4. Tests changed or removed

**Removed, because the function is gone:**

| Test | Replaced by |
|---|---|
| `test_R5_largerReserve_stillPossibleThroughTopUp`, `test_R5_topUp_anyoneAddsToLateReserve`, `test_R5_topUp_revert_notClaiming`, `test_R5_topUp_revert_zero` | Nothing. `test_R12_removedFunctionsAreGone` checks the selectors |
| `test_R12_lateReserve_zeroPastBurnAt_withARealSurplus`, `test_R12_lateReserve_saturatesWhenBalanceBelowOutstanding` | Nothing |
| `test_R7_revert_reserveExhausted_exactBoundary`, `test_R7_revert_exhaustedLeavesNoStateAndNoPull` | Nothing. No reserve exists to run out |

**Moved and rewritten:** the other 9 R-7 unit tests became `test/ArgusMigration.late.t.sol`, because every one called the old signature and asserted the old payout.

**Changed:**

| Test | Why |
|---|---|
| Every constructor call | New arguments |
| `test_R5_depositNewToken_setsEverything` | Asserts the stored key, not `lateReserve` |
| `test_R5_surplusBoundary_exactlyTwentyPercent`, `test_R6_claim_allDepositorsLeaveOnlyDustReserved` | Dropped `lateReserve` reads |
| `test_R5_zeroDeposits_goesLiveWithLateReserveOnly_D2` | Renamed `test_R5_zeroDeposits_goesLive_D2` |
| `test_R8_burn_sendsEverythingToDead` | R-7 keeps no old tokens, so a stray send proves the old-token burn. Asserts the penalty goes too |
| `test_R12_views_zeroBeforeClaiming`, `test_noReturnTokens_fullLifecycle`, the three reentrancy tests | New flow. The no-return lifecycle now covers a no-return USDC too |
| `test_everyProofInFixture_verifiesThroughLateDeposit` | New signature |
| Fork `test_fork_fullLifecycle` | Now sells real KAIRO into the real pool, with a mock on the v4 side. A direct send proves `burnAll` moves real KAIRO |
| Fuzz `_latePhase` | Asserts the exact swap output. Fee-on-transfer old tokens must revert |
| `test_deployScript_allScenarios` | R-13. M1's local-chain exemption from the code check is gone, because v1.4 has none |
| Invariant 7 (`burnedLeavesNothing`) | Renamed invariant 9, to match the PRD's numbering |

**Added:** `test_Y1_ownerCancelsDuringTheDepositWindow_andEveryoneIsRefunded`, R-5's five refusals, R-9 on the quote, 7 constructor tests, the R-7 suite, and the real-line suite.

## 5. Results

`forge test` with `ARC_RPC_URL` set: **213 passed, 0 failed, 0 skipped**, in 12 suites.

| Kind | Tests | Depth |
|---|---:|---|
| Unit | 142 | 107 in the main suite, 35 in the R-7 suite |
| Fuzz | 17 | 1,024 runs each. 13 in the main suite, 4 on R-7 |
| Invariant | 27 | 9 invariants x 3 token configurations, 256 runs x depth 200 |
| Merkle parity | 7 | 22 holders from the fixture |
| Deploy script | 1 | One function, because `vm.setEnv` is process-wide |
| Fork | 19 | 7 on the real Portal 9 line, 3 lifecycle, 3 KairoSell, 6 SellFloor. 0 skipped |

The R-7 suite covers each slippage refusal on both sides of its boundary, the deadline, snapshot caps across on-time plus late, a reentrant old token at the pull and at the callback, re-entry from inside each swap, malicious callback callers, partial fills, dust in both tokens, stray balances, and the exact split with rounding across all penalties. It runs every pool orientation.

**Other checks:** `migrate-checks` unit tests 19 of 19. `migrate-snapshot` unit tests 12 of 12. `tsc --noEmit` clean on `migrate-checks`. `prove:local` pass. `prove:sell-floor` pass. `prove:step10` 20 of 20. `prove:late-quote` 13 of 13.

### The real Portal 9 line, on a fork at block 29,194,401

Real KAIRO, its real pool, the real router, Arc's real PoolManager and PositionManager, and 15 Portal 9 contracts from the pinned bytecode with a real launch. Tests run in both token orders.

| Step | Measured |
|---|---|
| Deposits | 800M KAIRO. **Balances are written with `deal`**: the point is the size of the sale, and real holders can't all be made to deposit on a fork |
| Safe sells through the router | 48,191.35 USDC |
| Launch | 11.3M gas. All USDC less the seed as one opening buy |
| Opening buy | 948,396,007 tokens, **94.83% of supply**. Past the bond tick, `bonded()` false |
| `depositNewToken` | Passes with `rateWad = floor(amount * 1e18 / totalDeposited)` |
| Late claim, 10M KAIRO | 62.58 USDC in the middle, 65,093 new tokens gross, 48,820 paid, 16,273 penalty |
| Tax | The escrow's 6909 balance rose by exactly `ceil(usdcMid * 1%)` |
| Bond | The late claim, the first public swap, latches it |
| Day 90 `burnAll` | The penalty and the unclaimed entitlement go to dEaD. Zero left. The Safe kept none |

**Late claims pay less than the PRD says.** That claim is 0.00488 new tokens per KAIRO against 1.1855 on time, or **0.41%**. PRD section 4 says roughly 1%. Audit round 1 measured 3.28% at d = 10%, 0.74% at 50% and 0.37% at 100%. The announcement must say so, so use figures re-measured at the snapshot block.

**USDC in these forge tests is a shim,** because Arc's precompile can't run under forge. The `late-quote` proof below is what runs real USDC.

### `late-quote`, held to real swaps

`prove:late-quote` runs Circle's `arc-anvil`, where USDC's precompile is real, on a local fork at the pin. It deploys the line from the fixture, launches, and sends the real `lateDepositAndClaim` with the printed minimums. A real holder sold 13.3K, 265K and 2.65M KAIRO, in both pool orientations.

**USDC, payout and penalty matched the tool to the raw unit in all 6 cases.** At a zero margin, `minNewOut + 1` reverts and `minNewOut` passes.

Limits:
- The proof sells into the undrained pool, because no sale ran first. The math is the same, and `v3-math` was already held to real swaps at other sizes.
- The migration's owner in this proof is an impersonated address, not a Safe.
- `v3-math` only sells token1, KAIRO's direction, so the tool refuses a token0 old token.

**Stated margin:** 100 bps per swap by default. `minNewOut` is what the buy pays for `minUsdcOut`, less the margin again, so it doesn't revert on the slippage it allows.

### Invariants

Invariants 1 to 9, 27 campaigns, **1,382,400 handler calls**. Calls minus reverts is how often each transition really happened.

| Action | Calls | Reverts | Happened |
|---|---:|---:|---:|
| `deposit` | 93,393 | 76,125 | 17,268 |
| `withdraw` | 92,799 | 86,898 | 5,901 |
| `cancel` | 92,043 | 92,014 | 29 |
| `cancelStale` | 91,233 | 90,428 | 805 |
| `refund` | 91,206 | 90,377 | 829 |
| `depositNewToken` | 91,368 | 85,733 | 5,635 |
| `claim` | 92,151 | 87,665 | 4,486 |
| `lateDepositAndClaim` | 92,448 | 81,266 | 11,182 |
| `burnAll` | 90,720 | 89,153 | 1,567 |
| `rescueProtected` (attack) | 92,880 | 92,880 | **0**, as it must be |
| `rescueForeign`, `donateOld`, `donateNew`, `donateQuote`, `warp` | 462,159 | 0 | 462,159 |

**One honest zero.** In the fee-on-transfer campaigns `lateDepositAndClaim` succeeded **0 of 30,816** times, because a V3 pool refuses a short payment. So invariants 7 and 8 only faced late claims in the other two configurations: 5,002 real claims at 18/18 and 6,180 at 8/18. KAIRO has no transfer fee, measured in M1.1.

**Limit:** the invariants run on mock venues, and the handler sends min-outs of 0.

### Mutants

125 mutants on a scratch copy, stopping at the first layer that kills each one: unit, fuzz and parity (256 runs); then 18/18 invariants; then the fork lane.

| Set | Killed | Note |
|---|---:|---|
| M1 | 35 of 35 | M1 had 38. Three broke code v1.4 removed (the reserve checks and the reserve view) |
| M1.1 | 31 of 31 | 19 V3 bounds and 5 surplus mutants copied unchanged. 7 script ones rebuilt, because the script was restructured |
| M1.3, new | 58 of 59 | 49 on R-7, R-5, R-8, R-9 and the constructor, 10 on R-13. **37 are on R-7 itself** |

- **By layer:** 121 by unit, fuzz and parity, and 2 by the fork lane, then 1 after a fix. The invariant layer killed none, but it only runs on what the first layer missed, so that doesn't measure the invariants.
- **Survivor, fixed:** "deployer default not the sender" (M1.1). `test_deployScript_allScenarios` now asserts the predicted address, and the mutant fails it.
- **Survivor, can't be killed:** "callback pays what's owed, unchecked" (M1.3). The line above it has just required `owed == credited`, so it behaves identically.
- **Mock-blind, found by the fork lane:** both price-limit mutants. The mocks ignore the limit, and the real pools don't.
- **Scope:** the deployer fix and the one re-run came after the pass. It touched only a test. Mutants were chosen by hand, so this is evidence, not exhaustive.

## 6. Gas

`forge test --gas-report`, unit and fuzz, 256 runs. Minimums are reverts, and the figures are on mock tokens. Deployment: 3,335,250 gas, 14,834 bytes of runtime code.

| Function | Min | Avg | Median | Max | Calls |
|---|---:|---:|---:|---:|---:|
| `openDeposits` | 25,189 | 138,882 | 138,994 | 138,994 | 4,228 |
| `deposit` | 30,921 | 101,564 | 112,838 | 180,913 | 7,145 |
| `withdrawDeposits` | 24,063 | 86,870 | 88,801 | 96,497 | 3,425 |
| `cancel` | 23,498 | 30,515 | 30,275 | 47,212 | 271 |
| `cancelStale` | 23,739 | 26,738 | 25,800 | 30,206 | 5 |
| `refund` | 28,901 | 65,332 | 70,355 | 109,355 | 781 |
| `depositNewToken` | 24,470 | 212,507 | 291,831 | 298,206 | 5,715 |
| `claim` | 28,857 | 111,232 | 104,221 | 157,872 | 4,129 |
| `lateDepositAndClaim` | 30,847 | 425,100 | 525,946 | 684,582 | 3,434 |
| `burnAll` | 28,835 | 73,637 | 73,779 | 97,588 | 2,068 |
| `rescue` | 24,531 | 40,299 | 31,933 | 62,482 | 13 |
| `renounceOwnership` | 2,460 | 2,469 | 2,469 | 2,479 | 2 |
| `transferOwnership` | 47,848 | 47,848 | 47,848 | 47,848 | 1 |
| `acceptOwnership` | 23,532 | 25,932 | 25,932 | 28,333 | 2 |
| `entitlementOf` (view) | 2,645 | 6,778 | 5,856 | 11,834 | 6 |

The two callbacks only appear as refusals here, and a successful one is part of `lateDepositAndClaim`.

**`lateDepositAndClaim` on the real venues:**

| Where | Gas |
|---|---:|
| `arc-anvil`, real USDC, real pools, a real transaction | **about 450,200** |
| Forge fork, `--isolate`, USDC shim | 445,146 to 445,948 |
| Forge fork, not isolated | about 298,000, an **undercount**: one test is one transaction, so storage is already warm |

Use 450,000. Audit round 1 measured 562,000 with a dividend lane on, which the runbook's lane 0 avoids. Arc's block limit is 30M.

## 7. Differences from PRD v1.4

| What | Detail |
|---|---|
| `poolManager` immutable | Not in 2.1's list. Read from `portal` once at construction, because R-7 needs it and a Portal's manager is itself immutable |
| Stricter than R-5 | Also refuses `newToken == quoteToken` and a key that doesn't hash to the recorded pool id |
| Stricter than R-7 | Refuses `usdcMid == 0` and `payout == 0`, and a partial sell or buy with a named error |
| R-8 | "Unchanged", except it zeroes `totalPenaltyHeld`, as it already zeroed `outstanding` |
| R-13 | Env holds both `MIGRATE_OWNER` and `MIGRATE_OWNER_SAFE`. Arc refuses any old token but KAIRO, and any Portal not pinned in the script. Chain 31337 takes its expected addresses from env, and any other chain is refused |
| `plan-step10` | Keeps its name, though the step is now 9. `--operator` is removed too: the prompt named reserve and `topUpLater`, and X1 removes the operator's reason to exist |
| Section 4 | "Roughly 1% of the on-time rate" measures 0.41% (section 5) |
| Y7 | "Creator of record" doesn't match Portal 9 (section 2) |
| Integration test | The line deploys by plain CREATE from the test, not through the CREATE2 deployer, and leaves out price readers and the identity signer set. A USDC-quoted WALLET launch reaches neither. The Safe is a `MockWallet` |

## 8. Audit

Two fresh subagents, each given only PRD v1.4, `src`, `script`, `test`, the libraries and the pinned Portal 9 sources it calls, in a clean copy. Round 2 also got the Escrow, CreatorRegistry and RewardAccounting sources. Both could write and run PoCs, on real venues on a fork. Neither ran the invariant campaigns or the whole suite, which I barred because another session runs campaigns on this machine.

Round 2 reviewed the same contract and script source as the final one (sha256 below). Round 1 did too: **no audit finding changed the contract or script.** Test comments carry some rationale, including "audit round 1", so round 2 was not wholly blind to round 1's conclusions. It says it re-derived the two findings that named.

**Totals:** round 1, 0 High, 0 Medium, 5 Low, 7 Info. Round 2, 0 High, 0 Medium, 6 Low, 6 Info.

| Finding | Rounds | Done |
|---|---|---|
| **R-5 proves "a USDC launch", not "the Safe's launch".** A stranger's look-alike at 10% tax passes if signed, for good. | 1 L-1, 2 L-2 | **Not changed.** R-5 says exactly this, and its signature is the PRD's. Pinned by `test_fork_L1_strangersLaunchPassesR5`. Question 1 |
| **Nothing enforces "the surcharge is long over".** A late claim within 3 seconds of launch pays 494 tokens instead of 48,820. Only `minNewOut` protects it. | 1 L-2, 2 L-4 | **Not changed.** The runbook's order makes this hard to reach, and `late-quote` includes a live surcharge. Pinned by `test_fork_L2_surchargeWindow_onlyMinNewOutProtects`. Question 1 |
| **Lane 0 is assumed.** With a dividends lane on, the contract is an eligible holder, and dividends pushed to it are stranded. Round 2's PoC: 219,017 raw USDC. | 1 L-3, 2 L-1 | **Not changed.** Step 8's lane 0 prevents it. Question 1 |
| **The script trusts env for the Safe, and doesn't pin the penalty.** A wrong contract in both variables, or penalty 0, deploys. | 1 L-5, 2 L-5 | **Not changed.** R-13 is met as written. Runbook step 3 is the control. Question 1 |
| **A fuzz test failed:** dust called a cap failure. | 1 L-4 | **Fixed.** The test was wrong, and the contract rightly refuses |
| **Amount and rate wrong together pass R-5.** 8e8 raw at rate 1 lets the Safe keep 948M tokens. | 2 L-3 | **Not changed.** AR-1 in effect. `plan-step10` closes it: it asserts the Safe ends at 0 |
| **Late claims depend on the source pool:** if LPs remove all liquidity they revert. | 2 L-6 | **Logged.** Nothing is lost. Real-size claims fill: the pool holds about $660 reachable after an 800M sale |
| Sandwiching: a $712 front-run cost a 10M claim 21% of payout, at a profit. Bounded by min-outs only. | 1 I-2 | **Logged,** AR-11. Spell the site's margin out as tight, 1 to 2% |
| Stray USDC is stranded for good | 1 I-4, 2 I-3 | By design. Rescue refuses it, and nothing counts it |
| Y7's creator of record; PRD's "roughly 1%" | 1 I-1, I-3; 2 I-5, I-6 | Section 7. For the PRD's next revision |
| The in-flight check is any `nonReentrant` guard, and invariant 8 is one-sided | 2 I-1, I-2 | Logged. Only matters with a non-genuine pool, which R-13 rules out on Arc |
| Rescue can move a new token sent before R-5 | 1 I-6, 2 I-4 | Logged. Nobody is entitled to it yet |
| Very small claims refused; Arc refused until `ARC_PORTAL` is set | 1 I-5, I-7 | Logged. The holder keeps the tokens. Question 2 |

**Test gaps both auditors named:** the invariants run on mocks with min-outs of 0; the Safe is a `MockWallet`; no fork test covers a non-zero dividends lane or LP removal; the real source pool only ran in its one real order; the Arc script path only runs through a test harness with etched mocks.

**Not reviewed by either:** the sources of KAIRO, the V3 pool, LaneExecutor and FeeRouter, and a real Safe. Tools were out of their scope, and `late-quote` and the new planner have had **no independent audit**: the proofs in section 5 are their only evidence. The standing rule on external deliverables will apply before the holder page uses `late-quote`.

## 9. Contract source

| When | sha256 of `contracts-migrate/src/ArgusMigration.sol` |
|---|---|
| Session start | `d6527548f2d7f28c01c9d00a918959793464734f1579ad369c8a72f2e94015a4` |
| Both audit rounds, and session end | `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` |

## 10. Open questions

**For M and Andrew:**

1. **Should the accepted Lows become checks?** R-5 can read the launch's hook and refuse a live surcharge or non-1% tax, and the deploy script can compare the owner with `portal.lineControl().safe()` and pin 2,500 on Arc. Binding R-5 to the launcher needs the launch's salt and name, which changes the PRD's signature.
   - **My recommendation:** add the script checks now, since they don't touch the contract. Then add the R-5 checks on tax, dividends lane and surcharge window: the phase change is the one irreversible step, and each read is small.
   - **Cost:** any change to `src` reopens the two-round gate. I didn't make these because the brief says fix High and Medium, and they go beyond the PRD's text.
2. **Portal 9's Arc address.** `ARC_PORTAL` in the deploy script is zero, so every Arc deployment refuses until a reviewed commit sets it. No item in PRD section 7 owns this. O6 covers only the Safe.
3. **Correct Y7 and section 4 in the next PRD revision.** The team's wallet, not the Safe, is the creator of record. What rights the role carries matters for KAIRO, and I didn't trace them.

**For the runbook:**

4. **Step 9 should say to check the token address against the launch transaction,** because of L-1. The planner prints the reminder and can't do it.
5. **Step 8 should say lane 0 is load-bearing,** and step 9 shouldn't run within 3 seconds of launch.

**Still open from the PRD:** O3, O4, O6, O7, O8. O8 needs a real Safe: `prove:late-quote` covers the swaps on real USDC, not the Safe's flow.

**For whoever merges:** `foundry.toml` doesn't set `isolate`, so a default run undercounts late-claim gas, and a transient-storage assertion written without `--isolate` can read false. A test that needs it should say so.

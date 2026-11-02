# Argus Migrate M1.1 report

**Date:** 2026-11-02. **Branch:** `feat/argus-migrate`, from `ce17ace9`. Nothing was deployed, broadcast or pushed. No key was used. Mainnet was only read, through `ARC_RPC_URL`.

## 1. Status

**M1 is not ready to push.** All 157 tests pass with none skipped, including 6 fork tests on real KAIRO, and two audit rounds are done. Three things block it:

1. **The rulings are missing.** `ARGUS_MIGRATE_PRD_FINAL_v1.1_2026-11-02.md` is byte-identical to v1.0: same sha256 (`7dfe58af…`), and 0 matches for `v1.1` or `V1` to `V7`. Re-checked at the end of the session: unchanged. I worked from your prompt's wording of V3, V5 and V7. **V1, V2, V4 and V6 were never seen, so any requirement in them is unmet.**
2. **One Medium is open (F-1).** A rate that is wrong by any factor passes if the first deposit is worked out from that same rate. Only runbook text can close this, and I may not edit the PRD. See section 8.
3. **Section 4's numbers are wrong for KAIRO.** The G2 runbook step says to recompute section 4 before announcing if an assumption fails, and three of the four failed. Measured net recovery is 7 to 9% lower than the PRD, and runbook step 6's minimum-out can't work at any participation level.

No KAIRO root can be published yet either: 36 contract holders with 14.98M KAIRO are unidentified (section 7).

## 2. RPC proof

Chain id `0x13b2` (5042). First `eth_blockNumber`: `0x1bd773e` (29,194,046). All G2 state is pinned to **block 29,194,401**.

The endpoint is public and rate-limited: `-32005 rate limit exceeded`, and `-32012 requested range too large` at 10,001 blocks (10,000 is accepted). M1's scanners treated a rate limit as an oversized range and would have aborted. Both are fixed, and the snapshot tool has 3 new unit tests for it.

## 3. G2

### Pool state at block 29,194,401

| Field | Measured |
|---|---|
| `factory()` | `0xf0db7b58379503491d857dB50AC9ece64c653918` |
| token0 / token1 | USDC `0x3600…0000` / KAIRO `0x3EAd4E80…D3EA` |
| fee / tickSpacing | 10,000 (1%) / 200 |
| `slot0` | tick 350,865, sqrtPriceX96 3291862171946459448666881158359428814 |
| `feeProtocol` | 102: 1/6 of the swap fee on each side goes to the Uniswap protocol fee |
| liquidity | 2,237,325,007,115,172,818 |
| Pool balances | 110,837,648.66 KAIRO, 49,278.07 USDC |
| USDC a sell can reach | 48,852.03. The remaining 426 is protocol fees (417.40) and owed LP fees |
| KAIRO on the active curve | 92.96M virtual. About 17.3M more sits in other LPs' ranges below the price, by hand calculation, and 0.54M is protocol fees |

KAIRO flows from all 21,052 pool logs reconcile to the balance: swaps, mints, LP collects and protocol collects imply 110.838M.

### LP position

| Item | Measured |
|---|---|
| Events since creation | Initialize 1, Mint 149, Burn 1,910 (96 removed liquidity), Collect 1,906, Swap 17,083 |
| Minter | `0x39654A85…1377`, Uniswap V3 Positions NFT-V1, the shared position manager (51,206 NFTs) |
| Launch position | NFT 7574, ticks **[198000, 398400]**, liquidity 2,235,145,428,866,183,536, quote side 0, KAIRO 999,999,999.9997 |
| `ownerOf(7574)` at the pin | `0xE20E4297759597Da75c8998EE76Ec900600aD920` |
| Creating transaction | `0xe95f4d088a96b698bcc9996a5a00e917a5cd2b1610fb8c62545050710ad7fcd0`, block 19,609,920 |
| Other live ranges | 6, from other LPs |

**FeeLocker candidate: `0xE20E…D920`.** Evidence:
- It holds the launch NFT.
- It has 5,935 bytes of code. `name()` and `symbol()` revert, and it answers `positionManager()`.
- KAIRO and the locker both answer selector `0x9361266c` with the launcher `0xCAD7…8C8B`, and that launcher's `locker()` returns this address.
- The launcher created the token, pool and position in the one transaction above.
- In the Collect transaction checked, it received the position's fees, sent all the KAIRO to dEaD and split the USDC among four addresses.
- A fork test shows anyone can trigger that collect.

### Verdicts

| PRD assumption | Verdict | Evidence |
|---|---|---|
| (a) factory is Tolly's | **REFUTED** | It is the shared Arc Uniswap V3 factory this repo also configures (`ark-web/lib/arc.ts`, `argus-abi.json`). Tolly's own contract is the launcher |
| (b) single-sided, start tick to max tick | **REFUTED** | Single-sided and anchored at start tick 398,400: yes. Reaches the usable bound (−887,200, since KAIRO is token1): no, it stops at 198,000. This doesn't change a sell, which moves the tick up |
| (c) LP held by FeeLocker | **CONFIRMED** | As above. "FeeLocker" is the PRD's word; the contract has no readable name, and the launcher calls it `locker()` |
| (d) sells pay 1% in the token, burned | **REFUTED** | See below |

**Proof of (d),** fork at the pin, selling 100,000 KAIRO through a real `pool.swap`:

| Measure | KAIRO |
|---|---|
| Leaving the seller | 100,000 |
| Arriving at the pool | 100,000 |
| Arriving at dEaD during the sell | **0** |
| Added to protocol fees | 166.67 |
| Burned by a later locker collect | **832.52, or 0.8325% of the sell** |

The 1% is the pool's swap fee, not a token tax. KAIRO's 2,181-byte runtime has no tax path. The burned figure matches 5/6 of 1% times the position's liquidity share to the wei. None of the last 50 real sells burned inside its own transaction. The burn only happens when someone calls the locker.

Limit: Arc's USDC precompile can't run under forge, so the USDC movement uses the repo's measured shim. KAIRO and the pool are the real contracts.

## 4. Recovery table

Exact V3 math over the two initialized ticks above the price, read from the pool's bitmap: `tools/migrate-checks/src/g2-recovery.ts`. **A real `pool.swap` on the fork matched it to the raw unit at all five sizes.** `d` is a share of the 832,412,141 depositable KAIRO, not the PRD's 895.4M.

| d | KAIRO sold | Recovered | 2.5% fee | Net | Above 8,107 cap | PRD recovered | PRD net | PRD above cap | Net diff |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| 10% | 83,241,214 | 25,304 | 633 | 24,671 | 16,564 | 27,234 | 26,554 | 18,365 | −1,883 |
| 25% | 208,103,035 | 37,105 | 928 | 36,178 | 28,071 | 40,329 | 39,321 | 31,133 | −3,143 |
| 50% | 416,206,070 | 43,936 | 1,098 | 42,837 | 34,730 | 48,027 | 46,826 | 38,638 | −3,989 |
| 75% | 624,309,106 | 46,808 | 1,170 | 45,637 | 37,530 | 51,290 | 50,008 | 41,819 | −4,371 |
| 100% | 832,412,141 | 48,389 | 1,210 | 47,180 | 39,073 | 53,094 | 51,767 | 43,578 | −4,587 |

Holding the PRD's 895.4M constant still leaves net 927 to 4,249 lower, so most of the gap is pool state, not supply: reachable USDC is 48,852 against the PRD's 53,150, which came from DexScreener a day earlier. The PRD's buy-in columns need the Portal 9 curve and were not recomputed.

**Findings for the announcement and the runbook:**
- "~$53k of liquidity carries over" (runbook step 4) should be at most about $48.4k before the fee.
- **Runbook step 6 can't execute as written.** The average sale price is **47.5% to 90.0% below spot** across these rows, so a minimum-out at TWAP minus 3% would revert at every level. I compared with spot (0.000579 USDC per KAIRO) and did not measure the TWAP.

## 5. G1

Block range 29,193,777 to 29,196,276: 2,500 consecutive blocks over 1,268 seconds, about one block every 0.5 seconds.

| Measure | Result |
|---|---|
| Same timestamp as previous block | 1,232 of 2,500 = **49.28%** |
| Interval distribution | 0 s: 1,232. 1 s: 1,268. Nothing longer |
| Blocks per complete second | 1 block: 90 seconds. 2 blocks: 1,124. 3 blocks: 54 |
| N is first in its second, N+1 shares it | 1,178 of 1,267 = **92.98%** |
| N is later in its second, N+1 shares it | 54 of 1,232 = **4.38%** |
| Ordering indicator | Of 2,218 blocks with 2+ transactions, 2,192 (98.83%) are sorted by tip paid, high to low. 303 of those have all-equal tips and say nothing |

**Caveat from M1:** sorted fees are consistent with fee ordering, not proof of it. 26 blocks are not sorted.

**What it means for second 0:** block N+1 shares block N's timestamp about half the time, and it depends almost entirely on where the launch lands. Land first in a second and the buy-in has about a 93% chance of the same timestamp; land second and about 4%. The operator doesn't control this directly, and it is a 1,268-second sample of ordinary traffic, not a launch. Plan on missing about half the time unless the launch can be timed to the start of a second. That makes O1 (what happens to the USDC after a miss) a decision that is likely to be needed, not an edge case.

## 6. Fork tests

`make fork-test`: **6 run, 6 passed, 0 skipped**. The two original tests ran against real KAIRO for the first time. The lifecycle and lookalike suite forks at the chain head, 29,200,868 in the logged run. The G2 suite pins 29,194,401.

| Test | Result |
|---|---|
| `test_fork_fullLifecycle` | Pass. **`burnAll` moved the contract's exact 101,553.31 real KAIRO to dEaD** (asserted as an exact delta). Credits equalled amounts sent, so no fee on deposit |
| `test_fork_refusesTheLookalikeToken` | Pass |
| `test_fork_v5_kairoTransferToDeadSucceeds` | Pass. A real holder sent 15,224.49 KAIRO to dEaD, with exact deltas on both sides |
| `test_fork_g2_sellPaysOnePercentAsAnLpFee_burnedLaterByTheLocker` | Pass |
| `test_fork_g2_lockerCollectIsPermissionless` | Pass |
| `test_fork_g2_recoveryMathMatchesARealSwap` | Pass, 5 of 5 sizes to the raw unit |

M1's open L-3 question is answered for KAIRO: it accepts transfers to dEaD. The new token has not been checked, because it doesn't exist yet.

## 7. Exclusions

The snapshot tool ran on real Arc for the first time, at the pin: 36,317 logs in 959 chunks, self-check PASS (included + excluded = totalSupply).

**Added to `exclusions.kairo.txt`, with evidence comments:**

| Address | What | KAIRO |
|---|---|---|
| `0xE20E…D920` | FeeLocker | 0 |
| `0xCAD7…8C8B` | Launcher | dust |
| `0xCdC0…55E7` | **A second KAIRO pool**, factory `0xb0C2B0ac…C530` | dust |
| `0x4052…8313` | Pool of two other tokens, holding stray KAIRO | 2.46 |

**After exclusions:** 1,358 holders, 832,412,140.94 KAIRO, 6 excluded addresses with a balance. The included total matches my hand subtraction exactly. This is a measurement run, and its root is not for publication.

**The "NOT YET COMPLETE" note stays.** PRD section 3 excludes every pool holding the token. Of the 403 contract holders:

| Kind | Holders | KAIRO |
|---|---:|---:|
| EIP-7702 wallets | 363 | 167.45M |
| Safe | 1 | 165 |
| Excluded above | 3 | dust |
| **Unidentified** | **36** | **14.98M** |

The largest unidentified holder is `0x00000000Cf1cD5867BE5D90B99A6EBd683BC031c`: 13.27M KAIRO, 1,978 bytes, with owner and pause selectors. `0xE0d05c1F…BFA7` (165,964 KAIRO) has `factory()`- and `protocolFees()`-like selectors but answers no `token0()`, so it deserves a look. I found no inbound KAIRO to the top holders I walked back over 300,000 blocks. The classifier is `tools/migrate-checks/src/classify-holders.ts`.

## 8. V3 change and round-2 audit

**V3:** the deploy script refuses depositDuration outside 1 to 60 days, claimDuration outside 30 to 365 days and cancelGrace outside 7 to 90 days, on every chain. Tested at min−1, min, max, max+1, zero and above uint64, on both 31337 and 5042. 19 of 19 bound mutants were killed. No contract change for this ruling.

**Round 2:** one fresh subagent, given only the PRD, `src`, `script` and `test`, plus build config and libraries so it could run PoCs. Because the PRD file lacks V3, I gave it V3's text. Code comments do carry some rationale, including the words "audit M-1". After fixing, I sent the same auditor the fix diff for a narrow re-check, so that second pass is not independent of its first.

**0 High, 2 Medium, 3 Low, 8 Info; the re-check added F-1 to F-5.**

| ID | Sev | Finding | Done |
|---|---|---|---|
| M-1 | Medium | `vm.envOr` falls back to the default on an unparsable value, so `MIGRATE_CLAIM_DURATION=180d` deployed 90 days | **Fixed.** Strict parsing. Test failed before, passes after |
| M-2 | Medium | The 50% bound passed a rate up to 2x too low, including one worked out over the wrong denominator | **Fixed in part.** Bound now 20%, comment corrected, 3 tests failed before and pass after. A rate up to 1.25x low still passes and strands up to 20%. **Rated Low by the re-check** |
| **F-1** | **Medium, open** | If `amount` equals coverage at the typed rate, a rate wrong by any factor passes and can never be raised. The new bound pushes more operators to that two-step route | **Not fixable from here.** Needs runbook text, below |
| L-1 | Low | Step 10 reverts if the planned reserve is above 20%. With full late cover at a 25% penalty, that is any participation below 75% by calculation; the 50% row is proved | Logged. Works through `topUp`. **Needs a ruling, section 10** |
| L-2 | Low | `burnAll` is all-or-nothing: one token refusing dEaD locks both | Logged. KAIRO passes. The new token is unchecked |
| L-3 | Low | Script defaults were never tested | **Fixed** |
| F-2 | Low | Empty, whitespace or non-UTF-8 values still reach the default | **Mitigated:** each default used is logged by name, comment corrected. Not refused, because the test needs empty to mean unset |
| F-3 | Info | Very low rates or exactly 20% can be refused by rounding | No change. The two-step route works |
| F-4 | Info | Deployer default untested | **Fixed** |
| F-5 | Info | No fee-on-transfer new-token test; only a counter is affected | Logged |
| I-1 | Info | Announcement line "tokens bought after the snapshot can't be deposited" is false: the cap is an amount, not provenance. A seller can rebuy and deposit | Logged. **Runbook step 4 wording** |
| I-2, I-3, I-4, I-6 | Info | Rounding at a 50% reserve (now the 20% case, F-3); fee-on-transfer new token shifts the reserve; 1 wei removes the zero-deposit exemption; on-time dust pays nothing | No change |
| I-5 | Info | `topUp` works after `burnAt` | No change, per R-5 |
| I-7 | Info | Script bounds don't bind `forge create` or a Safe deploy. C9 checks for code, not a Safe. `--chain-id 31337` against a real RPC might skip the owner check (untested) | Logged. Potato should verify immutables and owner after deploy |
| I-8 | Info | Removing `nonReentrant` from `withdrawDeposits`, `depositNewToken`, `topUp` or `rescue` goes unnoticed; no exploit was found | Logged. `topUp` was not attacked directly |

**The runbook text that closes F-1, for M to add to step 10:** work out the first deposit as tokens held minus the planned reserve, capped at 1.25x coverage, and **never from the rate**, so the bound still cross-checks it. Simulate before signing and assert that `outstanding` and `lateReserve()` equal the plan.

**Mutants, because the contract changed:** the same 38 M1 mutants, using M1's runner: **38 of 38 killed** (M1 was 37 of 38). Another 12 on the new bound and parser: 12 of 12 killed. Those ran before the small F-2 and F-4 changes, which touch only the script and its test. The auditor's own runs, at reduced campaign settings, left 5 contract survivors: F-5 and the four guards in I-8.

## 9. Test summary

`forge test` with `ARC_RPC_URL` set: **157 passed, 0 failed, 0 skipped.**

| Kind | Tests | Depth |
|---|---:|---|
| Unit | 109 | |
| Fuzz | 13 | 1,024 runs each |
| Invariant | 21 | 7 invariants x 3 token configurations, 256 runs x depth 200 |
| Merkle parity | 7 | 22 holders from the fixture |
| Deploy script | 1 | One function, because `vm.setEnv` is process-wide. V3 alone is 6 bounds x 6 values x 2 chains |
| Fork | 6 | Real KAIRO, 0 skipped |

Invariant campaigns made 1,075,200 handler calls. Real transitions: `deposit` 15,147, `withdraw` 4,397, `cancel` 75, `cancelStale` 690, `refund` 763, `depositNewToken` 4,119, `topUp` 28,525, `claim` 3,058, `lateDepositAndClaim` 15,849, `burnAll` 889. `rescueProtected` succeeded 0 times, as it must.

Also: snapshot unit tests 12 of 12; both local proofs pass; `tsc --noEmit` clean on both tools. **Gas was not re-measured**, and M1's table predates the bound change, which only alters a constant.

## 10. Differences from the PRD and this prompt

| What | Detail |
|---|---|
| PRD v1.1 | Same bytes as v1.0. No rulings section and no line marked v1.1. Copied unchanged as told (`cmp` exit 0). V3, V5 and V7 come from your prompt only |
| "Section 4.3" | The PRD has no 4.3. I used the table in section 4 |
| `MAX_INITIAL_SURPLUS_BPS` | Not in the PRD at all, and now 2,000 instead of M1's 5,000. Step 10 as written reverts more often |
| Runbook step 4, step 6, section 4 | Contradicted by measurements, sections 3 and 4. PRD not edited, as told |
| Audit | Auditor also got build config and libraries, and V3's text. A narrow fix re-check went to the same auditor, beyond the one subagent you asked for |
| Added beyond the prompt | `classify-holders.ts`, `g2-scan-logs.ts`, `v3-math.ts`, rate-limit fixes in both tools, and an updated local proof for `g2-pool-check` |

## 11. Open questions

**For M:**
1. **Send the real PRD v1.1.** What do V1, V2, V4 and V6 require? M1 can't be called done against rulings nobody here has read.
2. **Add F-1's text to step 10** (section 8). That turns the last Medium into a Low.
3. **Re-run the economics with section 4 measured.** Recovery is 7 to 9% lower and "~$53k" should be about $48.4k. Does this change the decision to proceed or the fee?
4. **What replaces step 6's minimum-out?** Options: a floor from the measured curve at the actual deposited amount, or splitting the sale. Splitting adds its own front-running risk. The curve-based floor is my recommendation, because it is computable in advance and keeps one transaction.
5. **O1 is now likely to matter:** second 0 misses about half the time.
6. **Who reviews the 36 unidentified holders,** starting with the 13.27M one?
7. Late-claim arbitrage, O2, O3 and O4 remain open from M1. Runbook step 4's snapshot-cap sentence should be reworded (I-1).

**For M and Andrew:**
8. **Is 20% the right surplus bound?** It catches more rate errors, but at a 25% penalty any plan for full late cover below 75% participation must use the two-step route, which is the route F-1 warns about. My recommendation is 20% with F-1's runbook text. It's one constant, so it is cheap to change now and impossible after deploy.
9. Burn each token separately in `burnAll` (L-2)? KAIRO is safe. It depends on the new token.
10. The contract-level questions from M1 remain: duration bounds now live in the script, but a direct deploy skips them (I-7). Is ownership moving to an EOA later an accepted risk?

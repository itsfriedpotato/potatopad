# R16b report: differential tests against Portal 8, and the HOOK-11 clamp bound (W3)

Spec v2.20 (`ARGUS_PORTAL9_PRD_FINAL_v2.20_2026-10-03.md`, 203,067 bytes, SHA-256 `101b6673…dd36d5`, checked before the
copy and `cmp`-identical after it). Branch `portal9/p5-diff`, created from `portal9/p5-fixes` at `26f35bce`. Date
2026-10-03. Nothing pushed, deployed, broadcast or signed; no key used. RPC use was read-only (forks, `eth_call`,
`eth_getLogs`, `eth_getBlockByNumber`). No `src/` change, `foundry.toml` untouched.

## Commits

| # | SHA | Title | `make ci` |
|---|---|---|---|
| 1 | `2c0a272f` | spec v2.20 (docs pointer, check-reqs level parse) | green, 393 tests |
| 2 | `5c57c01e` | differential tests against Portal 8 (`test/p8diff`) | green, 408 tests |
| 3 | `0b5302e5` | HOOK-11 clamp bound (v2.20 §15) | green, 409 tests |
| 4 | — | harness port table: **skipped**. `~/Desktop/Agent Mac/outputs/portal8-audit/` does not exist (checked at the start and again before this report) | — |
| 5 | (this commit) | this report | docs only |

`make ci` for each commit was run on that commit's exact tree. For commit 2 I saved commit 3's test change as a patch,
removed it, ran CI, committed, then re-applied it. `make ci` still runs the fork suites (see Q5).

### Commit 1: spec v2.20, and a check-reqs fix it needed
README lines 3 and 6 and REQUIREMENTS line 3 were replaced with the given text exactly. **`make ci` then failed in
`reqs`**: `R-HOOK-8: spec says ?, REQUIREMENTS.md says MUST`. The cause is v2.20 §0.12 R14 Q5, which adds the bold span
`**R-HOOK-8 → DECIDED**` (line 264) above the definition `**R-HOOK-8 MUST.**` (line 634). `tools/check-reqs` kept
the first bold match per R-ID and read its level as `?`. The fix, in the same commit: a match that has a level now
replaces an earlier match that had none, never the reverse. Measured with the fixed parser: 115 R-IDs, and every level
is identical between v2.19 and v2.20. Q1.

## Commit 2: the differential tests (`contracts-portal9/test/p8diff/`)

**Both sides.** Portal 8 is the deployed, byte-matched contracts on the Arc fork at **23,926,200**: `ArgusV4Curve`
`0x307a…5C18`, `ArgusQuoteRouteRegistry` `0x5839…843A`, live `ArgusV5TaxHook`s and `ArgusV5RewardedToken`s.
`ArgusV5RewardAccounting` is compiled at 0.8.26 from the baseline std-JSON. V6 is `src/`, with the real line deployed
in-test (`IntegrationBase`, the R11c fixture) wherever a launch is needed.

**Files.** `P8DiffPortal8.sol` (addresses and interfaces, read from the std-JSON), `P8DiffCurveHarness.sol`,
`P8DiffLedgerHarness.sol`, `P8DiffSurchargeProbe.sol`, `P8DiffLedger.t.sol`, `P8DiffSurchargeReplay.t.sol`,
`fork/P8DiffCurveFork.t.sol`, `fork/P8DiffCurveLiveFork.t.sol`, `fork/P8DiffSurchargeFork.t.sol`,
`fork/P8DiffLedgerFork.t.sol`, `v5/` (the two Portal 8 library files), `fixtures/` (2 JSON files). Tools:
`tools/p8diff/{rpc.py, fetch_fixtures.py, check_v5_copy.py}`. The fork suites sit under `test/p8diff/fork/`, so the
GitHub workflow's no-RPC lane (`--no-match-path 'test/*/fork/*'`) skips them, as it does the other fork suites.

**The V5 compile (§0.11 Q9b).** `v5/ArgusV5RewardAccounting.sol` and `v5/FullMath.sol` (it imports `./FullMath.sol`,
the vendored copy, also pinned to `0.8.24`) are the std-JSON sources with **one change each, the pragma line**. Each
file has a 4-line header naming its origin and that change. `tools/p8diff/check_v5_copy.py` re-derives both files from
`portal8-baseline/ArgusV5RewardedToken/ArgusV5RewardedToken.std.json` and compares them byte for byte: OK. Q2. D-DIV-3
shows by execution that the compiler bump changed nothing: the 0.8.26 library reproduces the deployed tokens'
`pendingOf` exactly.

**Fixtures (§0.11 Q9c).** These were refetched through a cache (`$TMPDIR/r16b/cache`, 0.55 s pacing, back-off on 429:
three 429s, no errors) on top of the P4b log cache in `$TMPDIR/r10/p8logs`. Only trimmed derived data is committed:
`p8_surcharge_swaps.json` (313,230 bytes) and `p8_ledger_tapes.json` (2,601,575 bytes), **2,914,805 bytes in all**,
under the 5 MB limit. RPC calls: 2,281 for the surcharge fixture and 1,870 for the tapes.

### Results

Run on the final tree. Fuzz runs are at the default 512.

| Test | Result | What it proves |
|---|---|---|
| `testFuzz_DCURVE_harnessIsTheLibrary` | PASS 512 | The harness copies of `_tickOf` / `_floorSpacing` / `_ceilSpacing` (verbatim, checked with `diff`) compose to exactly `ArgusV6LaunchMath.anchorTicks` for random start, bond, price, decimals and orientation. So the unrounded ticks below are the library's own. |
| `testFuzz_DCURVE1_quoteIsCurrency1` | PASS 512 | **D-CURVE-1, exact.** Fuzz FDV over [1e3, 1e30], decimals 6/8/18, with USD turned into the same quote-raw FDV exactly (price $1, mcap = F·10^(18−dec)). V6's round-down tick **equals** Portal 8's raw tick from the deployed library. Portal 8's raw tick is read as `tickForFdv(…, spacing 1) − 1` and cross-checked with v4 TickMath on the deployed `sqrtPriceX96FromFdv`. V6's round-up tick is the same tick, or one more only when the next tick lies within one sqrt-ulp (2^32) of Portal 8's sqrt price. |
| `testFuzz_DCURVE1_quoteIsCurrency0` | PASS 512 | D-CURVE-1, other orientation. Portal 8 floors the tick of the reciprocal price; V6 negates. Off a tick boundary, Portal 8's raw tick == V6's start pre-spacing `−(up+1)` == V6's bond pre-spacing `−down` − 1. On a boundary it lies between them. (I did not count how often the fuzz hit the boundary branch; Q10.) |
| `testFuzz_DCURVE2_spacedTicks` | PASS 512 | **D-CURVE-2, the intended difference, exact.** After spacing, V6's start equals Portal 8's nearest-rounded start or sits **exactly one spacing (200) closer to the bond**. V6's bond equals Portal 8's or sits one spacing closer to the start. It is never further. Both values are asserted as the exact expression: V6 = directed rounding, Portal 8 = `alignToSpacing` (deployed), applied to the same raw tick. |
| `testFuzz_DCURVE2_usdSide` | PASS 512 | The same fact in USD (R-MCAP-2). V6's start price is ≥ the start target, and V6's bond price is ≤ the bond target (to one sqrt-ulp). |
| `testFuzz_DCURVE3_seedLiquidity` | PASS 512 | **D-CURVE-3, exact.** For any spaced start tick and either orientation, V6 `seedRange` and Portal 8 `liquidityForWholeSupply` (deployed) give the same range and the **same liquidity**, or **both refuse**. Refusal means the liquidity does not fit uint128 (Portal 8 `LiquidityOverflow`, V6 `SafeCastOverflow`; only near ±880,000, far from any launch). |
| `test_DCURVE3_onSampleStarts` | PASS | The same check at the sample launch's ticks (±405,400 / ±376,400) and at 0 / 200. |
| `test_DCURVE4_liveStartReport` | PASS (report) | **D-CURVE-4.** For all 7 Portal 8 quotes: the registry's `startFdvQuote` against V6's `anchorTicks($2,500, $45,000, priceUsd)`, with the V6 registry priced through the p1a R-QR-4 routes. See the table below. |
| `testFuzz_DDIV1_sameLedgerEveryStep` | PASS 512 × 96 steps | **D-DIV-1, exact, stateful.** Random accruals (dust to 1e30, some with nobody eligible), buys from and sells to an excluded pool, holder-to-holder transfers, an excluded side address receiving and sending, and claims. After **every** step: equal pending (raw **and** scaled fraction) for 5 holders, excluded pending, rawLiability, active and retired carry, accepted / reclassified / withdrawn, accumulator, eligible supply, and every return value. A sanity mutation (drop `retireActiveCarry` from the V6 harness) fails it at step 11. |
| `test_DDIV1_excludeWithBalance` | PASS | Launch-transaction exclusion of an address that already holds (Portal 8 `exclude`), then accrual and that address's claim: identical. |
| `testFuzz_DDIV2_overflowReclassifiedNotReverted` | PASS 512 | **D-DIV-2, the intended difference.** Past the lifetime bound, Portal 8 reverts `LifetimeRewardBound`. V6 after `accrue(q)` equals Portal 8 after `accrue(room)` in every field, plus `overflowReclassifiedRaw == q − room` and a return value larger by exactly `q − room`. A further accrual: Portal 8 reverts, V6 reclassifies all of it. |
| `test_DDIV3_liveReplay` (fork) | PASS | **D-DIV-3.** 31 live Portal 8 tokens (the P4b config's launches with dividendBps > 0, plus the sample). Their full ledger tapes (`Excluded`, `Transfer`, `QuoteAccrued`, `ClaimConsumed`, ≤ 23,926,200) are replayed through the V5 (0.8.26) and V6 harnesses: **2,923 accruals**, each returning the live `reclassifiedRaw` on both, and every claim returning the live consumed amount. At the end, for **all 1,251 touched addresses (523 with non-zero pending)**: V5 pending == V6 pending == the live `pendingOf`; balances and exclusions == live; rawLiability and both carries == live. The fixture is also checked against the chain on the fork: rawLiability, plus `pendingOf` / `balanceOf` for up to 10 holders per token (the largest pending first). |
| `test_DSUR1_DSUR2_byExecution` (fork) | PASS, 660 cases | **D-SUR-1 and D-SUR-2 by execution on both lines.** Live Portal 8 USDC hooks at buy tax 100 / 200 / 300 / 400 / 500 / 1,000 (the sample). The window is re-opened by `vm.store` on `launchedAt` only, with the slot found by value. V6 USDC launches use the same legs. Per case: elapsed 0…10 s × 10 grosses, the same public exact-in buy, the surcharge read from each line's fee event. Seconds 1–10: **equal to the wei**, and equal to `g·(9,900 >> ⌊14e/3⌋)/10⁴`; `currentSurchargeBps` == the schedule. Second 0: Portal 8 charges `⌊g(9,800 − leg)/10⁴⌋` and V6 charges `⌊g(9,900 − leg)/10⁴⌋`. The difference is **exactly ⌊g/100⌋ or ⌊g/100⌋+1, and > 0**. |
| `test_DSUR2_v6EveryLeg` (fork) | PASS | V6 legs 100…1,000 step 100. In second 0 `currentSurchargeBps` is exactly 100 bps above Portal 8's formula; seconds 1–2 equal the schedule. |
| `test_DSUR3_liveReplay` | PASS | **D-SUR-3.** All **1,044** Portal 8 swaps that paid a surcharge (≤ 23,926,200; 705 hooks; all exact-in buys; 12 distinct buy taxes). The gross is recovered as an exact integer interval from Portal 8's own formula, and V6's real `_surcharge` is evaluated at both ends (`P8DiffSurchargeProbe`, which inherits the hook). |

**D-CURVE-4 (measured, report-only), quote = currency1 orientation**

| Quote | V6 price (USD) | Portal 8 start / bond tick | V6 start / bond tick | Start Δ (V6 − P8) | Opening mcap: P8 → V6 |
|---|---|---|---|---|---|
| USDC | 1.0000 | −405,400 / −376,400 | −405,200 / −376,600 | +200 | $2,480.74 → $2,530.86 |
| EURC | 1.1256 | −406,600 / −377,800 | −406,400 / −377,800 | +200 | $2,476.53 → $2,526.56 |
| cirBTC | 84,207.01 | −473,000 / −444,000 | −472,600 / −443,800 | +400 | $2,422.40 → $2,521.26 |
| XAUM | 4,141.80 | −212,800 / −183,800 | −212,200 / −183,400 | +600 | $2,376.10 → $2,523.02 |
| WETH | 2,664.60 | −208,200 / −179,400 | −207,800 / −179,000 | +400 | $2,421.43 → $2,520.25 |
| ARGUS | 0.01604 | −87,800 / −59,000 | −87,600 / −58,800 | +200 | $2,467.38 → $2,517.23 |
| GBPA | 1.3236 | −408,200 / −379,200 | −408,000 / −379,400 | +200 | $2,481.74 → $2,531.87 |

Each opening mcap is valued at V6's live price for that quote. Every Portal 8 start opens **below** $2,500 at today's
price: Portal 8's quote-unit economics have drifted (−1% on USDC, −5% on XAUM), and its nearest rounding can go either
way. Every V6 start opens at $2,517–$2,532, i.e. at or above $2,500 and within one spacing of it (asserted).

**D-SUR-3 distribution (report).** In second 0 / 1 / 2: **0 / 123 / 921**. All 1,044 match **exactly** on V6 (seconds
1–2 are equal for every gross in the interval; asserted). **No live Portal 8 swap ever paid a second-0 surcharge.** The
launch transaction's own buys are exempt and nobody else traded in second 0. So the R-HOOK-5 difference (+100 bps in
second 0) would have changed **none** of Portal 8's real surcharges.

### Differences found
**None that the plan and spec do not explain.** Every difference measured is one of the three intended ones:
- the second-0 surcharge cap (R-HOOK-5 v2.19): exactly +⌊g/100⌋ or +⌊g/100⌋+1;
- anchor-tick rounding (Q-D4, R-MCAP-2): exactly 0 or one spacing, in the stated direction;
- lifetime-bound overflow (R-HOOK-6 v2.10): Portal 8 reverts, V6 reclassifies exactly the excess.

Everything else is equal to the wei: the unrounded tick, seed liquidity, the ledger at every step and against the live
chain, and the surcharge in seconds 1+. No failing test was written, because no thread needed stopping.

## Commit 3: the HOOK-11 clamp bound

`test/p1c/ArgusV6TaxHook.t.sol::testFuzz_HOOK11_clampBoundReceiptsOverCountExactlyTheExcess(retired, k, holder)`:
PASS, 512 runs, both orderings, with and without an eligible holder.

- **Setup.** It writes the state ~1e11 real retirements would reach, not just the carry slot. `retired` whole wei go
  into `retiredCarryScaled` (slot 8). The **same** wei go into `totalAcceptedRaw` (slot 9), because every carried wei was
  part of an accepted slice, and into the escrow's 6909 claims (found by StdStorage, backed by quote in the
  PoolManager), because every accepted slice was booked to the escrow inside its fee. Then a dust buy with fee
  `k < retired` drives `reclassified > fee`.
- **The bound, exact.** Before the clamp, `receipts()` == every fee booked + the written history. The excess is the
  ledger's reclassified delta − the booked (clamped) reclassified: `retired − k` with a holder, `retired` without one.
  `receipts()` then == fees + **exactly the excess**.
- **No more.** A later unclamped buy grows `receipts()` by exactly its fee.
- **Solvency.** Obligations (treasury, three executor lanes, creator lane, ledger liability, dividend surplus, pool
  forfeits) are ≤ holdings + excess, which is the §15 bound, and, measured, ≤ holdings outright.
- **Where the excess goes (measured, not in the spec).** The over-count shows up in exactly one place:
  `dividendSurplusOwed()` == the excess, and `pushTreasury` pays exactly that to the router. Those wei really are still
  in the escrow, and the router is where the ledger said they had gone. Every holder's claim then succeeds, and the
  ledger residue (flooring dust, 1 wei in the logged run) is covered by what is left. In other words, the over-count
  does not short anyone; it sends the excess to the router one `pushTreasury` later. This holds on a launch whose slice
  is the whole fee (treasury 0, dividends 100%, the only configuration where the edge is reachable). Q8.
- **Named in** `AUDIT_REGRESSION_MAP.md` (HOOK-11 row and §3.3; new `p5diff:` prefix) and as the evidence of the §15 line
  in `AUDIT_PACKAGE_DRAFT.md` §5 (new item 26). The spec itself is not edited.

## Harness (commit 4)
`~/Desktop/Agent Mac/outputs/portal8-audit/` does not exist, so neither the 270-row table nor the ESCROW-03 re-check
against the original test (§0.12 R15b Q10) was done. Both are still pending on the folder (§0.11 Q5).

## Test runs

- **`make ci`** on the final tree: **green**. `forge build -D warnings` (forge-lint included), sizes, **409 tests passed,
  0 failed, 0 skipped (44 suites, 195 s wall)**. `check-reqs`: 115 R-IDs, index consistent with v2.20, 94/107 on-chain
  MUSTs cited (unchanged).
- **p8diff fork suite on its own** (`forge test --match-path 'test/p8diff/fork/*'`): **11 passed, 0 failed (4 suites)**.
  The whole p8diff folder: 15 passed. With Foundry's RPC cache warm the fork suite takes ~2 s. The first cold D-DIV-3
  run took 42 s (fork storage reads through the public endpoint; `ARC_RPC_URL` unset, fallback `https://arc.drpc.org`).

## Questions

1. **check-reqs fix in commit 1.** The level parser change was needed for `make ci` to stay green on v2.20 (and would
   be needed on any branch that copies v2.20). Keep it in this PR, or move it to its own?
2. **`v5/FullMath.sol`.** §0.11 Q9b names only `ArgusV5RewardAccounting`, but it imports Portal 8's vendored
   `FullMath.sol`, which also pins 0.8.24. I copied it the same way (pragma-only change, origin header, byte check).
   The alternative, pointing the import at v4-core's FullMath, would be a second change to the library file. OK?
3. **Report-only items became tests.** The plan recommended D-CURVE-4, D-DIV-3 and D-SUR-3 as scripts under `tools/`. They
   are Solidity tests here, and D-DIV-3 and D-SUR-3 **assert**, because the data allowed exact assertions. D-CURVE-4
   only reports (plus the R-MCAP-2 bound on V6's side). OK?
4. **D-DIV-3 coverage.** 31 of the 34 candidate tokens fit the 4 MB tape budget I set under the 5 MB cap. The three
   left out are the busiest (11,108, 12,754 and 22,370 ledger events). The sample launch is in, but it has 0 accruals
   (its hook's `dividendShareBps()` is 0 at the pin), so its replay is trivially zero; 2,923 accruals come from the other 30. Raise the cap for one large
   tape (~2.3 MB each), or accept?
5. **`make ci` vs `make ci-fork` (§0.12 R15b Q5).** v2.20 says `make ci` runs **without** the fork suites and a new
   `make ci-fork` runs them. This run did not change the Makefile (not in the brief), so `make ci` still runs every fork
   suite through the public RPC fallback. Which run implements it?
6. **Portal 8's legs in D-SUR-1/2.** Portal 8's taxes are immutables, so its side uses live launches at 100/200/300/
   400/500/1,000 bps. V6 covers every leg 100…1,000 in steps of 100. The live replay (D-SUR-3) adds 12 distinct legs. Enough?
7. **§15 list in the audit package.** I added only the HOOK-11 item (26). v2.20 also adds "a blocklisted escrow freezes
   its launch's lanes" (R14 Q1, with AR-5); `AUDIT_PACKAGE_DRAFT.md` §5 doesn't list it yet. Add it in this PR?
8. **Clamp evidence.** The test builds its history with `vm.store` (3 slots), because ~1e11 retirements can't be run.
   Is that acceptable as the §15 evidence? And should the measured fact that the excess leaves through
   `dividendSurplusOwed` / `pushTreasury` (so no holder is ever short) go into the §15 text in a later spec version?
9. **Harness.** Commit 4 waits on `outputs/portal8-audit/`. Same run once it arrives, or a new one?
10. **D-CURVE-1 boundary branch.** The currency0 test asserts the off-boundary identity exactly and a bracket on a tick
    boundary, but I did not measure how many fuzz runs reached the bracket. A directed case (e.g. F = 1e27, an exact
    tick) would pin it. Add it?

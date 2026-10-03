# Portal 9: Phase 4 part 2 report (P4a fixes, the attack suite and the Portal 8 replay)

- **Date:** 2026-10-02
- **Run:** R10 (W3) of the build plan: the P4a fixes (part A), then P4-2 (part B: the R-EX-2 attack suite and the Portal 8 history replay).
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.13_2026-10-02.md` (v2.13, 169,058 bytes, SHA-256 `dd2cab2a…7f79d39d`).
  - Copied unchanged from `~/Desktop/Agent Mac/outputs/` (`cmp` identical). v2.12 is kept.
  - `docs/portal9/README.md`: only the spec pointer changed, v2.12 → v2.13 (§11).
- **Branches** (worktree `argus-portal9-w3`, nothing pushed):
  - `portal9/p4a-lane-executor`: part A, commit `a481f24b` "Portal 9 P4a fixes (spec v2.13)", on top of `72dd44a3`.
  - `portal9/p4b-attack-suite`: created from `a481f24b`; part B. The attack suite is `0f1bea2c`, horizons in blocks and the pump-and-hold split are `15ff7724`, and this report, the tool and the doc rows are the commit after that.
- **Hard rules kept:**
  - no deploys, no broadcasts, no keys. RPC use was read-only: Arc forks and `eth_getLogs` / `eth_call`, with a local cache and backoff;
  - nothing deleted;
  - no rebase, squash, amend or push;
  - `foundry.toml` unchanged, so **every gas and size number here is from the legacy pipeline** (W1 switches the line to via-IR);
  - only the lane executor and its interface were edited. In part B, **no `src` file changed** and no PROVISIONAL constant changed;
  - `contracts-ark/`, `portal8-baseline/` and the other two worktrees were not touched;
  - throwaway work (constant sweeps, the F-1 prototype, the log cache) lives under `$TMPDIR/r10/`.

## 1. Summary

- **`make ci` is green on both branches, every commit:**
  - part A: 227 tests;
  - part B: **262 tests, 0 failed** (35 new attack-suite tests, all on the Arc fork at block 23,926,200);
  - `forge build -D warnings`, the size gate and `check-reqs` (59 / 107 on-chain MUSTs, unchanged).
- **Part A (§2): the six v2.13 answers are built.**
  - Q-D1: `deployer` is a constructor argument.
  - Q-1: the BUCKET skip compares against the group's fair share.
  - Q-2: `crank()` takes both allowances from the start-of-call level.
  - Q-4: the swap share is taken at the planned price. On the fork, **99.80–99.85%** of bought tokens are paired at the opening price, against the ≥ 90% target (v2.12: 0.08%).
  - Q-5: `retryLock`. Q-6: NatSpec.
  - 13 new mutants, all killed. Executor **19,672 bytes** runtime (+550).
- **Part B, attacks (§3): every R-EX-2 safety claim held on the real hook and executor, at all four tax settings:**
  - every one-block ratchet loses: 384 runs, dips 0–8,000 ticks, both orderings, three variants;
  - no multi-block ratchet, pump-and-hold or JIT exit (gate off) is profitable before 1,200 blocks, **except gate-off JIT at 1%/10% (profitable after 70 blocks)**. That is the documented reason the liquidity gate is a deployment condition, and with the gate on, every outside add was refused;
  - the third-party-sell sandwich loses, and a 1-tick griefer delays nothing;
  - on every executed crank: charge ≤ level, Σ charges ≤ CAP + CAP·h/1,200, and the reference moved ≤ 10 ticks per block.
- **Finding F-1 (§8): the v2.13 Q-1 fix is not enough.**
  - With a deep backlog (the bucket binds) and the default allocation, **LIQUIDITY executes at 1%/1% only.** At 2/2, 10/10 and 1/10 it ran **0 times in 6,000 blocks** under the keeper's `crank()`.
  - Forced `crankBuy`-first starves it at 1%/1% too.
  - Q-1's own acceptance line ("both groups executing at 1/1, 2/2 and 1/10") therefore fails at 2/2 and 1/10.
  - Not fixed in `src`: it is a rule change for M. A per-group bucket prototype (§8.3) fixes it with the attack results unchanged.
- **Replay and liveness (§4, §5):** Portal 8's crank history was rebuilt from Arc logs and matches Andrew's package log for log.
  - Under v2.13 rules it gives **8.1% skipped** on the 1,038 cranks the v2 figure came from (expected ≈ 7.8%; v2 gave 21.9%), and **9.6%** on all 2,256 cranks to block 23,926,200.
  - The bucket skipped no historical crank. It slowed 1 launch up to the old pin (longest wait **25.6 min**, was 43.1) and 4 over the full range. One liquidity-only launch waited 9.2 h because its income far outran its depth.
  - Proposed skip ceiling: §5.2.
- **Constants (§6):** MAX_STEP 10, MAX_MOVE 100, K 10, MIN_FILL_BPS 5,000 and CAP θ/2 per 1,200 blocks are each **confirmed**. Every alternative measured (step 5/20, move 50, fill 2,500/7,500, window 600/2,400) is worse on one axis. None fixes F-1.
- **Spec questions: 6** (§13). **Deviations: none.**

## 2. Part A: P4a fixes (spec v2.13), branch `portal9/p4a-lane-executor`, commit `a481f24b`

| Q | Built | Tests |
|---|---|---|
| **Q-D1** | `constructor(poolManager, positionManager, lockVault, deployer)`. `deployer == 0` → `ZeroAddress`; only `deployer` may call `setPortal`. `deployer()` and `lockVault()` are declared on `IArgusV6LaneExecutor` (Q-D3 cross-check); `portal()` already was | `test_R_EX_1_portalWiringOneShot`: the constructing address (stand-in for the CREATE2 deployer) and a stranger are refused; only the named deployer wires; the getters answer |
| **Q-1** | BUCKET skips when `bucketQ < MIN_FILL_BPS × min(full, fairQ)`. `fairQ = bucketQuote(Y_ref, CAP × share)`, where `share` is the allowance's own budget share, with a sub-floor group counting 0. It uses the same interpolation as `bucketQ` | `minorityGroupBucketBoundAtOnePercent_documented` became `test_R_EX_2_minorityGroupExecutesAtFairShareOnePercent`: LIQUIDITY executes at 1%/1% with the default allocation in both orderings, and both groups execute through `crank()` at keeper cadence. Plus `test_R_EX_2_bucketFairShareThreshold`: skips at 45% of CAP, runs at 55% |
| **Q-2** | `crank(token)` snapshots the level **and the two group budgets** at the start (`Ctx.started / levelStart / startBuy / startLiquidity`). Each allowance is `levelStart × share(start budgets)`, and the charge comes off the level now. A single-group entry point has start = now. Snapshotting the budgets too is my reading; §13 Q-B1 | `test_R_EX_2_crankBothAllowancesFromStartLevel`: LIQUIDITY is charged more than v2.12's post-BUY allowance and at most its start allowance, and the two charges sum to at most the start level |
| **Q-4** | `_plannedUp` bisects for the `u` where the quote to move spot to `u` over the own position equals `swapShare(budget, u)`. It is capped at the bound and at the price `bucketQ` reaches, within ~25 rounds (2⁻³² of spot). `_swapShare` is then taken at that `u`. The residue carry and the proportional draw are unchanged | `test_R_EX_4_openingPricePairsAtPlannedPrice`: both orderings, budgets ~1.4 to ~2,800, 1%/1% and 10%/10% (bound-capped). ≥ 90% of tokens paired **and** ≥ 90% of the quote drawn for the add used. `test_R_EX_4_openingPricePairsWhenBucketSizes`: the same when the bucket sizes the swap. `test_fork_liquidityPairsAtOpeningPrice_{EURC,USDC}` |
| **Q-5** | `retryLock(token)`, permissionless and `nonReentrant`. It calls the same `_lock(token, 0, 0)` as a BUY crank: same gas guard, `Locked(token, 0, taken, vault)`, `LockDeferred(token, 0, 0, pending)`, approval reset to 0. With nothing pending it returns with no event and no revert | `test_R_LV_1_retryLock` (REVERT and OUT_OF_GAS vaults; a no-op, a deferral, a recovery; the crank state untouched); `test_R_LV_1_retryLockGasStarvedReverts` |
| **Q-6** | NatSpec on `Cranked`: `refTick` is the hook's `effectiveRefTick()` in pool orientation, `anchorTickUp` is the buy direction, and the bucket fields are in 1e-6 ticks | — |

**Q-4 on the Arc fork** (opening price; a fresh launch per row, 1%/1%, default allocation):

| Quote donated | EURC: tokens paired | USDC: tokens paired |
|---|---|---|
| 10 | 99.85% | 99.85% |
| 100 | 99.81% | 99.80% |
| 1,000 | 99.80% | 99.80% |
| 10,000 | 99.80% | 99.80% |

After real trading (`test_fork_liquidityCrankSamePosition_EURC`), 99.85% is paired (v2.12: 99.7%).

**Mutation check (part A).** `src/ArgusV6LaneExecutor.sol` was backed up to `$TMPDIR/r10/mut-a/`. Each mutant was applied and `test/p4a/**` run, then the file was restored from the backup, and every restore was checked `cmp`-identical. On the first pass three mutants survived (A7–A9, the planned price). Two pairing cases were added: a sole group at both sizes, and a 10%/10% bound-capped case. Then all 13 were killed:

| Mutant | Killed by |
|---|---|
| A1 BUCKET vs `full` only (Q-1 reverted) | 5, incl. both fork pairing tests |
| A2 `fairQ` without the share | 5 |
| A3 allowance from the level now (Q-2 reverted) | `crankBothAllowancesFromStartLevel`, `minorityGroupExecutes…` |
| A4 share from the current budgets | 4, incl. both fork bucket runs |
| A5 swap share at spot (Q-4 reverted) | 4, incl. both fork pairing tests |
| A6 planned price ignores `bucketQ` | `openingPricePairsWhenBucketSizes` |
| A7 planned price ignores the bound | `openingPricePairsAtPlannedPrice` (10%/10% case) |
| A8 planned price = the cap, no bisection | `openingPricePairsAtPlannedPrice` |
| A9 bisection direction flipped | `openingPricePairsAtPlannedPrice` |
| A10 `retryLock` does nothing | `retryLock`, `retryLockGasStarvedReverts` |
| A11 `deployer = msg.sender` (Q-D1 reverted) | `portalWiringOneShot` |
| A12 zero `deployer` accepted | `portalWiringOneShot` |
| A13 start never snapshotted | 2 |

**Size and gas after part A** (legacy pipeline, Arc fork, EURC):

| | P4a (v2.12) | v2.13 |
|---|---|---|
| Runtime / initcode | 19,122 / 20,365 | **19,672 / 20,954** (4,328 under the 24,000 gate) |
| BUY crank, executed | 494,265 | 497,411 |
| LIQUIDITY crank, executed | 653,835 | **702,140** (+48k: the Q-4 bisection) |
| A skip (same block, warm) | 53,135 | 53,232 |

**Test counts:** P4a unit 31 → 36; P4a fork 6 → 8; total 220 → 227.

## 3. Part B: the R-EX-2 attack suite (Arc fork, block 23,926,200)

### 3.1 What was built

| File | What |
|---|---|
| `test/p4b/P4bForkBase.sol` | Fork fixture: the real P1a/P1b/P1c contracts, the real hook and the real executor on Arc's PoolManager and PositionManager. EURC quote with its real price route. Per-launch taxes and allocation, and the token **ordering chosen**: the token is redeployed until it sorts on the wanted side. An attacker trades with **exactly sized** sells (the hook refuses public partial fills, R-HOOK-11, so a price limit cannot stop a sell). "Exit now" PnL on snapshots. **A per-crank meter** asserts charge ≤ level, Σ charges ≤ CAP + CAP·h/1,200 (I-12) and the reference's ≤ MAX_STEP per block (R-HOOK-8). Machine-readable `P4B|` lines |
| `test/p4b/fork/ArgusV6P4bRatchet.t.sol` | 8 tests: the one-block and multi-block ratchet at four tax settings |
| `test/p4b/fork/ArgusV6P4bAttacks.t.sol` | 27 tests: JIT with the gate on (refused) and off (documented), pump and hold (8), the third-party-sell sandwich, the 1-tick griefer, fairness and liveness (12: 4 taxes × 3 room regimes) |

Common setup: a launch at a 2,500 USD start market cap, then 20 public buys of 200 EURC, then the reference settles and the bucket is full. That makes the own depth `Y` **~4,200–6,200 EURC**, close to Andrew's 2,580-USDC audit pool in size. Lane backlogs are donations (income like any receipt, R-ESC-9), sized as fractions of `Y`. PnL is in EURC and in ppm of `Y` at the attack's start. **Every multi-block horizon is in blocks** (3,000 or 6,000), so a K change in a sweep keeps the horizon.

### 3.2 Attacker PnL per scenario (best over each grid; ppm of Y; "first profit" = first block an exit was in profit)

| Scenario (§6.14 test) | 1%/1% (θ 201, CAP 100.5) | 2%/2% (θ 404) | 10%/10% (θ 2,107) | 1%/10% (θ 1,154) |
|---|---|---|---|---|
| **Ratchet, one block**: dips 0/500/2,000/8,000; buys 0.5–5% of Y; sell to the anchor / 50 below / one `crank()`; 96 runs per tax, both orderings | **−66 ppm** (−0.28 EURC); all 96 lose | **−149**; all lose | **−909**; all lose | **−500**; all lose |
| **Ratchet, across blocks**: dips 2,000/8,000; holding 2% / 10% of Y; BUY and LIQUIDITY in separate calls, selling back to the anchor after each; 3,000 blocks | first profit **1,810** blocks; best +677 ppm by 3,000 | first profit **1,850**; +1,152 | never (best −3,420) | never (best −1,737) |
| **Pump and hold**: B/Y 1/5/16.11/30%; pump 25% or 100% of Y; keeper `crank()` every K; 3,000 blocks | first profit **1,870**; best +1,255 | **2,210**; +2,980 | **1,900**; +22,635 (B/Y 30%) | **2,080**; +10,798 |
| **JIT, gate ON** (PositionManager with the attacker as `msgSender`, and a direct PoolManager add, during the attack) | 10 / 10 refused | 10 / 10 refused | 10 / 10 refused | 10 / 10 refused |
| **JIT, gate OFF** (documents R-HOOK-12): buy 2% / 10% of Y, park it 1–2 spacings above spot, exit without sell tax; 3,000 blocks | first profit 1,470; +1,135 | 1,400; +1,738 | 1,350; +1,451 | **70 blocks (~36 s)**; +8,730 |
| **Buy → crank → third-party sell → crank → sell** (both orderings) | −361 | −420 | −1,098 | −728 |
| **Griefer** buys 1 tick before every keeper crank (1,200 blocks): executed cranks, baseline / griefed | 5 / 5 | 5 / 5 | 68 / 69 | 16 / 16 |

- **Multi-lane:** the default allocation funds the burn, lock and liquidity lanes. In the ratchet, BUY (burn + lock in one swap) and LIQUIDITY both crank against the attacker, in one call and in separate calls.
- **Both orderings:** the one-block ratchet and the sandwich ran in both orderings, with the same results to the wei in 45 of 48 cells and to rounding in 3. The multi-block runs use the ordering EURC gives. P4a's unit suite covers both orderings for every rule.
- **The EXEC-01 cross-block PoC** (pump, hold, let cranks lift, sell) is the pump-and-hold row: it fails before 1,200 blocks at every tax.
- **Why the one-block ratchet at 1%/1% runs at most one crank:**
  - The attacker's own buy uses the room above the reference whenever it is larger than the dip (always at dip 0), so the crank skips ROOM.
  - When BUY does run, LIQUIDITY skips (F-1, §8).
  - Both are the rules working, not the suite missing them. At 1%/1%, 33 of the 48 runs per ordering executed a crank; at the other taxes, 55 cranks executed over 48 runs (some runs crank both groups).
- **Not modelled:** side-pool exits and other traders (as in the recheck §10); MEV ordering inside a block beyond what the variants cover. The grids are lower bounds on the best attack. The ≈ 10-minute floor follows from the bucket rule; the fork shows it holds and what lies past it.

### 3.3 What the numbers mean

- **One block:** CAP = θ/2 holds. No sequence of buys, cranks and sells in one block came close to recovering θ. The best case is the smallest position, which loses only its own taxes.
- **Across blocks:** the bucket delays the attack and does not shrink it (§6.14 says so).
  - At 1%/1% and 2%/2%, the first profitable exit is at **1,810–2,290 blocks** (15–19 min at 0.508 s), always after BUCKET_WINDOW.
  - At 10%/10% and 1%/10%, the ratchet never profits in 3,000 blocks.
  - Pump and hold profits only with a deep backlog (B/Y ≥ 5%) and only after 1,870–2,290 blocks.
- **JIT:**
  - With the gate **off**, an LP exit pays no sell tax, so at **1%/10%** (buy tax 1%, CAP 577 ticks) the attacker is in profit after **70 blocks**.
  - At the symmetric taxes it takes 1,350–1,470 blocks, because CAP ≈ the buy-tax threshold there.
  - This is the "defence-in-depth option, not adopted" in §6.14 (size CAP from the buy tax alone). The gate is what closes it, and with the gate on every outside add was refused.

## 4. Portal 8 history replay (E1h)

### 4.1 Data

- **Source:** Portal 8 on Arc mainnet. Addresses are from `portal8-baseline/*/meta.json`: Portal `0xeed7…5D93`, BurnExecutor `0x917E…527d`, LiquidityExecutor `0xDeBe…AD0D`, LockExecutor `0x52bf…5088`, plus every launch's hook and locker.
- **Rebuilt from chain** by read-only `eth_getLogs` / `eth_call`, cached under `$TMPDIR/r10/p8logs/`:
  - the Portal's launch logs;
  - the three executors' crank events;
  - every launch hook's fee events;
  - every launch locker's `PrincipalAdded`;
  - the cranked launches' configuration.
- **Cross-checked against Andrew's package** (`crank_replay_2026-10-01.zip`, read-only), up to his pin block 23,046,572: see §4.4.
- **The replay itself** is `tools/p4b-crank-replay/replay_v213.py`: Python 3, standard library only, offline over the log directory. The fetch scripts are in `tools/p4b-crank-replay/fetch/`; the run order is in its README.

### 4.2 Method

- **The price path:** Andrew's constant-L reconstruction (his README):
  - taxed swaps from the hook's fee events;
  - cranks from the executor events;
  - the opening buy from the launch bundle;
  - L reset at every `PrincipalAdded`;
  - the path re-anchored on every recorded `tickBefore` / `tickAfter`.
- **The reference:** R-HOOK-8 at MAX_STEP.
- **Per historical crank:** v2.13's DUST → RATE → ROOM → BUCKET, in the buy direction:
  - the anchor is shared per block;
  - the bound is `min(anchor, spot) × 1.0001^(MAX_MOVE/2)`;
  - `full`, `est` and the LIQUIDITY swap share at the planned price (Q-4);
  - the BUCKET is against `min(full, fairQ)` (Q-1);
  - charges are `2·ln(1 + q/Y_ref)/ln 1.0001` on the size the rules allow.
- **Calibration:** `--rules v2` reproduces the audit's v2 rules (floor on the computed size, BUCKET vs `full`, swap share at spot).
- **Bucket waits (`--sim`):**
  - each launch's taxed volume becomes Portal 9 lane income: gross × max(tax, 1%) per leg, after the treasury, split by allocation;
  - a keeper calls `crank()` every K blocks under v2.13's bucket rules;
  - a group is *bucket-bound* when it is funded (≥ $1) and the bucket skipped it or cut it.
- **Limits** (stated, as Andrew's):
  - It replays what Portal 8 did. A skipped crank would have changed the later path.
  - Group shares for the allowance come from the launch's allocation.
  - Portal 8's taxes are clamped to Portal 9's 1–10% per leg.
  - The 7 cranks on the two non-USDC quotes are excluded until their price is known (§4.4).

### 4.3 Results (v2.13 rules, MAX_STEP 10, MAX_MOVE 100, K 10, MIN_FILL 5,000, window 1,200)

**Up to Andrew's pin (block 23,046,572), the 1,038 cranks the v2 figures came from:**

| Rules | Cranks replayed | Skipped | DUST | RATE | ROOM | BUCKET |
|---|---|---|---|---|---|---|
| v2 (calibration; the audit gave 21.9%: 14.6 / 0.1 / 7.1 / 0) | 1,031 | **23.5%** (242) | 15.6% (161) | 0 | 7.9% (81) | 0 |
| **v2.13** | 1,031 | **8.1%** (84) | 0.3% (3) | 0 | 7.9% (81) | **0** |

- 7 cranks on non-USDC quotes are excluded (no USD price for the $1 floor), hence 1,031 of 1,038.
- Calibration: ROOM is 81 of the v2 audit's 74 + rate 1. Andrew's option-C room-only replay gave exactly 81 of 1,038, so the price path and the room rule reproduce. DUST is 161 against 152, because v2's floor-on-size rule depends on how the computed size is taken. The model is close enough to read v2.13 off it, and **the floor fix removes 158 of the 161** as expected (≈ 7.8% predicted, 8.1% measured).
- **Executions per group:** BUY 515 of 561, LIQUIDITY 432 of 470. **The bucket skipped no historical crank.**
- **Bucket waits (keeper simulation):**
  - the bucket slowed **1 launch**: `0x4060e632…`, 1%/1%, burn 95%, no liquidity lane, the launch the recheck named;
  - **the slowest wait was 25.6 min** (was 43.1 under v2, 28.6 in the recheck model);
  - keeper executions: BUY 1,039, LIQUIDITY 648;
  - the LIQUIDITY group was never bucket-bound.
  - Run on Andrew's snapshot this covers all 171 launches with lane income. Run on the chain config it covers the 58 cranked launches that have it, with the same result.

**Full range to the fork pin (block 23,926,200): 2,256 cranks on 91 launches, 1,218 of them after Andrew's pin:**

| Rules | Cranks replayed | Skipped | DUST | RATE | ROOM | BUCKET |
|---|---|---|---|---|---|---|
| v2 | 2,230 | 31.2% | 21.7% | 0 | 9.5% | 1 crank |
| **v2.13** | 2,230 | **9.6%** (214) | 0.1% (3) | 0 | **9.5%** (211) | **0** |

- 26 cranks on four non-USDC launches are excluded.
- **Executions per group:** BUY 1,047 of 1,160, LIQUIDITY 969 of 1,070.
- **Bucket waits:**
  - **4 of 87** cranked launches are ever bucket-bound;
  - the slowest wait is **551.6 min (9.2 h)** on `0xdba7621a…`. That is a **liquidity-only** launch (a sole group, so not F-1) at 3%/3%. It earned ~12,950 USDC of lane income over 74 h while its own depth grew from ~2,700 to ~60,000 USDC. The early income arrived while the pool was shallow, where CAP lets through ~41 USDC per 10 minutes.
  - The next waits are 25.6, 9.0 and 4.7 min.
  - This is the designed cost: the bucket delays spending it cannot safely allow, and nothing is lost.
  - This simulation only covers launches that were cranked (the chain config was read for those), so uncranked launches with income are not in it.

### 4.4 Data check

- **Rebuilt from chain:** 7,161 Portal logs (2,387 launches to 23,926,200), 1,177 Burned, 1,077 LiquidityAdded, 2 lock, 1,077 PrincipalAdded and 126,164 hook logs.
- **RPC:**
  - 5,207 read-only calls; **0 HTTP 429**;
  - every response cached;
  - thirdweb's 1,000-block `eth_getLogs` cap. drpc's free plan refuses ranges above a few hundred blocks.
- **Against Andrew's package, up to his pin:** every file matches **log for log** on (txhash, logIndex, address, topics, data):
  - burn 564 / 564, liquidity 472 / 472, lock 2 / 2;
  - locker 472 / 472, hook 69,240 / 69,240;
  - launched 1,616 / 1,616, bundles 1,616 / 1,616;
  - 0 differences either way.
- **Configuration** was read by historical `eth_call` at block 23,046,572: 682 values for 62 launches, **0 mismatches** with his `state.json`. Quote decimals were read from chain.
- **Not priced, so excluded:** the quotes `0xece5…cb3c` (18 dec, 2 launches), `0x171a…baa0` (8 dec, 1) and `0x178b…c349` (18 dec, 1). `--price QUOTE=USD` includes them.
- **Reproduce:**
  - `python3 tools/p4b-crank-replay/replay_v213.py <logdir> --sim --pin 23046572`, or `--pin 23926200`;
  - `--rules v2` for the calibration;
  - `--step` / `--move` / `--minfill` / `--window` for §6.

## 5. Liveness

### 5.1 Q-3 re-measured (deep backlog, default allocation, keeper `crank()` every K blocks, 6,000 blocks on the fork)

| Tax | BUY executed (blocks per BUY crank) | LIQUIDITY executed | Longest gap between BUY cranks |
|---|---|---|---|
| 1%/1% | 11 (**1 per 545**) | 10 | 610 blocks (5.2 min) |
| 2%/2% | 22 (1 per 273) | **0** (F-1) | 300 |
| 10%/10% | 102–109 (1 per 55–59) | 0–8 (F-1) | 60–170 |
| 1%/10% | 60 (1 per 100) | **0** (F-1) | 110 |

At 1%/1% this matches P4a's Q-3 (1 per 510–600 blocks). It is the designed pacing: CAP per 1,200 blocks, with a crank needing ½ of its fair share. The room regimes (quiet, light seller, heavy seller) change nothing except LIQUIDITY at 10%/10%.

### 5.2 Proposed skip ceiling (§6.14 "a ceiling on skipped cranks is set before spec freeze")

Proposed, from the replay. "Skipped" counts historical cranks under the final rules.

1. **All skips ≤ 12%** of replayed cranks. Measured 8.1% (to Andrew's pin) and 9.6% (full range). Almost all is ROOM, which is the one-sided guard working: the price was above the reference + 50 ticks.
2. **Non-ROOM skips (DUST + RATE + BUCKET) ≤ 1%.** Measured 0.3% and 0.1%. A rise here means a rule is costing honest cranks, not the guard.
3. **Launches the bucket ever slows ≤ 5%** of launches with lane income. Measured 1 of 58 and 4 of 87.
4. **No ceiling on the length of a bucket wait.** A wait only exists while the backlog exceeds what CAP lets through. Measured 25.6 min, and 9.2 h on one launch whose lane income ran far ahead of its depth. The keeper alert (§8.4: backlog > θ/2-equivalent of depth) is the operational answer, not a cap.

Re-measure all four at P6 on Portal 9's own data when it exists.

## 6. The PROVISIONAL constants (§0 item 12)

**Method:**

- **Attack side:** the whole part-B suite was re-run with one constant changed at a time, in a throwaway copy of the project under `$TMPDIR/r10/proto/`. The repo's `ArgusV6Fees.sol` was never edited.
- **Liveness side:** the replay with the same change.
- Cells marked "—" ran out of Foundry's per-test gas or memory in the K = 5 variants (twice the cranks per test), which is a test-infrastructure limit; they are not reported.

| Variant | One-block ratchet | First profitable exit: ratchet / pump-hold / JIT-off at 1/10 (blocks) | LIQUIDITY under the keeper (1/1, 2/2, 10/10, 1/10; quiet) | Replay skipped | Slowest bucket wait |
|---|---|---|---|---|---|
| **Baseline (10 / 100 / 10 / 5,000 / 1,200)** | all lose | 1,810 / 1,870 / 70 | 10 / 0 / 8 / 0 | **8.1%** | **25.6 min** |
| MAX_STEP 5 (K 20) | all lose | 1,820 / 2,280 / 140 | 10 / 0 / 6 / 0 | 16.6% | 25.7 |
| MAX_STEP 20 (K 5) | all lose | 1,805 / 1,635 / **35** | 10 / 0 / 8 / 0 | 4.6% | 25.9 |
| MAX_MOVE 50 (K 5) | all lose | 1,780 / 1,840 / 75 | **0** / 0 / 15 / 0 | 9.8% | 26.1 |
| MIN_FILL 2,500 | all lose | **1,640** / 1,830 / 70 | 20 / 1 / 22 / 1 | 8.0% | 25.9 |
| MIN_FILL 7,500 | all lose | 1,870 / 1,890 / 120 | **0** / 0 / 5 / 0 | 8.7% | 26.4 |
| Window 600 | all lose | **910 / 1,140** / 70 | 19 / 0 / 43 / 9 | 8.1% | 11.3 |
| Window 2,400 | all lose | none in 3,000 / none / 70 | 5 / 0 / 0 / 0 | 8.3% | **58.6** |

| Constant | Verdict | Evidence |
|---|---|---|
| `MAX_STEP` 10 | **Confirm** | 5 doubles the replay's skips (16.6%) for no attack gain. 20 cuts skips to 4.6% but halves the gate-off JIT time at 1%/10% (35 blocks) and pulls the pump-and-hold profit in to 1,635 blocks. 10 is the balance §6.14 chose (recheck §6) |
| `MAX_MOVE` 100 | **Confirm** | It must be ≤ the smallest CAP (100.5); the P1a CI assertion holds. 50 makes LIQUIDITY starve even at 1%/1% and raises skips to 9.8% |
| `K` 10 | **Confirm** | It is `MAX_MOVE / MAX_STEP`, and every variant above changes it with them. With the bucket it is a speed setting, as the recheck found |
| `MIN_FILL_BPS` 5,000 | **Confirm** | 2,500 lets cranks run smaller, which pulls the multi-block profit in by ~170 blocks and only dents F-1 (1–22 LIQUIDITY cranks). 7,500 starves LIQUIDITY at 1%/1% too |
| `CAP` θ/2 per 1,200 blocks | **Confirm** | 600 blocks breaks the ≈ 10-minute floor (profitable exits at 910 and 1,140 blocks). 2,400 doubles the slowest honest wait (58.6 min). θ/2 per 1,200 is the only setting here with both a ≥ 1,200-block floor and a < 30-minute slowest wait |

**None of these constants fixes F-1.** It is a rule question, not a tuning one (§8).

## 7. P4 proves P1 (R-HOOK-8, R-HOOK-12)

- **R-HOOK-8 (the reference tick).** Every one of the suite's executed and skipped cranks (thousands across 35 tests) passed through the fixture's meter. It asserts that `effectiveRefTick()` moves at most `MAX_STEP` × blocks between two observations and never moves within a block, whatever the attacker did around it: buys, sells back to the anchor, dips of up to 8,000 ticks, pumps of 100% of Y, JIT ranges. The largest per-block move seen was exactly 10 ticks.
- **R-HOOK-12 (the liquidity gate).** `test_jit_gateOnRefusesEveryOutsideAdd` refuses every attempt, at every tax and between keeper cranks:
  - through Arc's real PositionManager with the attacker as `msgSender()`;
  - directly on the PoolManager from the attacker's own contract.
  - After each attempt, the pool's liquidity is exactly the own position's.
  - The gate-off runs (§3.2) show what the gate prevents: a profit after 70 blocks at 1%/10%.

## 8. Finding F-1: the minority group starves when the bucket binds

### 8.1 What happens

- **Setup:** a deep backlog (the bucket binds), the default allocation (five equal lanes, so BUY has 2/3 of the group budgets and LIQUIDITY 1/3), and a keeper calling `crank()` every K blocks.
- **Mechanism:**
  - Once `CAP × share ≥ full`, each group's BUCKET threshold is ½·`full` (about 50 ticks). At 2%/2% that holds for BUY only (CAP 202 × 2/3 = 135 ≥ 100); at 10%/10% and 1%/10% it holds for both groups.
  - BUY reaches that at a level of ~75 ticks. LIQUIDITY needs about **150 ticks**, or ½·CAP when its fair share is under the 100-tick move-fit.
  - The level rises steadily, so BUY crosses first and drains it to ~25. LIQUIDITY's threshold is never reached.
  - Even when both are allowed, the shared per-block bound means a BUY crank of ≥ 50 ticks leaves LIQUIDITY under ½·`full` of room (ROOM).
- **Q-1 fixed only the small-CAP case:** at 1%/1% both thresholds coincide at ½ CAP, and `crank()` (Q-2) runs both.
- **Measured** (6,000 blocks, LIQUIDITY executions under the keeper / under forced `crankBuy`-first):

| | 1%/1% | 2%/2% | 10%/10% | 1%/10% |
|---|---|---|---|---|
| v2.13 as built | **10** / 0 | **0** / 0 | 0–8 / 0–8 | **0** / 0 |
| Prototype: per-group bucket (§8.3) | 10 / 10 | 10 / 10 | 32–36 / 32–36 | 19–20 / 19–20 |

- **Impact on Portal 8's history:** none (§4.3). The one launch the bucket ever slowed had no liquidity lane, and no launch with both groups funded was ever bucket-bound.
- F-1 is a liveness gap for deep-backlog launches that fund both groups. Nothing is lost: the LIQUIDITY budget waits until BUY's backlog drains below what the bucket allows.
- It does break Q-1's acceptance line ("both groups executing at 1%/1%, 2%/2% and 1%/10%").

### 8.2 Why `src` was not changed

The build matches v2.13 exactly. Every candidate fix is a new rule: a different bucket, a different BUCKET threshold, or a split per-block bound. That is a spec decision with a safety argument behind it, so it is M's (§13 Q-B2).

### 8.3 The prototype (throwaway, `$TMPDIR/r10/proto2/`): one level per group

- **Storage:**
  - Slot 2 holds `levelBuy uint32, levelLiq uint32, bucketBlock uint32, cap uint64, lockPending uint96`, still 256 bits.
  - u32 at 1e-6 ticks holds 4,294 ticks. The largest CAP Portal 9 allows is 1,053.5 (10%/10%, `MAX_FEE_BPS` 1,000).
- **Rules:**
  - Each group has `cap_g = CAP × share_g`, with the start-of-call shares and a sub-floor group counting 0.
  - Each refills at `cap_g / BUCKET_WINDOW` per block and is capped at `cap_g`.
  - A group's allowance is its own level, and `fairQ` is the quote for `cap_g`.
  - A charge comes off the group's own level, and the other group's level is written back refilled.
- **Safety is unchanged:**
  - Σ `cap_g` = CAP and Σ refill = CAP per window, so Σ charges ≤ CAP + CAP·h/1,200 still holds. The suite's I-12 meter passed on every crank.
  - One-block ratchet: all lose.
  - First profitable exits: ratchet 1,830, pump-and-hold 1,830–2,270, gate-off JIT 1,270–1,530 (1%/10%: 70).
- **What changes:**
  - BUY's charge can exceed `level × share` of the *summed* level when LIQUIDITY has spent its own. That is the point: LIQUIDITY's share can no longer be taken.
  - The P4a fairness test's assertion is written for the shared level and would be restated.
  - At 10%/10%, a 1-tick griefer cut keeper executions from 65 to 59 (none with the shared level). That needs a look before adoption.
  - Size impact: not measured; the prototype was not size-gated.

## 9. Gas and size (legacy pipeline)

- The executor is unchanged in part B: **19,672 / 20,954 bytes**.
- Gas per crank is in §2.
- `make ci` takes ~75 s locally; the 35 fork tests add ~15 s. Fork state is cached by Foundry after the first run.
- Per-test gas: the heaviest P4b test uses ~415M of Foundry's 1,074M ceiling. Pump and hold was split by pump size to keep that margin.

## 10. New names (builder names, v2.9 header)

- **Executor (part A):**
  - constructor argument `deployer_`;
  - function `retryLock(address)`;
  - interface declarations `deployer()` and `lockVault()`;
  - internal `_bucketPlan`, `_plannedUp`;
  - `Ctx` fields `started`, `levelStart`, `startBuy`, `startLiquidity`;
  - `Plan` field `fairQ`.
- **Test-only (part B):**
  - `P4bForkBase`, with its structs `L`, `Cfg`, `CrankOut`, `Meter`;
  - `ArgusV6P4bRatchetTest`, `ArgusV6P4bAttacksTest`;
  - the attacker / third-party addresses `EVE`, `TRADER`, `SELLER`.
- **Tooling:** `tools/p4b-crank-replay/` holds `replay_v213.py`, `README.md` and `fetch/` (`rpc.py`, `fetch.py`, `fetch_consts.py`, `build.py`, `config.py`, `compare.py`). The fetch scripts were written by a delegated read-only agent in this run and reviewed before commit.

## 11. Shared-file changes, line by line

- **`docs/portal9/README.md`:**
  - part A, line 3: the spec link and version, v2.12 → v2.13 (only that; see §13 Q-B5);
  - part B: one row added under "Other files", after the `PORTAL9_P4A_REPORT.md` row: the `PORTAL9_P4B_REPORT.md` row.
- **`docs/portal9/REQUIREMENTS.md`, notes column only:** eight rows, each with text appended to the notes cell only (status, blockers and every other column unchanged): R-HOOK-8 (proven in R10, MAX_STEP confirmed), R-HOOK-12 (gate held under attack; gate-off JIT 70 blocks), R-LV-1 (`retryLock`), R-EX-0 (Q-D1, Q-4; 19,672 bytes), R-EX-1 (getters), R-EX-2 (Q-1 and Q-2 built, suite and replay done, constants confirmed; replaces the old "Open: P4a Q-1, Q-2" sentence with "Open: F-1 (Q-B2); skip ceiling (Q-B3)"), R-EX-4 (replaces "Open: P4a Q-4 …" with the Q-4 result), R-EX-5 (Q-6). R-EX-3 is unchanged.
- **`src/ArgusV6LaneExecutor.sol` and `src/interfaces/IArgusV6LaneExecutor.sol`** (the executor's own, part A only): §2 and §10.
- **`docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.13_2026-10-02.md`:** added unchanged.
- **Unchanged:** `src/types/ArgusV6Types.sol`, `ArgusV6Fees.sol`, every other contract and interface, `foundry.toml`, `Makefile`, `tools/check-reqs`.

## 12. Missing pieces and housekeeping

- **Lock vault:** `retryLock` and `_lock` are the only places to change when Redbullish's interface lands (R-LV-1).
- **To delete (list only; nothing was deleted):**
  - `contracts-portal9/test/p4a/ArgusV6LaneExecutorSmoke.t.sol`: a fixture self-test under a "Smoke" filename (P4a §10). Rename it to `…FixtureSelfTest.t.sol`.
  - `contracts-portal9/test/p1c/Smoke.t.sol`: the same pattern from P1c. Its owner should check it.
- **Throwaway work under `$TMPDIR/r10/`:**
  - `mut-a/` (part A mutants);
  - `proto/` (the constants sweep);
  - `proto2/` (the F-1 prototype);
  - `p8logs/` (the rebuilt Portal 8 logs and their fetch scripts);
  - `andrew/` (Andrew's package, unzipped read-only);
  - the CI and run logs.

## 13. Spec questions (with R-IDs)

1. **Q-B1 (R-EX-2, Q-2):** built as both the level and the two group **budgets** taken at `crank()`'s start, so the two allowances sum to at most the start level. With the start level but current budgets, LIQUIDITY's share would rise after BUY spent, and the sum could exceed the level (mutant A4 shows the difference). Confirm.
2. **Q-B2 (R-EX-2, F-1, §8):** the minority group starves when the bucket binds, at 2%/2%, 10%/10% and 1%/10% with the default allocation. Options:
   - (a) one level per group (prototyped: fixes it everywhere, attack results unchanged; one griefer effect to look at);
   - (b) also split the per-block bound by share;
   - (c) accept it for deep-backlog launches and say so in §15.
   - Recommend (a), with a re-run of this suite before freeze.
3. **Q-B3 (§6.14 replay, skip ceiling):** the proposal in §5.2. Approve the numbers or set others.
4. **Q-B4 (R-EX-2 liveness):** at 1%/1%, one BUY crank per ~545 blocks with a deep backlog is the designed pacing (Q-3). Confirm that is acceptable for the keeper alerting (§8.4: alert when backlog > θ/2-equivalent of depth).
5. **Q-B5 (docs):** two stale lines were left as the run instructed.
   - The README's provenance line (line 6) still describes the v2.12 copy, and its history table has no v2.12 row.
   - `REQUIREMENTS.md`'s header still says v2.12.
   - Update them in the next docs pass?
6. **Q-B6 (R-HOOK-12 / §6.14 defence in depth):** gate-off JIT at 1%/10% is profitable in 70 blocks. The gate closes it. Keep the gate as the only defence (as now), or also size CAP from the buy tax for asymmetric taxes? That would halve MAX_MOVE, and MAX_MOVE 50 starves LIQUIDITY (§6).

## 14. Deviations

- **None.** Part A builds v2.13 §0.5 as written. The reading of Q-2 is in Q-B1.
- Part B changes no `src` and no constant.
- F-1 is reported, not fixed.

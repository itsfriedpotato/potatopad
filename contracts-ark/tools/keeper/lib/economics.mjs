/**
 * THE NUMBERS, AND THE ARITHMETIC THE KEEPER DECIDES WITH.
 *
 * PURE. No network, no clock it does not receive as an argument, no files. Every
 * function here is called by `keeper.mjs` with values read from chain and by
 * `keeper.test.mjs` with fixtures, and `prove-guards.mjs` mutates each guard and
 * asserts the suite goes red. A decision function that cannot be made to fail is
 * not a decision function.
 *
 * ------------------------------------------------------------------------
 * WHERE EVERY CONSTANT BELOW CAME FROM
 * ------------------------------------------------------------------------
 * All of it was measured in the run that wrote this file, on 2026-09-06, at Arc
 * mainnet head ~19,481,000. Nothing is inherited from a prior report and nothing
 * is an estimate dressed as a measurement. The three figures the brief supplied
 * as hypotheses are refuted or confirmed in `ARC_KEEPER_REPORT.md` section 2,
 * with the direction and size of each error.
 *
 * The gas figures for the v4 line are COMPOSED, and the composition is the
 * honest part: `test/fork/KeeperEconomics.t.sol` measures the tracker on a fork,
 * where Arc's USDC mutating path runs through `ArcNativeUsdcShim` rather than
 * through the node's own precompile, and the shim is NOT gas-faithful. The same
 * file measures the shim's error in exactly the shape the tracker uses it, and
 * the live cost of the same operation was read with `eth_estimateGas` against
 * mainnet. So the production figure is `fork measurement - shim cost + live
 * cost`, and each of the three terms is a measurement.
 */

// ------------------------------------------------------------ chain facts --

/** MEASURED: identical across 20 blocks sampled every 100 from head 19,480,858. */
export const ARC_BLOCK_GAS_LIMIT = 30_000_000n;

/** MEASURED: 1000 blocks / (t1 - t0) at head 19,481,0xx. */
export const ARC_BLOCK_TIME_S = 0.506;

/**
 * MEASURED: `baseFeePerGas` over the last 200 blocks was 20 gwei at min, p50,
 * p90 AND max - the floor, because block utilisation is p50 0.000% and p90
 * 1.416%. Real cranks in the wild paid 25, 40 and 48 gwei, so senders are
 * tipping well over a floor nobody is competing for.
 */
export const ARC_BASE_FEE_WEI = 20_000_000_000n;

/** `eth_gasPrice` at the same head. The default this tool prices with. */
export const ARC_GAS_PRICE_WEI = 25_000_000_000n;

/** Arc's gas token IS USDC. Native 18dp and the `0x3600` 6dp view are one balance. */
export const USDC_SCALE = 1_000_000_000_000n;

// ------------------------------------------------------- measured gas costs --

/**
 * Every gas figure this tool reasons with, with how it was obtained.
 *
 * `source: "live"`   a real mainnet receipt or `eth_estimateGas`.
 * `source: "unit"`   a foundry unit test; revm prices these paths faithfully
 *                    because they touch no Arc precompile.
 * `source: "composed"` a fork measurement corrected by the measured shim error.
 */
export const GAS = {
  v3: {
    /** LIVE receipts: 211,613 / 211,603 on cranks with both legs non-zero. */
    collectBothLegs: 211_613n,
    /** LIVE receipt at block 19,451,522, token leg zero. */
    collectQuoteOnly: 179_016n,
    /** LIVE receipt, the very first harvest on a cold position. */
    collectFirstEver: 322_403n,
    /** UNIT `ArgusBatchGasProbeTest`: 16,606,195 over 200 cold EOAs. */
    distributePerHolder: 83_030n,
    /** UNIT: `distributeDividend(1)` on an unmarked holder. */
    distributeOne: 35_638n,
  },
  v4: {
    /** FORK `KeeperCollectGasTest`, MockToken. See `collectTokenSideSurcharge`. */
    collectEmpty: 116_399n,
    collectFirstEver: 215_691n,
    collectWarm: 94_991n,
    /**
     * FORK `test_D1`: what the reward tracker adds to ONE burn-shaped transfer
     * of a real `ArgusV4LaunchToken` (10,751 with a tracker, 4,093 without).
     * The collect figures above were taken against a `MockToken`, which runs no
     * `setShare` at all, so a real v4 launch costs this much more per harvest.
     */
    collectTokenSideSurcharge: 6_658n,
    /** FORK, QUOTE mode, linear fit over N = 1..200. */
    distributeFixedFork: 29_560n,
    distributePerHolderFork: 56_821n,
    /** FORK, IN_KIND. No shim on this path - the payout asset is the launch token. */
    distributePerHolderInKind: 60_058n,
    /**
     * 🔴 THE IN_KIND *BOUND*, WHICH IS NOT THE IN_KIND *OBSERVATION*, AND THE
     * DISTINCTION IS THE WHOLE OF F-9.
     *
     * FORK `test/fork/KeeperInKindBound.t.sol`, `test_F9_3`. An IN_KIND payout
     * transfers the LAUNCH TOKEN, so `ArgusV4LaunchToken._update` runs
     * `_trySetShare` twice, each forwarding at most `SHARE_SYNC_GAS` (120,000,
     * `src/ArgusV4LaunchToken.sol:110`). The observed cost of those two calls is
     * small; the cost they are ALLOWED to reach is not.
     *
     *     P_observed  60,055   measured, distribute(200) IN_KIND
     *     S_observed   9,519   the two real share syncs, by differencing the same
     *                          payout-shaped transfer against a RewardMode.NONE
     *                          token that clones no tracker at all
     *     S_max      240,073   THE SAME MEASUREMENT against a tracker whose
     *                          setShare burns every drop it is given. Proven, not
     *                          read: 2 x SHARE_SYNC_GAS is 240,000 and the
     *                          measured ceiling lands 73 gas above it, which is
     *                          the two CALLs and the two catches.
     *     P_max      290,609 = P_observed - S_observed + S_max
     *
     * At 200 that is 58,151,360 gas against a 30,000,000 block: IT DOES NOT FIT,
     * by 1.94x. 200 remains safe IN PRACTICE, because `setShare`'s work is fixed
     * and no holder can inflate it - but it is OBSERVED-safe, not BOUND-safe, and
     * `ARC_KEEPER_REPORT.md` §3 claimed the second. Batches are therefore SIZED on
     * this number and PRICED on the observation above.
     */
    distributePerHolderInKindBound: 290_609n,
    /** The QUOTE control from the same file (`test_F9_4`): `payoutAsset` is
     *  `0x3600`, a precompile, so a payout runs no launch-token code and the
     *  observed cost IS the bound. The report's §3 argument holds here. */
    distributePerHolderForkBound: null,
    /** FORK `test_B5`: a batch where every holder is owed nothing. The race cost. */
    distributeNoopPerHolder: 3_375n,
    /** FORK `test_B4`: paying one holder, and re-paying an already-paid one. */
    withdrawForOne: 85_399n,
    withdrawForAlreadyPaid: 2_229n,
    /** FORK `test_D2`. */
    syncDepositBanks: 97_049n,
    syncDepositDistributes: 5_867n,
    flushBank: 48_893n,
  },
  /**
   * THE SHIM CORRECTION. `test_C1_theShimIsNotTheChain` measures the first two;
   * the last two are live `eth_estimateGas` against `0x3600` net of the 21,572
   * an `eth_estimateGas` carries and an internal CALL does not.
   *
   * "Cold" and "warm" here mean the RECIPIENT'S USDC BALANCE IS ZERO or is not,
   * NOT access-list warmth - each `eth_estimateGas` is its own context, so there
   * is no cross-call warming to confuse it with. That distinction decides which
   * number is realistic: on Arc the gas token IS USDC, so a holder who has ever
   * sent a transaction has a non-zero balance and is the "warm" case.
   */
  shim: {
    forkTransferCold: 22_421n,
    forkTransferWarm: 6_407n,
    liveTransferCold: 53_230n,
    liveTransferWarm: 27_742n,
  },
};

/**
 * The correction to a fork per-holder figure.
 *
 * 🔴 WHAT THE FORK MEASUREMENT CONTAINS IS FIXED; WHAT PRODUCTION COSTS IS THE
 * VARIABLE. `test_B1` gave each of its 200 holders a FRESH address with no USDC
 * balance, so the fork figure embeds `forkTransferCold` and only that. The
 * correction therefore always SUBTRACTS `forkTransferCold` and adds whichever
 * live figure the production recipient matches. Pairing `liveTransferWarm` with
 * `forkTransferWarm` - which is what the first version of this function did -
 * corrects a measurement that was never taken, and it OVERSTATED the warm case
 * by 16,014 gas, 25.8%. Overstating is the safe DIRECTION and is still a defect:
 * the keeper would skip holders it can afford to pay and plan smaller batches
 * than the chain allows, and it would report both as thrift. `test_shimCorrectionSubtractsWhatWasMeasured` holds
 * it and the mutation that restores the pairing goes red.
 */
export function shimCorrection(recipientHoldsQuote) {
  const live = recipientHoldsQuote ? GAS.shim.liveTransferWarm : GAS.shim.liveTransferCold;
  return live - GAS.shim.forkTransferCold;
}

/**
 * Production per-holder gas for a v4 `distribute`, by mode.
 *
 * @param {"QUOTE"|"IN_KIND"} mode
 * @param {boolean} recipientHoldsQuote whether the holder already has a USDC
 *        balance. On Arc that is true of anyone who has ever paid for a
 *        transaction, so `true` is the realistic case and `false` the bound.
 */
/**
 * The per-holder gas a batch must be SIZED against, as opposed to priced with.
 *
 * 🔴 SIZING AND PRICING ARE DIFFERENT QUESTIONS AND THIS TOOL USED ONE NUMBER FOR
 * BOTH. Pricing asks "is paying this holder worth it", and the honest input is
 * what it actually costs. Sizing asks "will this batch fit in a block", and the
 * honest input is the most it could cost - because a batch that does not fit
 * reverts and burns its whole gas.
 *
 *   QUOTE    the two are the same number, and that is a MEASURED property rather
 *            than an assumption: `payoutAsset` is `0x3600`, a node precompile
 *            fixed at `initialize`, so the payout runs no launch-token code and
 *            no attacker-supplied code. `test_F9_4` pins it.
 *   IN_KIND  they are 60,058 and 290,609. See `GAS.v4.distributePerHolderInKindBound`.
 */
export function perHolderSizingGasV4(mode, recipientHoldsQuote = true) {
  if (mode === "IN_KIND") return GAS.v4.distributePerHolderInKindBound;
  return perHolderGasV4(mode, recipientHoldsQuote);
}

export function perHolderGasV4(mode, recipientHoldsQuote = true) {
  if (mode === "IN_KIND") {
    // No shim on this path: the payout asset is the launch token, an ordinary
    // ERC-20 that revm prices exactly. The fork figure IS the production figure.
    return GAS.v4.distributePerHolderInKind;
  }
  return GAS.v4.distributePerHolderFork + shimCorrection(recipientHoldsQuote);
}

// ------------------------------------------------------------ Q1: batching --

/**
 * The batch size a keeper may actually send.
 *
 * ANSWERS Q1, AND REPORTS WHICH CONSTRAINT BINDS. `MAX_BATCH` is 200 on both
 * trackers. The chain limit is 30,000,000. Whichever produces the smaller number
 * is named in the return, so "the contract says 200 and 200 fits" and "the chain
 * would only take 140" never print the same way.
 *
 * `blockShareBps` is the share of a block the keeper is willing to occupy. It is
 * NOT a safety margin against the unknown - the per-holder cost on both v4 modes
 * is BOUNDED, because an ERC-20 payout runs no recipient code (the tracker's
 * P-5), so there is no hostile holder who can make a batch cost more than this
 * arithmetic says. It is a courtesy and a blast-radius limit: a batch that fails
 * wastes its whole gas, and 58% of a block is a lot to waste.
 */
export function batchPlan({
  holderCount,
  perHolderGas,
  sizingGas,
  fixedGas,
  maxBatch = 200,
  blockGasLimit = ARC_BLOCK_GAS_LIMIT,
  blockShareBps = 6_000,
}) {
  const per = BigInt(perHolderGas);
  // 🔴 WHAT THE BATCH IS SIZED ON. Defaults to the price, which is correct
  // wherever the two coincide (QUOTE, v3) and WRONG for IN_KIND, where the
  // structural ceiling is 4.8x the observation. A caller that knows the mode
  // passes `sizingGas`; one that does not gets the old behaviour, so this
  // parameter cannot silently make an existing caller less safe.
  const size_per = BigInt(sizingGas ?? perHolderGas);
  const fixed = BigInt(fixedGas);
  if (per <= 0n) throw new Error("perHolderGas must be positive");
  if (size_per <= 0n) throw new Error("sizingGas must be positive");

  const gasBudget = (blockGasLimit * BigInt(blockShareBps)) / 10_000n;
  const byGas = gasBudget > fixed ? (gasBudget - fixed) / size_per : 0n;
  const byChain = blockGasLimit > fixed ? (blockGasLimit - fixed) / size_per : 0n;

  let size = BigInt(maxBatch);
  let binding = "contract MAX_BATCH";
  if (byGas < size) {
    size = byGas;
    binding = `gas budget (${blockShareBps / 100}% of a block)`;
  }
  // `<=`, not `<`: when the courtesy budget is set to a whole block the two
  // limits coincide, and the honest name for that constraint is the CHAIN. A
  // strict comparison reports "gas budget (100% of a block)", which reads as a
  // policy choice when it is a hard limit.
  if (byChain <= size) {
    size = byChain;
    binding = "chain block gas limit";
  }
  if (size < 1n) {
    return {size: 0, binding: "nothing fits", batches: 0, gasPerBatch: 0n, byChain, byGas};
  }

  const n = BigInt(holderCount);
  const size_ = size > n && n > 0n ? n : size;
  const batches = n === 0n ? 0 : Number((n + size_ - 1n) / size_);
  return {
    size: Number(size_),
    binding,
    batches,
    gasPerBatch: fixed + size_ * per,
    /** The largest batch the chain would take at all, for the report. */
    byChain: Number(byChain),
    /** The largest batch the courtesy budget allows. */
    byGas: Number(byGas),
    /** Whether a full MAX_BATCH would fit in a block at all, AT THE SIZING COST. */
    maxBatchFits: fixed + BigInt(maxBatch) * size_per < blockGasLimit,
    maxBatchGas: fixed + BigInt(maxBatch) * size_per,
    /** What the batch is expected to cost, at the PRICING figure. */
    expectedGasPerBatch: fixed + size_ * per,
    /** Both inputs, so a report can show why a batch is smaller than MAX_BATCH. */
    perHolderGas: per,
    sizingGas: size_per,
    sizedOnABound: size_per !== per,
  };
}

// -------------------------------------------------------- Q2: break-even --

/** What one holder's payout costs, in native 18dp (which on Arc is USDC). */
export function payoutCostWei(perHolderGas, gasPriceWei = ARC_GAS_PRICE_WEI) {
  return BigInt(perHolderGas) * BigInt(gasPriceWei);
}

/**
 * The `minimumShareBalance` a creator should set, and whether one exists.
 *
 * THE ARITHMETIC, STATED SO IT CAN BE CHECKED RATHER THAN TRUSTED.
 * A holder with share `s` out of `S` receives `R * s / S` from a pot of `R`.
 * Paying them costs `C`. For that payout to clear its own cost by a factor `k`:
 *
 *     R * s / S  >=  k * C        =>       s / S  >=  k * C / R
 *
 * `minimumShareBalance` sets the smallest `s` that is counted at all, so the
 * floor a creator wants is `f = k * C / R` OF THE SUPPLY - using supply rather
 * than `S` deliberately, because `S <= supply` always and the substitution is
 * therefore conservative in the safe direction.
 *
 * 🔴 AND IT CAN BE UNREACHABLE, WHICH IS THE FINDING. The tracker bounds the
 * filter's effect at `MAX_MINIMUM_SHARE_BPS` = 10 bps = 0.1% of supply, so
 * `f <= 0.001` ALWAYS. Substituting: a floor that clears the cost by `k` exists
 * only when
 *
 *     R  >=  1000 * k * C
 *
 * Below that pot, NO choice of `minimumShareBalance` makes the smallest
 * qualifying holder's payout worth sending, because the cap forbids the floor
 * that would. The function returns `reachable: false` and says so, rather than
 * returning a floor that would be silently clipped.
 */
export function minimumShareGuidance({
  potPerCrankUnits,
  payoutCostUnits,
  totalSupply,
  margin = 10,
  maxMinimumShareBps = 10,
  decimals = 18,
}) {
  const R = BigInt(potPerCrankUnits);
  const C = BigInt(payoutCostUnits);
  const supply = BigInt(totalSupply);
  const k = BigInt(margin);
  if (R <= 0n) {
    return {reachable: false, why: "the pot per crank is zero: no floor makes a payout worth sending"};
  }

  // f = k*C/R, held as a fraction of supply. Ceiling division: a floor rounded
  // DOWN admits a holder who does not clear the bar, which is the direction that
  // costs money.
  const numerator = k * C * supply;
  const floorTokens = (numerator + R - 1n) / R;
  const capTokens = (supply * BigInt(maxMinimumShareBps)) / 10_000n;

  // The pot at which the cap is exactly enough.
  const potNeededForCap = (10_000n * k * C) / BigInt(maxMinimumShareBps);

  if (floorTokens > capTokens) {
    return {
      reachable: false,
      floorTokens,
      capTokens,
      potNeededForCap,
      why:
        `a floor of ${floorTokens} tokens is needed and the tracker caps it at ${capTokens} ` +
        `(${maxMinimumShareBps} bps of supply); the pot would have to be at least ${potNeededForCap} ` +
        `per crank for the cap to be enough at margin ${margin}x`,
    };
  }
  return {
    reachable: true,
    floorTokens,
    capTokens,
    potNeededForCap,
    // ⚠️ INTEGER bps, and it TRUNCATES. A floor of 0.43 bps reports as `0`,
    // which to a creator reads as "there is no floor" - the opposite of the
    // truth. Found while re-deriving §4.4 for the remediation, not by the audit.
    // Kept because callers exist, and paired below with a unit fine enough to
    // carry the answer: every reachable floor is under the 10 bps cap by
    // definition, so sub-bps is the NORMAL case here rather than an edge one.
    shareFractionBps: Number((floorTokens * 10_000n) / supply),
    /** Parts per million of supply. Three more digits than bps, same quantity. */
    shareFractionPpm: Number((floorTokens * 1_000_000n) / supply),
    /** The floor in WHOLE tokens, which is the unit a creator reads in a UI.
     *  `floorTokens` is BASE UNITS despite its name - the field is named that
     *  way in the shipped API and renaming it would break callers, so the whole
     *  -token reading is added beside it instead. Confusing the two is exactly
     *  the 1,000x error the report shipped in §4.4. */
    floorWholeTokens: Number(floorTokens / 10n ** BigInt(decimals)),
    why: `at ${margin}x margin the smallest qualifying holder earns ${margin}x what paying them costs`,
  };
}

// ---------------------------------------------------------- Q3: triggers --

/**
 * Should `collect()` be cranked on this locker right now?
 *
 * DERIVED FROM MEASURED QUANTITIES, NOT FROM A CRON INTERVAL. The three inputs
 * are all read from chain: the quote value the harvest would return (obtained by
 * SIMULATING `collect()` and reading its return, which is exact rather than
 * estimated), the gas that simulation costs at the live price, and how long it
 * has been since the last `FeesCollected` on this locker.
 *
 * THE SHAPE, AND WHY IT IS NOT JUST A THRESHOLD:
 *
 *   NEVER at a loss.       `value < cost` is a refusal with no override. A crank
 *                          that harvests less than it spends is the keeper
 *                          paying the creator's gas out of the creator's fees.
 *   FIRE on value.         `value >= gasBudgetMultiple * cost` means gas is at
 *                          most `1/multiple` of the harvest. At the default 100
 *                          that is a 1% gas budget.
 *   FIRE on staleness.     Fees sitting uncollected make the product look
 *                          broken even when nothing is lost, so an idle locker
 *                          with anything worth taking is cranked anyway. THE
 *                          IDLE CEILING IS A PRODUCT DECISION, NOT A
 *                          MEASUREMENT, and it is the only number in this file
 *                          that is not measured. It is named `maxIdleSeconds`
 *                          and it is an argument rather than a constant for
 *                          exactly that reason.
 *
 * MEASURED CONTEXT for choosing the multiple: over the whole life of the two
 * live lockers, quote fees accrued at 9.14 USDC/hour (ARGUS) and 29.91
 * USDC/hour (ARCASH), while a `collect()` costs 0.0053 USDC at 25 gwei. The
 * cranks actually observed spent 0.046% of the fees they harvested. Gas is not
 * the binding constraint on this pad; the value floor exists to protect the
 * OTHER case - a launch that has stopped trading, where a clock-driven keeper
 * burns gas forever on nothing. Two of the 74 observed ARCASH cranks harvested
 * exactly zero.
 */
export function collectDecision({
  quoteValueNative18,
  gasEstimate,
  gasPriceWei,
  secondsSinceLastCollect,
  maxIdleSeconds = 6 * 3600,
  gasBudgetMultiple = 100n,
  staleMultiple = 2n,
}) {
  const value = BigInt(quoteValueNative18);
  const cost = BigInt(gasEstimate) * BigInt(gasPriceWei);

  if (value === 0n) {
    // 🔴 "NO QUOTE ACCRUED" IS NOT "NOTHING ACCRUED", AND CONFLATING THEM IS THE
    // DEFECT THIS ENGAGEMENT ALREADY WROTE UP ONCE: a field that reports two
    // different facts with the same value. A harvest can return zero on the
    // quote leg and a real amount on the TOKEN leg, which `collect()` burns -
    // value that accrues to every holder rather than to two addresses. The
    // caller passes only the quote leg because this tool HAS NO PRICE for the
    // token, and pretending otherwise would be inventing an oracle. So the
    // refusal names the reason precisely and the token leg is printed beside it.
    return {act: false, reason: "no QUOTE accrued (the trigger is quote-only: this tool has no price for the token leg)", value, cost};
  }
  if (value < cost) {
    return {
      act: false,
      reason: `harvest ${value} wei is below its own gas cost ${cost} wei`,
      value,
      cost,
    };
  }
  if (value >= BigInt(gasBudgetMultiple) * cost) {
    return {
      act: true,
      reason: `harvest is ${value / cost}x its gas cost (threshold ${gasBudgetMultiple}x)`,
      value,
      cost,
    };
  }
  if (
    secondsSinceLastCollect !== null &&
    secondsSinceLastCollect >= maxIdleSeconds &&
    value >= BigInt(staleMultiple) * cost
  ) {
    return {
      act: true,
      reason:
        `idle ${secondsSinceLastCollect}s >= ${maxIdleSeconds}s and the harvest still clears ` +
        `${value / cost}x its cost`,
      value,
      cost,
    };
  }
  return {
    act: false,
    reason:
      `harvest is only ${value / cost}x its gas cost (want ${gasBudgetMultiple}x, or ` +
      `${staleMultiple}x after ${maxIdleSeconds}s idle)`,
    value,
    cost,
  };
}

/**
 * WHERE `maxIdle` ACTUALLY DECIDES ANYTHING - which is the derivation the report
 * said it could not do and then did not attempt.
 *
 * 🔴 THE HONEST FORM OF "THIS IS A PRODUCT DECISION" IS A NUMBER, NOT A SHRUG.
 * `collectDecision`'s own shape bounds where `maxIdleSeconds` can matter at all:
 *
 *     value == 0                      NEVER      (the quote-only refusal)
 *     value <  1 x cost               NEVER      (never crank at a loss)
 *     value >= 100 x cost             CRANK      (the value test fires first)
 *     2 x cost <= value < 100 x cost  maxIdle IS THE ONLY THING THAT DECIDES
 *
 * So `maxIdle` changes an outcome only while the pending harvest sits in
 * `[staleMultiple x C, gasBudgetMultiple x C)`. Divide that band by the idle
 * window and it becomes a statement about the launch's ACCRUAL RATE, which is a
 * thing that can be measured off the chain:
 *
 *     the branch can fire only if   2C/maxIdle  <=  r  <  100C/maxIdle
 *
 * At the measured live v3 collect cost (209,103 gas) and `maxIdle` = 6h:
 *
 *     40 gwei   band $0.016728 - $0.836412   =>  r in $0.002788/h - $0.139402/h
 *     25 gwei   band $0.010455 - $0.522758   =>  r in $0.001743/h - $0.087126/h
 *
 * MEASURED THIS RUN over the full life of both live lockers: ARGUS accrues
 * **8.06 USDC/hour** and ARCASH **26.66 USDC/hour**. Both are 58x and 191x ABOVE
 * the top of the 40-gwei band, so `maxIdle` is INERT on every launch on Arc
 * today and would remain inert if it were set to six minutes or six days.
 *
 * AND THE CHOICE HAS A PRICE CEILING, WHICH IS THE OTHER HALF OF THE DERIVATION.
 * When the branch does fire it fires at >= `staleMultiple` x cost, so a stale
 * crank spends at most `1/staleMultiple` = 50% of what it harvests, and at most
 * `86400/maxIdle` of them happen per locker per day: at 6h and 40 gwei that is 4
 * cranks x $0.008364 = **$0.0335 per locker per day**, absolutely bounded. That
 * is what the product decision costs if it is wrong in the expensive direction.
 *
 * `keeper.mjs` prints this band beside every locker, with the launch's own
 * measured accrual rate and the multiple it sits above the band. The answer to
 * an admitted gap is to close it, not to keep admitting it.
 */
export function maxIdleBand({
  gasEstimate,
  gasPriceWei,
  maxIdleSeconds,
  gasBudgetMultiple = 100n,
  staleMultiple = 2n,
  accrualPerHourNative18 = null,
}) {
  const cost = BigInt(gasEstimate) * BigInt(gasPriceWei);
  const lo = BigInt(staleMultiple) * cost;
  const hi = BigInt(gasBudgetMultiple) * cost;
  const idleHours = Number(maxIdleSeconds) / 3600;
  if (!(idleHours > 0)) throw new Error("maxIdleSeconds must be positive");

  // Rates are held in native 18dp per hour, in bigint, by scaling before the
  // division - a float here would lose the low end of the band entirely.
  const scale = 1_000_000n;
  const perHour = (v) => (v * scale) / BigInt(Math.round(idleHours * Number(scale)));
  const accrualLo = perHour(lo);
  const accrualHi = perHour(hi);

  const cranksPerDay = Math.floor(86_400 / Number(maxIdleSeconds));
  const out = {
    cost,
    lo,
    hi,
    accrualLo,
    accrualHi,
    maxStaleCranksPerDay: cranksPerDay,
    maxStaleCostPerDay: BigInt(cranksPerDay) * cost,
    /** The worst share of a harvest a stale crank can spend, as a percentage. */
    worstGasShareOfHarvestPct: Number(100n / BigInt(staleMultiple)),
  };
  if (accrualPerHourNative18 === null || accrualPerHourNative18 === undefined) {
    out.decides = null;
    out.multipleAboveBand = null;
    return out;
  }
  const r = BigInt(accrualPerHourNative18);
  out.accrualPerHour = r;
  out.decides = r >= accrualLo && r < accrualHi;
  // How far above the top of the band this launch sits. Below the band the
  // answer is not a multiple, so it is reported as null rather than as 0 - the
  // two mean opposite things and this file is the wrong place to conflate them.
  out.multipleAboveBand = accrualHi > 0n && r >= accrualHi ? Number((r * 100n) / accrualHi) / 100 : null;
  return out;
}

/**
 * Which holders are worth paying, and which are being deliberately left.
 *
 * 🔴 IT RETURNS BOTH LISTS AND THE CALLER MUST REPORT BOTH. "Paying this holder
 * costs more than they receive" is a defensible reason to skip them once; it is
 * not a defensible reason to skip them forever without saying so, and a keeper
 * that silently drops the tail is how a holder ends up never paid. Every skipped
 * holder comes back with a reason attached.
 *
 * A holder under the bar is NOT stranded - `withdraw()` and `claim()` are
 * permissionless and they can pay themselves at any time, at their own gas cost,
 * which is the same gas cost. The honest statement is that the keeper will not
 * spend more than a holder receives on their behalf, and that the holder's own
 * escape hatch is unaffected.
 */
export function selectPayable(holders, {perHolderGas, gasPriceWei, minMultiple = 2n}) {
  const cost = BigInt(perHolderGas) * BigInt(gasPriceWei);
  const pay = [];
  const skip = [];
  for (const h of holders) {
    const owed = BigInt(h.owedNative18);
    if (owed === 0n) {
      skip.push({...h, why: "owed nothing"});
    } else if (owed < BigInt(minMultiple) * cost) {
      skip.push({
        ...h,
        why: `owed ${owed} wei, under ${minMultiple}x the ${cost} wei it costs to pay them`,
      });
    } else {
      pay.push(h);
    }
  }
  return {pay, skip, costPerHolder: cost};
}

// ------------------------------------------------------------ formatting --

/** Native 18dp as a USDC string. Arc's gas token IS USDC; this is not a price. */
export function usdc(native18, dp = 6) {
  const n = BigInt(native18);
  const neg = n < 0n;
  const a = neg ? -n : n;
  const whole = a / 10n ** 18n;
  const frac = (a % 10n ** 18n).toString().padStart(18, "0").slice(0, dp);
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

export const gwei = (wei) => (Number(BigInt(wei)) / 1e9).toFixed(2);

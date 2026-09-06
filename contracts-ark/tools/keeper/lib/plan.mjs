/**
 * WHAT TO DO ABOUT WHAT WAS FOUND. One plan per launch, every line simulated.
 *
 * NOTHING HERE IS BLIND-CALLED. Every action is first run as an `eth_call`
 * against live state and then priced with `eth_estimateGas`, and the decision
 * plus its reasoning is recorded whether the answer is yes or no. That is
 * `tools/sweep.mjs`'s rule and it is kept for its reasons: a `collect()` that
 * harvests nothing SUCCEEDS, so a loop that calls everything every tick burns
 * gas achieving nothing and looks healthy doing it.
 *
 * SIMULATION IS ALSO HOW THE VALUE IS MEASURED, not merely how the call is
 * checked. `collect()` RETURNS the two amounts it moved, so an `eth_call` of it
 * gives the exact harvest the transaction would produce - not an estimate, not a
 * balance read. A balance read would be wrong for a specific reason the locker's
 * own natspec gives: the locker's USDC holding also contains every parked
 * `claimableNative18`, so "what it holds" and "what this harvest would yield"
 * are different numbers and only the second may be distributed.
 *
 * IDEMPOTENCE IS A PROPERTY OF THE CONTRACTS, NOT OF THIS FILE, AND THAT IS THE
 * STRONGER PLACE FOR IT. Two keepers racing cannot corrupt anything:
 *   `collect()`   on an already-harvested position succeeds and moves nothing
 *                 (116,399 gas measured on v4, 179,016 on v3's cheapest live
 *                 receipt). The loser of the race wastes gas, not money.
 *   `distribute()` on already-paid holders pays zero and costs 3,375 gas each
 *                 (measured). No double payment is expressible: `_payOrPark`
 *                 zeroes `pending` before it sends.
 *   `syncDeposit()` reverts `NothingDeposited` when there is nothing new.
 * So the race is a gas question, and this file's answer to it is to simulate
 * immediately before broadcasting rather than to hold a lock.
 */

import {SEL, addrWord, encAddrArray, word} from "./abi.mjs";
import {ARC_GAS_PRICE_WEI, GAS, batchPlan, collectDecision, perHolderGasV4, selectPayable, usdc} from "./economics.mjs";
import {toNative18} from "./holders.mjs";

const USDC = "0x3600000000000000000000000000000000000000";
/** A neutral `from` for simulations. Holds nothing, signs nothing, exists nowhere. */
export const SIM_FROM = "0x1111111111111111111111111111111111111111";

/**
 * Which leg of a locker's `(amount0, amount1)` is the quote asset.
 *
 * READ, NEVER ASSUMED. Roughly one launched token in five sorts BELOW `0x3600`
 * and the pair comes out reversed - both live launches on Arc demonstrate it, in
 * opposite directions: `ARGUS` has USDC as `currency0` and `ARCASH` does not. A
 * keeper that picked a side would be off by a factor of 1e12 on half the pad,
 * because the two legs carry different SCALES (6dp quote, 18dp token) and the
 * wrong pick reads a token amount as a quote amount.
 */
export async function quoteSide(rpc, kind, locker) {
  if (kind === "v4") {
    const r = await rpc.call(locker, SEL.quoteIsToken0);
    if (!r.ok || r.ret.length < 66) return {ok: false, why: `quoteIsToken0() unreadable: ${r.err}`};
    return {ok: true, quoteIsToken0: word(r.ret, 0) === 1n, from: "locker.quoteIsToken0()"};
  }
  // v3: the locker names its pool; the pool names its token0.
  const p = await rpc.call(locker, SEL.lockerPool);
  if (!p.ok || p.ret.length < 66) return {ok: false, why: `pool() unreadable: ${p.err}`};
  const pool = addrWord(p.ret, 0);
  const t0 = await rpc.call(pool, "0x0dfe1681"); // token0()
  if (!t0.ok || t0.ret.length < 66) return {ok: false, why: `pool.token0() unreadable: ${t0.err}`};
  return {
    ok: true,
    quoteIsToken0: addrWord(t0.ret, 0) === USDC,
    from: `pool ${pool} token0()`,
  };
}

/**
 * The `collect()` plan for one locker.
 *
 * Returns a row in EVERY case, including the cases where nothing can be read.
 * "This locker cannot be simulated" and "this locker has nothing to harvest" are
 * different facts and printing them the same way is how a keeper goes green over
 * a broken endpoint.
 */
export async function planCollect(rpc, launch, ctx) {
  const {locker, kind, symbol} = launch;
  const row = {kind, symbol, token: launch.token, locker, action: "collect"};
  if (!locker) return {...row, ok: false, why: "this launch has no fee locker"};

  const side = await quoteSide(rpc, kind, locker);
  if (!side.ok) return {...row, ok: false, why: side.why};
  row.quoteIsToken0 = side.quoteIsToken0;
  row.orderingFrom = side.from;

  const sim = await rpc.call(locker, SEL.collect, SIM_FROM);
  if (!sim.ok) return {...row, ok: false, why: `collect() simulation reverted: ${sim.err}`, revert: sim.data};
  if (sim.ret.length < 2 + 64 * 2) {
    return {...row, ok: false, why: `collect() returned ${(sim.ret.length - 2) / 64} words, expected 2`};
  }
  const a0 = word(sim.ret, 0);
  const a1 = word(sim.ret, 1);
  const quoteRaw6 = side.quoteIsToken0 ? a0 : a1;
  const tokenRaw18 = side.quoteIsToken0 ? a1 : a0;
  row.quoteNative18 = toNative18(quoteRaw6, 6);
  row.tokenRaw18 = tokenRaw18;

  const est = await rpc.estimateGas(locker, SEL.collect, SIM_FROM);
  if (!est.ok) return {...row, ok: false, why: `collect() estimateGas failed: ${est.err}`};
  row.gas = est.gas;

  const d = collectDecision({
    quoteValueNative18: row.quoteNative18,
    gasEstimate: est.gas,
    gasPriceWei: ctx.gasPriceWei,
    secondsSinceLastCollect: launch.secondsSinceLastCollect ?? null,
    maxIdleSeconds: ctx.maxIdleSeconds,
    gasBudgetMultiple: ctx.gasBudgetMultiple,
  });
  return {...row, ok: true, act: d.act, why: d.reason, cost: d.cost, calldata: SEL.collect};
}

/**
 * The reward-distribution plan for one launch.
 *
 * 🔴 THE FIRST THING IT DOES IS SAY WHETHER THERE IS A TRACKER AT ALL, AND ON
 * ARC TODAY THERE IS NOT. Both live launches report `tracker == address(0)`, so
 * this returns `ok: true, act: false, why: "this launch has no reward tracker"`
 * and the report prints that as a distinct state rather than folding it into
 * "nothing to do".
 *
 * 🔴 AND ON THE v4 LINE THERE IS NOTHING THAT FUNDS ONE. Measured by reading
 * every contract under `src/`: `ArgusV4FeeLocker.collect()` splits the quote side
 * between treasury and creator and BURNS the token side; `ArgusV4LaunchToken` has
 * no transfer tax by design; and no contract in the repository calls
 * `ArgusV4RewardTracker.deposit`. So a v4 tracker accrues only what somebody
 * sends it deliberately. A keeper finding zero owed on a v4 tracker forever is
 * the system working as built, and this tool says so instead of implying a fault.
 */
export async function planDistribute(rpc, launch, ctx, holderReader) {
  const row = {
    kind: launch.kind,
    symbol: launch.symbol,
    token: launch.token,
    tracker: launch.tracker ?? launch.tokenTracker ?? null,
    action: "distribute",
  };
  if (!row.tracker) {
    return {...row, ok: true, act: false, why: "this launch has no reward tracker (tracker == address(0))"};
  }

  const [ts, hp] = await Promise.all([
    rpc.call(row.tracker, SEL.totalShares),
    rpc.call(row.tracker, SEL.heldPayout),
  ]);
  row.totalShares = ts.ok && ts.ret.length >= 66 ? word(ts.ret, 0) : null;
  row.heldPayout = hp.ok && hp.ret.length >= 66 ? word(hp.ret, 0) : null;

  const holders = await holderReader(row.tracker, launch);
  if (!holders.ok) return {...row, ok: false, why: holders.why};
  row.holderCount = holders.holders.length;

  if (!holders.comparableToGas) {
    return {
      ...row,
      ok: true,
      act: false,
      why:
        "RewardMode.IN_KIND: what holders are owed is denominated in the launched token, " +
        "and this tool has no price for it, so it will not decide a payout is worth its gas. " +
        "Pay in-kind batches on a schedule you choose, or fund the tracker in QUOTE mode.",
      holders: holders.holders,
    };
  }

  const withNative = holders.holders
    .filter((h) => h.owedRaw !== null && h.owedRaw > 0n)
    .map((h) => ({...h, owedNative18: toNative18(h.owedRaw, holders.scale)}));

  const perHolder =
    launch.kind === "v4"
      ? perHolderGasV4("QUOTE", true)
      : GAS.v3.distributePerHolder;

  const {pay, skip, costPerHolder} = selectPayable(withNative, {
    perHolderGas: perHolder,
    gasPriceWei: ctx.gasPriceWei,
    minMultiple: ctx.minPayoutMultiple,
  });

  const plan = batchPlan({
    holderCount: pay.length,
    perHolderGas: perHolder,
    fixedGas: launch.kind === "v4" ? GAS.v4.distributeFixedFork : 21_000n,
    maxBatch: 200,
  });

  row.pay = pay;
  row.skip = skip;
  row.costPerHolder = costPerHolder;
  row.batch = plan;
  row.perHolderGas = perHolder;

  if (pay.length === 0) {
    return {
      ...row,
      ok: true,
      act: false,
      why:
        withNative.length === 0
          ? "no holder is owed anything"
          : `${withNative.length} holders are owed something, none above ${ctx.minPayoutMultiple}x the ${usdc(costPerHolder)} USDC it costs to pay one`,
    };
  }

  // The batches, and a simulation of the first one so a plan that would revert
  // is a plan that says so.
  const batches = [];
  for (let i = 0; i < pay.length; i += plan.size) {
    batches.push(pay.slice(i, i + plan.size).map((h) => h.address));
  }
  const sel = launch.kind === "v4" ? SEL.distribute : SEL.distributeDividend;
  const first = sel + encAddrArray(batches[0]);
  const sim = await rpc.call(row.tracker, first, SIM_FROM);
  if (!sim.ok) return {...row, ok: false, why: `the first batch reverts in simulation: ${sim.err}`};
  const est = await rpc.estimateGas(row.tracker, first, SIM_FROM);
  row.firstBatchGas = est.ok ? est.gas : null;
  row.firstBatchEstimateError = est.ok ? null : est.err;

  return {
    ...row,
    ok: true,
    act: true,
    why: `${pay.length} holders clear the bar, in ${batches.length} batch(es) of at most ${plan.size} (${plan.binding} binds)`,
    batches,
    calldata: batches.map((b) => sel + encAddrArray(b)),
  };
}

/**
 * The accounting crank: has quote arrived at a v4 tracker that it has not
 * accounted for?
 *
 * MANDATORY ON ARC RATHER THAN OPTIONAL, and the tracker's own natspec says why:
 * the quote asset is an ERC-20 VIEW onto the native balance, so a plain native
 * send raises `payoutAsset.balanceOf(tracker)` with NO ERC-20 call to observe.
 * Value that arrived that way is invisible until `syncDeposit()` accounts it, and
 * value nobody can see is value nobody can be paid.
 */
export async function planSync(rpc, launch, ctx) {
  const tracker = launch.tracker ?? launch.tokenTracker ?? null;
  const row = {kind: launch.kind, symbol: launch.symbol, tracker, action: "syncDeposit"};
  if (launch.kind !== "v4") return {...row, ok: true, act: false, why: "v3 trackers have no syncDeposit()"};
  if (!tracker) return {...row, ok: true, act: false, why: "this launch has no reward tracker"};

  const sim = await rpc.call(tracker, SEL.syncDeposit, SIM_FROM);
  if (!sim.ok) {
    // `NothingDeposited` is the ordinary answer, not a fault.
    return {...row, ok: true, act: false, why: `nothing unaccounted (${sim.err})`, revert: sim.data};
  }
  const amount = word(sim.ret, 0);
  const est = await rpc.estimateGas(tracker, SEL.syncDeposit, SIM_FROM);
  const cost = est.ok ? est.gas * BigInt(ctx.gasPriceWei) : null;
  return {
    ...row,
    ok: true,
    act: true,
    amount,
    gas: est.ok ? est.gas : null,
    cost,
    why: `${amount} unaccounted payout units are sitting in the tracker and no holder can be paid them until this runs`,
    calldata: SEL.syncDeposit,
  };
}

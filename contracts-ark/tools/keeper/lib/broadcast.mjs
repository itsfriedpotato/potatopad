/**
 * THE ONLY LOOP THAT SENDS ANYTHING, AND THE RACE HANDLING THAT WAS INERT.
 *
 * Split out of `keeper.mjs` so the pre-send recheck can be reasoned about and
 * TESTED. It could not be before: the loop was inline in `main()`, so exercising
 * it meant standing up a whole keeper run, and the audit's finding was that the
 * one action that actually races could not be caught by the check written to
 * catch it.
 *
 * ------------------------------------------------------------------------
 * F-7 - WHAT WAS WRONG
 * ------------------------------------------------------------------------
 * 🔴 `keeper.mjs` re-simulated immediately before broadcasting and called that
 * "the whole of the race handling, and it is enough". It checked `recheck.ok`
 * AND NOTHING ELSE. But `collect()` on an already-harvested position SUCCEEDS
 * and returns `(0, 0)` - that is the idempotence property the design leans on -
 * so for the one crank that genuinely races, and which two other keepers are
 * racing on this pad today, `recheck.ok` is ALWAYS true and the guard could
 * never fire. The keeper broadcast a crank it had just been told, in the value
 * it discarded, would harvest nothing.
 *
 * The information was in hand and unread: `planCollect` already knows how to
 * decode that return. So the recheck now compares the RETURN VALUE, and the
 * three cranks are treated as the three different things they are:
 *
 *   collect()      succeeds and returns (0,0) when it lost the race
 *   syncDeposit()  REVERTS `NothingDeposited()` when it lost the race
 *   distribute()   succeeds and returns a paid count of 0 when it lost the race
 *
 * ------------------------------------------------------------------------
 * F-14 - A BATCH THAT PAYS NOBODY LOOKED LIKE ONE THAT PAID EVERYBODY
 * ------------------------------------------------------------------------
 * `castSend` accepts any status-1 receipt as done, `paidCount` is a return value
 * and a receipt does not carry one, and the tool read no logs from its receipts.
 * `TOPIC.paid` and `TOPIC.payFailed` were declared in `lib/abi.mjs` and
 * referenced NOWHERE - the discriminator existed and was unused. A run in which
 * every holder parked exited 0 reporting N actions sent. The receipt's logs are
 * now counted, and a `distribute` whose receipt carries no `Paid` is a PROBLEM.
 *
 * ------------------------------------------------------------------------
 * F-15 - AN RPC DEATH IN HERE LOST THE RECORD OF WHAT HAD ALREADY BEEN SENT
 * ------------------------------------------------------------------------
 * The recheck sat outside any try/catch, and `saveJson`/`printReport` are
 * downstream of the loop, so a transport death on the recheck unwound `main()`
 * before either - and transactions already broadcast in that run lost their
 * receipts from the report entirely. Exit 1 was honest that it had failed and
 * silent about what it had done. Every recheck is now wrapped, and `keeper.mjs`
 * writes state BEFORE this loop as well as after it.
 */

import {SEL, TOPIC, describeRevert, word} from "./abi.mjs";
// `NOTHING_TO_CLAIM` is deliberately not imported any more: the sender used it
// to tell a lost claim race from a broken one, and it sends no claims at all.
import {CONVERT_CAP_EXHAUSTED, NOTHING_DEPOSITED, NOTHING_TO_CONVERT, SIM_FROM} from "./plan.mjs";
import {castSend} from "./send.mjs";
import {toNative18} from "./holders.mjs";
import {quoteOf} from "./lines.mjs";

/**
 * EVERY ACTION THIS KEEPER MAY BROADCAST. THE LIST IS THE WHOLE PERMISSION.
 *
 * A row is sent because its action is IN HERE, never because it carried
 * `act: true`, so an action is armed by being added to this set and by nothing
 * else - no flag, no scope, no environment variable. The keeper has no `--only`
 * and needs none (`FEE_KEEPER_HOSTING.md` §3 says why): this set is the scope.
 *
 * 🔴 `creator-claim` IS DELIBERATELY ABSENT, AND IT IS NOT AN OVERSIGHT.
 * The keeper does not claim CREATOR shares; creators claim their own, from the
 * site. The planner still REPORTS what is parked for a creator so an operator
 * can see money waiting ({planCreatorClaim}), and that row dies here. Adding
 * `"creator-claim"` to this set is the mutation `prove-guards.mjs` runs to show
 * the guard is load-bearing; it is not a configuration option.
 */
export const SENDABLE = new Set(["collect", "syncDeposit", "splitter-distribute", "distribute", "convert"]);

/**
 * ONE CRANK IS NOT A DRAIN, AND UNTIL NOW THIS KEEPER SENT EXACTLY ONE.
 *
 * `ArgusV4HookedSplitter.distribute()` may swap at most {SWAP_CAP_PPM} = 5,000
 * ppm - 0.5% - of the pool's CURRENT in-range depth, and that budget is shared
 * across {SWAP_WINDOW_BLOCKS} = 8 blocks rather than reset per call. The cap is
 * deliberate and is NOT the bug: it is the F-2 anti-sandwich bound, and the
 * contract says in as many words that draining it takes repeated calls.
 *
 * The bug is that nothing made them. The keeper cranked each splitter once per
 * hourly pass, so a splitter earning fees faster than 0.5% of depth per hour
 * has a carry that grows without bound and never clears. Measured on POTATO
 * (0x62265dBF...) on 2026-09-12: accrual ~$17/h against a drain of ~$9.8/h, a
 * carry that went from $542 to $602 over eight hours while the burn itself ran
 * perfectly every ~1.4h, and 53,000,000 POTATO - about 5% of supply - waiting
 * behind it. The creator reported it as "I cannot claim the tokens for the
 * burn", which is what an unbounded carry looks like from outside.
 *
 * WHY NOT SIMPLY CRANK AS FAST AS THE WINDOW ALLOWS. Eight blocks is ~4s on
 * Arc, so the floor permits ~900 cranks an hour and the backlog would clear in
 * about three minutes. That is the exact shape F-2 was added to bound: an
 * attacker who HOLDS one price displacement pays for it once and collects the
 * adverse fill on every crank ridden against it, and the contract's own
 * `test_M3` measures k=12 cranks turning a 198 ppm loss into a 1,028 ppm win.
 * What defends against that is arbitrage time BETWEEN cranks, which the
 * contract can enforce a floor on but cannot choose.
 *
 * So the keeper chooses it, far above the floor: {DRAIN_SPACING_MS} is 60s,
 * ~120 Arc blocks, 15x the 8-block minimum, and {DRAIN_MAX_CRANKS} bounds one
 * pass to 10 so a single run cannot become a campaign whatever the state. A
 * pass drains up to ~10x the cap and the remainder carries to the next hour,
 * which is a drain rate roughly 10x accrual rather than 0.6x.
 */
export const DRAIN_MAX_CRANKS = 10;
export const DRAIN_SPACING_MS = 60_000;

/**
 * `carriedQuote6` and `carriedToken18` off a `splitter-distribute` receipt, or
 * null when the receipt carries no `Distributed`.
 *
 * THE EXIT CONDITION IS THE EVENT, NOT `balanceOf`. The splitter's balance is
 * not the carry: parked principal, an unswept token leg and freshly forwarded
 * fees all sit in the same balance, so a drain watching `balanceOf` would stop
 * early on a splitter that still had work, or spin on one that had none.
 * `Distributed(quoteUsdc6, tokenAmount18, carriedQuote6, carriedToken18)` says
 * exactly what the crank could not take, in the contract's own word for it.
 */
export function carriedFromReceipt(receipt) {
  const logs = receipt && receipt.logs;
  if (!Array.isArray(logs)) return null;
  const t = TOPIC.distributed.toLowerCase();
  const hit = logs.find((l) => ((l.topics && l.topics[0]) || "").toLowerCase() === t);
  if (!hit || typeof hit.data !== "string" || hit.data.length < 2 + 64 * 4) return null;
  return {quote6: word(hit.data, 2), token18: word(hit.data, 3)};
}

/** Real time, replaced in tests so the suite does not sleep for ten minutes. */
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Crank one splitter until its carry is gone, this pass's budget is spent, or a
 * crank stops making progress. Returns nothing; every effect lands on the
 * arrays handed in, exactly as the main loop's own sends do.
 *
 * THE NO-PROGRESS GUARD IS NOT BELT AND BRACES. A carry that fails to fall is
 * how every failure mode here presents: depth collapsed so the cap rounds to
 * zero, the swap reverted inside a try the splitter swallows, or fees arrived
 * faster than the crank took them. None of those are fixed by sending again,
 * and all of them would otherwise spend DRAIN_MAX_CRANKS lots of gas proving it.
 */
async function drainCarry(ctx) {
  const {a, target, data, rpc, url, rpcEnvName, rpcUrlShown, flags, quiet, send, problems, sent, sleep, first} = ctx;
  let carried = carriedFromReceipt(first);
  if (carried === null) return;
  let cranks = 0;
  const note = (stopped) => {
    a.drain = Object.assign({}, a.drain, {stopped});
  };
  while (carried.quote6 > 0n || carried.token18 > 0n) {
    if (cranks >= DRAIN_MAX_CRANKS) {
      note(`the per-pass cap of ${DRAIN_MAX_CRANKS} cranks was reached`);
      break;
    }
    await sleep(DRAIN_SPACING_MS);
    // The purpose-built accessor: "A keeper reads it to know whether a crank
    // will be capped." Zero means the window has not rolled and the next crank
    // would swap nothing, so wait one more spacing rather than pay to find out.
    let budget = null;
    try {
      budget = await rpc.call(target, SEL.swapBudgetRemainingPpm, SIM_FROM);
    } catch {
      budget = null;
    }
    if (budget && budget.ok && word(budget.ret, 0) === 0n) await sleep(DRAIN_SPACING_MS);

    let recheck;
    try {
      recheck = await rpc.call(target, data, SIM_FROM);
    } catch (e) {
      note(`the pre-send re-simulation could not be made (${e.message})`);
      break;
    }
    const v = recheckVerdict(a, recheck);
    if (!v.send) {
      note(v.why);
      break;
    }
    let r;
    try {
      r = send({
        to: target,
        calldata: data,
        rpcUrl: url,
        rpcUrlEnvName: rpcEnvName,
        rpcUrlShown,
        flags,
        label: `${a.action} ${target} (drain ${cranks + 1}/${DRAIN_MAX_CRANKS})`,
        quiet,
      });
    } catch (e) {
      problems.push(`${a.action} on ${target}: a drain crank failed to send (${e.message})`);
      break;
    }
    const outcome = receiptOutcome(a, r);
    a.receipts.push(Object.assign({hash: r.transactionHash, gasUsed: r.gasUsed}, outcome));
    sent.push(r.transactionHash);
    cranks += 1;
    if (outcome.problem) {
      problems.push(`${a.action} on ${target} (${r.transactionHash}): ${outcome.why}`);
      break;
    }
    const next = carriedFromReceipt(r);
    if (next === null) break;
    if (next.quote6 >= carried.quote6 && next.token18 >= carried.token18) {
      note("a crank did not reduce the carry, so sending more would not either");
      carried = next;
      break;
    }
    carried = next;
  }
  a.drain = Object.assign({}, a.drain, {
    cranks,
    carriedQuote6: carried.quote6,
    carriedToken18: carried.token18,
  });
}

/**
 * The USDC price a non-gas-quote row was PLANNED at, or null.
 *
 * Null for the gas token, whose amounts are USDC already, and for any row whose
 * price did not pass every test in `lib/price.mjs` - which the sender treats
 * exactly as it treated every non-gas row before there was a price: refused.
 * The recheck is pure and cannot re-read a pool, so it re-values the freshly
 * simulated amount at the price the plan was made on, seconds earlier.
 */
function pricedAt(action, q) {
  if (q.isGasToken) return null;
  const p = action.quotePrice;
  if (!p || p.ok !== true) return null;
  let px;
  try {
    px = BigInt(p.usdcPerQuoteX18);
  } catch {
    return null;
  }
  return px > 0n ? px : null;
}

/**
 * Does the state still support the plan?
 *
 * PURE, and separated from the loop for exactly that reason - a race is hard to
 * arrange against a live chain and trivial to arrange against this function.
 * `keeper.test.mjs` drives two instances through it against one shared fixture.
 *
 * @param {object} action the planned action row
 * @param {{ok: boolean, ret?: string, err?: string, data?: string}} recheck
 * @returns {{send: boolean, why: string, problem?: string}}
 */
export function recheckVerdict(action, recheck) {
  // ONE HARVEST, ONE PRICE, AT THE SENDER TOO. On a non-gas launch the planner
  // plans a downstream crank only with an accepted price on its row, as it does
  // a collect or a claim (their own branches below say the same). A row that
  // arrives here without one is refused, whatever its re-simulation says.
  if (
    action.action === "syncDeposit" ||
    action.action === "splitter-distribute" ||
    action.action === "distribute" ||
    // A CONVERSION WITHOUT A PRICE HAS NO minOut, and a conversion without a
    // minOut is the stolen-key case with the protection removed. `planConvert`
    // never plans one; the sender refuses to be the place it becomes possible.
    action.action === "convert"
  ) {
    const dq = quoteOf(action);
    if (dq.ok && !dq.isGasToken && pricedAt(action, dq) === null) {
      return {
        send: false,
        why: `this ${action.action} is on a launch quoted in ${dq.symbol}, not the gas token, and carries no accepted price`,
        problem: `a ${action.action} in ${dq.symbol} reached the sender without a price, which the planner never plans; not sent`,
      };
    }
  }
  if (action.action === "syncDeposit") {
    if (!recheck.ok) {
      if (recheck.data && recheck.data.startsWith(NOTHING_DEPOSITED)) {
        // The ordinary way to lose this race, and not a fault.
        return {send: false, why: "another caller accounted this deposit first (NothingDeposited)"};
      }
      const d = describeRevert(recheck.data);
      return {
        send: false,
        why: `state moved under the plan: syncDeposit() now reverts ${d.text}`,
        problem: `syncDeposit re-simulation reverted with ${d.text}, which is not NothingDeposited(); not sent`,
      };
    }
    if (recheck.ret.length < 66) {
      return {send: false, why: "syncDeposit() re-simulation returned a short answer", problem: "syncDeposit re-simulation returned a short answer; not sent"};
    }
    const amount = word(recheck.ret, 0);
    if (amount === 0n) return {send: false, why: "nothing left unaccounted at the tracker; not sent"};
    return {send: true, why: `${amount} payout units still unaccounted`};
  }

  if (action.action === "convert") {
    // 🔴 THE THIRD CRANK THAT RACES, AND THE ONLY ONE THAT SPENDS A BUDGET WHEN
    // IT LOSES. `ArgusV4HookedSplitter7.convert` catches every converter failure
    // and RETURNS (0,0) at status 1, so `ok` alone says nothing here either -
    // and unlike a lost `collect()`, a conversion that fails still burns its gas
    // and still leaves the queue where it was.
    if (!recheck.ok) {
      if (recheck.data && recheck.data.startsWith(NOTHING_TO_CONVERT)) {
        return {send: false, why: "the queue emptied between the plan and the send (NothingToConvert)"};
      }
      if (recheck.data && recheck.data.startsWith(CONVERT_CAP_EXHAUSTED)) {
        return {send: false, why: "this window's conversion budget was spent between the plan and the send (ConvertCapExhausted)"};
      }
      const d = describeRevert(recheck.data);
      return {
        send: false,
        why: `state moved under the plan: convert() now reverts ${d.text}`,
        problem: `convert re-simulation reverted with ${d.text}, which is neither NothingToConvert() nor ConvertCapExhausted(); not sent`,
      };
    }
    if (recheck.ret.length < 2 + 64 * 2) {
      return {
        send: false,
        why: "convert() re-simulation returned fewer than two words",
        problem: "convert re-simulation returned a short answer; not sent",
      };
    }
    const spent = word(recheck.ret, 0);
    const got = word(recheck.ret, 1);
    if (spent === 0n && got === 0n) {
      return {
        send: false,
        why: "convert() would now return (0,0): the converter would refuse and the splitter would emit ConversionFailed",
        problem:
          "convert re-simulation returned (0,0) - a conversion that FAILS at status 1, spending gas and this " +
          "window's budget to move nothing; not sent",
      };
    }
    const minOut = BigInt(action.minOut ?? 0n);
    if (minOut === 0n) {
      return {
        send: false,
        why: "this convert row carries no minOut, and a conversion with minOut 0 is the one this keeper never sends",
        problem: "a convert row reached the sender with minOut 0, which planConvert never plans; not sent",
      };
    }
    if (got < minOut) {
      return {
        send: false,
        why: `the re-simulation realises ${got} USDC units, under this plan's minOut ${minOut}`,
        problem: "convert re-simulation realised less than its own minOut, which the converter should have refused; not sent",
      };
    }
    return {send: true, why: `${spent} quote units would realise ${got} USDC units, at or above minOut ${minOut}`};
  }

  if (action.action === "creator-claim") {
    // 🔴 THE KEEPER DOES NOT CLAIM CREATOR SHARES, AND THIS REFUSAL IS
    // UNCONDITIONAL. No re-simulation is read, no value is weighed and no
    // amount changes the answer: creators claim their own, from the site.
    // `planCreatorClaim` plans no such call and `creator-claim` is not in
    // {SENDABLE}, so a row reaching here at all is a defect upstream rather
    // than a state the chain produced - which is why it is a `problem` and not
    // a quiet skip. This branch is the layer that would still hold if somebody
    // hand-built the row.
    return {
      send: false,
      why: "the keeper never claims a creator share; the creator claims it themselves from the site",
      problem:
        `a creator claim for ${action.symbol ?? action.splitter ?? "an unnamed launch"} reached the sender. ` +
        `This keeper does not claim creator shares under any flag, so the row was built by something that ` +
        `should not have built it; not sent.`,
    };
  }

  if (!recheck.ok) {
    const d = describeRevert(recheck.data);
    return {
      send: false,
      why: `state moved under the plan (${recheck.err ?? d.text}); not sent`,
      problem: `${action.action} re-simulation reverted (${recheck.err ?? d.text}); not sent`,
    };
  }

  if (action.action === "collect") {
    // 🔴 THE ONE THAT RACES. A collect on a harvested position succeeds and
    // returns (0,0), so `ok` alone can never see a lost race. The plan already
    // recorded which leg is the quote leg; the recheck reads the same leg.
    if (recheck.ret.length < 2 + 64 * 2) {
      return {send: false, why: "collect() re-simulation returned fewer than two words", problem: "collect re-simulation returned a short answer; not sent"};
    }
    const a0 = word(recheck.ret, 0);
    const a1 = word(recheck.ret, 1);
    const quoteRaw = action.quoteIsToken0 ? a0 : a1;
    const token18 = action.quoteIsToken0 ? a1 : a0;
    if (quoteRaw === 0n && token18 === 0n) {
      return {send: false, why: "another keeper harvested this position between the plan and the send; it would now move nothing"};
    }
    // The quote leg in the LAUNCH's own decimals, carried on the plan row
    // because this function is pure and cannot see the launch.
    const q = quoteOf(action);
    if (!q.ok) return {send: false, why: q.why, problem: `collect re-simulation could not be scaled: ${q.why}; not sent`};
    // `planCollect` never plans one of these WITHOUT a price. This is the sender
    // refusing to be the place where "worth its gas" gets decided across two
    // assets: a row that carries no price that passed is refused here too.
    const px = pricedAt(action, q);
    if (!q.isGasToken && px === null) {
      return {
        send: false,
        why: `this collect is denominated in ${q.symbol}, not the gas token, and there is no price to weigh it against gas`,
        problem: `a collect in ${q.symbol} reached the sender without a price, which planCollect never plans; not sent`,
      };
    }
    const quoteNative18 = toNative18(quoteRaw, q.decimals);
    const value = px === null ? quoteNative18 : (quoteNative18 * px) / 10n ** 18n;
    const unit = px === null ? "wei of quote" : `wei of USDC (${quoteNative18} wei of ${q.symbol} at the plan's price)`;
    const cost = action.cost ?? 0n;
    if (cost > 0n && value < BigInt(cost)) {
      return {
        send: false,
        why:
          `another keeper harvested most of this position between the plan and the send: ` +
          `${value} ${unit} left against a ${cost} wei gas cost`,
      };
    }
    return {send: true, why: `${value} ${unit} still there`};
  }

  if (action.action === "splitter-distribute") {
    // 🔴 THE SECOND ONE THAT RACES, AND IT RACES THE SAME WAY `collect()` DOES.
    // `ArgusV4HookedSplitter.distribute()` SUCCEEDS ON NOTHING by design - its
    // own natspec says so, and gives `collect()` as the precedent - so `ok`
    // alone can never see a lost race here either. Without this branch the
    // fall-through below returned "re-simulation succeeded" and sent, which is
    // the pre-`collect()` defect restored on a new action.
    if (recheck.ret.length < 2 + 64 * 2) {
      return {
        send: false,
        why: "distribute() re-simulation returned fewer than two words",
        problem: "splitter distribute re-simulation returned a short answer; not sent",
      };
    }
    const quoteRaw = word(recheck.ret, 0);
    const token18 = word(recheck.ret, 1);
    if (quoteRaw !== 0n || token18 !== 0n) {
      const q = quoteOf(action);
      if (!q.ok) return {send: false, why: q.why, problem: `splitter distribute re-simulation could not be scaled: ${q.why}; not sent`};
      return {send: true, why: `${toNative18(quoteRaw, q.decimals)} wei of quote and ${token18} token units still unaccounted`};
    }
    // (0,0). WHICH OF THE TWO IS IT? A plan made on REVENUE that now shows none
    // lost the race, plainly. A plan made on PARKED PRINCIPAL is genuinely
    // ambiguous: the principal is spent by the call and does not appear in the
    // return, so an unchanged parked principal and one another keeper already
    // delivered produce the identical (0,0), and this function is pure - it
    // cannot re-read `pendingPrincipal`.
    //
    // IT SENDS, AND IT SAYS WHY RATHER THAN CLAIMING THE RECHECK CONFIRMED
    // ANYTHING. Losing that race costs gas and nothing else, which is the trade
    // this file's header already makes for every crank here; declining instead
    // would leave a failed liquidity add parked forever whenever the recheck
    // happened to be ambiguous, and that is the direction that loses money.
    if (!action.principalOnly) {
      return {send: false, why: "another keeper distributed this splitter between the plan and the send; it would now move nothing"};
    }
    return {
      send: true,
      why:
        "no new revenue, and this crank exists to retry a parked principal - which distribute() spends " +
        "without reporting, so the re-simulation CANNOT tell an unchanged parked principal from one " +
        "another keeper has already delivered. Sending: losing that race costs gas, not money.",
    };
  }

  if (action.action === "distribute") {
    if (recheck.ret.length < 66) {
      return {send: false, why: "distribute() re-simulation returned a short answer", problem: "distribute re-simulation returned a short answer; not sent"};
    }
    const paid = word(recheck.ret, 0);
    if (paid === 0n) {
      return {send: false, why: "this batch would now pay nobody: another caller paid these holders first"};
    }
    return {send: true, why: `${paid} holders would still be paid`};
  }

  return {send: true, why: "re-simulation succeeded"};
}

/**
 * What a receipt actually did, read from its logs rather than from its status.
 *
 * A status-1 receipt for `distribute` means the transaction ran. It does NOT
 * mean anybody was paid: `_payOrPark` swallows a failed payout into `pending`
 * and emits `PayFailed` rather than reverting. So the two topics are counted and
 * a batch that paid nobody says so.
 */
export function receiptOutcome(action, receipt) {
  const logs = receipt?.logs;
  if (!Array.isArray(logs)) {
    return {paid: null, payFailed: null, why: "the receipt carried no logs array; what this transaction paid is UNKNOWN"};
  }
  const count = (t) => logs.filter((l) => (l.topics?.[0] ?? "").toLowerCase() === t.toLowerCase()).length;
  const paid = count(TOPIC.paid);
  // The splitter's `PayFailed` carries the currency and is therefore a different
  // event with a different topic; see `TOPIC.splitterPayFailed`. Counted here as
  // well as the tracker's, because a receipt whose parked payouts are invisible
  // reads as a receipt with none.
  const payFailed = count(TOPIC.payFailed) + count(TOPIC.splitterPayFailed);
  if (action.action === "convert") {
    // `Converted` is the only proof a conversion happened: the failure path is
    // `ConversionFailed` at status 1, which moves nothing and still looks like a
    // successful transaction from the receipt's status byte alone.
    const converted = count(TOPIC.converted);
    const failed = count(TOPIC.conversionFailed);
    if (converted === 0) {
      return {
        paid,
        payFailed,
        why:
          failed > 0
            ? "this conversion emitted ConversionFailed: the converter refused, the queue is untouched and the gas is spent"
            : "this conversion emitted no Converted event: nothing was converted",
        problem: true,
      };
    }
    return {
      paid,
      payFailed,
      why: payFailed > 0 ? `converted, with ${paid} paid and ${payFailed} PARKED` : `converted, ${paid} paid`,
    };
  }
  if (action.action === "splitter-distribute") {
    // A splitter crank that emitted no `Distributed` did nothing at all, whatever
    // its status byte says: `distribute()` returns early on an unbound range and
    // on an empty splitter, and both of those are status 1.
    const distributed = count(TOPIC.distributed);
    if (distributed === 0) {
      return {
        paid,
        payFailed,
        why: "this crank emitted no Distributed event: distribute() returned early and split NOTHING",
        problem: true,
      };
    }
    return {
      paid,
      payFailed,
      why: payFailed > 0 ? `split, with ${paid} paid and ${payFailed} PARKED` : `split, ${paid} paid`,
    };
  }
  if (action.action === "creator-claim") {
    // 🔴 THIS KEEPER NEVER SENDS A CLAIM, so any receipt reaching here came
    // from somewhere else - a creator's own claim, handed to this function to
    // be read. The branch stays because interpreting a receipt is not sending
    // a transaction, and reading one wrongly is its own kind of lie.
    // A claim emits `Claimed(account, asset, amount)` for each leg it pays -
    // not `Paid` - and reverts rather than parking (`NothingToClaim`,
    // `TransferFailed`). So a status-1 claim with no `Claimed` moved nothing,
    // which its own code says cannot happen: reported, not assumed.
    const claimed = count(TOPIC.claimed);
    if (claimed === 0) {
      return {paid: 0, payFailed, why: "this claim emitted no Claimed event: nothing reached the creator", problem: true};
    }
    return {paid: claimed, payFailed, why: `claimed: ${claimed} leg(s) paid to the creator`};
  }
  if (action.action !== "distribute") return {paid, payFailed, why: null};
  if (paid === 0 && payFailed === 0) {
    return {paid, payFailed, why: "this batch emitted neither Paid nor PayFailed: it paid NOBODY", problem: true};
  }
  if (paid === 0) {
    return {paid, payFailed, why: `every one of ${payFailed} payouts PARKED (PayFailed); nobody was paid`, problem: true};
  }
  return {paid, payFailed, why: payFailed > 0 ? `${paid} paid, ${payFailed} PARKED` : `${paid} paid`};
}

/**
 * Send everything that is still worth sending.
 *
 * `send` is injectable so the loop can be driven without a chain, a key or a
 * `cast` binary. It defaults to the real one; nothing about the default changes.
 */
export async function broadcast({
  actions, rpc, url, rpcEnvName, rpcUrlShown, flags, quiet, problems,
  send = castSend, rehearse = false, sleep = realSleep,
}) {
  const sent = [];
  for (const a of actions) {
    // 🔴 NOTHING OUTSIDE {SENDABLE} IS BROADCAST, AND THE CHECK LIVES HERE AS
    // WELL AS AT THE CALLER. `keeper.mjs` filters on the same set before it
    // calls this, so an action arriving here that is not in it was assembled by
    // something else - a test, a later caller, a hand-built row. The permission
    // belongs with the loop that spends the gas, not only with its callers.
    if (!SENDABLE.has(a.action)) {
      problems.push(
        `${a.action} for ${a.symbol ?? a.token ?? "an unnamed launch"} is NOT an action this keeper sends ` +
          `(${[...SENDABLE].join(", ")}), so nothing was broadcast for it. A creator share is claimed by the ` +
          `creator, from the site; the keeper only reports what is parked.`
      );
      a.receipts = [];
      a.skipped = [`${a.action} is not in the keeper's sendable set`];
      continue;
    }
    // 🔴 A THIRD ACTION MEANS A THIRD ADDRESS, AND A MISSING ONE IS A REFUSAL.
    // `splitter-distribute` is sent to the SPLITTER; under the two-way
    // conditional this was, it fell to `a.tracker`, which that row does not
    // carry - so an armed keeper would have built a transaction with
    // `to: undefined`. The guard below is general rather than specific to this
    // action: a send whose target could not be resolved is reported and skipped,
    // because a malformed transaction is not a thing to find out about from
    // whatever `cast` does with it.
    const target =
      a.action === "collect"
        ? a.locker
        : a.action === "convert"
          ? a.forwarder
          : a.action === "splitter-distribute" || a.action === "creator-claim"
            ? a.splitter
            : a.tracker;
    if (!target) {
      problems.push(
        `${a.action} for ${a.symbol ?? a.token ?? "an unnamed launch"} has NO TARGET ADDRESS on its ` +
          `plan row, so nothing can be sent for it. This is a defect in the planner, not a chain state.`
      );
      a.receipts = [];
      a.skipped = [`no target address on the plan row for a ${a.action}`];
      continue;
    }
    // 🔴 A CONVERSION GOES THROUGH THE FORWARDER OR IT DOES NOT GO AT ALL.
    // `ArgusV4HookedSplitter7.convert` is keeper-only and the launch's frozen
    // keeper is the Safe's `ArgusKeeperForwarder`, so a send aimed at the
    // splitter cannot succeed - but that is not why this check exists. It exists
    // because the forwarder is where the Safe can stop every live launch's
    // conversions at once by accepting no key, and a keeper that could route
    // around it, even by a planner defect, would be a keeper the Safe cannot
    // switch off. The target, the selector and the sending account are all
    // checked here, at the last point before a transaction is built.
    if (a.action === "convert") {
      const t = String(target).toLowerCase();
      const why = !a.forwarder
        ? "its plan row names no forwarder"
        : t !== String(a.forwarder).toLowerCase()
          ? `its target ${target} is not the forwarder ${a.forwarder} the launch froze`
          : a.splitter && t === String(a.splitter).toLowerCase()
            ? `its target is the splitter ${a.splitter} itself, which only the forwarder may call`
            : !String(a.calldata ?? "").startsWith(SEL.forwarderConvert)
              ? `its calldata is not convert(address,uint256,uint256) (${String(a.calldata ?? "").slice(0, 10)})`
              : !a.from
                ? "its plan row names no accepted keeper key to send it from"
                : null;
      if (why) {
        problems.push(
          `convert for ${a.symbol ?? a.token ?? "an unnamed launch"} was NOT sent: ${why}. A conversion is sent ` +
            `through the Safe's forwarder and never to a splitter directly; this is a defect in the planner, ` +
            `not a chain state.`
        );
        a.receipts = [];
        a.skipped = [`the forwarder path could not be verified: ${why}`];
        continue;
      }
    }
    const datas = Array.isArray(a.calldata) ? a.calldata : [a.calldata];
    a.receipts = [];
    a.skipped = [];
    for (const data of datas) {
      // F-15: the recheck is INSIDE the try. A transport death here used to
      // unwind the whole run before the state file and the report were written.
      // WHO THE RE-SIMULATION IS MADE AS. Every other crank here is
      // permissionless, so it is simulated from nobody in particular. A
      // conversion is not: the forwarder refuses any caller the Safe has not
      // accepted, so simulating it from {SIM_FROM} would answer `NotKeeper`
      // about a key that is perfectly good and refuse every conversion there is.
      const simFrom = a.action === "convert" ? a.from : SIM_FROM;
      let recheck;
      try {
        recheck = await rpc.call(target, data, simFrom);
      } catch (e) {
        problems.push(
          `${a.action} on ${target}: the pre-send re-simulation could not be made (${e.message}); ` +
            `not sent. ${sent.length} transaction(s) earlier in this run WERE sent and are listed above.`
        );
        continue;
      }

      const v = recheckVerdict(a, recheck);
      if (!v.send) {
        a.skipped.push(v.why);
        if (v.problem) problems.push(`${a.action} on ${target}: ${v.problem}`);
        continue;
      }

      // 🔴 THE REHEARSAL STOPS HERE, AND IT STOPS BY NOT CALLING `send` AT ALL.
      //
      // Everything above this line is the part an operator cannot verify from a
      // dry run: the dry run plans, and then `keeper.mjs` returns without ever
      // entering this loop. So target resolution, the calldata, and the pre-send
      // re-simulation against LIVE state are exactly the steps that first execute
      // on the day somebody sets FEE_KEEPER_SEND=1 - which is a poor day to
      // discover that a new action resolves its address to `undefined`.
      //
      // IT CANNOT BROADCAST, STRUCTURALLY RATHER THAN BY INTENTION. There is no
      // flag consulted inside `send` and no signer built: the `send` function is
      // simply never reached, and `keeper.mjs` refuses `--send` and `--rehearse`
      // together at parse time so the two states cannot overlap. Below this point
      // is `cast` doing what `cast` does, and that needs a key to rehearse, which
      // is the thing a rehearsal must not have.
      if (rehearse) {
        a.rehearsed = [...(a.rehearsed ?? []), {to: target, calldata: data, why: v.why}];
        continue;
      }

      try {
        const r = send({
          to: target,
          calldata: data,
          rpcUrl: url,
          rpcUrlEnvName: rpcEnvName,
          rpcUrlShown,
          flags,
          label: `${a.action} ${target}`,
          quiet,
        });
        const outcome = receiptOutcome(a, r);
        a.receipts.push({hash: r.transactionHash, gasUsed: r.gasUsed, ...outcome});
        sent.push(r.transactionHash);
        if (outcome.problem) {
          problems.push(`${a.action} on ${target} (${r.transactionHash}): ${outcome.why}`);
        } else if (outcome.paid === null && a.action === "distribute") {
          problems.push(`${a.action} on ${target} (${r.transactionHash}): ${outcome.why}`);
        }
        // AND THEN KEEP CRANKING UNTIL THE CARRY IS GONE. See {drainCarry}:
        // the swap cap is a budget per 8 blocks, so one send is one slice of
        // the work and the rest is only reachable by sending again, later.
        if (a.action === "splitter-distribute" && !outcome.problem) {
          await drainCarry({
            a, target, data, rpc, url, rpcEnvName, rpcUrlShown, flags, quiet, send, problems, sent, sleep, first: r,
          });
        }
      } catch (e) {
        problems.push(`${a.action} on ${target}: ${e.message}`);
      }
    }
  }
  return {sent};
}

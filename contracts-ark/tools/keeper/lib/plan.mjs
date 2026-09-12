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

import {SEL, addrWord, describeRevert, encAddr, encAddrArray, encUint, sig4, word} from "./abi.mjs";
import {ARC_BLOCK_TIME_S, GAS, batchPlan, collectDecision, maxIdleBand, perHolderGasV4, perHolderSizingGasV4, selectPayable, usdc} from "./economics.mjs";
import {toNative18} from "./holders.mjs";
import {FIXED_QUOTE, line, payoutOf, quoteFields, quoteOf, shape} from "./lines.mjs";
import {priceOnRow, valueX18} from "./price.mjs";

const BPS = 10_000n;
const PPM = 1_000_000n;

/** The v3 line's quote, for its pool-ordering question only. See {quoteSide}. */
const USDC = FIXED_QUOTE.asset;

/**
 * An 18dp-normalised quote amount in the quote's OWN units, labelled. For the
 * fixed quote this prints exactly the `${usdc(x)} USDC` every message here
 * printed before Portal #6.
 */
function inQuote(native18, q) {
  return `${usdc(native18, q.decimals)} ${q.symbol}`;
}

/**
 * THE TWO-HOP VALUATION OF A NON-GAS-QUOTE ROW, as fields and as one sentence.
 *
 *   quote leg   quote amount  x  USDC per quote                   -> USDC
 *   token leg   token amount  x  quote per token  x  USDC per quote -> USDC
 *
 * The first hop of the token leg is the launch's OWN pool; the second is the
 * quote's USDC price from `lib/price.mjs`. Either hop that could not be priced
 * is said to be unpriced, with its reason, and never filled in.
 *
 * 🔴 THE TOKEN LEG IS SHOWN, NOT DECIDED ON. Every launch quoted in `0x3600`
 * is triggered on its quote leg alone - `collectDecision`'s own rule - so a
 * launch quoted in anything else is too, and the two are judged the same way.
 * Whether the token leg should count toward the trigger is an owner decision,
 * and it would change the USDC launches as well.
 */
function valuationOf({quoteNative18, tokenRaw18, q, symbol, ctx}) {
  const px = ctx.quotePrice ?? null;
  const tp = ctx.tokenPrice ?? null;
  const out = {fields: {}, text: ""};
  const parts = [];
  if (px && px.ok) {
    out.fields.quoteValueUsdc18 = valueX18(quoteNative18, px.usdcPerQuoteX18);
    parts.push(
      `quote leg ${inQuote(quoteNative18, q)} x ${usdc(px.usdcPerQuoteX18, 8)} USDC = ` +
        `${usdc(out.fields.quoteValueUsdc18)} USDC`
    );
  }
  if (tokenRaw18 !== undefined && tokenRaw18 !== null && tokenRaw18 > 0n) {
    const tok = `${usdc(tokenRaw18, 2)} ${symbol ?? "token"}`;
    if (tp && tp.ok) {
      out.fields.tokenPriceQuoteX18 = tp.quotePerTokenX18;
      out.fields.tokenPool = tp.poolId;
      out.fields.tokenValueQuote18 = valueX18(tokenRaw18, tp.quotePerTokenX18);
      if (px && px.ok) {
        out.fields.tokenValueUsdc18 = valueX18(out.fields.tokenValueQuote18, px.usdcPerQuoteX18);
        parts.push(
          `token leg, two hops: ${tok} x ${usdc(tp.quotePerTokenX18, 8)} ${q.symbol} (its own pool) = ` +
            `${inQuote(out.fields.tokenValueQuote18, q)} x ${usdc(px.usdcPerQuoteX18, 8)} USDC = ` +
            `${usdc(out.fields.tokenValueUsdc18)} USDC, not in the trigger`
        );
      } else {
        parts.push(`token leg ${tok} = ${inQuote(out.fields.tokenValueQuote18, q)} (its own pool); no USDC hop`);
      }
    } else {
      out.fields.tokenUnpriced = tp?.why ?? "the launch's own pool was not read";
      parts.push(`token leg ${tok} unpriced: ${out.fields.tokenUnpriced}`);
    }
  }
  if (px && px.ok && out.fields.tokenValueUsdc18 !== undefined) {
    out.fields.totalValueUsdc18 = out.fields.quoteValueUsdc18 + out.fields.tokenValueUsdc18;
  }
  out.text = parts.join("; ");
  return out;
}

/**
 * 🔴 ONE HARVEST, ONE PRICE. Every step that spends gas on a launch quoted in
 * anything but `0x3600` - the collect, the splitter crank, the tracker's
 * `syncDeposit()`, the holder payouts and the creator claim - is judged at the
 * SAME accepted price from `lib/price.mjs`, or not at all.
 *
 * WHAT THIS REPLACED. The splitter crank and the holder payouts used to weigh
 * their quote amounts against gas one-for-one and say so on the row ("NOT A
 * PRICE"), because SPEC_PORTAL6 §2.6 left them deciding so a #6 launch's
 * payouts kept running. At ARGUS's price that valued it about 650 times over,
 * and it meant one harvest was collected on a price and split on a guess.
 *
 * The accepted price, or null. Null for the gas token, whose amounts are USDC
 * already, and for any price that did not pass every test.
 */
function acceptedPrice(q, ctx) {
  if (!q.ok || q.isGasToken) return null;
  const px = ctx.quotePrice ?? null;
  if (!px || px.ok !== true) return null;
  try {
    return BigInt(px.usdcPerQuoteX18) > 0n ? px : null;
  } catch {
    return null;
  }
}

/**
 * The refusal every step of a non-gas launch gives when its quote has no
 * accepted price: the collect's, word for word in its shape, so an operator
 * reads one rule across the whole launch. `ok: true` because nothing failed to
 * read; `priceRefused` so the report tags it; the price's own reason on it.
 */
function refusedForPrice(row, q, ctx, {step, action, byHand}) {
  const px = ctx.quotePrice ?? null;
  const noPrice =
    px && px.ok === false
      ? `and no price between them could be established: ${px.why}`
      : "and this keeper has no price between them";
  return {
    ...row,
    ...quoteFields(q),
    ...(px ? {quotePrice: priceOnRow(px)} : {}),
    ok: true,
    act: false,
    priceRefused: true,
    why:
      `this launch trades against ${q.symbol} (${q.asset}), not Arc's gas token, so "is this ${step} worth ` +
      `its gas" would compare two assets ${noPrice}. It will NOT ${action}. ${byHand}`,
  };
}
/** A neutral `from` for simulations. Holds nothing, signs nothing, exists nowhere. */
export const SIM_FROM = "0x1111111111111111111111111111111111111111";

/**
 * `ArgusV4RewardTracker.NothingDeposited()`, the ONE revert that means "there is
 * nothing to do" rather than "something is wrong".
 *
 * COMPUTED, NOT PASTED, like every other selector in this tool. `cast sig
 * "NothingDeposited()"` gives `0x69b95dc9` and `abi.mjs`'s `selfTest` refuses the
 * run if the hash function that produced it is wrong.
 */
export const NOTHING_DEPOSITED = sig4("NothingDeposited()");

/**
 * `NothingToClaim()`, the one `claim(address)` revert that means "nothing is
 * parked for this account" rather than "something is wrong". Declared by the
 * #5 splitter and by #6's, and matched on the SELECTOR, like
 * {NOTHING_DEPOSITED}, never on revert text.
 */
export const NOTHING_TO_CLAIM = sig4("NothingToClaim()");

/**
 * The two `ArgusV4HookedSplitter7.convert` reverts that mean "there is nothing
 * to do right now" rather than "something is wrong", matched on the SELECTOR
 * like {NOTHING_DEPOSITED} and computed rather than pasted.
 *
 *   NothingToConvert()    the queue emptied between the plan and the send.
 *   ConvertCapExhausted() the window's budget went to somebody else first.
 *
 * Every other revert is a problem. `NotKeeper()` especially: it means this
 * keeper's model of who may convert is wrong, and it is declared by BOTH the
 * splitter and the forwarder, which is why the message names both.
 */
export const NOTHING_TO_CONVERT = sig4("NothingToConvert()");
export const CONVERT_CAP_EXHAUSTED = sig4("ConvertCapExhausted()");
export const NOT_KEEPER = sig4("NotKeeper()");

/**
 * `ArgusV4HookedSplitter7.CONVERT_WINDOW`, in seconds.
 *
 * 🔴 A NUMBER FROM THE SOURCE, BECAUSE THE CONTRACT DOES NOT PUBLISH IT. It is
 * `uint256 internal constant CONVERT_WINDOW = 1 hours`, so unlike
 * {STALE_AFTER} - which is `public` and IS read per launch - there is no getter
 * to ask. It is recorded here with its provenance rather than inferred from two
 * observations of the window, which cannot tell "the window rolled" from
 * "nobody converted". If the constant changes, this is the line that has to.
 */
export const CONVERT_WINDOW_S = 3600;

/**
 * 🔴 THE UNIT OR TWO A FULL CONVERSION LEAVES BEHIND, WHICH IS NOT A BACKLOG.
 * `ArgusUsdcConverter` sells `(received - 1) * BPS / (BPS + surchargeBps)` and
 * keeps the remainder as the buffer the quote's own sell tax is charged
 * against; whatever the tax did not take comes back, so a conversion of the
 * WHOLE queue leaves it holding one unit or two (SPEC_PORTAL7 §8, D3). The
 * stale clock is keyed so that residue cannot make new revenue releasable - and
 * a watcher that called it a stuck queue would cry wolf on every healthy launch
 * every day. Two units, from the converter's own arithmetic, not a tuned number.
 */
export const CONVERT_DUST_UNITS = 2n;

/**
 * The two conversion policies, each a flag on `keeper.mjs` for the reason the
 * pricing numbers are: they are decisions somebody made, not measurements.
 *
 *   slippageBps        100 bps below the reference price, ON TOP of the pool fee
 *                      and the quote's own sell surcharge, both of which are
 *                      arithmetic rather than tolerance. See {deriveMinOut} for
 *                      the measurement this was checked against.
 *   stuckAfterSeconds  24 hours of a non-dust queue with no successful
 *                      conversion is reported, which is six days before
 *                      `releaseStale()` can pay the same money out in kind.
 */
export const CONVERT_DEFAULTS = Object.freeze({slippageBps: 100, stuckAfterSeconds: 24 * 3600});

/**
 * Which leg of a locker's `(amount0, amount1)` is the quote asset.
 *
 * READ, NEVER ASSUMED. 🔴 **TWO IN FIVE** launched tokens sort BELOW `0x3600` and
 * the pair comes out reversed - **40.2%, MEASURED**, not the 21.09%
 * uniform-random prior this comment used to quote. The measurement is in this
 * repository and predates this tool: `ArgusV4Portal`'s D-2 enumerated the full
 * history of v4 on Arc to block 19,167,553, 270 `Initialize` events with no
 * sampling, and found the token below the quote asset in 39 of the 97 pools
 * whose pair includes it - and says in terms, "this is not the rare branch".
 * Quoting the prior in a tool whose whole thesis is that measurements beat
 * priors was off by roughly 2x in the direction of complacency.
 *
 * Both live launches on Arc demonstrate it, in opposite directions: `ARGUS` has
 * USDC as `currency0` and `ARCASH` does not. A
 * keeper that picked a side would be off by a factor of 1e12 on half the pad,
 * because the two legs carry different SCALES (6dp quote, 18dp token) and the
 * wrong pick reads a token amount as a quote amount.
 */
export async function quoteSide(rpc, kind, locker) {
  if (line(kind).quoteSideFromLocker) {
    const r = await rpc.call(locker, SEL.quoteIsToken0);
    if (!r.ok || r.ret.length < 66) return {ok: false, why: `quoteIsToken0() unreadable: ${r.err}`};
    return {ok: true, quoteIsToken0: word(r.ret, 0) === 1n, from: "locker.quoteIsToken0()"};
  }
  // 🔴 BOTH v4 LINES TAKE THE BRANCH ABOVE, ON A TABLE FIELD RATHER THAN ON
  // `kind === "v4"`. `ArgusV4HookedLocker` declares `quoteIsToken0()` - checked
  // against the compiled artifact, which is also what this suite's fake for it
  // is bound to. Had the hooked line fallen through to the v3 route here it
  // would have sent `pool()` to a locker that has none, and the plan would have
  // read "pool() unreadable" on a launch whose ordering is one call away.
  //
  // v3: the locker names its pool; the pool names its token0.
  //
  // ⚠️ TWO CALLS WHERE ONE WOULD DO, KEPT DELIBERATELY AND WITH THE REASON
  // STATED. The v3 locker DOES publish `quoteIsToken0()` - the claim that it is
  // v4-only was false, and both live v3 lockers answer it - so `sweep.mjs`'s
  // one-call path is available here and would be cheaper on a rate-limited
  // endpoint. It is not adopted because the two derivations are not equivalent
  // in their failure mode: the getter is a stored flag set at `initialize`,
  // while `pool()` -> `token0()` reads the pair's ACTUAL ordering from the pool
  // itself. Against a locker whose stored flag disagreed with its pool, the
  // one-call path would be confidently wrong and this one would be right. That
  // is worth one extra call. THE HONEST PART: this reasoning was constructed
  // after the audit pointed out the premise was false, and `M15` and its test
  // pin the two-call route either way. Correctness is unaffected.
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
 * WHO IS ON THE OTHER END OF THIS LOCKER'S CREATOR SHARE - AND WHETHER SENDING
 * IT THERE DESTROYS IT.
 *
 * 🔴 THE TRAP THIS EXISTS TO SEE. `ARC_KEEPER_REPORT.md` §10.5 records, without
 * proposing it, that a launch whose locker `creator` is its own reward tracker
 * would route the creator's half of every LP-fee harvest into holder rewards.
 * In `RewardMode.QUOTE` that works and is proven on a fork. In
 * `RewardMode.IN_KIND` IT DESTROYS THE MONEY, PERMANENTLY:
 *
 *   - the tracker's `receive()` reverts unless `mode == QUOTE`
 *     (`ArgusV4RewardTracker.sol:767`, `NativeNotThePayoutAsset`) - correctly, as
 *     native is not its payout asset;
 *   - `ArgusV4FeeLocker._push` never reverts, so the whole creator share parks in
 *     `claimableNative18[tracker]`;
 *   - `ArgusV4FeeLocker.claim()` pays `msg.sender` and nobody else, and the
 *     tracker has NO call path that can reach it - its only external calls are
 *     `transfer`/`transferFrom` against a `payoutAsset` fixed at `initialize`,
 *     plus a `totalSupply` staticcall;
 *   - `creator` is written once at `ArgusV4FeeLocker.sol:388` and there is no
 *     setter anywhere in the contract.
 *
 * Both contracts are frozen, so this cannot be fixed in code. What CAN be built
 * is an instrument that SEES it, which is what this is. A keeper that can refuse
 * a trap is worth more than a paragraph in a runbook that nobody reads at 3am.
 *
 * THE PROBE IS TWO-SIDED, for the reason `padKind` gives about the pad
 * discriminator. An address with no code is an ordinary EOA creator and the
 * common case; an address WITH code is only called a reward tracker if it answers
 * BOTH `mode()` and `payoutAsset()`. A one-sided test would classify any
 * contract that happens to answer one getter, and the consequence of a false
 * positive here is refusing to crank a healthy locker.
 *
 * 🔴 IT PROBES `mode()`, NOT `rewardMode()`, AND THE DIFFERENCE IS THE WHOLE
 * INSTRUMENT. Until 2026-09-06 this sent `rewardMode()` - which is a getter on
 * `ArgusV4LaunchToken` (`:183`), not on the tracker, whose getter is `mode()`
 * (`ArgusV4RewardTracker.sol:211`). The tracker has a `receive()` and no
 * `fallback()`, so the unknown selector REVERTED, the two-sided test failed on
 * every REAL tracker, and this function returned `route: "contract", strands:
 * false, "is not a reward tracker"` about the exact address it exists to catch.
 * The refusal below could not fire. See `SEL.trackerMode` in `lib/abi.mjs` for
 * the two declarations and their selectors.
 */
/**
 * CAN THE PARKED CREATOR SHARE ACTUALLY BE DELIVERED, AND BY US?
 *
 * 🔴 THIS PROBES INSTEAD OF ASSERTING, AND THAT IS THE WHOLE POINT OF IT. The
 * refusal this function feeds used to state, as a fact about the deployed
 * bytecode, that "claim() pays msg.sender and the tracker cannot call it". The
 * keeper never checked. It happened to be true of every splitter that existed
 * when the sentence was written, and it stops being true the day a splitter
 * carrying `claim(address)` is launched from Portal #5 - at which point the
 * keeper would go on refusing to crank a creator that anyone can now pay.
 *
 * 🔴 AND THE ANSWER IS NOT ONE FACT, IT IS TWO, WHICH THE OLD SENTENCE FUSED.
 * "Nobody can call it for them" and "the money cannot reach them" are separate
 * failures with separate fixes, and `claim(address)` only kills the first:
 *
 *   - `claim(address)` is permissionless and pays the NAMED account, so the
 *     creator no longer has to be able to originate a call. That releases the
 *     class the splitter's own docstring names, "a DAO treasury, a vault, a
 *     4337 account, which are exactly the addresses holding the largest
 *     balances" - contracts whose `receive()` merely costs more than the old
 *     100,000 gas stipend. Those are payable NOW, at full gas, by us.
 *   - It still ends `if (!ok) revert TransferFailed()`. A creator with no
 *     working native receive path - an IN_KIND reward tracker declares no
 *     `receive()` at all - reverts the claim too. That money stays stuck, and
 *     the refusal must survive for it, wearing the true reason.
 *
 * An `eth_call` separates them for free: no gas, no broadcast, no key. A
 * simulated claim that SUCCEEDS is proof the money moves, which is a stronger
 * statement than any amount of reading the ABI.
 *
 * `from` is the zero address deliberately. It is nobody, which is exactly the
 * claim under test: that a stranger can pay this creator. Passing the keeper's
 * own address would prove something narrower and would also mean the answer
 * changed with the operator.
 */
export async function probeClaimRoute(rpc, subject, creator) {
  const out = {claimSelector: null, claimable: null, why: null};
  if (!subject || !creator) return {...out, why: "no subject or no creator to probe"};

  const ZERO = "0x0000000000000000000000000000000000000000";
  const forData = SEL.claimFor + encAddr(creator);
  const r = await rpc.call(subject, forData, ZERO);

  if (r.ok) {
    // The simulation returned. The money moves, and a stranger moved it.
    return {claimSelector: "claim(address)", claimable: true, why: null};
  }

  const rev = describeRevert(r.data);

  // 🔴 NO DATA IS THE OLD GENERATION, NOT A REFUSAL. A splitter without
  // `claim(address)` has no fallback that matches, so the call reverts empty.
  // That is a different fact from a splitter that has the function and refused,
  // and reading it as a refusal would strand every frozen launch on the pad.
  if (rev.kind === "empty") {
    return {
      claimSelector: "claim()",
      claimable: false,
      why:
        "this splitter predates claim(address): the probe reverted with no data, which is what an " +
        "unmatched selector does. Only the creator can call claim() here, and it pays msg.sender.",
    };
  }

  // Nothing parked is not a failure. It is the ordinary state of a creator who
  // has already been paid, and the keeper must not report it as stranding.
  if (rev.text && /NothingToClaim/i.test(rev.text)) {
    return {claimSelector: "claim(address)", claimable: true, why: "nothing parked to claim right now"};
  }

  return {
    claimSelector: "claim(address)",
    claimable: false,
    why: `the claim reverted for this creator (${rev.text}), so the parked share cannot be delivered to it`,
  };
}

export async function inspectCreatorRoute(rpc, launch) {
  const {locker, kind} = launch;
  const L = line(kind);
  const row = {action: "creator-route", kind, symbol: launch.symbol, locker};

  // 🔴 THE CREATOR IS NOT ON THE SAME CONTRACT ON EVERY LINE, AND ASKING THE
  // WRONG ONE IS NOT A SOFT MISS. `ArgusV4HookedLocker` declares thirteen
  // functions and `creator()` is not among them - it harvests and forwards and
  // holds nobody's share. On that line the creator address, the split, the
  // parked payouts and `claim()` are all the SPLITTER's. Sending `creator()` to
  // the hooked locker reverts, and a keeper that read that revert as "no
  // creator" would skip the stranding check on the only line that has a tax.
  //
  // So the subject comes from the table, and a line whose subject the launch
  // struct did not yield is a REFUSAL rather than a fallback to the locker.
  const subject = L.creatorSource === "splitter" ? (launch.splitter ?? null) : locker;
  row.creatorSource = L.creatorSource;
  row.creatorSubject = subject;
  if (!locker) return {...row, ok: true, route: "no-locker", strands: false, why: "this launch has no fee locker"};
  if (!subject) {
    return {
      ...row,
      ok: false,
      strands: null,
      why:
        `this ${kind} launch keeps its creator share on a ${L.creatorSource}, and the pad's launches() ` +
        `struct gave no ${L.creatorSource} address for it. Where the creator share goes is UNKNOWN, ` +
        `which is not the same fact as "it goes to an EOA".`,
    };
  }

  const c = await rpc.call(subject, SEL.creator);
  if (!c.ok || c.ret.length < 66) {
    return {...row, ok: false, strands: null, why: `${L.creatorSource}.creator() unreadable: ${c.err ?? "short return"}`};
  }
  const creator = addrWord(c.ret, 0);
  row.creator = creator;

  const code = await rpc.code(creator);
  if (code === "0x") {
    return {...row, ok: true, route: "eoa", strands: false, why: `creator ${creator} is an EOA; the creator share is paid to it directly`};
  }
  row.creatorCodeBytes = (code.length - 2) / 2;

  const [rm, pa] = await Promise.all([rpc.call(creator, SEL.trackerMode), rpc.call(creator, SEL.payoutAsset)]);
  const answersMode = rm.ok && rm.ret.length >= 66;
  const answersAsset = pa.ok && pa.ret.length >= 66;
  if (!answersMode || !answersAsset) {
    return {
      ...row,
      ok: true,
      route: "contract",
      strands: false,
      why:
        `creator ${creator} is a contract (${row.creatorCodeBytes} bytes) but is not a reward tracker ` +
        `(mode() ${answersMode ? "answers" : "does not answer"}, payoutAsset() ` +
        `${answersAsset ? "answers" : "does not answer"}). Whether it can receive native is NOT checked here.`,
    };
  }

  const mode = Number(word(rm.ret, 0));
  row.creatorIsRewardTracker = true;
  row.creatorRewardMode = mode;
  row.creatorPayoutAsset = addrWord(pa.ret, 0);

  // How much is ALREADY parked at that address. A number, not an adjective:
  // "permanently unreachable" is easier to act on with a figure beside it.
  //
  // 🔴 THE TWO LINES PARK IN DIFFERENT UNITS AND THE DIFFERENCE IS 1e12. The
  // frozen locker keeps `claimableNative18` - 18dp native. The hooked splitter
  // keeps `claimableQuote6` - 6dp USDC. Same money on Arc, and `usdc()` below
  // formats an 18dp figure, so reading one as the other would print a parked
  // balance a trillion times too small or too large in the sentence an operator
  // acts on. The raw figure and its scale are both kept; the normalised one is
  // what the messages use.
  //
  // 🔴 AND THE SPLITTER'S "6dp" IS THE LAUNCH'S QUOTE, which is six only when
  // that quote is `0x3600`. `claimableQuote6` keeps its name on Portal #6 (a
  // known misnomer, SPEC_PORTAL6 §2.3) and holds the quote's OWN units, so the
  // scale is the launch's and a launch whose scale is unknown is refused here.
  const q = L.parkedIsQuote6 ? quoteOf(launch) : {ok: true, fixed: true, ...FIXED_QUOTE};
  if (!q.ok) {
    return {
      ...row,
      ok: false,
      strands: null,
      why: `the creator on this ${L.creatorSource} is a reward tracker (${creator}), and what is parked for it cannot be scaled: ${q.why}`,
    };
  }
  Object.assign(row, quoteFields(q));
  const p = await rpc.call(subject, L.parkedSel + encAddr(creator));
  const parkedOk = p.ok && p.ret.length >= 66;
  row.parkedRaw = parkedOk ? word(p.ret, 0) : null;
  row.parkedDecimals = L.parkedIsQuote6 ? q.decimals : 18;
  row.parkedNative18 = parkedOk ? toNative18(row.parkedRaw, row.parkedDecimals) : null;
  const parked = inQuote(row.parkedNative18 ?? 0n, q);
  row.parkedUnreadable = parkedOk
    ? null
    : `${L.creatorSource}.${L.parkedIsQuote6 ? "claimableQuote6" : "claimableNative18"}(creator) ` +
      `unreadable: ${p.err ?? "short return"}`;

  // 🔴 THE VERDICTS BELOW ARE THE SAME ON ALL THREE LINES, AND THAT IS A FINDING
  // RATHER THAN A CONVENIENCE. The hooked splitter pushes the creator share with
  // `to.call{value:}` under a 100,000 gas stipend and parks to `claimableQuote6`
  // when that call fails, and its `claim()` pays `msg.sender` at FULL gas -
  // which is the frozen locker's shape exactly. So the trap transfers whole: a
  // reward tracker in the creator slot cannot claim, because `claim()` pays its
  // caller and the tracker's only external calls are `transfer`/`transferFrom`
  // against its own `payoutAsset` plus a `totalSupply` staticcall. There is no
  // path from a tracker to either contract's `claim()`.
  //
  // WHAT DOES NOT TRANSFER, AND IS THEREFORE NOT REFUSED: an ORDINARY contract
  // creator whose `receive()` merely costs more than the stipend. That parks
  // too, on both lines, and it is NOT stranded - the creator can call `claim()`
  // themselves and be paid at full gas. That case falls into the "is not a
  // reward tracker" branch above, which is why that branch says in terms that
  // whether the address can receive native is not checked here.
  const where = `${L.creatorSource} ${subject}`;
  const parkedField = L.parkedIsQuote6 ? "claimableQuote6" : "claimableNative18";
  // 🔴 ON PORTAL #6 A CLAIM THAT SIMULATES CLEAN IS NOT A DELIVERY. There
  // `claim(address)` is an ERC-20 transfer of the quote, which runs no code in
  // the recipient, so it succeeds into ANY account - an IN_KIND tracker too,
  // which then holds quote it has no path to pay out. And #6 never pushes the
  // creator share: `_accrueQuote` credits every one of them.
  const S6 = launch.launchWords === undefined ? null : shape(kind, launch.launchWords);
  const credits = S6 !== null && S6.quoteAssetWord !== null;
  if (mode === 2) {
    // 🔴 ASK THE CHAIN BEFORE REFUSING. This branch used to state that nothing
    // could ever claim the parked share, as a fact about bytecode the keeper had
    // never looked at. `claim(address)` is permissionless and pays the named
    // account, so on a splitter carrying it the correct action is to crank and
    // then claim, not to refuse. See {probeClaimRoute} for why the old sentence
    // fused two different failures into one.
    const claimRoute = await probeClaimRoute(rpc, subject, creator);
    row.claimSelector = claimRoute.claimSelector;
    row.claimable = claimRoute.claimable;

    if (claimRoute.claimable && !credits) {
      return {
        ...row,
        ok: true,
        route: "tracker-in-kind-claimable",
        strands: false,
        // The keeper cranks and does NOT claim. `claimFor` names who the
        // parked share can be paid to, for the report and for whoever makes
        // that call; the keeper is not that caller.
        claimFor: creator,
        why:
          `the creator on this ${L.creatorSource} is an IN_KIND reward tracker (${creator}, mode=2, ` +
          `${where}), so the push still parks into ${parkedField} - but this ${L.creatorSource} carries ` +
          `claim(address), which is permissionless and pays the NAMED account, and a simulated claim ` +
          `from the zero address SUCCEEDS. The share is deliverable, so cranking collect() does not ` +
          `strand it. The keeper cranks collect() and does NOT claim: claim(${creator}) is the ` +
          `creator's own call, made from the site. Parked now: ` +
          `${parked}.`,
      };
    }
    if (claimRoute.claimable) {
      return {
        ...row,
        ok: false,
        route: "tracker-in-kind",
        strands: true,
        why:
          `🔴 THE CREATOR ON THIS PORTAL #6 SPLITTER IS AN IN_KIND REWARD TRACKER (${creator}, mode=2, ` +
          `pays ${row.creatorPayoutAsset}, ${where}). #6 credits every creator share to ${parkedField}, and ` +
          `claim(address) simulates clean only because on #6 it is an ERC-20 transfer of ${q.symbol}, which ` +
          `runs no code in the recipient: it would move the share into a tracker with no path to pay ` +
          `${q.symbol} to anyone. The keeper claims no creator share on any launch, and on this one it will ` +
          `NOT crank collect() either. ` +
          `Already credited: ${parked}. Cranking is permissionless, so anybody can still do it by hand; each ` +
          `crank delivers the treasury share and credits the creator share where it cannot be delivered.`,
      };
    }

    return {
      ...row,
      ok: false,
      route: "tracker-in-kind",
      strands: true,
      why:
        `🔴 THE CREATOR ON THIS ${L.creatorSource.toUpperCase()} IS AN IN_KIND REWARD TRACKER ` +
        `(${creator}, mode=2, ${where}). Its receive() REVERTS on native, the push never reverts, so ` +
        `every creator share of every harvest parks in ${parkedField} and CANNOT BE DELIVERED: ` +
        `${claimRoute.why}. Already parked: ${parked}. ` +
        `The keeper will NOT crank collect() on this locker. Cranking is permissionless, so anybody can ` +
        `still do it by hand; each crank delivers the treasury share and destroys the creator share.`,
    };
  }
  if (mode === 1) {
    return {
      ...row,
      ok: true,
      route: "tracker-quote",
      strands: false,
      why:
        `the creator on this ${L.creatorSource} is a QUOTE reward tracker (${creator}); the creator ` +
        `share of each harvest funds holder rewards, and becomes payable once syncDeposit() accounts it. ` +
        `Already parked at ${where}: ${parked} ` +
        `(${credits ? "credited, not pushed, on Portal #6: it waits for claim(creator)" : "should be 0"}).`,
    };
  }
  // KEPT DELIBERATELY, AND IT IS UNREACHABLE ON A LIVE TRACKER.
  // `ArgusV4RewardTracker.initialize:342` reverts `RewardsDisabled()` on
  // `RewardMode.NONE`, so no initialized tracker can answer `mode() == 0`. What
  // CAN answer it is a tracker-shaped contract that is not an initialized
  // tracker - and `receive()` refuses native for anything but QUOTE, so refusing
  // is the conservative answer there too. A refusal is not deleted because its
  // subject is rare; it is annotated.
  return {
    ...row,
    ok: false,
    route: "tracker-none",
    strands: true,
    why:
      `the creator on this ${L.creatorSource} is a reward tracker in RewardMode.NONE (${creator}, ` +
      `mode=${mode}, ${where}). Its receive() reverts on anything but QUOTE, so the creator share parks ` +
      `unreachably, as for IN_KIND.`,
  };
}

/**
 * The quote fees this locker earned per hour, from its own harvest history.
 *
 * A harvest takes everything accrued since the PREVIOUS harvest, so the fees
 * attributable to the window `[t0, tn]` are the amounts of logs 1..n and not
 * log 0's - that one belongs to a span whose start is outside the window. Two
 * logs are the minimum; one log spans nothing and returns null rather than
 * dividing by zero, and null propagates as "not measured" rather than as a rate
 * of zero.
 *
 * `quoteDecimals` is the launch's quote's. Its default is {FIXED_QUOTE}'s six,
 * which is the quote of every Portal before #6 by construction.
 */
export function accrualPerHour(logs, quoteIsToken0, blockTimeS = ARC_BLOCK_TIME_S, quoteDecimals = FIXED_QUOTE.decimals) {
  if (!Array.isArray(logs) || logs.length < 2) return null;
  let total = 0n;
  for (let i = 1; i < logs.length; i++) {
    const d = logs[i].data;
    if (!d || d.length < 2 + 128) return null;
    total += toNative18(quoteIsToken0 ? word(d, 0) : word(d, 1), quoteDecimals);
  }
  const spanBlocks = Number(BigInt(logs[logs.length - 1].blockNumber) - BigInt(logs[0].blockNumber));
  const hours = (spanBlocks * blockTimeS) / 3600;
  if (!(hours > 0)) return null;
  // Scaled before the division: these are 18dp bigints and a float round-trip
  // loses the bottom of the range, which is exactly the range `maxIdleBand` asks about.
  return (total * 1_000_000n) / BigInt(Math.round(hours * 1_000_000));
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

  // THE QUOTE'S OWN SCALE, settled before anything is read in it. `0x3600` at
  // six on Portals #1 to #5, adding nothing to the row; on #6 the quote the
  // launch named, and one whose decimals are unknown is refused rather than
  // read at six.
  const q = quoteOf(launch);
  if (!q.ok) return {...row, ok: false, why: q.why};
  Object.assign(row, quoteFields(q));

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
  const quoteRaw = side.quoteIsToken0 ? a0 : a1;
  const tokenRaw18 = side.quoteIsToken0 ? a1 : a0;
  row.quoteNative18 = toNative18(quoteRaw, q.decimals);
  row.tokenRaw18 = tokenRaw18;

  const est = await rpc.estimateGas(locker, SEL.collect, SIM_FROM);
  if (!est.ok) return {...row, ok: false, why: `collect() estimateGas failed: ${est.err}`};
  row.gas = est.gas;

  // 🔴 A ROUTE THAT DESTROYS THE CREATOR SHARE OVERRIDES EVERY ECONOMIC REASON
  // TO CRANK. The value test below asks whether the harvest is worth its gas; it
  // cannot ask whether the harvest ARRIVES. See {inspectCreatorRoute}: a locker
  // whose creator is an IN_KIND reward tracker parks the creator's half of every
  // harvest where nothing can ever claim it. Both contracts are frozen, so this
  // is a deployment constraint the keeper can only refuse to participate in.
  //
  // THE REFUSAL IS NOT COSTLESS AND IT SAYS SO. A collect also delivers the
  // treasury's share, and declining withholds that too. That trade is an
  // OPERATOR'S to make, not a keeper's, so this exits non-zero and names it
  // rather than quietly choosing either way.
  if (ctx.creatorRoute && ctx.creatorRoute.strands) {
    return {
      ...row,
      ok: false,
      act: false,
      gas: est.gas,
      creatorRoute: ctx.creatorRoute.route,
      why: ctx.creatorRoute.why,
    };
  }
  if (ctx.creatorRoute) row.creatorRoute = ctx.creatorRoute.route;

  // How fast this locker actually earns, from its own `FeesCollected` history.
  // The FIRST log's amount is deliberately excluded: it was accrued before the
  // window opened, so counting it would attribute an unknown span's fees to a
  // known one and overstate the rate.
  row.accrualPerHourNative18 = accrualPerHour(launch.collectLogs ?? [], side.quoteIsToken0, ARC_BLOCK_TIME_S, q.decimals);

  // 🔴 NOT THE GAS TOKEN: DECIDED IN USDC WHEN THE QUOTE HAS A SOLID PRICE, AND
  // REFUSED, AS BEFORE, WHEN IT DOES NOT. `collectDecision` sets the harvest
  // against its gas cost AS ONE CURRENCY, which is true of `0x3600` and of
  // nothing else: Arc's gas token IS that USDC. Under any other quote the quote
  // leg is first converted at `ctx.quotePrice` (`lib/price.mjs`: the deepest
  // canonical USDC pool, above a depth floor, three agreeing reads, not stale),
  // and then the SAME function decides on the SAME thresholds a USDC launch is
  // held to. No price, or a price that failed any of those tests, keeps the
  // refusal SPEC_PORTAL6 §2.6 ruled: do not auto-collect, and say why.
  //
  // `ok: true` on the refusal, like the IN_KIND payout in {planDistribute},
  // because nothing here failed to read: the harvest and its gas are both
  // measured and printed. What is withheld is the DECISION, and it goes to an
  // operator; `collect()` is permissionless, so a crank by hand needs nothing
  // from this tool. A price that could not be READ (the endpoint, not the
  // chain) is recorded as a problem by `keeper.mjs`, where it was attempted.
  if (!q.isGasToken) {
    const cost = est.gas * BigInt(ctx.gasPriceWei);
    const px = ctx.quotePrice ?? null;
    const val = valuationOf({quoteNative18: row.quoteNative18, tokenRaw18, q, symbol: launch.symbol, ctx});
    Object.assign(row, val.fields);
    if (px) row.quotePrice = priceOnRow(px);
    if (!px || !px.ok) {
      const noPrice = px
        ? `and no price between them could be established: ${px.why}`
        : "and this keeper has no price between them";
      return {
        ...row,
        ok: true,
        act: false,
        // What the report tags REFUSED: withheld for want of a price, which is
        // not the same row as one that simply found nothing to do.
        priceRefused: true,
        cost,
        why:
          `this launch trades against ${q.symbol} (${q.asset}), not Arc's gas token, so "is this harvest ` +
          `worth its gas" would compare two assets ${noPrice}. It will NOT ` +
          `auto-collect: the harvest is ${inQuote(row.quoteNative18, q)} + ${tokenRaw18} token units and ` +
          `the gas is ${usdc(cost)} USDC. collect() is permissionless; crank it by hand on a schedule you ` +
          `choose. The splitter stage and the holder payouts are planned on their own rows.` +
          (val.text ? ` (${val.text})` : ""),
      };
    }
    const priced = `priced: ${px.why}. ${val.text}`;
    // A TOKEN-ONLY HARVEST IS NOT "NOTHING TO DO". On the hooked line the token
    // leg is real revenue the splitter nets into the quote; it is shown in USDC
    // beside the refusal, and it does not trigger, as on a USDC launch.
    if (row.quoteNative18 === 0n && tokenRaw18 > 0n) {
      return {
        ...row,
        ok: true,
        act: false,
        cost,
        why:
          `no QUOTE accrued, but ${tokenRaw18} token units have` +
          (row.tokenValueUsdc18 !== undefined ? `, worth ${usdc(row.tokenValueUsdc18)} USDC by two hops` : "") +
          `. The trigger is quote-only, as it is on every USDC launch; not decided on value. ${priced}`,
      };
    }
    const dv = collectDecision({
      quoteValueNative18: row.quoteValueUsdc18,
      gasEstimate: est.gas,
      gasPriceWei: ctx.gasPriceWei,
      secondsSinceLastCollect: launch.secondsSinceLastCollect ?? null,
      maxIdleSeconds: ctx.maxIdleSeconds,
      gasBudgetMultiple: ctx.gasBudgetMultiple,
    });
    // The band relates gas to accrual. The accrual history is in the quote, so
    // it is converted at THIS RUN's price - an approximation - and the converted
    // rate rides on the row so the report prints it beside the quote's own.
    row.accrualPerHourUsdc18 =
      row.accrualPerHourNative18 === null ? null : valueX18(row.accrualPerHourNative18, px.usdcPerQuoteX18);
    row.maxIdle = maxIdleBand({
      gasEstimate: est.gas,
      gasPriceWei: ctx.gasPriceWei,
      maxIdleSeconds: ctx.maxIdleSeconds,
      gasBudgetMultiple: ctx.gasBudgetMultiple,
      accrualPerHourNative18: row.accrualPerHourUsdc18,
    });
    return {
      ...row,
      ok: true,
      act: dv.act,
      why: `${dv.reason}, in USDC. ${priced}`,
      cost: dv.cost,
      calldata: SEL.collect,
    };
  }

  const d = collectDecision({
    quoteValueNative18: row.quoteNative18,
    gasEstimate: est.gas,
    gasPriceWei: ctx.gasPriceWei,
    secondsSinceLastCollect: launch.secondsSinceLastCollect ?? null,
    maxIdleSeconds: ctx.maxIdleSeconds,
    gasBudgetMultiple: ctx.gasBudgetMultiple,
  });
  // WHERE `--max-idle` COULD HAVE CHANGED THIS ANSWER, printed whether or not it
  // did. It is the one number in this tool that is a product decision, and the
  // honest form of that sentence is the band in which it decides anything plus
  // where this launch sits relative to it.
  row.maxIdle = maxIdleBand({
    gasEstimate: est.gas,
    gasPriceWei: ctx.gasPriceWei,
    maxIdleSeconds: ctx.maxIdleSeconds,
    gasBudgetMultiple: ctx.gasBudgetMultiple,
    accrualPerHourNative18: row.accrualPerHourNative18,
  });
  return {...row, ok: true, act: d.act, why: d.reason, cost: d.cost, calldata: SEL.collect};
}

/**
 * The reward-distribution plan for one launch.
 *
 * 🔴 THE FIRST THING IT DOES IS SAY WHETHER THERE IS A TRACKER AT ALL. The two
 * v3 launches still report `tracker == address(0)`, so for them this returns
 * `ok: true, act: false, why: "this launch has no reward tracker"` and the report
 * prints that as a distinct state rather than folding it into "nothing to do".
 *
 * 🔴 THAT IS NO LONGER TRUE OF THE WHOLE PAD, AND THE CHANGE IS RECENT. This
 * paragraph read "ON ARC TODAY THERE IS NOT [a tracker]" and said the v4 line has
 * nothing that funds one - correct when written, and correct of the HOOKLESS v4
 * line still: `ArgusV4FeeLocker.collect()` splits the quote side between treasury
 * and creator and BURNS the token side, `ArgusV4LaunchToken` has no transfer tax,
 * and nothing calls `ArgusV4RewardTracker.deposit`.
 *
 * THE HOOKED LINE FUNDS ONE. `ArgusV4HookedSplitter` carries a `dividendBps`
 * allocation and `_fundTracker` delivers it with a transfer plus `syncDeposit()`.
 * Measured on `JOAN` at head 19,676,281, the first launch in this system's
 * history with a live tracker: `dividendBps` 2500, `mode` 1 (QUOTE),
 * `payoutDecimals` 6, `totalShares` 2.689e26, 25 holders, all readable. Its
 * accumulator is empty only because the splitter has not been cranked yet, so
 * "no holder is owed anything" is a MEASUREMENT there and not a structural fact.
 */
export async function planDistribute(rpc, launch, ctx, holderReader) {
  const row = {
    kind: launch.kind,
    symbol: launch.symbol,
    token: launch.token,
    tracker: launch.tracker ?? launch.tokenTracker ?? null,
    action: "distribute",
  };
  // 🔴 REFUSE BEFORE REPORTING A FACT ABOUT CHAIN STATE THAT WAS NEVER READ.
  // `readTokenParts` now carries the outcome of every read beside its value, and
  // this is the consumer that made the collapse dangerous: with a failed
  // `rewardTracker()` arriving as `null`, the sentence below - a literal claim
  // that the chain says `address(0)` - printed with `ok: true`, no problem, and
  // exit 0. It is the same sentence as this report's own central finding, so
  // nobody reading the report could have caught it.
  const unread = launch.trackerUnreadable ?? launch.tokenTrackerUnreadable ?? null;
  if (unread) {
    return {
      ...row,
      ok: false,
      why:
        `the tracker address COULD NOT BE READ (${unread}), so whether this launch has a reward ` +
        `tracker is UNKNOWN. This is not "no tracker".`,
    };
  }
  if (line(launch.kind).hasRewardMode && launch.rewardModeUnreadable) {
    return {
      ...row,
      ok: false,
      why:
        `rewardMode() COULD NOT BE READ (${launch.rewardModeUnreadable}), and the payout units, the ` +
        `per-holder gas and the batch size all depend on it.`,
    };
  }
  if (!row.tracker) {
    return {...row, ok: true, act: false, why: "this launch has no reward tracker (tracker == address(0))"};
  }

  // ONE HARVEST, ONE PRICE (see {acceptedPrice}) - AND ON PORTAL #7, ONE PAYOUT
  // ASSET, WHICH IS NOT THE PAIRING QUOTE.
  //
  // 🔴 `payoutOf` RATHER THAN `quoteOf`, AND THE DIFFERENCE IS WHO GETS PAID. A
  // converting #7 launch is paired against ARGUS and its tracker pays `0x3600`:
  // holders are owed USDC, in USDC, at six decimals. Asked about the QUOTE, this
  // function would demand an ARGUS price for a payout that needs none, and then
  // refuse the payout below because the tracker "pays some other asset" - which
  // is the healthy state on every converting launch. The price gate, the payout
  // check and the scale all key on the asset a holder actually receives.
  const q = payoutOf(launch);
  if (!q.ok) return {...row, ok: false, why: q.why};
  const payPx = acceptedPrice(q, ctx);
  Object.assign(row, quoteFields(q));
  if (q.converts === true) row.paidInUsdcByConversion = true;
  if (!q.isGasToken) {
    if (!payPx) {
      return refusedForPrice(row, q, ctx, {
        step: "holder payout",
        action: "auto-pay this tracker's holders",
        byHand: "Every holder can still call withdraw() themselves, and distribute(address[]) is permissionless: pay batches by hand.",
      });
    }
    row.quotePrice = priceOnRow(payPx);
  }

  const [ts, hp] = await Promise.all([
    rpc.call(row.tracker, SEL.totalShares),
    rpc.call(row.tracker, SEL.heldPayout),
  ]);
  row.totalShares = ts.ok && ts.ret.length >= 66 ? word(ts.ret, 0) : null;
  row.heldPayout = hp.ok && hp.ret.length >= 66 ? word(hp.ret, 0) : null;

  // 🔴 THE PAYOUT SCALE IS READ FROM THE TRACKER, NOT DEFAULTED TO SIX.
  // `readOwed` took `payoutDecimals ?? 6` and NOTHING EVER SET IT - the field
  // was threaded from `keeper.mjs` through `holderReader` and was `undefined` on
  // every launch that has ever existed. The `6` was right for `0x3600` by luck,
  // and it is the same quantity whose two possible values are 1e12 apart:
  // `holders.mjs`'s own header calls that "a 1e12 error in whichever direction
  // it slipped". An assumption wearing a read's clothes on the exact field the
  // header warns about.
  //
  // Only asked where it can change the answer. A v3 payout is a native
  // `call{value:}` and always 18dp; an IN_KIND payout is the launch token's and
  // always 18dp. It is the QUOTE branch that depends on the payout asset.
  const scaleFromTracker = !line(launch.kind).owedIsNative18 && launch.rewardMode !== 2;
  let payoutDecimals = launch.payoutDecimals ?? null;
  if (scaleFromTracker) {
    const pd = await rpc.call(row.tracker, SEL.payoutDecimals);
    if (!pd.ok || pd.ret.length < 66) {
      return {
        ...row,
        ok: false,
        why:
          `payoutDecimals() COULD NOT BE READ (${pd.err ?? "short return"}), so the units every holder's ` +
          `balance is denominated in are UNKNOWN. Guessing is a 1e12 error in whichever direction it slips.`,
      };
    }
    payoutDecimals = Number(word(pd.ret, 0));
    row.payoutDecimals = payoutDecimals;
  }

  // 🔴 THE PRICE IS THE QUOTE'S, SO THE PAYOUT MUST BE IN THE QUOTE. On Portal
  // #6 the tracker's `payoutAsset` is set by the token from an address the
  // Portal passes, and BABYARGUS's answers ARGUS (measured). A tracker paying
  // anything else would be weighed at a price that is not its own, so it is
  // refused rather than assumed. Not asked on an IN_KIND tracker, which pays
  // the launch token and is refused on value below for its own reason.
  // 🔴 THE TRACKER MUST PAY WHAT THIS LAUNCH SAYS IT PAYS, and on a converting
  // #7 launch that check runs WITHOUT a price: the splitter froze
  // `trackerPayoutAsset` at launch and funds that asset, so a tracker answering
  // anything else means the two halves of one launch disagree about what a
  // holder receives - the `readSplitterTracker` defect in the other currency.
  if ((payPx || q.converts === true) && launch.rewardMode !== 2) {
    const pa = await rpc.call(row.tracker, SEL.payoutAsset);
    if (!pa.ok || pa.ret.length < 66) {
      return {...row, ok: false, why: `payoutAsset() COULD NOT BE READ (${pa.err ?? "short return"}), so which asset the accepted ${q.symbol} price would be weighing is UNKNOWN.`};
    }
    row.payoutAsset = addrWord(pa.ret, 0);
    if (row.payoutAsset !== q.asset.toLowerCase()) {
      return {
        ...row,
        ok: true,
        act: false,
        priceRefused: true,
        why:
          `this tracker pays ${row.payoutAsset}, ` +
          (q.converts === true
            ? `and this launch pays its holders in ${q.symbol} (${q.asset}), which its splitter froze at launch and ` +
              `is the asset it funds the tracker with. The two halves of one launch disagree about what a holder receives. `
            : `not the launch's quote ${q.symbol} (${q.asset}), and the only accepted price is ${q.symbol}'s. `) +
          `It will NOT auto-pay these holders; each can still withdraw() themselves.`,
      };
    }
  }

  const holders = await holderReader(row.tracker, {...launch, payoutDecimals});
  if (!holders.ok) return {...row, ok: false, why: holders.why};
  row.holderCount = holders.holders.length;

  // 🔴 A HOLDER WHOSE BALANCE COULD NOT BE READ WAS BEING FILTERED AWAY, AND THE
  // FILTER LOOKED LIKE ARITHMETIC. `readOwed` carefully records `owedRaw: null`
  // plus a `why` for every read that did not answer - and then every consumer
  // below starts `filter(h => h.owedRaw !== null && h.owedRaw > 0n)`, so an
  // unreadable holder leaves the calculation without leaving a trace, and a
  // tracker whose whole holder set was unreadable produced the sentence "no
  // holder is owed anything" with `ok: true` and exit 0.
  //
  // That is this file's own defect class, one function away from the refusal
  // written at the top of it for the tracker ADDRESS. It matters most on the
  // exact path this engagement opened: the wrong line's `withdrawableDividendOf`
  // sent to a v4 tracker reverts for EVERY holder, and the result is
  // indistinguishable from an honest zero.
  //
  // IT STILL PLANS THE PAYOUTS IT CAN MEASURE. Paying the holders that answered
  // is correct and safe whatever the others turn out to be owed, so the row
  // keeps its batches and its `act` - what changes is that the run cannot call
  // itself complete, and the sentence leads with the count rather than ending
  // with it. Measured on `JOAN` at head 19,676,281: 25 holders, 0 unreadable.
  const unreadable = holders.holders.filter((h) => h.owedRaw === null);
  row.unreadableHolders = unreadable.length;
  const incomplete = unreadable.length
    ? `${unreadable.length} of ${holders.holders.length} holders COULD NOT BE READ (${unreadable[0].address}: ` +
      `${unreadable[0].unreadable}), so what they are owed is UNKNOWN and they are absent from every count ` +
      `that follows. This is not "they are owed nothing". `
    : "";
  /** Marks a row incomplete when any holder went unmeasured, without hiding the rest of it. */
  const finish = (r) => (incomplete ? {...r, ok: false, why: incomplete + r.why} : r);

  if (!holders.comparableToGas) {
    // 🔴 IT WILL NOT DECIDE, BUT IT WILL STILL HAND OVER THE BATCH SIZE - SIZED
    // ON THE BOUND. Whoever pays these batches by hand needs a number, and the
    // number is NOT `MAX_BATCH`. An IN_KIND payout transfers the launch token,
    // which runs two `SHARE_SYNC_GAS`-capped share updates, so the structural
    // ceiling is 290,609 gas a holder and 200 of them need 58.2M against a 30M
    // block. Telling an operator "pay in-kind batches on a schedule you choose"
    // and leaving them to read `MAX_BATCH` off the contract is how they send a
    // batch that cannot fit and burns its whole gas failing.
    const owedAny = holders.holders.filter((h) => h.owedRaw !== null && h.owedRaw > 0n).length;
    const inKindPlan = batchPlan({
      holderCount: owedAny,
      perHolderGas: perHolderGasV4("IN_KIND"),
      sizingGas: perHolderSizingGasV4("IN_KIND"),
      fixedGas: GAS.v4.distributeFixedFork,
      maxBatch: 200,
    });
    return finish({
      ...row,
      ok: true,
      act: false,
      batch: inKindPlan,
      perHolderGas: perHolderGasV4("IN_KIND"),
      why:
        "RewardMode.IN_KIND: what holders are owed is denominated in the launched token, " +
        "and this tool has no price for it, so it will not decide a payout is worth its gas. " +
        `Pay in-kind batches on a schedule you choose - AT MOST ${inKindPlan.size} PER BATCH, not ` +
        `MAX_BATCH's 200: an in-kind payout runs two gas-capped setShare calls, so its structural ` +
        `ceiling is ${perHolderSizingGasV4("IN_KIND")} gas a holder and 200 of them need ` +
        `${inKindPlan.maxBatchGas} against a 30,000,000 block. Or fund the tracker in QUOTE mode.`,
      holders: holders.holders,
    });
  }

  const owedQuote = holders.holders
    .filter((h) => h.owedRaw !== null && h.owedRaw > 0n)
    .map((h) => ({...h, owedNative18: toNative18(h.owedRaw, holders.scale)}));
  // ONE PRICE: on a non-gas launch what each holder is owed is weighed in USDC
  // at the accepted price, and the quote figure is kept beside it. On the gas
  // token the two are the same number and nothing changes.
  const withNative =
    payPx === null
      ? owedQuote
      : owedQuote.map((h) => ({...h, owedQuote18: h.owedNative18, owedNative18: valueX18(h.owedNative18, payPx.usdcPerQuoteX18)}));

  // Reached only when the payout is comparable to gas, i.e. v3 or v4 QUOTE.
  //
  // 🔴 THE GAS LINE IS A TABLE FIELD, AND THE HOOKED LINE IS ON THE v4 ONE
  // BECAUSE IT PAYS THROUGH THE SAME CONTRACT. `ArgusV4HookedPortal` clones the
  // same `ArgusV4LaunchToken`, which clones the same `ArgusV4RewardTracker`, so
  // `distribute(address[])` on a hooked launch executes the identical code these
  // figures were measured against. Under the old string test it would have been
  // priced at the v3 per-holder cost and batched against the wrong ceiling.
  const gasLine = line(launch.kind).perHolderGasLine;
  const perHolder = gasLine === "v4" ? perHolderGasV4("QUOTE", true) : GAS.v3.distributePerHolder;
  // For these two the sizing figure and the price coincide, and that is a
  // measured property rather than a convenience - see `perHolderSizingGasV4`.
  const sizingGas = gasLine === "v4" ? perHolderSizingGasV4("QUOTE", true) : GAS.v3.distributePerHolder;

  const {pay, skip, costPerHolder} = selectPayable(withNative, {
    perHolderGas: perHolder,
    gasPriceWei: ctx.gasPriceWei,
    minMultiple: ctx.minPayoutMultiple,
  });

  const plan = batchPlan({
    holderCount: pay.length,
    perHolderGas: perHolder,
    sizingGas,
    fixedGas: gasLine === "v4" ? GAS.v4.distributeFixedFork : 21_000n,
    maxBatch: 200,
  });

  row.pay = pay;
  row.skip = skip;
  row.costPerHolder = costPerHolder;
  row.batch = plan;
  row.perHolderGas = perHolder;
  // Empty on the gas token. On any other quote, the price every holder was weighed at.
  const note = payPx ? `, weighed in USDC at 1 ${q.symbol} = ${usdc(payPx.usdcPerQuoteX18, 8)} USDC` : "";

  if (pay.length === 0) {
    return finish({
      ...row,
      ok: true,
      act: false,
      why:
        withNative.length === 0
          ? "no holder is owed anything"
          : `${withNative.length} holders are owed something, none above ${ctx.minPayoutMultiple}x the ${usdc(costPerHolder)} USDC it costs to pay one` + note,
    });
  }

  // The batches, and a simulation of the first one so a plan that would revert
  // is a plan that says so.
  const batches = [];
  for (let i = 0; i < pay.length; i += plan.size) {
    batches.push(pay.slice(i, i + plan.size).map((h) => h.address));
  }
  const sel = line(launch.kind).distributeSel;
  const first = sel + encAddrArray(batches[0]);
  const sim = await rpc.call(row.tracker, first, SIM_FROM);
  if (!sim.ok) return {...row, ok: false, why: `the first batch reverts in simulation: ${sim.err}`};
  const est = await rpc.estimateGas(row.tracker, first, SIM_FROM);
  row.firstBatchGas = est.ok ? est.gas : null;
  row.firstBatchEstimateError = est.ok ? null : est.err;

  return finish({
    ...row,
    ok: true,
    act: true,
    why: `${pay.length} holders clear the bar, in ${batches.length} batch(es) of at most ${plan.size} (${plan.binding} binds)` + note,
    batches,
    calldata: batches.map((b) => sel + encAddrArray(b)),
  });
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
  if (!line(launch.kind).hasSyncDeposit) {
    return {...row, ok: true, act: false, why: "v3 trackers have no syncDeposit()"};
  }
  // Same refusal as `planDistribute`, for the same reason: an unread tracker is
  // not an absent tracker.
  if (launch.trackerUnreadable) {
    return {
      ...row,
      ok: false,
      why: `the tracker address COULD NOT BE READ (${launch.trackerUnreadable}); this is not "no tracker".`,
    };
  }
  if (!tracker) return {...row, ok: true, act: false, why: "this launch has no reward tracker"};

  const sim = await rpc.call(tracker, SEL.syncDeposit, SIM_FROM);
  if (!sim.ok) {
    // 🔴 ONE REVERT IS THE ORDINARY ANSWER. EVERY OTHER REVERT IS A PROBLEM.
    //
    // This line used to report ALL of them as "nothing unaccounted", `ok: true`,
    // exit 0 - so `NothingDeposited()`, a reentrancy guard tripping, a custom
    // error nobody has ever seen and a bare revert with no data at all produced
    // four identical rows. The discriminator existed in three forms and none was
    // used: the tracker declares `NothingDeposited()`, the revert bytes were
    // already being stored in `row.revert`, and `describeRevert` was imported
    // into `keeper.mjs` and never called.
    //
    // MATCHED ON THE SELECTOR, NEVER ON MESSAGE TEXT - `sweep.mjs`'s rule and
    // `lib/rpc.mjs`'s, and the selector is COMPUTED from the signature rather
    // than pasted, so a renamed error breaks the match loudly instead of
    // silently widening it.
    if (sim.data && sim.data.startsWith(NOTHING_DEPOSITED)) {
      return {
        ...row,
        ok: true,
        act: false,
        why: "nothing unaccounted (the tracker answered NothingDeposited())",
        revert: sim.data,
        revertKind: "NothingDeposited",
      };
    }
    const d = describeRevert(sim.data);
    return {
      ...row,
      ok: false,
      why:
        `syncDeposit() reverted with ${d.text}, which is NOT NothingDeposited() ` +
        `(${NOTHING_DEPOSITED}). Whether anything is unaccounted at this tracker is UNKNOWN.`,
      revert: sim.data,
      revertKind: d.kind,
    };
  }
  const amount = word(sim.ret, 0);
  const est = await rpc.estimateGas(tracker, SEL.syncDeposit, SIM_FROM);
  const cost = est.ok ? est.gas * BigInt(ctx.gasPriceWei) : null;
  // ONE HARVEST, ONE PRICE (see {acceptedPrice}). On a non-gas launch the
  // accounting crank waits for an accepted price like every other step, and is
  // refused with the same sentence without one. With one it is decided exactly
  // as on a USDC launch - which is with no worth-it test at all: a tracker is
  // accounted for any amount, on every line, because nobody can be paid what it
  // has not accounted.
  //
  // THE PAYOUT ASSET, NOT THE PAIRING QUOTE, for {planDistribute}'s reason: a
  // converting Portal #7 tracker holds USDC that no holder can be paid until
  // this runs, and an ARGUS price has nothing to do with it.
  const q = payoutOf(launch);
  if (!q.ok) return {...row, ok: false, why: q.why};
  let priced = "";
  if (!q.isGasToken) {
    const syncPx = acceptedPrice(q, ctx);
    if (!syncPx) {
      return refusedForPrice({...row, amount, gas: est.ok ? est.gas : null, cost}, q, ctx, {
        step: "accounting crank",
        action: "auto-crank syncDeposit()",
        byHand: `${amount} payout units are unaccounted; syncDeposit() is permissionless: crank it by hand.`,
      });
    }
    Object.assign(row, quoteFields(q), {quotePrice: priceOnRow(syncPx)});
    priced = ` (${q.symbol} has an accepted price, 1 ${q.symbol} = ${usdc(syncPx.usdcPerQuoteX18, 8)} USDC; this crank has no worth-it test on any launch)`;
  }
  return {
    ...row,
    ok: true,
    act: true,
    amount,
    gas: est.ok ? est.gas : null,
    cost,
    why: `${amount} unaccounted payout units are sitting in the tracker and no holder can be paid them until this runs${priced}`,
    calldata: SEL.syncDeposit,
  };
}

/**
 * THE SECOND CRANK STAGE, WHICH EXISTS ONLY ON THE HOOKED LINE.
 *
 * 🔴 `collect()` DELIVERS NOTHING ON THIS LINE. `ArgusV4HookedLocker` harvests
 * the position and then `_forward()`s its whole balance to the SPLITTER - and
 * there it sits. Nothing is split, burned, paid to the creator, paid to the
 * treasury, sent to the reward tracker or added back as liquidity until
 * `ArgusV4HookedSplitter.distribute()` runs, and nothing calls it on its own. A
 * keeper that cranked `collect()` and stopped would print a healthy harvest,
 * with a gas cost and a value and `act: true`, having moved the money one hop
 * and left it one hop short of everybody it is owed to. On the other two lines
 * `collect()` splits and pays inside the same transaction, which is why there
 * was no such stage to miss.
 *
 * 🔴 AND `(0, 0)` MEANS THREE DIFFERENT THINGS, WHICH IS THIS TOOL'S OWN DEFECT
 * CLASS SITTING IN THE RETURN VALUE OF THE FUNCTION IT WANTS TO CALL. Read
 * against `ArgusV4HookedSplitter.distribute()`:
 *
 *   1. `if (!rangeBound) return (0, 0);` - the splitter has never been bound to
 *      a tick range, so it can do NOTHING, now or on any later tick. Everything
 *      the locker forwards to it is stuck until somebody binds it.
 *   2. nothing unaccounted and no parked principal - the ordinary "nothing to
 *      do", and the only one of the three that is not a problem.
 *   3. ONLY a parked principal to retry. `pendingPrincipal*` is spent by the
 *      call while `c.quote6`/`c.token18` carry the NEW revenue, so a crank that
 *      exists solely to re-attempt a liquidity add that failed earlier returns
 *      `(0, 0)` AND DOES REAL WORK. It is the only thing that ever moves
 *      undelivered principal.
 *
 * The simulation cannot tell those apart, so the two state reads that can are
 * made FIRST and each outcome gets its own row and its own sentence. Deciding on
 * the simulated return alone would hold case 3 forever - a harvest sitting in
 * `pendingPrincipal` while every run printed "nothing to do" - which is the
 * shape of the amnesiac deployer walk this tool already had once.
 */
export async function planSplitterDistribute(rpc, launch, ctx) {
  const L = line(launch.kind);
  const splitter = launch.splitter ?? null;
  const row = {
    kind: launch.kind,
    symbol: launch.symbol,
    token: launch.token,
    splitter,
    action: "splitter-distribute",
  };
  if (!L.hasSplitterStage) {
    return {
      ...row,
      ok: true,
      act: false,
      why: `a ${launch.kind} launch has no splitter; collect() splits and pays in the same transaction`,
    };
  }
  // A hooked launch with no splitter address is not a hooked launch with nothing
  // to do. `readLaunch` either read every word of the struct or refused the
  // launch outright, so `null` here means `address(0)` ON CHAIN - and a Portal
  // cannot have completed a launch without one.
  if (!splitter) {
    return {
      ...row,
      ok: false,
      why:
        `this is a ${launch.kind} launch and the pad's launches() struct gave splitter == address(0). ` +
        `The locker forwards every fee this launch earns to that address, so where its revenue goes is ` +
        `UNKNOWN and no crank can be planned for it.`,
    };
  }
  // The splitter's quote leg is in the LAUNCH's quote. See {planCollect}.
  const q = quoteOf(launch);
  if (!q.ok) return {...row, ok: false, why: q.why};
  Object.assign(row, quoteFields(q));

  const [rb, pq, pt] = await Promise.all([
    rpc.call(splitter, SEL.rangeBound),
    rpc.call(splitter, SEL.pendingPrincipalQuote6),
    rpc.call(splitter, SEL.pendingPrincipalToken18),
  ]);
  if (!rb.ok || rb.ret.length < 66) {
    return {
      ...row,
      ok: false,
      why: `rangeBound() unreadable: ${rb.err ?? "short return"}. Whether this splitter can do anything at all is UNKNOWN.`,
    };
  }
  row.rangeBound = word(rb.ret, 0) === 1n;
  if (!row.rangeBound) {
    return {
      ...row,
      ok: false,
      act: false,
      why:
        `🔴 THIS SPLITTER'S RANGE IS NOT BOUND. distribute() returns (0,0) immediately and does nothing - ` +
        `the SAME return it gives when there is genuinely nothing to do, which is why this is a reported ` +
        `problem rather than a quiet hold. Everything the locker forwards here accumulates and cannot be ` +
        `split, paid or burned until bindRange() is called. A keeper cannot fix it: it is a launch whose ` +
        `wiring did not finish.`,
    };
  }
  if (!pq.ok || pq.ret.length < 66 || !pt.ok || pt.ret.length < 66) {
    return {
      ...row,
      ok: false,
      why:
        `pendingPrincipal could not be read (quote6: ${pq.ok ? "short return" : pq.err}, ` +
        `token18: ${pt.ok ? "short return" : pt.err}). A crank that only retries parked principal RETURNS ` +
        `(0,0) while doing real work, so without these two a zero simulation cannot be told apart from ` +
        `"nothing to do".`,
    };
  }
  row.pendingPrincipalQuote6 = word(pq.ret, 0);
  row.pendingPrincipalToken18 = word(pt.ret, 0);

  const sim = await rpc.call(splitter, SEL.splitterDistribute, SIM_FROM);
  if (!sim.ok) return {...row, ok: false, why: `distribute() simulation reverted: ${sim.err}`, revert: sim.data};
  if (sim.ret.length < 2 + 64 * 2) {
    return {...row, ok: false, why: `distribute() returned ${(sim.ret.length - 2) / 64} words, expected 2`};
  }
  // NAMED LEGS, NOT POOL-ORDERED. The splitter returns
  // `(uint256 quoteUsdc6, uint256 tokenAmount18)`, so there is no
  // `quoteIsToken0` question here - unlike `collect()`, whose `(amount0,
  // amount1)` is the POOL's ordering and is wrong by 1e12 if the side is
  // guessed. Two functions on the same launch, two different conventions.
  // `quoteUsdc6` keeps the ABI's name; on Portal #6 it is in the launch's own
  // quote decimals, which is what the scale below uses.
  row.quoteUsdc6 = word(sim.ret, 0);
  row.tokenAmount18 = word(sim.ret, 1);
  row.quoteNative18 = toNative18(row.quoteUsdc6, q.decimals);

  const est = await rpc.estimateGas(splitter, SEL.splitterDistribute, SIM_FROM);
  if (!est.ok) return {...row, ok: false, why: `distribute() estimateGas failed: ${est.err}`};
  row.gas = est.gas;

  const hasPrincipal = row.pendingPrincipalQuote6 > 0n || row.pendingPrincipalToken18 > 0n;
  if (row.quoteUsdc6 === 0n && row.tokenAmount18 === 0n && !hasPrincipal) {
    return {
      ...row,
      ok: true,
      act: false,
      cost: est.gas * BigInt(ctx.gasPriceWei),
      why: "nothing unaccounted at this splitter, and no parked principal to retry",
    };
  }

  // ONE HARVEST, ONE PRICE (see {acceptedPrice}). Past this line the splitter
  // has something to do, and on a non-gas launch whether to spend gas on it is
  // decided at the price the collect was decided at, or refused with the
  // collect's sentence. Nothing-to-do above needs no price and gets none.
  const splitPx = acceptedPrice(q, ctx);
  if (!q.isGasToken && !splitPx) {
    return refusedForPrice({...row, cost: est.gas * BigInt(ctx.gasPriceWei)}, q, ctx, {
      step: "split",
      action: "auto-crank this splitter",
      byHand:
        `It holds ${inQuote(row.quoteNative18, q)} + ${row.tokenAmount18} token units unaccounted and ` +
        `${inQuote(toNative18(row.pendingPrincipalQuote6, q.decimals), q)} + ${row.pendingPrincipalToken18} ` +
        `token units of parked principal. distribute() is permissionless: crank it by hand.`,
    });
  }
  let splitPriced = "";
  if (splitPx) {
    const val = valuationOf({quoteNative18: row.quoteNative18, tokenRaw18: row.tokenAmount18, q, symbol: launch.symbol, ctx});
    Object.assign(row, val.fields, {quotePrice: priceOnRow(splitPx)});
    splitPriced = `, in USDC. priced: ${splitPx.why}.${val.text ? ` ${val.text}` : ""}`;
  }

  if (row.quoteUsdc6 === 0n && row.tokenAmount18 === 0n) {
    // CASE 3, the one a return-value-only reading holds forever.
    return {
      ...row,
      ok: true,
      act: true,
      cost: est.gas * BigInt(ctx.gasPriceWei),
      // Carried so the PRE-SEND recheck can tell this crank apart from a
      // revenue-driven one. Both simulate to (0,0) at that point - see
      // `recheckVerdict`, which cannot re-read `pendingPrincipal` and must not
      // pretend the two are one case.
      principalOnly: true,
      why:
        `no NEW revenue, but ${inQuote(toNative18(row.pendingPrincipalQuote6, q.decimals), q)} and ` +
        `${row.pendingPrincipalToken18} token units of PRINCIPAL are parked from a liquidity add that ` +
        `failed earlier, and re-running distribute() is the only thing that ever moves them. It returns ` +
        `(0,0) while doing so, which is why this row is not "nothing to do".`,
      calldata: SEL.splitterDistribute,
    };
  }

  // The quote leg in USDC: the same number on the gas token, converted at the
  // accepted price on any other quote. Never one quote unit as one USDC.
  const splitValue18 = splitPx ? row.quoteValueUsdc18 : row.quoteNative18;
  const d = collectDecision({
    quoteValueNative18: splitValue18,
    gasEstimate: est.gas,
    gasPriceWei: ctx.gasPriceWei,
    // 🔴 STALENESS IS DELIBERATELY NOT A TRIGGER HERE. `--max-idle` is derived
    // from a locker's own `FeesCollected` history; the splitter emits
    // `Distributed`, a different event whose cadence this tool has not measured.
    // Passing `null` disables that branch rather than reusing a number measured
    // somewhere else, which is the borrowed constant `economics.mjs` exists to
    // refuse.
    secondsSinceLastCollect: null,
    gasBudgetMultiple: ctx.gasBudgetMultiple,
  });
  // The token leg does not trigger here, exactly as for `collect()` - but it is
  // NOT burned, it is allocated across burn, dividend and liquidity. So a
  // splitter holding only tokens is real work this tool declines to decide on
  // value, and the row says that rather than reading as "nothing accrued". On a
  // priced non-gas launch the token leg's two-hop USDC figure is on the row.
  const why =
    row.quoteUsdc6 === 0n
      ? splitPx
        ? `no QUOTE unaccounted, but ${row.tokenAmount18} token units are` +
          (row.tokenValueUsdc18 !== undefined ? `, worth ${usdc(row.tokenValueUsdc18)} USDC by two hops` : "") +
          `. The trigger is quote-only, as on a USDC launch; not decided on value. distribute() would allocate ` +
          `them across burn, dividend and liquidity. Priced: ${splitPx.why}.`
        : `no QUOTE unaccounted, but ${row.tokenAmount18} token units are, and this tool has no price for ` +
          `them. Not decided on value; distribute() would allocate them across burn, dividend and liquidity.`
      : d.reason + splitPriced;
  return {...row, ok: true, act: d.act, why, value: d.value, cost: d.cost, calldata: SEL.splitterDistribute};
}

/**
 * WHAT IS PARKED FOR THE CREATOR ON PORTAL #6: REPORTED, AND NEVER CLAIMED.
 *
 * 🔴 THIS PLANS NO CALL. IT IS A READ-ONLY ROW, AND THAT IS THE RULING.
 * The keeper does not claim CREATOR shares. Creators claim their own, from the
 * site. So this function measures what is parked and says so, and it NEVER
 * returns `act: true` and NEVER returns calldata. `creator-claim` is not in
 * {SENDABLE}, the only list of actions the broadcaster will send; the sender
 * refuses such a row on sight even if one were forged; and no flag or scope
 * turns either of those back on. Three layers, because one that can be edited
 * out in a hurry is not a ruling, it is a preference.
 *
 * 🔴 WHY THE ROW EXISTS AT ALL, RATHER THAN NOTHING. On #6 the creator's quote
 * share is CREDITED, not pushed: `ArgusV4HookedSplitter6` books it with
 * `_accrueQuote(creator, …)` into `claimableQuote6[creator]` and pays it only
 * through `claim(address account)`, which has no caller check and pays
 * `account` and nobody else. Money therefore SITS there until the creator
 * fetches it, and an operator who cannot see it cannot tell a creator it is
 * waiting. This row is how they see it. It is not work the keeper will do, so
 * it is counted in neither `wouldSend` nor any total of what this run is worth.
 *
 * GATED ON THE SHAPE, NOT ON THE SELECTOR. The in-tree #5 splitter declares
 * `claim(address)` too, and it is NOT asked: a launch decoded at any shape
 * without a quote word gets an inert row and not one call, so Portals #1 to #5
 * read exactly as before.
 *
 * WEIGHED LIKE A HOLDER PAYOUT, THOUGH NOBODY ACTS ON THE ANSWER: one account,
 * against `minPayoutMultiple` times what a claim costs - the `selectPayable`
 * rule {planDistribute} uses - priced from the claim's own simulation and gas
 * estimate. The simulation is also the measurement: the claim RETURNS what it
 * would pay, as `collect()` does. Only the quote leg is valued; a parked token
 * leg rides along unpriced. The bar is kept because it is the honest way to
 * tell a creator whether fetching this share is worth their gas today.
 *
 * THREE REFUSALS COME BEFORE ANY VALUE:
 *   - a quote whose scale is unknown ({quoteOf}): `ok: false`;
 *   - a creator that is a reward tracker whose payout asset is not this quote
 *     (IN_KIND, NONE, or QUOTE paid in another asset): `ok: false`. On #6 a
 *     claim is an ERC-20 transfer, which such a tracker accepts and can never
 *     pay out, so claiming would destroy the share this plan exists to
 *     deliver. Parked, it is at least still in the splitter;
 *   - a quote that is not Arc's gas token AND has no solid USDC price
 *     (`ctx.quotePrice` absent or refused): `ok: true`, `act: false`, tagged
 *     REFUSED in the report - {planCollect}'s rule, because "worth its gas"
 *     would compare two currencies. With a solid price the claim is weighed in
 *     USDC on the same bar as a USDC claim.
 */
export async function planCreatorClaim(rpc, launch, ctx) {
  const splitter = launch.splitter ?? null;
  // `reportOnly` is on the row from the first line, before anything is read, so
  // EVERY exit from this function carries it: there is no branch, however early
  // it returns, that produces a creator-claim row the report could mistake for
  // work. The report tags these `read-only` and the sender refuses them.
  const row = {kind: launch.kind, symbol: launch.symbol, token: launch.token, splitter, action: "creator-claim", reportOnly: true};
  const S = launch.launchWords === undefined ? null : shape(launch.kind, launch.launchWords);
  if (!S || S.quoteAssetWord === null) {
    return {...row, ok: true, act: false, why: "not a Portal #6 launch: no creator share is credited here, so there is nothing parked to report"};
  }
  if (!splitter) {
    return {
      ...row,
      ok: false,
      act: false,
      why: "this Portal #6 launch's struct gave splitter == address(0), so there is nowhere to claim the creator's share from",
    };
  }
  const q = quoteOf(launch);
  if (!q.ok) return {...row, ok: false, act: false, why: q.why};
  Object.assign(row, quoteFields(q));

  // WHO IS BEING PAID, AND WHETHER PAYING THEM DELIVERS ANYTHING. From
  // {inspectCreatorRoute}, which already read `creator()` off this splitter
  // and probed it. A route that was not measured is not "an EOA".
  const route = ctx.creatorRoute ?? null;
  if (!route || !route.creator) {
    return {
      ...row,
      ok: false,
      act: false,
      why:
        `the creator of this splitter COULD NOT BE ESTABLISHED (${route?.why ?? "its creator route was not measured"}), ` +
        `so there is no account to claim for`,
    };
  }
  const creator = route.creator;
  row.creator = creator;
  row.creatorRoute = route.route ?? null;
  if (route.creatorIsRewardTracker) {
    const payout = route.creatorPayoutAsset ?? null;
    // AGAINST WHAT THIS LAUNCH PAYS, NOT AGAINST ITS PAIRING QUOTE: on a
    // converting Portal #7 launch the creator's share arrives as USDC, so a
    // tracker that pays USDC can pay it on and one that pays the quote cannot.
    const pq = payoutOf(launch);
    const sameAsset = payout !== null && pq.ok && payout.toLowerCase() === pq.asset.toLowerCase();
    if (route.creatorRewardMode !== 1 || !sameAsset) {
      return {
        ...row,
        ok: false,
        act: false,
        why:
          `🔴 THE CREATOR IS A REWARD TRACKER THAT CANNOT PAY THIS OUT (${creator}, mode=${route.creatorRewardMode}, ` +
          `pays ${payout ?? "an unreadable asset"}). On Portal #6 claim(address) is an ERC-20 transfer of ${q.symbol}, ` +
          `which that tracker accepts and has no path to pay to anyone, so claiming would destroy the creator's ` +
          `share. This keeper claims no creator share on any launch, so it was never going to send this one; ` +
          `what is different HERE is that nobody should, which is why this row does not point the creator at ` +
          `the site either. Parked in claimableQuote6 it is at least still in the splitter.`,
      };
    }
  }

  const data = SEL.claimFor + encAddr(creator);
  const sim = await rpc.call(splitter, data, SIM_FROM);
  if (!sim.ok) {
    if (sim.data && sim.data.startsWith(NOTHING_TO_CLAIM)) {
      return {
        ...row,
        ok: true,
        act: false,
        why: "nothing is parked for the creator (the splitter answered NothingToClaim())",
        revertKind: "NothingToClaim",
      };
    }
    const d = describeRevert(sim.data);
    return {
      ...row,
      ok: false,
      act: false,
      why:
        `claim(${creator}) reverts in simulation with ${d.text}, which is NOT NothingToClaim() ` +
        `(${NOTHING_TO_CLAIM}): what is parked for the creator cannot be delivered by this call`,
      revert: sim.data,
    };
  }
  // 🔴 PORTAL #7's CLAIM RETURNS THREE WORDS, AND THE THIRD IS THE ONE A
  // CONVERTING LAUNCH IS ACTUALLY PAID IN. `claim(address)` keeps #6's selector
  // and APPENDS `usdcOut6`, so a reader that decodes two words still reads the
  // first two correctly - and silently misses the creator's entire entitlement
  // on every converting launch, where the quote leg is zero and the USDC leg is
  // not. The count comes from the launch's Portal revision rather than from the
  // return's length, so a #7 splitter answering two words is a refusal.
  const wantWords = launch.portalRevision === 7 ? 3 : 2;
  if (sim.ret.length < 2 + 64 * wantWords) {
    return {...row, ok: false, act: false, why: `claim(address) returned ${(sim.ret.length - 2) / 64} words, expected ${wantWords}`};
  }
  row.claimWords = wantWords;
  // Named legs, `(amountUsdc6, amount18)`: the first is in the launch's own
  // quote decimals whatever its ABI name says, as on the splitter row.
  row.quoteUsdc6 = word(sim.ret, 0);
  row.tokenAmount18 = word(sim.ret, 1);
  row.quoteNative18 = toNative18(row.quoteUsdc6, q.decimals);
  // The third bucket, at six decimals whatever the pairing quote is: USDC.
  row.usdcOut6 = wantWords === 3 ? word(sim.ret, 2) : 0n;
  row.usdcValue18 = toNative18(row.usdcOut6, FIXED_QUOTE.decimals);

  const est = await rpc.estimateGas(splitter, data, SIM_FROM);
  if (!est.ok) return {...row, ok: false, act: false, why: `claim(address) estimateGas failed: ${est.err}`};
  row.gas = est.gas;
  const cost = est.gas * BigInt(ctx.gasPriceWei);

  // 🔴 NOT THE GAS TOKEN: the parked share is valued in USDC at
  // `ctx.quotePrice`, against the same `selectPayable` bar, or left unvalued
  // exactly as before when there is no solid price. {planCollect} gives the
  // rule and it is unchanged. What the figure is FOR has changed:
  // `claim(address)` pays the creator's credited share IN THE QUOTE, whoever
  // sends it, and the sender is never this keeper. The number is here to tell
  // an operator, and through them the creator, what is waiting - BOTH legs of it,
  // because a converting #7 creator is often owed USDC and nothing else.
  let owedNative18 = row.quoteNative18 + row.usdcValue18;
  let priced = "";
  let inUsdc = "";
  if (!q.isGasToken) {
    const px = ctx.quotePrice ?? null;
    const val = valuationOf({quoteNative18: row.quoteNative18, tokenRaw18: row.tokenAmount18, q, symbol: launch.symbol, ctx});
    Object.assign(row, val.fields);
    if (px) row.quotePrice = priceOnRow(px);
    // 🔴 A CONVERTING #7 CLAIM NEEDS NO PAIRING-QUOTE PRICE WHEN THE ONLY THING
    // PARKED IS USDC, and that is the ORDINARY state of one: the quote shares
    // were converted, the creator's entitlement is `claimableUsdc6`, and USDC
    // against gas is one currency. The refusal below is about a QUOTE leg, so it
    // must fire only when there is one to weigh.
    const usdcOnly = row.quoteUsdc6 === 0n && row.usdcOut6 > 0n;
    if ((!px || !px.ok) && !usdcOnly) {
      const noPrice = px
        ? `and no price between them could be established: ${px.why}`
        : "and this keeper has no price between them";
      return {
        ...row,
        ok: true,
        act: false,
        // What the report tags REFUSED: withheld for want of a price, which is
        // not the same row as one that simply found nothing to do.
        priceRefused: true,
        cost,
        why:
          `this launch trades against ${q.symbol} (${q.asset}), not Arc's gas token, so "is this share worth ` +
          `fetching" would compare two assets ${noPrice}, and this row will not put a USDC figure on it. ` +
          `${inQuote(row.quoteNative18, q)} + ${row.tokenAmount18} token units are parked for ${creator}, and a ` +
          `claim costs ${usdc(cost)} USDC of gas. The keeper does not claim it: the creator claims it themselves ` +
          `from the site, and claim(address) pays them whoever sends it.` +
          (val.text ? ` (${val.text})` : ""),
      };
    }
    owedNative18 = row.quoteValueUsdc18;
    // A quote leg that was not priced (the USDC-only case above) contributes
    // nothing rather than a number nobody derived.
    if (owedNative18 === undefined) owedNative18 = 0n;
    owedNative18 += row.usdcValue18;
    inUsdc = ` (${usdc(owedNative18)} USDC)`;
    priced =
      px && px.ok
        ? ` Priced: ${px.why}. ${val.text}`
        : ` The creator's parked USDC needs no ${q.symbol} price: USDC against gas is one currency.`;
  }
  if (row.quoteUsdc6 === 0n && row.usdcOut6 === 0n) {
    return {
      ...row,
      ok: true,
      act: false,
      cost,
      why: q.isGasToken
        ? `no QUOTE is parked for the creator, but ${row.tokenAmount18} token units are, and this tool has no ` +
          `price for them. Not decided on value.`
        : `no QUOTE and no USDC is parked for the creator, but ${row.tokenAmount18} token units are, and the ` +
          `trigger is quote-only, as on a USDC launch. Not decided on value.${priced}`,
    };
  }

  const {pay, costPerHolder} = selectPayable([{address: creator, owedNative18}], {
    perHolderGas: est.gas,
    gasPriceWei: ctx.gasPriceWei,
    minMultiple: ctx.minPayoutMultiple,
  });
  // 🔴 BOTH ENDINGS ARE `act: false` AND NEITHER CARRIES CALLDATA. The bar is
  // kept because it says something true to the person who will act on this -
  // whether fetching the share is worth their own gas today - and it decides
  // nothing the keeper does. No branch below returns a call to make.
  if (pay.length === 0) {
    return {
      ...row,
      ok: true,
      act: false,
      cost,
      why:
        `${inQuote(row.quoteNative18, q)}${inUsdc} is parked for the creator ${creator}, under ${ctx.minPayoutMultiple}x ` +
        `the ${usdc(costPerHolder)} USDC of gas a claim costs, the bar a holder payout is held to. The keeper does not ` +
        `claim it at any size: the creator claims it themselves from the site.${priced}`,
    };
  }
  return {
    ...row,
    ok: true,
    act: false,
    cost,
    why:
      `${inQuote(row.quoteNative18, q)}${inUsdc} is WAITING for the creator ${creator}, at least ${ctx.minPayoutMultiple}x ` +
      `the ${usdc(costPerHolder)} USDC of gas a claim costs, so it is worth fetching. The keeper does not claim it: the ` +
      `creator claims it themselves from the site, and claim(address) pays them whoever sends it.${priced}`,
  };
}

// ----------------------------------------------------- PORTAL #7: convert --

/**
 * THE LEAST USDC THIS CONVERSION MAY ACCEPT.
 *
 * 🔴 `minOut` IS THE ONLY THING STANDING BETWEEN A CONVERSION AND A SANDWICH,
 * AND A KEEPER THAT PASSES ZERO HAS REMOVED IT. `ArgusV4HookedSplitter7.convert`
 * is keeper-only precisely because `minOut` means nothing if a stranger can pass
 * zero; the cap and the route ceiling bound what a stolen key can lose per
 * window, and this number is what keeps an honest key from losing it too.
 *
 * FOUR TERMS, AND ONLY ONE OF THEM IS A TOLERANCE:
 *
 *   1. THE SURCHARGE, from the FROZEN ROUTE. The converter does not sell
 *      `amountIn`: it sells `(received - 1) * BPS / (BPS + surchargeBps)` and
 *      keeps the rest as the buffer the quote's own sell tax is charged against
 *      (`ArgusUsdcConverter.sol:182`). This mirrors that line exactly, including
 *      the `- 1`, because a `minOut` derived from `amountIn` would be asking for
 *      the proceeds of a larger sale than the one that will happen.
 *   2. THE POOL FEE, from the frozen route. A 1% tier keeps 1% of the input.
 *      🔴 THIS TERM IS NOT IN THE BRIEF, and leaving it out is not conservative -
 *      it is unreachable: at the seeded (v3, 1%) tier the realised amount is
 *      about 1% below the mid-price value before slippage is considered at all,
 *      so every conversion would revert `BelowMinOut`, park, and wait for the
 *      seven-day in-kind fallback. Deviation recorded in the handoff.
 *   3. THE REFERENCE PRICE, `lib/price.mjs`: the deepest USDC pool, three reads
 *      ten blocks apart agreeing within 500 bps, not stale, and the LOWEST of
 *      the three - already the conservative side for this use.
 *   4. THE SLIPPAGE ALLOWANCE, the only policy number here, and what it pays for
 *      is PRICE IMPACT: the reference price is the mid, and a sale walks the
 *      book down from it.
 *
 * 🔴 CHECKED AGAINST A MEASUREMENT RATHER THAN CHOSEN. SPEC_PORTAL7 §6.3's M2
 * handed the REAL converter the ARGUS route's whole ceiling, 280,000 ARGUS, at
 * block 20,371,900: it spent 279,999.99 (sale plus surcharge), realised 368.56
 * USDC, and moved the price 0.99%. At that block's spot of 0.0013496 USDC this
 * function returns 366.70 USDC at the default 100 bps - about 50 bps under what
 * the pool actually paid, which is the average impact of a sale that size. So
 * the default clears the WORST case this route can produce in one window, and a
 * conversion below the ceiling clears it by more. `keeper.test.mjs` pins those
 * numbers; `--convert-slippage` is the flag if a route ever needs more.
 *
 * A conversion that misses `minOut` costs gas and changes nothing: the splitter
 * catches it, emits `ConversionFailed`, and the queue waits for the next run.
 */
export function deriveMinOut({amountIn, surchargeBps, fee, usdcPerQuoteX18, quoteDecimals, slippageBps}) {
  const amount = BigInt(amountIn);
  const slip = BigInt(slippageBps);
  const s = BigInt(surchargeBps);
  const f = BigInt(fee);
  const px = BigInt(usdcPerQuoteX18);
  if (slip < 0n || slip >= BPS) {
    return {ok: false, why: `a slippage allowance of ${slip} bps is not a tolerance: it is the whole trade`};
  }
  if (px <= 0n) return {ok: false, why: "the reference price is zero, and nothing can be derived from it"};
  // The converter refuses `received < 2` (`AmountTooSmall`), and the `- 1` below
  // is its own.
  if (amount < 2n) {
    return {ok: false, why: `${amount} unit(s) is less than the two the converter needs to prove the surcharge was paid`};
  }
  const sale = ((amount - 1n) * BPS) / (BPS + s);
  if (sale === 0n) return {ok: false, why: `a ${amount}-unit conversion sells nothing once the ${s} bps surcharge buffer is held back`};
  const saleValueUsdc18 = valueX18(toNative18(sale, quoteDecimals), px);
  const afterFeeUsdc18 = (saleValueUsdc18 * (PPM - f)) / PPM;
  const afterSlipUsdc18 = (afterFeeUsdc18 * (BPS - slip)) / BPS;
  return {
    ok: true,
    sale,
    surchargeBuffer: amount - sale,
    saleValueUsdc18,
    // What the route should return at the reference price, fee included and
    // impact excluded. This is what "worth its gas" is decided on.
    expectedUsdc18: afterFeeUsdc18,
    minOutUsdc18: afterSlipUsdc18,
    // 🔴 SIX DECIMALS, ALWAYS. `minOut` is in `0x3600` units whatever the route's
    // own USDC leg is - a v4 native route takes native and pays the splitter
    // through the `0x3600` view of the same balance.
    minOut6: afterSlipUsdc18 / 10n ** 12n,
    slippageBps: Number(slip),
  };
}

/**
 * EVERY CONVERTING LAUNCH THAT SHARES ONE ROUTE, GROUPED SO THEY CAN SHARE ONE
 * BUDGET.
 *
 * 🔴 THE BUDGET IS A PROPERTY OF THE ROUTE, NOT OF THE LAUNCH, AND PLANNING IT
 * PER LAUNCH IS HOW A ROUTE GETS SOLD N TIMES IN ONE HOUR. Several launches can
 * be paired against the same quote - that is the point of a quote allowlist -
 * and they all sell into the SAME pool through the same forwarder. The ceiling
 * exists to bound what one hour of conversions can move that pool's price; N
 * launches each spending the whole ceiling move it N times as far.
 *
 * The key is the (forwarder, quote, pool) triple rather than the splitter,
 * because that is the route's identity on both sides of the change now landing
 * in Portal #7: today each splitter meters its own frozen copy, and next the
 * forwarder meters one budget per route for all of them. Grouping on the route
 * is correct under both, which is why the grouping is here and not in the reader.
 */
export function groupConvertRoutes(candidates) {
  const groups = new Map();
  for (const cand of candidates) {
    const c = cand.launch.conversion;
    // 🔴 A LAUNCH WHOSE ROUTE COULD NOT BE READ STILL GETS A ROW. Its budget is
    // unreadable, so it groups under its forwarder alone rather than taking the
    // whole run down on `route.pool`: `planConvert` then refuses it by name and
    // `watchConversion` keeps flagging its queue. Dropping it here instead would
    // be the one outcome that loses it silently.
    const key = c.route
      ? `${String(c.keeper).toLowerCase()}|${String(c.route.quote).toLowerCase()}|${String(c.route.pool).toLowerCase()}`
      : `${String(c.keeper).toLowerCase()}|route-unreadable|route-unreadable`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        forwarder: c.keeper,
        quote: c.route?.quote ?? null,
        pool: c.route?.pool ?? null,
        venue: c.route?.venue ?? null,
        members: [],
      });
    }
    groups.get(key).members.push(cand);
  }
  return [...groups.values()];
}

/**
 * WHICH LAUNCH ON A SHARED ROUTE GETS THE BUDGET FIRST.
 *
 * 🔴 THE ORDER IS A PAYOUT DECISION, NOT A CONVENIENCE. When one hour's budget
 * cannot convert every queue on a route, whoever is left out waits another hour -
 * and a queue that waits long enough stops being a delay and becomes a DIFFERENT
 * PAYOUT: after `STALE_AFTER`, `releaseStale()` is permissionless, and it pays
 * the treasury and the creator IN KIND and folds the holders' share into
 * liquidity, where no holder ever receives it. So:
 *
 *   1. NEAREST ITS DEADLINE FIRST OF ALL. The deadline is read per launch
 *      (`convertClock + STALE_AFTER`) rather than assumed to be seven days
 *      everywhere, so a launch with a shorter fallback sorts ahead of an older
 *      launch with a longer one. Under today's single constant the two orders
 *      coincide; the test pins the case where they do not.
 *   2. THEN THE OLDEST PARKED ENTITLEMENT. Money that has waited longest goes
 *      first among launches equally far from their fallback.
 *   3. THEN THE LARGER QUEUE, and finally the address, so the order is total and
 *      two runs against the same state plan the same thing.
 */
export function orderConvertCandidates(members) {
  return [...members].sort((a, b) => {
    const ca = a.launch.conversion;
    const cb = b.launch.conversion;
    const da = ca.clock + ca.staleAfter;
    const db = cb.clock + cb.staleAfter;
    if (da !== db) return da - db;
    if (ca.clock !== cb.clock) return ca.clock - cb.clock;
    if (ca.queue.total !== cb.queue.total) return cb.queue.total > ca.queue.total ? 1 : -1;
    const sa = String(a.launch.splitter).toLowerCase();
    const sb = String(b.launch.splitter).toLowerCase();
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });
}

/**
 * WHAT ONE ROUTE MAY STILL CONVERT THIS WINDOW, READ FROM THE CONTRACT THAT
 * ENFORCES IT.
 *
 * REPOINTED ONTO `ArgusKeeperForwarder.remainingFor(splitter)`. This used to
 * INFER the route's budget: it mirrored each launch's own frozen window
 * (`Splitter7._convertBudget`) and summed the spends into one shared ceiling.
 * That was conservative, but it was never the number the send is metered
 * against. `remainingFor` IS that number - `convert` clamps `amountIn` to
 * exactly this `remaining` one frame later - and it is a PLAIN view: no
 * `nonReentrant`, no lock read, nothing written, so it answers the same inside
 * a convert frame as outside one. It is read ONCE per route rather than once
 * per launch, which is the whole point of a route-wide meter.
 *
 * WHICH SPLITTER IS ASKED CHANGES THE ANSWER, so the choice is not arbitrary.
 * `_ceilingOf` returns min(the Safe's `routeCeiling`, THAT launch's frozen
 * `maxPerWindow`), while `spent` and `openedAt` are keyed on the route and are
 * the same whoever asks. So the member with the SMALLEST frozen ceiling is
 * asked: its answer is the smallest ceiling the forwarder would enforce for
 * anyone on this route, and therefore the only one safe to hand to all of them.
 * Where members froze different ceilings that is REPORTED (`ceilingsDisagree`)
 * rather than averaged.
 *
 * AND THE PER-LAUNCH CAP SURVIVES, BECAUSE TWO CONTRACTS CLAMP, NOT ONE. The
 * forwarder bounds the ROUTE; the launch's own splitter still meters its own
 * hourly window and its own `convertCapPpm` of the route's depth
 * (`Splitter7.convert` then `_convertBudget`). A plan sized only against the
 * route would be clamped again by the splitter, and the row would report
 * `capped: false` about a conversion that was in fact capped. So each launch is
 * offered min(its ppm cap of depth, what its OWN window has left, what the
 * ROUTE has left), and the caller shares that route figure across the launches
 * in priority order.
 *
 * The depth is still read through the converter, per (converter, route),
 * because it is the denominator of the ppm cap and the splitter reads the same
 * number one block later. A depth that cannot be read is a REFUSAL for the whole
 * route: the splitter treats an unreadable depth as a failure to park, so a
 * conversion planned without it is one that would emit `ConversionFailed`.
 */
export async function routeConvertBudget(rpc, group, {now}) {
  const members = group.members;
  if (members.length === 0) return {ok: false, why: "this route has no converting launches"};

  // A launch whose budget-shaped reads failed is WATCHED but not plannable, and
  // `planConvert` refuses it by name. It must not contribute a ceiling, must not
  // cost a depth read, and must not crash this loop by having no frozen route.
  const plannable = members.filter(
    (m) => m.launch.conversion && !m.launch.conversion.budgetUnreadable && m.launch.conversion.route
  );
  if (plannable.length === 0) {
    return {
      ok: false,
      why:
        "no launch on this route has a readable conversion budget, so there is no shared ceiling to divide; " +
        "each launch is refused by name and each queue is still watched",
    };
  }

  // The smallest frozen ceiling on this route, and the member that froze it: the
  // one whose `remainingFor` is safe to hand to every member. See the header for
  // why the choice of splitter is load-bearing.
  let frozenCeiling = null;
  let ceilingsDisagree = false;
  let reference = null;
  for (const m of plannable) {
    const v = m.launch.conversion.route.maxPerWindow;
    if (frozenCeiling === null) {
      frozenCeiling = v;
      reference = m;
    } else if (v !== frozenCeiling) {
      ceilingsDisagree = true;
      if (v < frozenCeiling) {
        frozenCeiling = v;
        reference = m;
      }
    }
  }

  // THE ROUTE'S BUDGET, ONCE. `conversion.keeper` is the forwarder this launch
  // FROZE, and `readConversion` has already refused any launch whose frozen
  // keeper is not the one the registry now names, so this is the contract that
  // will meter the send.
  const fwd = reference.launch.conversion.keeper;
  const rf = await rpc.call(fwd, SEL.remainingFor + encAddr(reference.launch.splitter));
  if (!rf.ok || rf.ret.length < 2 + 64 * 4) {
    return {
      ok: false,
      why:
        `the route's budget could not be read from forwarder ${fwd} ` +
        `(${rf.ok ? `returned ${(rf.ret.length - 2) / 64} words, expected 4` : rf.err}). That is the figure ` +
        `convert() clamps amountIn against one frame later, so a conversion planned without it is one sized ` +
        `against a budget nobody read. No conversion is planned on this route.`,
    };
  }
  const routeRemaining = word(rf.ret, 0);
  const routeCeiling = word(rf.ret, 1);
  const routeSpent = word(rf.ret, 2);
  const routeOpenedAt = Number(word(rf.ret, 3));

  const depths = new Map();
  const perLaunch = {};
  let depth = null;

  for (const m of plannable) {
    const c = m.launch.conversion;
    const key = `${String(c.converter).toLowerCase()}|${c.route.words}`;
    if (!depths.has(key)) {
      // The frozen route's own eight words, handed back verbatim. See
      // `readConversion`: a static tuple's return encoding IS its argument
      // encoding, so nothing here re-encodes a struct by hand.
      const r = await rpc.call(c.converter, SEL.quoteDepth + c.route.words);
      if (!r.ok || r.ret.length < 66) {
        return {
          ok: false,
          why:
            `the route's quote-side depth could not be read from converter ${c.converter} ` +
            `(${r.ok ? "short return" : r.err}). That read is the ppm cap's denominator and the splitter ` +
            `makes it too: a conversion planned without it is one that would emit ConversionFailed and ` +
            `park. No conversion is planned on this route.`,
        };
      }
      depths.set(key, word(r.ret, 0));
    }
    const d = depths.get(key);
    if (depth === null) depth = d;

    // `Splitter7._convertBudget`, mirrored: a window older than CONVERT_WINDOW
    // is a window that has rolled, and its spend no longer counts.
    const open = c.window.openedAt !== 0 && now - c.window.openedAt < CONVERT_WINDOW_S;
    const usedPpm = open ? c.window.ppmUsed : 0;
    const usedQuote = open ? c.window.quoteUsed : 0n;
    const own = c.route.maxPerWindow;
    let allowed = 0n;
    if (usedPpm < c.capPpm && usedQuote < own) {
      allowed = (d * BigInt(c.capPpm - usedPpm)) / PPM;
      const left = own - usedQuote;
      if (left < allowed) allowed = left;
      // AND WHAT THE ROUTE HAS LEFT, which is the bound the forwarder applies
      // whatever this launch's own window says.
      if (routeRemaining < allowed) allowed = routeRemaining;
    }
    perLaunch[String(m.launch.splitter).toLowerCase()] = {
      allowed,
      capPpm: c.capPpm,
      usedPpm,
      usedQuote,
      ownCeiling: own,
      windowOpen: open,
      depth: d,
      reopensAt: open ? c.window.openedAt + CONVERT_WINDOW_S : null,
    };
  }

  // The FORWARDER's window, not any splitter's. `ArgusKeeperForwarder.WINDOW` is
  // 1 hour and its own natspec says it is deliberately the splitter's
  // `CONVERT_WINDOW`, so one constant measures both; if they ever diverge, this
  // is the line that has to read `WINDOW()` instead of assuming it.
  const windowEndsAt = routeOpenedAt === 0 ? null : routeOpenedAt + CONVERT_WINDOW_S;
  return {
    ok: true,
    source:
      "ArgusKeeperForwarder.remainingFor(splitter) - the route-wide budget convert() itself clamps against - " +
      "read once from the member with the smallest frozen ceiling",
    forwarder: fwd,
    ceiling: routeCeiling,
    used: routeSpent,
    remaining: routeRemaining,
    frozenCeiling,
    windowEndsAt,
    depth,
    depthReads: depths.size,
    perLaunch,
    ceilingsDisagree,
  };
}

/**
 * THE CONVERSION PLAN FOR ONE LAUNCH, WITHIN WHAT ITS ROUTE HAS LEFT.
 *
 * 🔴 IT IS PLANNED THROUGH THE FORWARDER AND MEASURED THROUGH THE SPLITTER, AND
 * THOSE ARE TWO DIFFERENT CALLS FOR TWO DIFFERENT REASONS. The SEND is
 * `ArgusKeeperForwarder.convert(splitter, amountIn, minOut)`, because that is
 * the only door a Safe-accepted key has and the splitter refuses everybody else.
 * The MEASUREMENT is an `eth_call` of `splitter.convert(amountIn, minOut)` FROM
 * the forwarder's address - which is exactly what the forwarder does one frame
 * later - because it answers "what would this conversion realise" without
 * needing a key at all, so a dry run on a machine with no keeper address still
 * reports the number an operator needs.
 *
 * 🔴 AND (0,0) IS A FAILED CONVERSION, NOT AN EMPTY ONE. `convert` catches every
 * converter revert - a route that reverts, `minOut` missed, a surcharge the
 * buffer could not cover - emits `ConversionFailed`, and RETURNS ZEROS at status
 * 1. So the simulation succeeding proves nothing; the return value is the
 * verdict, and zeros mean the transaction would burn gas, move no money and look
 * successful doing it. Same shape as the `collect()` race, on a call that also
 * spends a window's budget for nothing.
 */
export async function planConvert(rpc, launch, ctx) {
  const c = launch.conversion ?? null;
  const row = {
    kind: launch.kind,
    symbol: launch.symbol,
    token: launch.token,
    splitter: launch.splitter ?? null,
    action: "convert",
  };
  if (launch.portalRevision !== 7) {
    return {...row, ok: true, act: false, why: "not a Portal #7 launch: nothing here converts"};
  }
  if (launch.conversionUnreadable) {
    return {
      ...row,
      ok: false,
      act: false,
      why: `this launch's conversion state COULD NOT BE READ (${launch.conversionUnreadable}), so no conversion can be planned for it`,
    };
  }
  if (launch.converts !== true || !c) {
    return {
      ...row,
      ok: true,
      act: false,
      why: "this Portal #7 launch does not convert: its quote is USDC or keep-listed, and every named recipient is paid in it",
    };
  }
  // 🔴 THE BUDGET IS UNREADABLE, THE QUEUE IS NOT. `readConversion` builds the
  // watch before it reads the tier cap, the frozen route and the window, so this
  // launch is still counted, still aged and still flagged when it goes stuck -
  // it simply cannot be SIZED. That distinction is the whole point of the split:
  // when the budget moves to `ArgusKeeperForwarder` and these reads change
  // shape, the keeper loses its crank and keeps its alarm.
  if (c.budgetUnreadable) {
    return {
      ...row,
      ok: false,
      act: false,
      why:
        `this launch's conversion BUDGET could not be read (${c.budgetUnreadable}), so no conversion can be ` +
        `sized for it. Its queue is still watched and still flagged against the releaseStale deadline.`,
    };
  }
  const q = quoteOf(launch);
  if (!q.ok) return {...row, ok: false, act: false, why: q.why};
  Object.assign(row, quoteFields(q), {
    forwarder: c.keeper,
    from: ctx.keeperAddress ?? null,
    converter: c.converter,
    queued: c.queue.total,
    queue: c.queue,
    convertClock: c.clock,
    staleAt: c.clock + c.staleAfter,
    route: {
      venue: c.route.venue,
      pool: c.route.pool,
      fee: c.route.fee,
      surchargeBps: c.route.surchargeBps,
      maxPerWindow: c.route.maxPerWindow,
    },
    rank: ctx.rank ?? null,
    rankWhy: ctx.rankWhy ?? null,
  });

  if (c.queue.total <= CONVERT_DUST_UNITS) {
    return {
      ...row,
      ok: true,
      act: false,
      why:
        `nothing to convert: ${c.queue.total} unit(s) of ${q.symbol} are queued, which is the unit or two ` +
        `the converter keeps back to prove the surcharge was paid rather than a backlog`,
    };
  }

  const b = ctx.budget ?? null;
  if (!b) return {...row, ok: false, act: false, why: "this route's conversion budget was never measured"};
  if (!b.ok) return {...row, ok: false, act: false, why: b.why};
  const mine = b.perLaunch[String(launch.splitter).toLowerCase()] ?? null;
  if (!mine) return {...row, ok: false, act: false, why: "this launch is not in its own route's budget, which is a defect in the planner"};
  row.depth = mine.depth;
  row.budget = {
    source: b.source,
    routeCeiling: b.ceiling,
    routeUsed: b.used,
    routeRemaining: ctx.routeRemaining,
    ownAllowed: mine.allowed,
    capPpm: mine.capPpm,
    usedPpm: mine.usedPpm,
    usedQuote: mine.usedQuote,
    windowEndsAt: b.windowEndsAt,
  };

  const routeLeft = BigInt(ctx.routeRemaining ?? 0n);
  const allowed = mine.allowed < routeLeft ? mine.allowed : routeLeft;
  if (allowed === 0n) {
    const why =
      mine.allowed === 0n
        ? `this launch's own conversion window is spent (${mine.usedPpm} of ${mine.capPpm} ppm, ` +
          `${inQuote(toNative18(mine.usedQuote, q.decimals), q)} of ${inQuote(toNative18(mine.ownCeiling, q.decimals), q)})` +
          (mine.reopensAt ? `; it reopens at ${new Date(mine.reopensAt * 1000).toISOString()}` : "")
        : `this route's shared budget for the window is spent: ${inQuote(toNative18(b.used, q.decimals), q)} of ` +
          `${inQuote(toNative18(b.ceiling, q.decimals), q)} has gone to launches nearer their releaseStale ` +
          `deadline, which are planned first` +
          (b.windowEndsAt ? `. It reopens at ${new Date(b.windowEndsAt * 1000).toISOString()}` : "");
    return {...row, ok: true, act: false, why: `${why}. ${inQuote(toNative18(c.queue.total, q.decimals), q)} stays queued.`};
  }
  const amountIn = c.queue.total < allowed ? c.queue.total : allowed;
  row.amountIn = amountIn;
  row.capped = amountIn < c.queue.total;

  const px = acceptedPrice(q, ctx);
  if (!px) {
    return refusedForPrice(row, q, ctx, {
      step: "conversion",
      action: "auto-convert this launch's queued shares",
      byHand:
        `There is no derivation of minOut without a price, and a minOut of 0 is exactly what a stolen key ` +
        `would pass, so nothing is sent. ${inQuote(toNative18(c.queue.total, q.decimals), q)} stays queued; ` +
        `releaseStale() pays the treasury and the creator IN KIND and folds the holders' share into ` +
        `liquidity from ${new Date((c.clock + c.staleAfter) * 1000).toISOString()}.`,
    });
  }
  row.quotePrice = priceOnRow(px);

  const m = deriveMinOut({
    amountIn,
    surchargeBps: c.route.surchargeBps,
    fee: c.route.fee,
    usdcPerQuoteX18: px.usdcPerQuoteX18,
    quoteDecimals: q.decimals,
    slippageBps: ctx.convertSlippageBps ?? CONVERT_DEFAULTS.slippageBps,
  });
  if (!m.ok) return {...row, ok: true, act: false, why: `no minOut can be derived: ${m.why}`};
  // 🔴 THE ONE NUMBER THIS KEEPER NEVER SENDS. A zero here is not a small trade,
  // it is the stolen-key case with the protection switched off, and it is
  // reachable by rounding alone on a tiny queue.
  if (m.minOut6 === 0n) {
    return {
      ...row,
      ok: true,
      act: false,
      why:
        `minOut rounds to 0 USDC on ${inQuote(toNative18(amountIn, q.decimals), q)} at ${usdc(px.usdcPerQuoteX18, 8)} ` +
        `USDC: too little to convert with any protection at all, and a minOut of 0 is what a stolen key passes. ` +
        `Not planned.`,
    };
  }
  row.minOut = m.minOut6;
  row.minOutDerivation = {
    sale: m.sale,
    surchargeBuffer: m.surchargeBuffer,
    surchargeBps: c.route.surchargeBps,
    feePpm: c.route.fee,
    slippageBps: m.slippageBps,
    referencePriceX18: px.usdcPerQuoteX18,
    expectedUsdc18: m.expectedUsdc18,
    minOutUsdc18: m.minOutUsdc18,
  };
  row.expectedUsdc18 = m.expectedUsdc18;

  // The measurement, as the forwarder itself would make it.
  const splitData = SEL.splitterConvert + encUint(amountIn) + encUint(m.minOut6);
  const sim = await rpc.call(launch.splitter, splitData, c.keeper);
  if (!sim.ok) {
    if (sim.data && sim.data.startsWith(NOTHING_TO_CONVERT)) {
      return {...row, ok: true, act: false, why: "the splitter answered NothingToConvert(): its queue emptied under this plan"};
    }
    if (sim.data && sim.data.startsWith(CONVERT_CAP_EXHAUSTED)) {
      return {
        ...row,
        ok: true,
        act: false,
        why: "the splitter answered ConvertCapExhausted(): its window budget went to somebody else between the read and the simulation",
      };
    }
    const d = describeRevert(sim.data);
    return {
      ...row,
      ok: false,
      act: false,
      why:
        (sim.data && sim.data.startsWith(NOT_KEEPER)
          ? `the splitter refuses its OWN frozen keeper ${c.keeper} (NotKeeper), so this keeper's model of who may convert is wrong: `
          : `convert() reverts in simulation with ${d.text}, which is neither NothingToConvert() nor ConvertCapExhausted(): `) +
        `no conversion can be planned for this launch`,
      revert: sim.data,
    };
  }
  if (sim.ret.length < 2 + 64 * 2) {
    return {...row, ok: false, act: false, why: `convert() returned ${(sim.ret.length - 2) / 64} words, expected 2`};
  }
  const spent = word(sim.ret, 0);
  const got = word(sim.ret, 1);
  row.simSpent = spent;
  row.simUsdcOut = got;
  if (spent === 0n && got === 0n) {
    return {
      ...row,
      ok: false,
      act: false,
      why:
        `convert() SIMULATES TO (0,0), which is a conversion that FAILS: the splitter catches the converter's ` +
        `revert, emits ConversionFailed and returns zeros at status 1. At minOut ${usdc(m.minOutUsdc18)} USDC for ` +
        `${inQuote(toNative18(amountIn, q.decimals), q)} the route would refuse - the price moved past the ` +
        `${m.slippageBps} bps allowance, the pool cannot take the size, or the quote's surcharge exceeded its ` +
        `buffer. Nothing is sent: it would spend gas and this window's budget to move nothing.`,
    };
  }

  // WHO WOULD SEND IT. The forwarder accepts only keys the Safe set, so a plan
  // that cannot name an accepted key is a measurement rather than a crank.
  const fwdData = SEL.forwarderConvert + encAddr(launch.splitter) + encUint(amountIn) + encUint(m.minOut6);
  row.calldata = fwdData;
  if (!ctx.keeperAddress) {
    const est = await rpc.estimateGas(launch.splitter, splitData, c.keeper);
    return {
      ...row,
      ok: true,
      act: false,
      gas: est.ok ? est.gas : null,
      cost: est.ok ? est.gas * BigInt(ctx.gasPriceWei) : null,
      keeperUnset: true,
      why:
        `measured, not planned: ${inQuote(toNative18(amountIn, q.decimals), q)} would realise ` +
        `${usdc(toNative18(got, FIXED_QUOTE.decimals))} USDC (minOut ${usdc(m.minOutUsdc18)}). ` +
        `ArgusKeeperForwarder accepts only keys the Safe set, and no --keeper-address was given, so there is ` +
        `no account to plan the send from. Pass the accepted key's PUBLIC address to crank it.`,
    };
  }

  const ik = await rpc.call(c.keeper, SEL.isKeeper + encAddr(ctx.keeperAddress));
  if (!ik.ok || ik.ret.length < 66) {
    return {
      ...row,
      ok: false,
      act: false,
      why:
        `the frozen keeper ${c.keeper} does not answer isKeeper(address) (${ik.ok ? "short return" : ik.err}), so it is ` +
        `not an ArgusKeeperForwarder. This keeper will not call a splitter's convert() directly: the send path ` +
        `is the forwarder and nothing else.`,
    };
  }
  if (word(ik.ret, 0) !== 1n) {
    return {
      ...row,
      ok: false,
      act: false,
      why:
        `the forwarder ${c.keeper} does not accept ${ctx.keeperAddress}: isKeeper() is false, so a send would ` +
        `revert NotKeeper. The Safe must call setKeeper(${ctx.keeperAddress}, true) on the forwarder - which is ` +
        `instant and reaches every live launch - or a different key must be configured.`,
    };
  }
  const fsim = await rpc.call(c.keeper, fwdData, ctx.keeperAddress);
  if (!fsim.ok) {
    const d = describeRevert(fsim.data);
    return {...row, ok: false, act: false, why: `the same conversion through the forwarder reverts with ${d.text}`, revert: fsim.data};
  }
  if (fsim.ret.length < 2 + 64 * 2 || word(fsim.ret, 0) !== spent || word(fsim.ret, 1) !== got) {
    return {
      ...row,
      ok: false,
      act: false,
      why:
        `the forwarder and the splitter disagree about this conversion: through the splitter it spends ${spent} ` +
        `and realises ${got}, through the forwarder ${fsim.ret.length >= 2 + 64 * 2 ? `${word(fsim.ret, 0)} and ${word(fsim.ret, 1)}` : "a short answer"}. ` +
        `The forwarder passes the splitter's result back unchanged, so these cannot both be describing this launch`,
    };
  }
  const est = await rpc.estimateGas(c.keeper, fwdData, ctx.keeperAddress);
  if (!est.ok) return {...row, ok: false, act: false, why: `the conversion's estimateGas failed: ${est.err}`};
  row.gas = est.gas;

  // WORTH ITS GAS AT THE REFERENCE PRICE, on the bar every other crank is held
  // to. The simulated realisation is printed beside it; the DECISION is taken at
  // the reference price, which is the number that does not move between the
  // plan and the send.
  const d = collectDecision({
    quoteValueNative18: m.expectedUsdc18,
    gasEstimate: est.gas,
    gasPriceWei: ctx.gasPriceWei,
    secondsSinceLastCollect: null,
    gasBudgetMultiple: ctx.gasBudgetMultiple,
  });
  return {
    ...row,
    ok: true,
    act: d.act,
    cost: d.cost,
    value: d.value,
    why:
      `${d.reason}, in USDC. ${inQuote(toNative18(amountIn, q.decimals), q)}` +
      `${row.capped ? ` of ${inQuote(toNative18(c.queue.total, q.decimals), q)} queued` : " (the whole queue)"} ` +
      `-> ${usdc(m.expectedUsdc18)} USDC expected at ${usdc(px.usdcPerQuoteX18, 8)}, minOut ${usdc(m.minOutUsdc18)}, ` +
      `simulated ${usdc(toNative18(got, FIXED_QUOTE.decimals))}. Through forwarder ${c.keeper} as ${ctx.keeperAddress}.`,
  };
}

/**
 * EVERY CONVERSION ON ONE ROUTE, IN PRIORITY ORDER, OUT OF ONE SHARED BUDGET.
 *
 * The budget is read ONCE per route ({routeConvertBudget}), the launches are
 * ordered ONCE ({orderConvertCandidates}), and each plan is offered only what
 * the route still has - so the rows a run produces can never add up to more than
 * one window's worth of that pool's price impact, however many launches share
 * it. A launch that plans nothing (no price, dust, a failing simulation) spends
 * none of the budget and does not push the rest down the queue.
 */
export async function planRouteConversions(rpc, group, ctx) {
  const budget = await routeConvertBudget(rpc, group, {now: ctx.now});
  const ordered = orderConvertCandidates(group.members);
  const rows = [];
  let left = budget.ok ? budget.remaining : 0n;
  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i];
    const c = m.launch.conversion;
    const rankWhy =
      `${i + 1} of ${ordered.length} on this route: releaseStale at ` +
      `${new Date((c.clock + c.staleAfter) * 1000).toISOString()}, queued since ` +
      `${new Date(c.clock * 1000).toISOString()}`;
    const row = await planConvert(rpc, m.launch, {
      ...ctx,
      quotePrice: m.quotePrice ?? null,
      tokenPrice: m.tokenPrice ?? null,
      budget,
      routeRemaining: left,
      rank: i + 1,
      rankWhy,
    });
    if (row.act && row.amountIn) {
      left = left > row.amountIn ? left - row.amountIn : 0n;
    }
    row.routeKey = group.key;
    rows.push(row);
  }
  return rows;
}

/**
 * A QUEUE THAT HAS STOPPED CONVERTING, SEEN LONG BEFORE THE FALLBACK PAYS IT OUT
 * IN KIND.
 *
 * 🔴 WHAT IS AT STAKE IS NOT LATENCY. Every other crank in this keeper is a
 * convenience: switch it off and holders claim for themselves. This one is not.
 * If no conversion lands within `STALE_AFTER`, `releaseStale()` becomes
 * permissionless and pays the treasury and the creator in the QUOTE and folds
 * the holders' share into liquidity principal, which SPEC_PORTAL7 §3.4 says is
 * mostly parked for good - no holder ever receives it. So a stuck queue is a
 * different payout arriving on a timer, and the report says so with the deadline
 * on it rather than leaving an operator to notice the absence of a crank.
 *
 * The clock is the contract's own `convertClock`, which restarts at every
 * successful conversion AND at the first queue after one, and the deadline is
 * `convertClock + STALE_AFTER` read per launch - the same arithmetic
 * `releaseStale` does, so the date printed is the date the fallback opens.
 *
 * Dust is exempt ({CONVERT_DUST_UNITS}) and nothing else is: a queue the keeper
 * cannot convert for want of a price, or one below its gas bar, is precisely a
 * queue somebody needs to be told about while there is still time to act.
 */
export function watchConversion(launch, {now, stuckAfterSeconds = CONVERT_DEFAULTS.stuckAfterSeconds, quotePrice = null}) {
  const c = launch.conversion ?? null;
  if (launch.portalRevision !== 7 || launch.converts !== true || !c) return {watched: false};
  const q = quoteOf(launch);
  const total = c.queue.total;
  const deadline = c.clock + c.staleAfter;
  const age = now - c.clock;
  const out = {
    watched: true,
    queued: total,
    convertClock: c.clock,
    ageSeconds: age,
    deadline,
    deadlineISO: new Date(deadline * 1000).toISOString(),
    releasable: now >= deadline,
    dust: total <= CONVERT_DUST_UNITS,
    stuck: false,
  };
  if (out.dust) {
    return {...out, why: `${total} unit(s) queued: the converter's keep-back, not a backlog`};
  }
  const amount = q.ok ? inQuote(toNative18(total, q.decimals), q) : `${total} units`;
  const valued =
    q.ok && quotePrice && quotePrice.ok
      ? ` (${usdc(valueX18(toNative18(total, q.decimals), quotePrice.usdcPerQuoteX18))} USDC at this run's price)`
      : "";
  if (age <= stuckAfterSeconds) {
    return {
      ...out,
      why: `${amount}${valued} queued for ${(age / 3600).toFixed(1)}h; releaseStale opens ${out.deadlineISO}`,
    };
  }
  return {
    ...out,
    stuck: true,
    why:
      `🔴 CONVERSION STUCK: ${launch.symbol ?? launch.token} has ${amount}${valued} queued and NO successful ` +
      `conversion for ${(age / 3600).toFixed(1)}h (convertClock ${new Date(c.clock * 1000).toISOString()}). ` +
      (out.releasable
        ? `releaseStale() HAS BEEN CALLABLE SINCE ${out.deadlineISO}: anybody can now pay the treasury and the ` +
          `creator in ${q.ok ? q.symbol : "the quote"} and fold the holders' share into liquidity, where no holder ` +
          `receives it.`
        : `releaseStale() opens ${out.deadlineISO}, in ${((deadline - now) / 86400).toFixed(1)} days, and then pays ` +
          `the treasury and the creator in ${q.ok ? q.symbol : "the quote"} and folds the holders' share into ` +
          `liquidity, where no holder receives it.`) +
      ` The conversion is keeper-only: nobody else can clear this.`,
  };
}

import {cache} from "react";
import {resolveLogo} from "@/lib/board";
import {parseAbi, type Address} from "viem";

import {DEAD} from "@/lib/arc";
import {creatorPaidRead, type CreatorPaidRead} from "@/lib/fees";
import {readPaidTo, readPrincipalAdded, readClaimedTo} from "@/lib/payouts";
import {resolveLaunch} from "@/lib/portals";
import {isUsdcQuote, listedOnSite} from "@/lib/quoteListing";
import {
  composeUsdc6X18,
  quoteRawPerTokenX18,
  readQuoteUsd,
  USDC_QUOTE,
  type QuoteUsd,
} from "@/lib/quotePricing";
import {publicClient, USDC} from "@/lib/swap";
import {ARC_V4, poolIdFor, v4StateCalls, V4_POOL_FEE, V4_TICK_SPACING} from "@/lib/v4";
import {bondProgressBps} from "@/lib/v4Curve";

/* ------------------------------------------------------------------------- *
 * Every figure app/token/[address] renders, read from Arc at request time.
 *
 * This file replaced a block of hardcoded constants. The page it feeds used to
 * answer with a token called "Forty Days", a $418,200 cap and 1,247 holders for
 * ANY address typed into the URL, including addresses that hold no code. So the
 * rule this module exists to enforce: a caller gets a value that was read from
 * a contract, or it gets nothing and renders the absence. There is no third
 * option and no default.
 *
 * That is why the return type is a discriminated union rather than an object
 * with optional fields. An optional field invites `?? 0`, and a zero here is
 * not "unknown" - it is the claim that a token has no liquidity, which is a
 * measurement nobody took.
 * ------------------------------------------------------------------------- */

/// `0[xX]`, not `0x`. viem's own isAddress insists on a lowercase prefix, so
/// pasting an address out of anything that upper-cased the whole string would
/// otherwise be reported as "not an address". Same fix as the arc-token route.
const ADDRESS_RE = /^0[xX][0-9a-fA-F]{40}$/;

/// The Portal's `launches` getter no longer lives here. It is one signature in
/// lib/portals.ts, shared with the fee-claim card, because the first five fields
/// pack into one slot and a reordering in one transcription and not the other
/// would silently hand back `processor` where `locker` belongs - in one file
/// only, which is the version of that bug nobody finds. Positional decoding
/// still applies to the record this module reads out of it: creator is 0, bonded
/// is 4, pool is 5, tracker is 7.

/// ArgusTaxToken's read surface. GENERATED, not transcribed: every entry below was
/// taken from `forge inspect ArgusTaxToken abi` and its selector checked against
/// that output. `logo()` is 0xfb7f21eb. Two agents produced a wrong selector in
/// one day by typing a signature by hand and running `cast sig` on their own
/// typo, which validates the typo rather than the contract.
const tokenAbi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function logo() view returns (string)",
  "function currentTaxes() view returns (uint16 buyTaxBps, uint16 sellTaxBps)",
  "function graduated() view returns (bool)",
  "function mainPool() view returns (address)",
  "function taxExpiry() view returns (uint256)",
]);

/// `fee()` is the reason this is here rather than imported from lib/swap: that
/// file's poolAbi carries only what a swap needs. Kept local rather than added
/// there because lib/arc.ts was edited by another agent mid-session, and a
/// shared file is the wrong place to park a one-page requirement.
const poolAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16,uint16,uint16,uint8,bool)",
  "function token0() view returns (address)",
  "function fee() view returns (uint24)",
]);

const erc20BalanceAbi = parseAbi(["function balanceOf(address) view returns (uint256)"]);

/// Multicall3 answers about its own chain as well as aggregating, and both of
/// these are here so a claim can be pinned to the same `eth_call` as the figures
/// it describes: the block for "as of block N", and the clock for the one thing
/// on the page that is a comparison against time rather than a reading.
const multicall3Abi = parseAbi([
  "function getBlockNumber() view returns (uint256)",
  "function getCurrentBlockTimestamp() view returns (uint256)",
]);

const ZERO: Address = "0x0000000000000000000000000000000000000000";

/* ------------------------------- price math ------------------------------- */

/**
 * USDC 6dp-units per WHOLE token, scaled by 1e18. Divide by 1e24 for dollars,
 * which is the scale {formatTokenPrice} takes.
 *
 * 🔴 IT IS TWO STEPS NOW, AND IT USED TO BE ONE. The pool's ratio is in the
 * QUOTE's base units, so what used to be this whole function is only the first
 * step - `quoteRawPerTokenX18`, moved to lib/quotePricing.ts, where the board
 * reads it from the same definition rather than from a second copy. The second
 * step multiplies by what one whole unit of the quote is worth in dollars,
 * which is the identity for a USDC-quoted launch and is the entire reason a
 * launch quoted in ARGUS now has a page.
 *
 * `tokenIsToken0` is READ, never inferred. 0x3600... sits about a fifth of the
 * way up the address space, so roughly one token in five sorts below USDC, and
 * getting this backwards is wrong by the price squared.
 *
 * The first step was checked against the independent implementation in
 * contracts-ark/tools/arc-tokens.mjs (`usdcPerTokenX18`) by feeding both the
 * same live sqrtPriceX96: identical bigints on a token0 pool, on a token1 pool
 * (the inverted branch), and at 6 decimals as well as 18. No literal is quoted
 * here on purpose - a pool's price moves, so a pinned figure stops reproducing
 * within the hour and starts reading as a defect rather than a snapshot.
 */
function priceUsdc6X18(
  sqrtPriceX96: bigint,
  tokenIsToken0: boolean,
  decimals: number,
  quote: QuoteUsd
): bigint {
  return composeUsdc6X18(quoteRawPerTokenX18(sqrtPriceX96, tokenIsToken0, decimals), quote);
}

/* --------------------------------- shapes --------------------------------- */

/// Amounts leave here as decimal strings. Some of them cross into a client
/// component, where a bigint cannot go, and the rest are formatted by helpers
/// that take strings. Keeping one representation means no call site has to
/// remember which is which.
/// v4's price, read from the singleton by pool id rather than from a pool
/// contract, because there is no pool contract. Same first two outputs as a
/// v3 `slot0()`.
/// Taken from `lib/v4.ts` rather than declared again: that module already owns
/// the v4 read surface, and two copies of an ABI are two things that can drift.
/// It carries `getLiquidity` as well, which this page now needs.

/// The splitter publishes the locked range's own bounds, which is what makes the
/// quote reserve readable without a tick-math implementation in this app.
const splitterRangeAbi = parseAbi([
  "function sqrtLowerX96() view returns (uint160)",
  "function sqrtUpperX96() view returns (uint160)",
  "function dividendBps() view returns (uint16)",
  "function creatorBps() view returns (uint16)",
  "function burnBps() view returns (uint16)",
  "function liquidityBps() view returns (uint16)",
]);

/// 🔴 THE HOOKED LINE KEEPS ITS TRACKER ON THE TOKEN, NOT IN THE PORTAL.
/// The legacy `launches` struct has a `tracker` word; the hooked one does not,
/// so `resolveLaunch` normalises that slot to the zero address for every hooked
/// launch. The page then read that zero as "this launch has no dividend
/// tracker" and told every visitor the token pays no holders - including one
/// routing HALF its tax to them. The tracker is a clone the token itself
/// points at.
const tokenTrackerAbi = parseAbi(["function rewardTracker() view returns (address)"]);

/// The v4 line's bond flag, which lives on the launch's HOOK, not the Portal:
/// the hook latches it inside the swap that crosses `bondTick` (see
/// `ARGUS_PORTALS` in lib/arc.ts). The first hooked Portal's hooks have no such
/// getter, so a failed read there is the honest "no milestone on this line".
const hookBondedAbi = parseAbi(["function bonded() view returns (bool)"]);

/// What the dividend tracker has actually moved, as opposed to the share the
/// allocation promises it.
///
/// 🔴 `totalPaid` IS IN PAYOUT-ASSET UNITS, NOT NATIVE. On every launch
/// deployed so far `payoutAsset()` is the 6-decimal `0x3600` view, so the figure
/// is 6dp and reads straight into {formatUsd} - $LOCK's tracker answers
/// 197,802,173 for $197.80. Handing that to a native-18 formatter, or a native
/// figure to this one, is the 1e12 error. The asset is READ rather than assumed
/// and the figure is withheld unless it is the quote asset, because a tracker
/// paying in something else would render its own units as dollars.
///
/// `totalDeposited` is read beside it because the pair is the interesting fact:
/// what arrived, and what has reached holders out of it. On $LOCK they differ
/// by 1,641 units of dust that has not settled to a holder yet.
const trackerTotalsAbi = parseAbi([
  "function totalPaid() view returns (uint256)",
  "function totalDeposited() view returns (uint256)",
  "function payoutAsset() view returns (address)",
]);

/// The splitter's own `creator()`.
///
/// READ FROM THE SPLITTER, not taken from `launch[0]`, and the two agreeing is
/// not the point: the lifetime payout below is a sum of logs FILTERED BY THIS
/// ADDRESS, and the label beside it on the card says "the creator". A figure and
/// its caption have to come from one source, or the day they disagree the card
/// reports one wallet's money under another's name.
const splitterCreatorAbi = parseAbi(["function creator() view returns (address)"]);

const Q96 = 2n ** 96n;

/// How much QUOTE is standing in a v4 position right now.
///
/// 🔴 THIS IS THE FIGURE THE PAGE MEANS BY "LIQUIDITY", and it is readable
/// after all. My first pass returned null here on the grounds that the singleton
/// PoolManager holds every pool in one balance, so there is no per-pool reserve
/// to look up - true of the BALANCE, and the wrong conclusion. A concentrated
/// position's composition is a function of its liquidity `L` and where the price
/// sits inside its range, and both of those are readable: `L` from StateView,
/// the bounds from the splitter, the price from slot0.
///
/// The two branches are the standard Uniswap v3/v4 amounts, and which one
/// applies depends on WHICH SIDE THE QUOTE SORTS TO - not on an assumption.
/// Roughly two Arc pools in five sort the other way, and getting it backwards
/// does not throw, it reports the token reserve as dollars.
///
///   quote is currency1:  amount1 = L * (sqrtP - sqrtLower) / 2**96
///   quote is currency0:  amount0 = L * (sqrtUpper - sqrtP) * 2**96
///                                  / (sqrtP * sqrtUpper)
///
/// The price is clamped into the range first: outside it the position holds
/// only one asset, and an unclamped subtraction would go negative and wrap.
function quoteReserveV4(
  liquidity: bigint,
  sqrtP: bigint,
  sqrtLower: bigint,
  sqrtUpper: bigint,
  quoteIsToken1: boolean
): bigint {
  if (liquidity === 0n || sqrtP === 0n || sqrtLower === 0n || sqrtUpper <= sqrtLower) return 0n;
  const p = sqrtP < sqrtLower ? sqrtLower : sqrtP > sqrtUpper ? sqrtUpper : sqrtP;
  if (quoteIsToken1) return (liquidity * (p - sqrtLower)) / Q96;
  return (liquidity * (sqrtUpper - p) * Q96) / (p * sqrtUpper);
}

/// A RAW AMOUNT of the quote asset, in USDC's 6dp units, at today's rate.
///
/// 🔴 IT IS {composeUsdc6X18} AT A DIFFERENT SCALE, AND THE PARAMETER NAME ON
/// THAT FUNCTION DOES NOT APPLY HERE. Read it as the arithmetic rather than as
/// the name: `compose(v, q) = v * q.priceUsdc6X18 / 10**q.decimals / 10**18`
/// turns "quote base units, scaled by S" into "USDC 6dp units, scaled by S" for
/// ANY S, because every term in it is dimensionless once the quote's own unit
/// and its price's 1e18 are divided out. A PRICE uses S = 1e18, which is where
/// the `X18` in that parameter's name comes from. An AMOUNT uses S = 1. Same
/// conversion, same single price path, and that is the point: a second
/// expression here is how the page and the board end up disagreeing about what
/// an ARGUS is worth.
///
/// 🔴 CONVERTING AN AMOUNT IS ONLY HONEST BECAUSE POOL DEPTH IS A *CURRENT*
/// QUANTITY. The reserve is read in the same multicall as the price that
/// converts it, so both describe one instant. A HISTORY - a chart, a trades
/// tape - is the case this must never be extended to: those points are quote
/// amounts from blocks spread over days, and multiplying them by today's quote
/// price would draw a dollar line that never existed. See the note at the top
/// of lib/quotePricing.ts.
///
/// 🔴 THE USDC PATH IS THE IDENTITY, WHICH IS WHY THIS IS SAFE TO PUT ON EVERY
/// LAUNCH. {USDC_QUOTE} is `{decimals: 6, priceUsdc6X18: 10n**24n}`, so the
/// expression reduces to `v * 10**24 / 10**6 / 10**18 === v`: exactly the raw
/// figure this field carried before, bit for bit, with no rounding step
/// introduced. Pinned as a test rather than argued - see lib/swap.test.ts.
function quoteAmountToUsdc6(rawQuoteAmount: bigint, quote: QuoteUsd): bigint {
  return composeUsdc6X18(rawQuoteAmount, quote);
}

export type PoolRead =
  | {
      kind: "ok";
      pool: Address;
      /// Which side of the pool the token sorts to, READ from token0() rather
      /// than derived from the address ordering. It is the argument the price
      /// replay in lib/priceSeries.ts most needs right: the pool quotes token1
      /// per token0 in raw units, so this decides whether the ratio is inverted,
      /// and getting it backwards does not throw, it reports 1/p. Roughly one
      /// Arc token in five sorts below 0x3600 and flips.
      tokenIsToken0: boolean;
      /// The pool's own fee tier, read rather than assumed. ArgusPortal opens every
      /// launch at 10000, but that is the Portal's constant, not this pool's.
      fee: number;
      /// Null when the pool has never been initialized, which is a real state and
      /// not the same as a price of zero.
      priceUsdc6X18: string | null;
      marketCapUsdc6: string | null;
      /// The pool's QUOTE-SIDE depth, in USDC's 6dp units. A launch opens
      /// single-sided, so a token nobody has bought yet holds none of it, and that
      /// zero is a true reading rather than a failure.
      ///
      /// 🔴 IT IS DOLLARS ON EVERY LINE NOW, AND IT IS NOT ALWAYS A BALANCE.
      /// The v3 branch reads USDC sitting in the pool CONTRACT. The v4 branch has
      /// no pool contract to read - the singleton PoolManager holds every pool on
      /// the chain in one balance - so it computes the quote side of the locked
      /// position from its liquidity and the price inside its range, then converts
      /// that raw amount through the quote's own dollar price. For a USDC launch
      /// the conversion is the identity and the figure is what it always was; for
      /// an ARGUS-quoted launch it is the ARGUS reserve at what an ARGUS is worth.
      /// See {quoteAmountToUsdc6}, which also says why converting THIS amount is
      /// honest where converting a historical one would not be.
      ///
      /// Null still means a read FAILED, never zero. "This pool holds nothing"
      /// and "we could not look" are different findings.
      liquidityUsdc6: string | null;
      /// The v4 pool's id, null on a v3 pool. Present so a caller that wants to
      /// read the singleton - a chart, a swap walk - does not have to rebuild it
      /// and risk rebuilding it differently.
      poolId?: `0x${string}` | null;
      /// The launch's hook, null on a v3 pool. IT IS THE POOL'S IDENTITY, not a
      /// decoration: the hook address is one of the five fields hashed into the
      /// pool id, so a caller that has to build a `PoolKey` - anything placing a
      /// trade - needs this and cannot derive it from the id. A trade panel
      /// given only the id can read the pool and not swap through it.
      hook?: Address | null;
    }
  /// `mainPool()` answered, and its answer was the zero address. WE LOOKED. The
  /// page must not print "we did not manage to look" over this, which is the
  /// same unreadable-versus-absent distinction TokenRead draws at the top level,
  /// missed one level down.
  | {kind: "unset"}
  /// A pool address we could not read: the RPC failed, or a call in the batch
  /// did. Says nothing about the pool.
  | {kind: "unreadable"};

export type TokenRead =
  /// The URL segment is not 40 hex characters. Separated from the miss below
  /// because "we could not read that token" is a false statement about a string
  /// that was never a token.
  | {kind: "bad-address"}
  /// The chain could not be reached, or a read that must succeed did not. NOT
  /// folded into `not-a-launch`: that branch asserts the Portal has no record of
  /// this token, and an RPC timeout is not evidence of that.
  | {kind: "unreadable"; address: string}
  /// NO PORTAL knows this token: every one of them answered, and every one
  /// returned a zero creator. The plural is the whole meaning of this branch.
  /// While there was a single Portal it could be read as "the Portal has no
  /// record of this", and the day a second Portal is deployed that reading turns
  /// every earlier launch into a page saying it was never a launch - which is
  /// the failure this whole change exists to prevent. One Portal declining to
  /// answer is `unreadable`, never this.
  | {kind: "not-a-launch"; address: string}
  /// 🔴 A LAUNCH THIS SITE CANNOT PRICE: paired against an asset whose own USD
  /// price could not be read. See lib/quoteListing.ts and lib/quotePricing.ts.
  ///
  /// 🔴 IT USED TO MEAN "NOT USDC", AND THAT IS NO LONGER THE TEST. A launch
  /// quoted in an approved asset this site can price renders in full, with its
  /// dollar figures composed through that quote. What lands here now is a quote
  /// that is not a launch on this pad, or whose pool was never initialized, or
  /// which is itself quoted in something other than USDC - cases where there is
  /// no dollar figure to be had rather than one we declined to compute.
  ///
  /// Returned BEFORE any token, pool or log read, and carrying no name, price
  /// or pool, so nothing that prices a launch or trades it can be handed one.
  | {kind: "unlisted"; address: Address; quoteAsset: Address}
  | {
      kind: "ok";
      address: Address;
      creator: Address;
      /// Struct index 4. The bond milestone is a latched flag: `bond()` sets it
      /// once the price crosses the bond tick, and it moves no funds.
      /// 🔴 NULL ON THE HOOKED LINE, which has no bonding curve, so
      /// "has not graduated" would be a claim about a process that does not
      /// exist. Consumers must not read null as false.
      bonded: boolean | null;
      /// Struct index 7. Zero when the launch configured no dividend share, and
      /// the ONLY thing that makes "holders are paid automatically" a true
      /// sentence about this token.
      tracker: Address;
      /// 🔴 WHETHER HOLDERS ARE PAID, STATED RATHER THAN INFERRED. The page
      /// used to decide this by asking whether `tracker` was the zero address,
      /// which is not the same question and was wrong on the whole hooked line:
      /// those launches keep no tracker in the Portal's struct, so the field
      /// normalised to zero and every hooked token was described as paying no
      /// holder dividends. One of them was routing half its tax to holders.
      ///
      /// Null means nobody could read the share, which is not zero. A caller
      /// that renders null as "no dividends" repeats the original bug in a
      /// smaller way.
      dividendBps: number | null;
      /// The rest of the allocation, as shares OF THE TAX summing to 10,000.
      ///
      /// 🔴 ALL FOUR OR NONE. They are rendered as a breakdown that must add
      /// up, so a partial read is worse than no read: three parts of four shown
      /// as a whole is a chart that lies about where a quarter of the money
      /// goes. The consumer checks `allocation !== null` once rather than four
      /// separate nulls, which is why this is one object and not four fields.
      allocation: {creator: number; burn: number; dividends: number; liquidity: number} | null;
      name: string;
      symbol: string;
      decimals: number;
      totalSupply: string;
      /// From logo(), already trimmed. Null when the token predates the getter
      /// or returned something unusable. TokenAvatar does its own https and
      /// non-local host validation on top.
      logo: string | null;
      buyTaxBps: number;
      sellTaxBps: number;
      /// False only before ArgusPortal calls graduate(). While false, every
      /// transfer touching the pool reverts, so trading is not open.
      graduated: boolean | null;
      /// Tax collected and waiting for a swap-back. DENOMINATED IN TOKENS, in
      /// base units - not USDC, and never to be handed to formatUsd.
      /// Unix seconds after which currentTaxes() returns (0, 0). Zero means the
      /// tax is permanent. Null when the read failed, which is NOT the same as
      /// zero: the live tokenImpl is old enough that logo() reverts on it, so a
      /// getter answering nothing is a live possibility rather than a defensive
      /// one, and "no tax window" is a claim that needs a reading behind it.
      taxExpiry: string | null;
      /// How far the price has travelled from the opening tick toward the bond
      /// tick, in basis points, clamped to 0..10000. Null when the ticks are
      /// equal or the pool could not be read.
      ///
      /// It is an ABSOLUTE distance rather than a signed one. Which direction
      /// the curve runs depends on the token's ordering against USDC - roughly
      /// one launch in five sorts below the quote asset and the pair comes out
      /// reversed - so a sign here would be right for four tokens in five and
      /// silently inverted for the fifth. Same computation lib/board.ts uses,
      /// deliberately, so the board card and this page cannot disagree about
      /// how far along the same token is.
      boardingBps: number | null;
      /// Raw base units held at DEAD. Null when the read FAILED, never zero:
      /// "nothing has been burned" and "we could not look" are different answers
      /// and only one of them is a claim about the token.
      burnedRaw: string | null;
      /// The chain's own clock, from the SAME eth_call as currentTaxes(). It
      /// exists for exactly one comparison - has taxExpiry passed - and that
      /// comparison is only sound against the clock the token answered under.
      /// Null when Multicall3 did not answer, and the page then declines to say
      /// which side of the expiry it is on rather than guessing.
      chainTime: string | null;
      poolRead: PoolRead;
      /// The block the pool batch was answered at. Null when there was no pool
      /// batch, or when Multicall3's own entry in it failed.
      block: string | null;
      /// What the tax has ACTUALLY delivered, beside the shares that say where
      /// it is supposed to go.
      ///
      /// 🔴 EVERY FIELD IS NULLABLE AND NULL IS NEVER ZERO. These are the
      /// figures a creator and a holder check to see whether the thing works, so
      /// a read that did not land must render as nothing rather than as a
      /// disappointing number. Three separate sources have to be told apart:
      /// a real zero (the tracker answered and has paid nothing yet), a launch
      /// that has no such bucket at all (`burnBps == 0`, no tracker,
      /// `liquidityBps == 0`), and a read that failed. Only the first is a
      /// figure; the other two render nothing, and the caller gates on the
      /// allocation for the second.
      payouts: {
        /// The tracker's lifetime payout to holders, 6dp, and what was put in.
        /// Null unless the tracker answered AND pays in the quote asset - see
        /// {trackerTotalsAbi}.
        dividendsPaidUsdc6: string | null;
        dividendsDepositedUsdc6: string | null;
        /// Tax put back into the locked position, from the LOCKER's measured
        /// `PrincipalAdded` delta. Null unless `liquidityBps > 0` and the log
        /// walk covered the launch's whole history.
        liquidityAddedUsdc6: string | null;
        liquidityAddedToken18: string | null;
      };
      /// Lifetime tax paid to the creator: `Paid` plus `Claimed` off the
      /// splitter, summed on the server. Null on the v3 line, which has no
      /// splitter, and null whenever the walk did not cover the whole history.
      /// Decimal strings, because this crosses into a client component.
      creatorPaid: CreatorPaidRead | null;
      creatorClaimed: CreatorPaidRead | null;
      creatorProcessorClaimed: CreatorPaidRead | null;
      claimsObservedAt: string;
      /// This launch's own splitter, or null on the v3 line, which has none.
      ///
      /// 🔴 IT IS RETURNED FOR THE TRADES TABLE, AND IT IS LOAD-BEARING
      /// RATHER THAN INFORMATIONAL. A swap whose transaction went through the
      /// launch's OWN machinery is a keeper cranking a tax swap-back, not
      /// somebody who chose to trade, and lib/trades.ts tells the two apart by
      /// matching the transaction's `to` against this launch's own addresses.
      /// Measured live: $ARGUS's machinery rows go through the TOKEN and
      /// $LOCK's go through the SPLITTER, so a caller that passes only the
      /// token catches the first and misses the second - and $LOCK's four
      /// machinery rows are all side BUY, so untagged they render as four
      /// people buying it.
      ///
      /// Null on the v3 line is the honest answer rather than a gap: those
      /// launches keep no splitter, and their machinery rows go through the
      /// token, which the caller already has.
      splitter: Address | null;
      /// WHAT THIS LAUNCH TRADES AGAINST, and Arc USDC on every line but
      /// Portal #6's alt-quoted launches.
      ///
      /// 🔴 IT IS ON THIS TYPE SO THE PAGE CAN TELL A SPOT FIGURE FROM A
      /// HISTORY. `priceUsdc6X18` and `marketCapUsdc6` are composed through the
      /// quote and are dollars on every row. A CHART and a TRADES TAPE are not:
      /// their points are quote amounts from blocks spread over hours or days,
      /// and multiplying those by today's quote price would draw a dollar line
      /// that never existed. The page withholds both when this is not USDC, and
      /// it needs this field to know.
      ///
      /// The TRADE PANEL needs it for a harder reason, and the reason inverted:
      /// it used to build its own pool key with USDC PINNED, so on any other
      /// quote it priced and would have routed a swap through a pool that does
      /// not exist. It now takes this field and hashes it into the key, which is
      /// what makes an ARGUS-quoted launch tradeable at all. A wrong value here
      /// is no longer a bad number on a page; it is a swap against the wrong
      /// asset.
      quoteAsset: Address;
      /// The quote's ticker, for the notes that say why a panel is missing.
      /// Null when the asset would not answer `symbol()`; the copy then names
      /// the address instead of printing an empty string.
      quoteSymbol: string | null;
      /// 🔴 THE QUOTE'S OWN DECIMALS, READ FROM THE ASSET, NEVER ASSUMED.
      ///
      /// Arc USDC's ERC-20 view is 6dp and ARGUS is 18dp: one balance exactly
      /// 1e12 apart. Two different consumers need this and neither can default:
      ///
      ///   THE CHART AND THE TAPE draw in the quote rather than refusing, so a
      ///   wrong decimals prints a figure a trillion out while looking entirely
      ///   normal. That is the failure lib/quotePricing.ts's "READ, NEVER
      ///   ASSUMED" note exists for.
      ///
      ///   THE TRADE PANEL sizes a SPEND with it: what a typed "25" parses to,
      ///   what a balance prints as, what the approval grants, what the slippage
      ///   floor is computed in. Wrong here is not a bad number on a screen, it
      ///   is an approval for a trillionth of what someone meant, or a spend of
      ///   a trillion times it.
      ///
      /// {readQuoteUsd} already read it to compose the dollar price above, or it
      /// is {USDC_QUOTE}'s constant 6 for the gas token, so this costs no extra
      /// call on a page that re-renders every twenty seconds.
      quoteDecimals: number;
    };

/* --------------------------------- reading -------------------------------- */

const asString = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s ? s : null;
};

/**
 * Everything the page knows about one token.
 *
 * cache() dedupes this between generateMetadata and the render, which are two
 * separate entries into the module for a single request. It does not persist
 * across requests, so nothing here is ever stale.
 *
 * NOTHING IN HERE MAY THROW. `next build` walks this route, and a page that
 * throws during a read has no way to render the honest "could not read it"
 * state that is the whole point of the exercise.
 */
export const readToken = cache((raw: string): Promise<TokenRead> => readTokenWith(publicClient(), raw));

/// {readToken} with its reader and its default as a parameter: a TEST SEAM,
/// the way `resolveLaunch` takes `portals`. The page never passes it.
///
/// 🔴 `altQuotes` IS GONE. It was a build-time switch that decided whether a
/// non-USDC launch got a page at all, and it was the right shape while the
/// answer was a policy. It is now a measurement - see {listedOnSite} - so a
/// parameter saying "pretend we can price it" would be a way to render figures
/// nobody read, which is the one thing this module exists to prevent.
export async function readTokenWith(
  pc: ReturnType<typeof publicClient>,
  raw: string,
  opts: {portals?: readonly Address[]} = {}
): Promise<TokenRead> {
  if (!ADDRESS_RE.test(raw)) return {kind: "bad-address"};
  // Lowercased before it reaches viem. A mixed-case address that fails the
  // EIP-55 checksum makes viem throw, and that throw would be reported as an
  // RPC failure when the real fault is in the URL.
  const address = raw.toLowerCase() as Address;

  // Round 1. The Portals' mappings are the gate: everything after it is only
  // meaningful for a token one of them actually launched. `resolveLaunch` asks
  // all of them in ONE multicall, so this costs the same single `eth_call` it
  // cost when there was one Portal to ask, and it comes back already separating
  // "nobody launched this" from "somebody could not be asked".
  const found = await resolveLaunch(pc, address, opts.portals);
  if (found.kind === "unreadable") return {kind: "unreadable", address};
  if (found.kind === "none") return {kind: "not-a-launch", address};
  /// WHAT THIS LAUNCH'S QUOTE LEG IS WORTH, WHICH DECIDES BOTH WHETHER THE
  /// PAGE RENDERS AND WHAT ITS PRICE IS.
  ///
  /// 🔴 THE GATE USED TO COST NO READ AND NOW COSTS ONE, ON THE ONLY LAUNCH ON
  /// THE PAD THAT IS NOT QUOTED IN ARC USDC. The comment this replaces said
  /// "the quote arrived with the record, so refusing costs no read", and that
  /// was true of a REFUSAL. Refusing is no longer the answer for an approved
  /// quote we can price, and the only way to know whether we can is to go and
  /// price it. Arc USDC short-circuits inside {readQuoteUsd} with no call at
  /// all, so every other launch reaches round 2 having made exactly the reads
  /// it made before.
  ///
  /// STILL BEFORE ROUND 2. A launch whose quote cannot be priced returns here,
  /// so no token, pool, tracker or log read is paid for a page that will show a
  /// note and nothing else.
  const quoteAsset = found.hooked ? found.hooked.quoteAsset : USDC_QUOTE.address;
  const quoteUsd = isUsdcQuote(quoteAsset)
    ? USDC_QUOTE
    : ((await readQuoteUsd(pc, [quoteAsset], opts.portals).catch(() => null))?.get(
        quoteAsset.toLowerCase()
      ) ?? null);
  if (!listedOnSite(quoteAsset, quoteUsd)) {
    return {kind: "unlisted", address, quoteAsset};
  }
  /// Non-null from here: {listedOnSite} is exactly the test that it is, and USDC
  /// took the constant above. Narrowed into a local so the price call sites read
  /// as arithmetic rather than as a null check repeated three times.
  const quote: QuoteUsd = quoteUsd ?? USDC_QUOTE;
  const launch = found.launch;
  const creator = launch[0];
  /// 🔴 NON-NULL MEANS THE HOOKED LINE, AND THE TOKEN CANNOT ANSWER FOR
  /// ITSELF. `ArgusV4LaunchToken` has no `currentTaxes()`, no `graduated()`,
  /// no `mainPool()` and no `taxExpiry()` - four of the seven reads the gate
  /// below used to require - because on that line the rates are immutables on
  /// the HOOK, there is no bonding curve to graduate from, and v4 has no pool
  /// CONTRACT to name. Every one of those reverts, so a hooked token failed the
  /// gate and its own page said we could not read it, while the board beside it
  /// rendered the same token correctly from the same launch record.
  const hooked = found.hooked;

  // Round 2. One eth_call through Multicall3, so the eleven answers describe one
  // block rather than eleven moments. The clock is APPENDED rather than slotted
  // in beside taxExpiry: everything above it is positional, and the required-
  // seven gate below counts on that order.
  const t = {address, abi: tokenAbi} as const;
  let token;
  try {
    token = await pc.multicall({
      allowFailure: true,
      contracts: [
        {...t, functionName: "name"},
        {...t, functionName: "symbol"},
        {...t, functionName: "decimals"},
        {...t, functionName: "totalSupply"},
        {...t, functionName: "currentTaxes"},
        {...t, functionName: "graduated"},
        {...t, functionName: "mainPool"},
        {...t, functionName: "logo"},
        {...t, functionName: "taxExpiry"},
        // Tokens sitting at the burn address. The processor's dispatch() sends
        // the burn leg to DEAD rather than calling burn(), so these are out of
        // circulation but still inside totalSupply - which is why the market cap
        // above still counts every one of them.
        {...t, functionName: "balanceOf", args: [DEAD]},
        {
          address: pc.chain.contracts.multicall3.address,
          abi: multicall3Abi,
          functionName: "getCurrentBlockTimestamp",
        },
      ],
    });
  } catch {
    return {kind: "unreadable", address};
  }

  const [nameR, symbolR, decimalsR, supplyR, taxesR, graduatedR, mainPoolR, logoR, expiryR, burnedR, nowR] =
    token;

  // The required seven. A launch that cannot answer these is not something to
  // render half of: without decimals and supply there is no price and no market
  // cap, and inventing either is the defect being removed.
  // THE REQUIRED READS, AND THREE OF THEM ARE REQUIRED ONLY OF THE LEGACY LINE.
  // `name`, `symbol`, `decimals` and `totalSupply` are ERC-20 and every line
  // answers them; without decimals and supply there is no price and no market
  // cap, and inventing either is the defect this gate exists to prevent.
  //
  // `currentTaxes`, `graduated` and `mainPool` are a different matter: they do
  // not exist on the hooked token AT ALL, so requiring them there is requiring a
  // token to answer a question its line does not have. The launch record already
  // carries the answers.
  if (
    nameR.status !== "success" ||
    symbolR.status !== "success" ||
    decimalsR.status !== "success" ||
    supplyR.status !== "success"
  ) {
    return {kind: "unreadable", address};
  }
  if (!hooked && (taxesR.status !== "success" || graduatedR.status !== "success" || mainPoolR.status !== "success")) {
    return {kind: "unreadable", address};
  }

  const decimals = Number(decimalsR.result);
  // A token reporting nonsense decimals would make 10n ** decimals either throw
  // or produce a meaningless price. Refuse rather than publish the meaningless one.
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    return {kind: "unreadable", address};
  }

  // From the HOOK's immutables where the token has no getter, and from the
  // token where it does. Both are chain facts; only the source differs.
  const [buyTaxBps, sellTaxBps] = hooked
    ? ([hooked.buyTaxBps, hooked.sellTaxBps] as const)
    : (taxesR.result as readonly [number, number]);
  const mainPool = hooked ? ZERO : (mainPoolR.result as Address);

  // logo() is optional for a real reason, not defensively: the live tokenImpl is
  // an immutable on the Portal, and the getter was added after that Portal went
  // out. Tokens from the current Portal have no logo() at all, so a revert here
  // is the expected answer rather than a fault.
  // RESOLVED, not raw. logo() returns the bare `ipfs://CID` the token stores on
  // purpose - baking a gateway into a token's storage would freeze one company
  // into data that outlives us - and TokenAvatar is https-only by design, so the
  // raw form was silently rejected and every Argus token drew a monogram on its
  // own page. resolveLogo is the same one the board uses, so the two cannot
  // drift into disagreeing about what a token's art is.
  const logo = resolveLogo(logoR.status === "success" ? asString(logoR.result) : null);

  const [vaultWithdrawals,processorWithdrawals]=await Promise.all([
    readClaimedTo({vault:hooked?hooked.splitter:launch[8] as string,who:launch[0] as string,portal:found.portal,quote:quoteAsset,token:address,splitter:Boolean(hooked)}).catch(()=>null),
    !hooked && launch[6]!==ZERO?readClaimedTo({vault:launch[6] as string,who:launch[0] as string,portal:found.portal,quote:quoteAsset,token:address,splitter:false,processor:true}).catch(()=>null):Promise.resolve(null)
  ]);
  const base = {
    kind: "ok" as const,
    address,
    creator,
    // Null rather than false on the hooked line: it has no bonding curve, so
    // "has not graduated" would be a claim about a process that does not exist.
    bonded: hooked ? null : launch[4],
    tracker: launch[7],
    name: nameR.result,
    symbol: symbolR.result,
    decimals,
    totalSupply: supplyR.result.toString(),
    logo,
    buyTaxBps: Number(buyTaxBps),
    sellTaxBps: Number(sellTaxBps),
    graduated: hooked ? null : (graduatedR.result as boolean),
    taxExpiry: expiryR.status === "success" ? expiryR.result.toString() : null,
    burnedRaw: burnedR.status === "success" ? burnedR.result.toString() : null,
    chainTime: nowR.status === "success" ? nowR.result.toString() : null,
    // DEFAULTED HERE, ON THE BASE, so that every early return - and every
    // return a later edit adds - reports "not read" rather than failing to
    // compile or, worse, being given a plausible zero to satisfy the type. Only
    // the hooked branch overrides them, because only that line has a splitter.
    payouts: {
      dividendsPaidUsdc6: null,
      dividendsDepositedUsdc6: null,
      liquidityAddedUsdc6: null,
      liquidityAddedToken18: null,
    },
    creatorPaid: null,
    creatorClaimed: creatorPaidRead(vaultWithdrawals,quote.symbol===null?null:{symbol:quote.symbol,decimals:quote.decimals}),
    creatorProcessorClaimed: creatorPaidRead(processorWithdrawals,quote.symbol===null?null:{symbol:quote.symbol,decimals:quote.decimals}),
    claimsObservedAt: new Date().toISOString(),
    // ON THE BASE FOR THE SAME REASON, and here the reason has teeth: the
    // hooked branch below returns `{...base}` from four places, two of them
    // bailouts that never reach the splitter reads. Setting this at the
    // successful return alone would leave a hooked launch whose pool read
    // failed with no splitter - and the trades table would then render its tax
    // cranks as ordinary buys on exactly the page that is already degraded.
    splitter: hooked ? hooked.splitter : null,
    // ON THE BASE, so the four early returns in the hooked branch below carry
    // it too: a page that could not read the pool still knows what the launch
    // is priced in, and a panel gated on this must not fall open because a
    // degraded read forgot to set it.
    quoteAsset,
    quoteSymbol: quote.symbol,
    // ON THE BASE with the other two, and from the SAME object the price is
    // composed through. A hooked launch whose pool read failed still knows what
    // its money is denominated in, so nothing downstream has to pick a decimals
    // for a degraded read - and the decimals that SIZE a trade can never be a
    // different number from the decimals that PRICE it.
    quoteDecimals: quote.decimals,
  };

  // boardingBps NULL rather than 0 on every path that never got a tick. Zero is
  // a claim that the price has not moved off the opening price; null is the
  // truth, which is that nothing was read.
  // 🔴 THE v4 POOL IS NOT A CONTRACT, so it is read a different way and
  // this branch has to come BEFORE the zero-address one. On the hooked line
  // `mainPool` is zero by construction rather than because nothing was set, and
  // falling into "unset" is what printed "this token has no pool set" over a
  // pool that had already taken twenty-nine swaps.
  //
  // Everything the page needs is still readable, just from elsewhere: the price
  // from the singleton's StateView keyed by pool id, the orientation from the
  // launch record rather than from `token0()`, and the fee from the Portal's own
  // constant. The one figure that genuinely does not exist is the pool's USDC
  // reserve - see `liquidityUsdc6`.
  if (hooked) {
    // THE LAUNCH'S OWN QUOTE, which Portal #6 records per launch and every
    // older hooked Portal pins to USDC. It is one of the pool key's five
    // fields, so a constant here names the wrong pool the day a launch quotes
    // anything else. See {HookedExtras}.
    const poolId = poolIdFor(address, {
      fee: V4_POOL_FEE,
      tickSpacing: V4_TICK_SPACING,
      hooks: hooked.hook,
      quote: hooked.quoteAsset,
    }).id;
    /// 🔴 THIS NO LONGER GATES THE PRICE, AND IT STILL GATES EVERY RAW QUOTE
    /// AMOUNT. The distinction is the whole of what changed.
    ///
    /// A PRICE is a ratio, and a ratio can be carried into dollars by
    /// multiplying through the quote's own dollar price - which is what
    /// `quote` above holds and what the market cap below is composed from. So
    /// price and cap are now real figures for an ARGUS-quoted launch.
    ///
    /// AN AMOUNT CAN, BUT ONLY WHERE IT IS A *CURRENT* QUANTITY. Pool depth is
    /// read in the same multicall as the price that converts it, so the two
    /// describe one instant and `liquidityUsdc6` is now composed rather than
    /// withheld - see {quoteAmountToUsdc6}.
    ///
    /// The tracker's totals and the locker's principal are NOT that. They are
    /// LIFETIME sums, accumulated over every block since the launch, and
    /// today's quote price says nothing about what the quote was worth when
    /// each part of them arrived. Converting those would be the history
    /// mistake wearing an amount's clothes, so they stay withheld and the page
    /// renders each as an absence.
    const quotedInUsdc = isUsdcQuote(hooked.quoteAsset);

    let v4;
    try {
      v4 = await pc.multicall({
        allowFailure: true,
        contracts: [
          // The two StateView reads, from lib/v4.ts rather than spelled out
          // again here: the trade panel makes the same pair, and two copies of
          // "how you read a v4 pool" is how one of them ends up asking the
          // PoolManager for a `slot0()` it does not have.
          ...v4StateCalls(poolId),
          {
            address: hooked.splitter,
            abi: splitterRangeAbi,
            functionName: "sqrtLowerX96" as const,
          },
          {
            address: hooked.splitter,
            abi: splitterRangeAbi,
            functionName: "sqrtUpperX96" as const,
          },
          {
            address: hooked.splitter,
            abi: splitterRangeAbi,
            functionName: "dividendBps" as const,
          },
          {address: hooked.splitter, abi: splitterRangeAbi, functionName: "creatorBps" as const},
          {address: hooked.splitter, abi: splitterRangeAbi, functionName: "burnBps" as const},
          {address: hooked.splitter, abi: splitterRangeAbi, functionName: "liquidityBps" as const},
          {address, abi: tokenTrackerAbi, functionName: "rewardTracker" as const},
          {
            address: pc.chain.contracts.multicall3.address,
            abi: multicall3Abi,
            functionName: "getBlockNumber" as const,
          },
          {address: hooked.splitter, abi: splitterCreatorAbi, functionName: "creator" as const},
          // LAST, so every positional read above keeps its index.
          {address: hooked.hook, abi: hookBondedAbi, functionName: "bonded" as const},
        ],
      });
    } catch {
      return {...base, dividendBps: null, allocation: null, boardingBps: null, poolRead: {kind: "unreadable"}, block: null};
    }

    // Destructured positionally, so the order here must match the array above.
    const [slotR, liqR, loR, hiR, divR, creR, burR, lqbR, trkR, blkR, splitterCreatorR, bondedR] = v4;
    if (slotR.status !== "success") {
      return {...base, dividendBps: null, allocation: null, boardingBps: null, poolRead: {kind: "unreadable"}, block: null};
    }

    const sqrt = slotR.result[0] as bigint;
    // A pool that was never initialized reads zero here, which is a real state
    // and not a failure - the same distinction the v3 branch draws below.
    const tokenIsToken0 = launch[3] as boolean;
    // COMPOSED THROUGH THE QUOTE. For a USDC launch `quote` is the identity and
    // this is the figure it always was; for BABYARGUS it is the ARGUS ratio
    // multiplied by what an ARGUS is worth. Both readings come from this
    // request, so it is a spot price and nothing downstream may build a series
    // out of it.
    const price = sqrt === 0n ? null : priceUsdc6X18(sqrt, tokenIsToken0, decimals, quote);

    // 🔴 THE MILESTONE IS READ, NOT ASSUMED ABSENT, AND THAT IS THE FIX.
    // This returned a flat null with a comment saying "no curve on this line",
    // which was true while the only hooked Portal had no bond tick anywhere on
    // chain. The bonded Portal records `tickBond` per launch and its hook
    // latches on it, so a null here printed "Unavailable" over a milestone the
    // chain knows - which is what the page was doing.
    //
    // `launch[2]` is the milestone in the normalised ten-field shape, and it is
    // 0 for the older hooked line, which has none. Zero is not a legal bond
    // tick here: `ArgusV4HookedPortal:1244` refuses a launch whose bond tick
    // equals its start tick, so `tickBond === tickStart` is exactly the "no
    // milestone" case and is reported as null rather than as 0%.
    //
    // The expression is character-for-character the one lib/board.ts uses, so
    // this page and the board card cannot disagree about the same token. It is
    // direction-agnostic for the same reason: the Portal refuses a launch whose
    // ticks are not ordered the way the token's side implies, so numerator and
    // denominator carry the same sign either way.
    const boardingV4 = bondProgressBps(
      slotR.result[1] as number,
      launch[1] as number,
      launch[2] as number
    );

    // Round 3, and it has to be a second round: the tracker's address is an
    // answer from round 2, so nothing could ask it for a total until now. The
    // two log walks run beside it rather than after it - they touch different
    // contracts and neither depends on the other.
    //
    // NOTHING HERE MAY THROW OR BLOCK THE PAGE. Each part settles to null on its
    // own, the walks carry their own time budget (see lib/payouts.ts), and a
    // figure that is not ready is a figure the page does not print.
    const trackerAddress = trkR.status === "success" ? (trkR.result as Address) : ZERO;
    const splitterCreator =
      splitterCreatorR.status === "success" ? (splitterCreatorR.result as Address) : null;
    const liquidityBps = lqbR.status === "success" ? Number(lqbR.result as number) : 0;

    const [trackerTotals, creatorPaid, principal] = await Promise.all([
      trackerAddress === ZERO
        ? Promise.resolve(null)
        : pc
            .multicall({
              allowFailure: true,
              contracts: [
                {address: trackerAddress, abi: trackerTotalsAbi, functionName: "totalPaid"},
                {address: trackerAddress, abi: trackerTotalsAbi, functionName: "totalDeposited"},
                {address: trackerAddress, abi: trackerTotalsAbi, functionName: "payoutAsset"},
              ],
            })
            .catch(() => null),
      // Each row is summed in the currency it NAMES: USDC, this launch's
      // quote, or the token (see `sumByCurrency`), so an ARGUS payout is
      // ARGUS and never "the token" or dollars. On Portal #7 a launch quoted
      // in anything but USDC can pay its creator USDC; that lands in `usdc6`,
      // not in the token's eighteen decimals (review L-3).
      splitterCreator === null
        ? Promise.resolve(null)
        : readPaidTo({
            splitter: hooked.splitter,
            who: splitterCreator,
            portal: found.portal,
            quote: hooked.quoteAsset,
            token: address,
          }).catch(() => null),
      // GATED ON THE SHARE, and that gate is the honest part. With
      // `liquidityBps == 0` there is no liquidity bucket to have delivered
      // anything, so a zero would describe a feature this launch does not have -
      // the same rule the allocation donut follows by dropping empty buckets.
      // Every launch on Arc reads zero here today, so this walk never runs.
      //
      // The quote leg is dollars only when the quote is USDC; `sumPrincipal`
      // is told the quote, and the figure below is withheld otherwise.
      liquidityBps > 0
        ? readPrincipalAdded({locker: launch[8] as Address, portal: found.portal, quote: hooked.quoteAsset}).catch(
            () => null
          )
        : Promise.resolve(null),
    ]);

    // The tracker's units, checked before its numbers are believed as dollars.
    const payoutAssetR = trackerTotals?.[2];
    const paysInQuote =
      payoutAssetR?.status === "success" &&
      (payoutAssetR.result as Address).toLowerCase() === USDC.toLowerCase();
    const paidR = trackerTotals?.[0];
    const depositedR = trackerTotals?.[1];

    return {
      ...base,
      // 🔴 READ OFF THE HOOK. This was a flat null on the whole hooked line, so
      // a launch the hook had already latched as bonded (POTATO, Portal #4)
      // rendered as unbonded: "anyone can call bond()" above the milestone, on
      // a Portal that has no bond(), and a bare percentage once the price fell
      // back. Null only where the hook has no getter (the first hooked Portal)
      // or the read failed.
      bonded: bondedR?.status === "success" ? (bondedR.result as boolean) : null,
      // The tracker comes off the TOKEN on this line. `base` carries the zero
      // the hooked normalisation put in the Portal struct's tracker slot.
      tracker: trkR.status === "success" ? (trkR.result as Address) : base.tracker,
      payouts: {
        dividendsPaidUsdc6:
          paysInQuote && paidR?.status === "success" ? (paidR.result as bigint).toString() : null,
        dividendsDepositedUsdc6:
          paysInQuote && depositedR?.status === "success"
            ? (depositedR.result as bigint).toString()
            : null,
        // Dollars only when the quote IS dollars. On any other quote the
        // locker's quote leg is raw units of that quote, and "$0 added" over a
        // position that grew in ARGUS would be the wrong kind of zero.
        liquidityAddedUsdc6: principal && quotedInUsdc ? principal.usdc6.toString() : null,
        liquidityAddedToken18: principal && quotedInUsdc ? principal.token18.toString() : null,
      },
      // 🔴 THE UNIT RIDES WITH THE AMOUNT, AND WITHOUT ONE THE FIGURE IS
      // WITHHELD. A launch quoted in USDC names its own unit. Every other quote
      // names its own too, off `quote` above - which {readQuoteUsd} already
      // read `decimals()` and `symbol()` for, because it cannot price a quote
      // without them. This used to pass null there and withhold the whole
      // lifetime block on an ARGUS launch the moment its creator was ever paid:
      // `creatorPaidRead` returns null for a quote leg with no unit beside it,
      // and that block is where the parked-claim button lives. Portal #7's USDC
      // leg is `usdc6` either way, so a converted launch still reports what its
      // creator was actually paid.
      //
      // UNCHANGED FOR A USDC LAUNCH: `quote` is `USDC_QUOTE` there, whose
      // symbol and decimals are exactly the literal this replaces.
      creatorPaid: creatorPaidRead(
        creatorPaid,
        quote.symbol === null ? null : {symbol: quote.symbol, decimals: quote.decimals}
      ),
      dividendBps: divR.status === "success" ? Number(divR.result as number) : null,
      allocation:
        divR.status === "success" &&
        creR.status === "success" &&
        burR.status === "success" &&
        lqbR.status === "success"
          ? {
              creator: Number(creR.result as number),
              burn: Number(burR.result as number),
              dividends: Number(divR.result as number),
              liquidity: Number(lqbR.result as number),
            }
          : null,
      boardingBps: boardingV4,
      poolRead: {
        kind: "ok",
        // The singleton, because that IS where this pool lives. A caller that
        // wants the pool itself wants `poolId`.
        pool: ARC_V4.poolManager as Address,
        poolId,
        hook: hooked.hook,
        tokenIsToken0,
        fee: V4_POOL_FEE,
        priceUsdc6X18: price === null ? null : price.toString(),
        marketCapUsdc6:
          price === null
            ? null
            : ((price * supplyR.result) / 10n ** BigInt(decimals) / 10n ** 18n).toString(),
        // Null ONLY when a read failed, which is the same meaning it has on
        // the v3 branch. A pool that genuinely holds no quote reads zero.
        //
        // 🔴 NO LONGER GATED ON `quotedInUsdc`, AND THAT IS THE FIX. The gate
        // was right while a raw ARGUS reserve had nowhere to go but a field
        // named and formatted as dollars; the page rendered the dash, which was
        // honest and was also the only figure on the stats row that no
        // ARGUS-quoted launch could ever show. It has somewhere to go now:
        // {quoteAmountToUsdc6} carries it through the same quote price the
        // headline price and market cap two fields up are already composed
        // from, so the three figures on this row agree about what an ARGUS is
        // worth rather than two of them being dollars and the third an absence.
        // For a USDC launch that conversion is the identity, so nothing on this
        // path changes by a single unit.
        //
        // `tokenIsToken0` is passed where the parameter is named `quoteIsToken1`
        // and the two are complements in a two-asset pool: the quote is token1
        // exactly when the token is token0. Confirmed numerically against the
        // live BABYARGUS pool, where it picks out 891,126 ARGUS against
        // 858M BABYARGUS - the right shape for a launch that is mostly unbought,
        // and bounded by the PoolManager's whole ARGUS balance.
        liquidityUsdc6:
          liqR.status === "success" && loR.status === "success" && hiR.status === "success"
            ? quoteAmountToUsdc6(
                quoteReserveV4(
                  liqR.result as bigint,
                  sqrt,
                  loR.result as bigint,
                  hiR.result as bigint,
                  tokenIsToken0
                ),
                quote
              ).toString()
            : null,
      },
      block: blkR.status === "success" ? blkR.result.toString() : null,
    };
  }

  if (mainPool === ZERO) return {...base, dividendBps: null, allocation: null, boardingBps: null, poolRead: {kind: "unset"}, block: null};

  // Round 3. Price, depth and the block they were taken at, together in one
  // call. The pool is mainPool() from the token itself, which setMainPool has
  // already checked is a token/USDC pair.
  const p = {address: mainPool, abi: poolAbi} as const;
  let pool;
  try {
    pool = await pc.multicall({
      allowFailure: true,
      contracts: [
        {...p, functionName: "slot0"},
        {...p, functionName: "token0"},
        {...p, functionName: "fee"},
        {address: USDC, abi: erc20BalanceAbi, functionName: "balanceOf", args: [mainPool]},
        {
          address: pc.chain.contracts.multicall3.address,
          abi: multicall3Abi,
          functionName: "getBlockNumber",
        },
      ],
    });
  } catch {
    return {...base, dividendBps: null, allocation: null, boardingBps: null, poolRead: {kind: "unreadable"}, block: null};
  }

  // `liquidity()` is deliberately NOT read. Nothing on this page renders in-range
  // v3 liquidity, and TradePanel reads its own live copy because a quote off a
  // server-render's depth is a quote off a stale pool. A field carried here that
  // no caller reads is a comment waiting to go stale about it.
  const [slot0R, token0R, feeR, depthR, blockR] = pool;
  if (
    slot0R.status !== "success" ||
    token0R.status !== "success" ||
    feeR.status !== "success" ||
    depthR.status !== "success"
  ) {
    return {...base, dividendBps: null, allocation: null, boardingBps: null, poolRead: {kind: "unreadable"}, block: null};
  }

  // CURVE PROGRESS, and it needs the pool's tick, so it cannot be computed with
  // the rest of `base` above - which is why it is spliced in below rather than
  // living up there with the launch fields it comes from.
  //
  // Character for character the expression in lib/board.ts, on purpose. The
  // board card and this page describe the same journey for the same token, and
  // two implementations of one percentage is how they end up disagreeing by a
  // point and nobody being able to say which is right.
  const tickStart = launch[1];
  const tickBond = launch[2];
  const tickNow = slot0R.result[1];
  // SIGNED, and dividing one signed span by the other is what makes it correct
  // for both orderings without needing to know which one this is. Roughly one
  // launch in five sorts below USDC and its curve runs the other way; the sign
  // of `tickBond - tickStart` already encodes that, so the ratio comes out
  // positive when the price is travelling TOWARD the milestone either way.
  //
  // This replaced an absolute distance, taken from lib/board.ts, which is wrong
  // in a way that only shows at the edges: |tickNow - tickStart| grows whichever
  // direction the price moves, so a token that fell BELOW its opening price
  // would climb back toward 100% as it fell further. The pad's own liquidity
  // starts at the opening tick, but third parties can and do mint below it, so
  // that is reachable rather than theoretical.
  //
  // The clamp still matters at the top: a price past the bond tick reads 10000
  // and stays there.
  const boardingBps =
    tickBond === tickStart
      ? null
      : Math.max(
          0,
          Math.min(10_000, Math.round(((tickNow - tickStart) / (tickBond - tickStart)) * 10_000))
        );

  const sqrtPriceX96 = slot0R.result[0];
  const tokenIsToken0 = token0R.result.toLowerCase() === address;
  // `quote` is Arc USDC on every launch that reaches here: the v3 line has no
  // per-launch quote at all, and `setMainPool` has already checked this pool is
  // the token against USDC. Passed rather than assumed so there is one price
  // expression on this page instead of two that can drift.
  const price = priceUsdc6X18(sqrtPriceX96, tokenIsToken0, decimals, quote);
  // Market cap from the same price the header prints, so the two can never
  // disagree, and a reader can divide one by the other and land on the supply.
  // Cross-checked on live state against the direct route,
  // sqrtP^2 * supply / 2^192, which never forms a per-token price at all.
  const cap = (supplyR.result * price) / 10n ** (BigInt(decimals) + 18n);

  return {
    ...base,
    // 🔴 NULL ON THE v3 LINE, AND THAT IS NOT A GAP. This branch does not
    // read a dividend share, and it does not need to: the legacy struct carries
    // a real `tracker` word, so the presence of a tracker IS the answer here.
    // The consumer falls back to that check when this is null, which keeps the
    // v3 line behaving exactly as it did while the hooked line stops lying.
    dividendBps: null,
    // The v3 line's split lives on its processor and is not read here. Null
    // means "not read", so the breakdown simply does not render for those.
    allocation: null,
    boardingBps,
    poolRead: {
      kind: "ok",
      pool: mainPool,
      tokenIsToken0,
      fee: Number(feeR.result),
      // A pool that was never initialized has sqrtPriceX96 == 0 and therefore no
      // price at all. Zero would render as "$0.00", a price nobody quoted.
      priceUsdc6X18: price === 0n ? null : price.toString(),
      marketCapUsdc6: price === 0n ? null : cap.toString(),
      liquidityUsdc6: depthR.result.toString(),
    },
    block: blockR.status === "success" ? blockR.result.toString() : null,
  };
}

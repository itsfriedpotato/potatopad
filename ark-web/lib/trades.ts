/// The last N trades in ONE launch's pool, newest first, with a trader on each
/// row.
///
/// WHY THIS IS A NEW MODULE AND NOT A WIDENING OF SOMETHING. Three walks over
/// the same Swap logs already exist and none of them answers this question.
/// `lib/padStats.ts` sums a 24-hour window across EVERY pool and throws away
/// everything about an individual swap except its dollar leg.
/// `lib/lastTrade.ts` keeps ONE row per pool - the newest - and deliberately
/// keeps nothing but a block and a timestamp. `app/api/trades/route.ts` is the
/// closest, and it is v3-only: it reaches its pool through
/// `public/arc-tokens.json`, an index whose rows are keyed by a pool ADDRESS,
/// which every v4 launch on this pad lacks. So a table that must render for a
/// hooked launch cannot be built by widening it.
///
/// 🔴 BOTH VENUES, OR IT IS NOT DONE. The board serves four line kinds and two
/// of them trade in Uniswap v4, where there is no pool contract at all: every
/// launch on the chain emits from ONE PoolManager and the pool is an indexed
/// TOPIC rather than the emitting address. The two paths therefore share their
/// arithmetic and nothing else - different topic0, different word widths,
/// different filter shape - so `decodeV3Trades` and `decodeV4Trades` are two
/// functions over one row type rather than one function with a flag. Verified
/// against live pools on both: $ARGUS and $ARCASH on v3, $LOCK and $GARC on v4.
///
/// 🔴 THE `sender` ON A SWAP IS NOT THE TRADER, ON EITHER VENUE. It is the
/// contract that called the pool, which is a router. Measured on Arc while this
/// was written: every v4 swap in the last 9,000 blocks named
/// `0x4fca4a51…`, the UniversalRouter, and most v3 swaps named `0x53bf6b06…`,
/// SwapRouter02. A "Trader" column filled from that field prints the same
/// address on nearly every row - it is not merely uninformative, it is a false
/// statement about who traded. v3's `recipient` is a better guess and still only
/// a guess: it is wherever the router was told to deliver, which is the router
/// itself on any multi-hop or unwrapping path.
///
/// So the account is the TRANSACTION's `from`, one `eth_getTransactionByHash`
/// per distinct hash, and the row carries a discriminator saying so. See
/// {AccountSource}: `from` is the EOA that SUBMITTED the transaction, which is
/// the trader for an ordinary person swapping through a router and is NOT the
/// trader for an aggregator, a relayer or a smart-contract wallet. `via` - the
/// transaction's `to`, free in the same response - is what lets a UI tell those
/// apart instead of asserting the strong version. A lookup that does not land
/// leaves `account` NULL and `accountSource` "unknown". It never falls back to
/// the router, because a plausible wrong address is worse than a blank.
///
/// 🔴 SIDE CORRECTNESS RESTS ENTIRELY ON `tokenIsToken0`, AND $ARCASH IS THE
/// CANARY. That flag comes from the Portal's own launch record and must never be
/// inferred by sorting the two addresses. Read wrong it does not throw: it takes
/// the token leg for the dollar leg, prices the row a factor of 1e12 out, and
/// labels every buy a sell, on a table that otherwise looks completely normal.
///
/// Of the four launches this module was verified against, $ARCASH
/// (`0x0BFFa97f…`) is the ONE that sorts BELOW the quote asset, so it is the
/// only one where a wrong read changes the answer - the other three would pass
/// a test that was silently inverted. Roughly one Arc token in five lands on
/// that side, so it is an ordinary case rather than an edge, and any change to
/// the decoders has to be checked against $ARCASH specifically or it has not
/// been checked at all. `lib/trades.test.ts` pins a real $ARCASH log for exactly
/// this reason.
///
/// 🔴 $ARCASH IS A v3 CANARY AND IS NOT SUFFICIENT ON ITS OWN. It catches a
/// wrong `tokenIsToken0`; it cannot catch a wrong VENUE convention, because it
/// only ever runs the v3 path. Trusting it alone is precisely what let v4 ship
/// with its sides inverted. `lib/v4.test.ts` pins a real Arc v4 PAIR beside it -
/// a pair rather than a log, because one log cannot say which way the pool
/// moved. Check a decoder change against BOTH or it has not been checked.
///
/// 🔴 THE 1e12 TRAP, WHICH THIS REPOSITORY HAS PAID FOR SEVERAL TIMES. USDC on
/// Arc is the gas token at 18 decimals AND an ERC-20 view at `0x3600…` at 6, one
/// balance exactly 1e12 apart. Pool legs are the 6-decimal view. `usdc6` here is
/// therefore 6dp and must never meet a native-18 formatter, and `priceWad` is
/// the app's OWN price convention - see the field - rather than v4.ts's, which
/// is a different scale for a different consumer.
///
/// SERVER SIDE. `rpcUrl()` answers the keyed endpoint on the server and
/// `/api/rpc` in a browser; the walk below is a dozen requests plus a batch, and
/// pushing that through our own rate-limited proxy once per visitor is what
/// `lib/apiGuard.ts` exists to complain about. Every intended caller is a React
/// Server Component, like `lib/payouts.ts`.
import type {Address, Hex} from "viem";

import {BLOCK_SECONDS, SWAP_TOPIC, decodeSwap} from "@/lib/candles";
import {rpcUrl} from "@/lib/rpc";
import {decodeSwapLog, readSwapLegs, swapLogFilter} from "@/lib/v4";

/// The same 9,000-block grid as lib/payouts.ts, lib/lastTrade.ts, lib/padStats.ts
/// and both API routes: under the 10,000-block `eth_getLogs` cap every Arc
/// endpoint enforces, with room for an endpoint that counts the range
/// inclusively. Arc refuses an over-wide request outright rather than truncating
/// it, so this is a hard ceiling and not a tuning knob.
export const PAGE_BLOCKS = 9_000n;

/// How far back the walk will look before giving up.
///
/// TWELVE, matching app/api/trades/route.ts, which is about 108,000 blocks or 15
/// hours at Arc's measured 0.506s cadence. This runs on a token page somebody
/// chose to open rather than on `/`, so it can afford more than the three pages
/// lib/lastTrade.ts allows itself - but it is still bounded, and the result says
/// how far it actually reached so "no trades" can be read as "none in this
/// window" rather than "none ever".
const MAX_PAGES = 12;

/// How long the LOG WALK may spend before returning what it has. A short list
/// that says where it stopped is honest; a page that hangs is not.
const BUDGET_MS = 8_000;

/// The account lookups get their OWN budget rather than sharing the walk's, and
/// that is not a detail. Sharing one deadline means a walk that used it all
/// hands the lookups an already-expired clock, so the table renders every row
/// with a blank trader - a whole column silently absent because the LOGS were
/// slow. Two budgets means a slow walk costs a shorter list, not a column.
///
/// 🔴 WHAT THIS BUDGET ACTUALLY BUYS, MEASURED, BECAUSE THE ENDPOINT THE APP
/// DEPLOYS AGAINST REFUSES BATCHES. Against arc-mainnet.infura.io every lookup
/// is a separate sequential round trip. Measured on a cold process at the window
/// the token page requests: 60 rows is 60 calls at ~36ms each, 2.1s, 53% of this
/// budget, none unresolved.
///
/// The ceiling is therefore about 110 calls at that latency, and {MAX_LIMIT} is
/// 100 - a caller asking for the maximum would sit near 90% of the budget, where
/// a modest slowdown starts costing rows. The failure is at least the right
/// shape: lookups run newest-first, so a timeout drops the OLDEST rows, and they
/// render as dashes rather than as wrong addresses with `accountsIncomplete`
/// saying so. But if the window is ever widened past 60, re-measure rather than
/// assume this still covers it.
const ACCOUNTS_BUDGET_MS = 4_000;

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

/// Transactions asked for in one JSON-RPC batch. Fifty is the cap our own
/// `/api/rpc` proxy enforces; twenty-five leaves room and keeps one refusal from
/// costing the whole set.
const TX_BATCH = 25;

const RPC_TRIES = 3;
const RPC_TIMEOUT_MS = 12_000;

/// Blocks behind head before a page can never change again. Below this the page
/// is still being written, so it is re-read on a short TTL rather than kept.
/// Same figure lib/priceSeries.ts and lib/lastTrade.ts seal on.
const REORG_MARGIN = 32n;

/// TTL for the one page that still contains head.
///
/// SHORTER THAN THE PAGE'S REFRESH INTERVAL ON PURPOSE. The token page runs
/// `<LiveRefresh seconds={20} />`, so at 15s the open page - the only one where
/// a new trade can appear - is genuinely re-read on every render, while every
/// sealed page behind it is free. A TTL at or above 20s would make the table
/// stop showing new trades for a whole refresh cycle, which is the one thing
/// this feed exists for.
const OPEN_TTL_MS = 15_000;

/// Pages kept across every venue this process has served. Each entry is one
/// decoded page, so this is bounded work rather than bounded bytes; the figure
/// matches lib/priceSeries.ts and lib/lastTrade.ts.
const PAGE_CACHE_MAX = 2_000;

/// Resolved transactions kept. A MINED transaction's `from` and `to` are
/// immutable, so these need no TTL at all - unlike a page, there is no state
/// here that can change under us.
const TX_CACHE_MAX = 20_000;

const hex = (b: bigint) => "0x" + b.toString(16);

/* ---------------------------------- types --------------------------------- */

/// Which pool to read, and everything needed to read it correctly.
///
/// A DISCRIMINATED UNION rather than a bag of optional fields, because the two
/// venues are reached by different mechanisms and a row that carried both a pool
/// address and a pool id would let a caller pick the wrong one silently. A v4
/// launch's `pool` is the zero address by construction, and asking an endpoint
/// for logs at `0x0` gets the whole request refused.
///
/// `decimals` has NO DEFAULT on purpose. Every Argus launch is 18dp - checked on
/// chain for all four tokens this was verified against - which is what makes the
/// `token18` field name honest, but a defaulted 18 is exactly how a token that
/// was not would acquire a silently 1e12-wrong price later. The caller states it.
export type TradeVenue =
  | {
      kind: "v3";
      /// The pool CONTRACT, which is what its own Swap logs are addressed to.
      pool: Address;
      /// Which side of the pair the launched token sorted onto. READ from the
      /// launch record, never inferred: getting it backwards does not throw, it
      /// reads the token leg as the dollar leg and labels every buy a sell.
      tokenIsToken0: boolean;
      decimals: number;
      selfAddresses?: readonly Address[];
    }
  | {
      kind: "v4";
      /// The `bytes32` that IS the pool. There is no contract to address.
      poolId: Hex;
      tokenIsToken0: boolean;
      decimals: number;
      /// THIS LAUNCH'S OWN MACHINERY: the token itself, its splitter, its
      /// locker, its processor or tracker - whichever of them exist on this
      /// line. Anything a transaction can be sent TO that means "the protocol
      /// moved its own money" rather than "a person traded".
      ///
      /// 🔴 PER-LAUNCH AND PROVEN, NEVER A CHAIN-WIDE LIST. Measured over
      /// 309 live rows, 10.4% of trades were sent to one of these: tax
      /// swap-backs and fee cranks, where the submitter is a keeper and not
      /// somebody who chose to trade. The alternative shape - a global registry
      /// of "known routers" - was measured and rejected: only 5.5% of traffic
      /// goes through the two routers this repo names as constants, so such a
      /// list would say nothing about 94% of rows. These addresses come off the
      /// launch record, so they stay right when a new Portal ships.
      ///
      /// OPTIONAL, AND OMITTING IT DEGRADES TOWARDS SILENCE RATHER THAN
      /// TOWARDS A CLAIM. With no list, `viaKind` is `null` on any row that
      /// went through a contract - "we cannot say" - instead of "contract",
      /// which a UI would render as an ordinary trader. Pass them.
      selfAddresses?: readonly Address[];
    };

/// HOW the address on a row was obtained, carried so a UI can label it
/// accurately rather than calling everything a trader.
///
/// This exists because the honest answer is narrower than the useful one. The
/// only address the chain offers that is not a router is the transaction's
/// `from`, and that is a precise fact - the EOA that submitted this transaction
/// - which coincides with "the trader" for an ordinary user and does not for an
/// aggregator, a relayer, a bundler or a smart-contract wallet. Rather than pick
/// one of those readings and be wrong some of the time, the row states which
/// fact it holds and hands the UI `via` to judge the rest.
export type AccountSource =
  /// `eth_getTransactionByHash(txHash).from`: the externally-owned account that
  /// SUBMITTED the transaction. Not necessarily the beneficiary of the trade.
  | "tx-sender"
  /// The lookup did not land - the endpoint refused, the budget ran out, or the
  /// transaction could not be found. `account` is null. It is NEVER the router.
  | "unknown";

/// WHAT THE SUBMITTER CALLED, as the one thing a cell renderer needs to know.
///
/// 🔴 THERE IS DELIBERATELY NO "router" MEMBER, and its absence is the
/// finding rather than an omission. Naming routers was measured and does not
/// work on this chain: only 5.5% of live traffic goes through the two routers
/// this repository holds as constants, while 35.6% goes through a single
/// address that appears in no constant anywhere. A `"router"` member would
/// therefore be wrong-or-empty on nearly every row that has one, and a member
/// that cannot be populated honestly is worse than a member that does not
/// exist. Anything that wants one must bring the evidence first.
///
/// The three members are exactly what this launch's own addresses can PROVE,
/// and they collapse onto the two renderings a table actually needs: `self` is
/// not a trader, `eoa` and `contract` are.
export type ViaKind =
  /// The transaction was sent to this launch's own machinery - the token, the
  /// splitter, the locker. A tax swap-back or a fee crank. The account is
  /// whoever cranked it, NOT somebody who chose to trade, and a UI must not
  /// present it under a heading that claims otherwise.
  | "self"
  /// No `to` contract at all: the submitter called the pool directly. This is
  /// the ONE case where the account is unambiguously the trader.
  | "eoa"
  /// It went through some contract, and this makes no claim about which. A
  /// router, an aggregator, a relayer, a smart-contract wallet: the submitter
  /// is probably but not certainly the beneficiary.
  | "contract";

/// Classify one row's `via` against this launch's own addresses.
///
/// PURE AND EXPORTED, because it is the whole of the 10.4% finding reduced to
/// four lines and it must be assertable without a chain.
///
/// `null` means UNCLASSIFIED and never "ordinary". Two different situations
/// reach it and both must stay silent rather than guess: the account itself was
/// never resolved, and the caller supplied no `selfAddresses` so a machinery row
/// is indistinguishable from a trade. Rendering either as a plain trader is the
/// exact error this function exists to prevent.
export function classifyVia(
  via: Address | null,
  selfAddresses: readonly Address[] | undefined,
  accountResolved = true,
): ViaKind | null {
  if (!accountResolved) return null;
  // A transaction with no `to` reached the pool without an intermediary. It is
  // decided BEFORE the list is consulted, because it needs no list: the absence
  // of a callee is itself the fact.
  if (via === null) return "eoa";
  if (!selfAddresses) return null;
  const self = selfAddresses.some((a) => a.toLowerCase() === via.toLowerCase());
  return self ? "self" : "contract";
}

/// One trade, as a table row.
export type Trade = {
  /// FROM THE TRADER'S SIDE, not the pool's. A buy is the trader paying USDC
  /// and receiving the token. 🔴 WHICH RAW SIGN THAT IS DEPENDS ON THE VENUE:
  /// the token leg is negative on a v3 buy (it left the pool) and POSITIVE on a
  /// v4 buy (the swapper received it). `readSwapLegs` takes the venue and
  /// reduces both to this one word, which is stated in a single direction here
  /// so the two paths cannot end up meaning opposite things by it.
  side: "buy" | "sell";
  /// The QUOTE leg as a magnitude, in the quote asset's own base units.
  ///
  /// 🔴 THE NAME IS THE COMMON CASE, NOT A GUARANTEE, AND THE FIELD IS NOT
  /// RENAMED ON PURPOSE. On every launch on this pad but one the quote is Arc
  /// USDC and this is its 6-decimal ERC-20 view - NOT native 18dp, see the
  /// header. On BABYARGUS the quote is 18-decimal ARGUS and this is ARGUS wei.
  /// Nothing in the decode changes between the two: the pool reports raw
  /// amounts and this is one of them.
  ///
  /// A rename would touch every consumer, several of which sit in files other
  /// people are editing, and would buy nothing the caller does not already have
  /// to know: the decimals come from the launch record, not from this field.
  /// `Denomination` in lib/denomination.ts is what a renderer takes to print
  /// this correctly, and `formatUsd` is what must NOT be reached for blindly -
  /// it divides by 1e6 and writes a "$", which on an 18dp quote is a figure
  /// 1e12 out with a dollar sign on it.
  usdc6: bigint;
  /// The token leg as a magnitude, in the token's own base units. Named for the
  /// 18 decimals every Argus launch has; `TradeVenue.decimals` is what the
  /// arithmetic actually uses, so a non-18 token would price correctly and want
  /// this field renamed.
  token18: bigint;
  /// The price THIS trade executed at: QUOTE base units per whole token, scaled
  /// by 1e18 - the same `priceUsdc6X18` convention lib/board.ts stores. Divide
  /// by `10^(quoteDecimals + 18)` for whole quote units, which is 1e24 when the
  /// quote is Arc USDC and 1e36 when it is ARGUS. `formatDenomPrice` in
  /// lib/denomination.ts is that division with the decimals read rather than
  /// assumed; `formatTokenPrice` is it with 6 hardcoded, so it is right only on
  /// a USDC-quoted launch.
  ///
  /// 🔴 DERIVED FROM THE TWO LEGS OF THIS TRADE, not from the log's
  /// `sqrtPriceX96`. The sqrt is the pool's price AFTER the swap, so a row built
  /// from it would show a size, a dollar amount and a price that do not multiply
  /// out - off by the whole depth the trade ate through, which on a thin launch
  /// pool is not a rounding difference. A reader checking the arithmetic of one
  /// row is the most likely reader this table has.
  ///
  /// NOT v4.ts's `priceFromSqrtX96`, which is WHOLE USDC per token and therefore
  /// 1e6 smaller; that one exists to feed `fdvUsdc6` and must not be mixed in.
  priceWad: bigint;
  /// The address to show, or null when there is none to show honestly. Read
  /// {accountSource} before labelling it.
  account: Address | null;
  accountSource: AccountSource;
  /// The transaction's `to`: the contract the submitter actually called. Free in
  /// the same response `account` comes from, and it is what tells an ordinary
  /// router swap from an aggregator or a smart-contract wallet - the case where
  /// `account` is the submitter but not the trader. Null when unknown, and also
  /// null for a contract creation, which has no `to`.
  via: Address | null;
  /// What `via` IS, decided against this launch's own addresses. See {ViaKind}.
  /// `null` is "we cannot say" and must never render as an ordinary trader.
  viaKind: ViaKind | null;
  /// The block's own timestamp when the endpoint sent one, which both known Arc
  /// endpoints do. NULL rather than estimated from block cadence: a row shows a
  /// clock time, and a guessed clock time rendered as a real one is worse than
  /// an absent one.
  tsSec: number | null;
  block: number;
  txHash: Hex;
  /// Position within the block. The second half of the sort key, and the only
  /// thing that puts two trades in one block into execution order.
  logIndex: number;
};

/// A raw log as an Arc endpoint sends it.
///
/// `transactionHash` and `logIndex` are optional in the TYPE because JSON-RPC
/// does not guarantee them on a pending log, and required in PRACTICE - a row
/// without them cannot be ordered inside its block or looked up for a trader.
/// The decoders drop such a log and count it; see {TradeScan.unidentified}.
export type TradeLog = {
  address?: string;
  data?: string;
  topics?: string[];
  blockNumber: string;
  blockTimestamp?: string;
  transactionHash?: string;
  logIndex?: string;
};

/// What one page of logs reduced to, plus the two things that only a count can
/// say about a page.
export type DecodedPage = {
  trades: Trade[];
  /// Two same-signed non-zero amounts, which a real swap cannot produce: one
  /// side goes in and one comes out. It can only mean the decode is wrong, in
  /// which case every row is nonsense rather than merely small. Counted and
  /// surfaced rather than logged, matching app/api/trades/route.ts - a number
  /// nobody reads is not a check.
  signViolations: number;
  /// Logs dropped for having no transaction hash or no log index.
  unidentified: number;
};

/// The walk's answer, with the span it actually covered.
export type TradeScan = {
  /// Newest first. Never longer than the requested limit.
  trades: Trade[];
  headBlock: number;
  /// The oldest block the walk reached, INCLUSIVE.
  ///
  /// A SHORT list means no trade in `[reachedBackToBlock, headBlock]`, which is
  /// not a claim about the token's whole history and a caller must not print
  /// one. A FULL list - `trades.length === limit` - means only that this is the
  /// span the walk scanned, NOT a span it enumerated exhaustively: it stops
  /// taking rows the moment it has enough, and the page it stopped on may hold
  /// older trades it never looked at. The two readings differ, and only the
  /// first one supports a "nothing traded here" sentence.
  reachedBackToBlock: number;
  /// Pages of the 9,000-block grid CONSULTED, whether fetched or served from
  /// the cache. It measures the span looked at, not the requests made, so it
  /// stays comparable across a warm and a cold process.
  pagesRead: number;
  /// 🔴 WHETHER `[reachedBackToBlock, headBlock]` WAS ENUMERATED, RATHER THAN
  /// MERELY SCANNED, and therefore whether an empty or short list is evidence.
  ///
  /// True: every trade in the span is in `trades`, so "nothing traded here" is
  /// a statement the data supports.
  /// False: the walk stopped once it had `limit` rows, so the oldest page was
  /// abandoned part-read and there are certainly-or-possibly older trades
  /// inside the span that are not here.
  ///
  /// A BOOLEAN RATHER THAN A RULE EACH CALLER RE-DERIVES. It is `trades.length
  /// < limit`, which is one comparison and exactly the kind of thing that
  /// disagrees with itself once three call sites each write it out - and the
  /// two sides mean "nothing has traded" versus "we did not look far enough",
  /// which this codebase is strict about never rendering the same way.
  spanExhausted: boolean;
  /// The span walked, floored to a whole unit, for printing. Carried rather
  /// than computed at the call site so the sentence and the walk cannot drift:
  /// a caller deriving hours from the block delta at Arc's mean cadence would
  /// be re-answering a question this scan already knows the answer to, and
  /// would drift the day the cadence estimate is revised.
  spanLabel: string;
  signViolations: number;
  unidentified: number;
  /// At least one row's account could not be resolved, so the table is showing
  /// blanks that are absences of a reading rather than absences of a trader.
  accountsIncomplete: boolean;
};

/* ---------------------------------- pure ---------------------------------- */

/// The price one trade executed at, from its own two legs.
///
/// QUOTE base units per whole token, scaled by 1e18 - the convention
/// `lib/board.ts` stores as `priceUsdc6X18` and `lib/candles.ts` computes as
/// `usdcPerTokenX18`. USDC 6dp units on every launch on this pad but one, and
/// there is no USDC term in the expression: `usdc6` is whatever the pool's
/// quote leg was and `decimals` is the TOKEN's, so the answer is in the quote's
/// own units for any pair. Divide by `10^(quoteDecimals + 18)` for whole quote
/// units, which is the 1e24 "divide for dollars" only when the quote is USDC.
///
/// Both arguments are MAGNITUDES. Passing a signed leg would flip the price
/// negative on one side of the book and produce a table where half the rows
/// price below zero, so the callers take absolute values before they get here
/// and this makes no attempt to recover from a signed input.
///
/// Zero tokens is a real log - it is what a pool's own internal move looks like
/// - and answers zero rather than dividing by it.
export function priceWadFromLegs(usdc6: bigint, tokenRaw: bigint, decimals: number): bigint {
  if (tokenRaw <= 0n || usdc6 <= 0n) return 0n;
  return (usdc6 * 10n ** BigInt(decimals) * 10n ** 18n) / tokenRaw;
}

/// Everything about a row that does not depend on which venue produced it.
///
/// Shared so that the two decoders cannot drift on the parts that ARE the same:
/// the side, the price, the timestamp handling and the identity fields. The only
/// thing they do separately is get the two signed legs out of a log, which is
/// genuinely different work on each venue.
function rowFrom(
  lg: TradeLog,
  legs: {isBuy: boolean; tokenAmount: bigint; quoteAmount: bigint},
  decimals: number,
): Trade | null {
  if (!lg.transactionHash || lg.logIndex === undefined) return null;
  return {
    side: legs.isBuy ? "buy" : "sell",
    usdc6: legs.quoteAmount,
    token18: legs.tokenAmount,
    priceWad: priceWadFromLegs(legs.quoteAmount, legs.tokenAmount, decimals),
    // Filled in by `attachAccounts` after the transactions are fetched. The
    // decoders never see a trader, which is what makes it impossible for one of
    // them to quietly fall back to the router in the log it is already holding.
    account: null,
    accountSource: "unknown",
    via: null,
    viaKind: null,
    tsSec: lg.blockTimestamp ? Number(BigInt(lg.blockTimestamp)) : null,
    block: Number(BigInt(lg.blockNumber)),
    txHash: lg.transactionHash as Hex,
    logIndex: Number(BigInt(lg.logIndex)),
  };
}

/// One page of v3 `Swap` logs, decoded into rows.
///
/// PURE AND EXPORTED for the reason every decoder in this repository is: the
/// orientation and the signs are where this goes silently wrong, and a live read
/// that happens to look plausible cannot catch either. A page decoded with
/// `tokenIsToken0` inverted does not error - it reads the token leg as the
/// dollar leg, prices the row by a factor of 1e12 out, and calls every buy a
/// sell.
///
/// A log from an address the caller did not ask about is DROPPED rather than
/// decoded at the venue's orientation. topic0 is unauthenticated: any contract
/// on Arc can emit the Swap topic carrying any payload, so the address filter on
/// the request is the only thing making these one pool's trades, and this is
/// that filter restated over the answer - the same discipline `decodePage` in
/// lib/padStats.ts applies.
export function decodeV3Trades(
  logs: readonly TradeLog[],
  venue: Extract<TradeVenue, {kind: "v3"}>,
): DecodedPage {
  const want = venue.pool.toLowerCase();
  const trades: Trade[] = [];
  let signViolations = 0;
  let unidentified = 0;

  for (const lg of logs) {
    if ((lg.address ?? "").toLowerCase() !== want) continue;
    if (lg.topics?.[0]?.toLowerCase() !== SWAP_TOPIC) continue;
    const d = decodeSwap(lg.data ?? "");
    if (!d) continue;
    if ((d.amount0 > 0n && d.amount1 > 0n) || (d.amount0 < 0n && d.amount1 < 0n)) {
      signViolations++;
      continue;
    }
    // `readSwapLegs` owns the sign convention, and the venue is passed to it
    // rather than assumed. 🔴 v3 AND v4 DO NOT SIGN THE SAME WAY: v3 signs from
    // the pool's side, v4 from the swapper's, measured on 217 and 48 consecutive
    // Arc swap pairs respectively. Sharing one decoder between the two WITHOUT
    // that argument is what labelled every v4 buy a sell for months, so the
    // sharing is only safe while the argument is there. See lib/v4.ts.
    const legs = readSwapLegs(d.amount0, d.amount1, venue.tokenIsToken0, "v3");
    // No dollar leg is the pool's own internal move, not a trade anybody made.
    if (legs.quoteAmount === 0n) continue;
    const row = rowFrom(lg, legs, venue.decimals);
    if (row) trades.push(row);
    else unidentified++;
  }
  return {trades, signViolations, unidentified};
}

/// One page of v4 `Swap` logs, decoded into rows.
///
/// BUCKETED BY TOPIC, NOT BY ADDRESS, and that is the whole difference from the
/// function above. Every v4 log on the chain comes from the same PoolManager, so
/// `log.address` identifies nothing; `decodeSwapLog` lifts the pool id out of
/// `topics[1]` and that is what a row is checked against. A decoder that filtered
/// on the address here would accept every v4 swap on Arc as this token's.
///
/// The amounts are `int128` rather than v3's `int256` and arrive sign-extended
/// across a full word, so an unsigned read turns the negative leg into a number
/// near 1.16e77 - which does not throw, it renders. `decodeSwapLog` is the
/// tested decoder for that, and it also checks topic0, which keeps a
/// differently-shaped event from the same busy emitter out of the table.
export function decodeV4Trades(
  logs: readonly TradeLog[],
  venue: Extract<TradeVenue, {kind: "v4"}>,
): DecodedPage {
  const want = venue.poolId.toLowerCase();
  const trades: Trade[] = [];
  let signViolations = 0;
  let unidentified = 0;

  for (const lg of logs) {
    const d = decodeSwapLog(lg);
    if (!d) continue;
    if (d.poolId.toLowerCase() !== want) continue;
    if ((d.amount0 > 0n && d.amount1 > 0n) || (d.amount0 < 0n && d.amount1 < 0n)) {
      signViolations++;
      continue;
    }
    const legs = readSwapLegs(d.amount0, d.amount1, venue.tokenIsToken0, "v4");
    if (legs.quoteAmount === 0n) continue;
    const row = rowFrom(lg, legs, venue.decimals);
    if (row) trades.push(row);
    else unidentified++;
  }
  return {trades, signViolations, unidentified};
}

/// Decode a page for whichever venue the row is on.
///
/// The dispatch lives here rather than at the call site so that adding a venue
/// is one edit in this file rather than an `if` somebody forgot to widen. The
/// two functions above stay exported because they are what the tests exercise.
export function decodeTradePage(logs: readonly TradeLog[], venue: TradeVenue): DecodedPage {
  return venue.kind === "v3" ? decodeV3Trades(logs, venue) : decodeV4Trades(logs, venue);
}

/// A block span as a phrase, floored to a whole unit.
///
/// FLOORED, for the same reason lib/lastTrade.ts floors its own: the label ends
/// up inside "no trades in the last X", and a rounded-up X claims to have looked
/// further back than it did. Arc's measured 0.506s cadence makes this an
/// estimate of TIME even though the block span is exact, which is why it is only
/// ever used for a sentence and never for a comparison.
export function spanLabelFor(blocks: number): string {
  const secs = Math.max(0, blocks) * BLOCK_SECONDS;
  if (secs < 3_600) return `${Math.floor(secs / 60)}m`;
  const hours = Math.floor(secs / 3_600);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/// Newest first: block descending, then log index descending.
///
/// PURE AND EXPORTED because the tie-break is the half a live read cannot
/// exercise. Two trades in one block are ordered only by their log index, which
/// is execution order, and a comparator that stopped at the block number would
/// leave those two in whatever order the engine's sort happened to touch them -
/// so the newest trade in a busy block would sometimes render second.
export function byNewestFirst(a: Trade, b: Trade): number {
  if (b.block !== a.block) return b.block - a.block;
  return b.logIndex - a.logIndex;
}

/// The two addresses one transaction contributes to a row.
export type TxParties = {
  /// The EOA that submitted it.
  from: Address;
  /// What it called. Null on a contract creation.
  to: Address | null;
};

/// Put the resolved accounts onto the rows.
///
/// PURE AND EXPORTED, and it takes the map rather than fetching it, for the one
/// behaviour that matters most here: a hash MISSING from the map must leave the
/// row at `account: null` / `"unknown"` rather than acquiring anything. Every
/// tempting fallback available at this point - the log's `sender`, the v3
/// `recipient`, the previous row's trader - is a router or somebody else, and a
/// table of plausible wrong addresses is worse than a table of blanks. A test
/// can assert that; a live read where every lookup happens to succeed cannot.
///
/// Returns NEW rows rather than mutating, so the decoded page stays a value.
export function attachAccounts(
  trades: readonly Trade[],
  parties: ReadonlyMap<string, TxParties>,
  selfAddresses?: readonly Address[],
): Trade[] {
  return trades.map((t) => {
    const p = parties.get(t.txHash.toLowerCase());
    // An unresolved row keeps `viaKind` null too. It is not "contract": with no
    // transaction we do not know what was called, and a UI that rendered the
    // unresolved case as an ordinary routed trade would be asserting the one
    // thing this row has no evidence for.
    if (!p) return {...t};
    return {
      ...t,
      account: p.from,
      accountSource: "tx-sender" as const,
      via: p.to,
      viaKind: classifyVia(p.to, selfAddresses),
    };
  });
}

/// The `eth_getLogs` filter for one venue's swaps over one page.
///
/// The two venues do not merely differ in their arguments, they invert: on v3
/// the ADDRESS selects the pool and the topic selects the event, and on v4 the
/// address is the singleton every pool shares and the POOL is a topic. Built
/// here so a caller cannot assemble half of one and half of the other, and the
/// v4 half defers to `swapLogFilter` in lib/v4.ts so that the topic0 - a
/// constant of somebody else's contract - has exactly one owner.
export function tradeLogFilter(venue: TradeVenue, lo: bigint, hi: bigint) {
  if (venue.kind === "v4") return swapLogFilter(venue.poolId, lo, hi);
  return {
    fromBlock: hex(lo) as Hex,
    toBlock: hex(hi) as Hex,
    address: venue.pool,
    topics: [SWAP_TOPIC] as const,
  };
}

/* ---------------------------------- caches -------------------------------- */

/// The cache key for one venue's pages.
///
/// 🔴 IT NAMES THE ORIENTATION AND THE DECIMALS, NOT JUST THE POOL, because
/// what is cached is a DECODED page rather than raw logs. Two callers reading
/// the same pool at different orientations would otherwise share an entry, and
/// the second one would be served rows decoded under the first one's
/// assumption - every buy labelled a sell, at a price 1e12 out, with no request
/// made and therefore nothing to notice.
///
/// PURE AND EXPORTED so a test can assert the key separates what it must.
export function venueCacheKey(v: TradeVenue): string {
  const pool = v.kind === "v3" ? v.pool : v.poolId;
  return `${v.kind}:${pool.toLowerCase()}:${v.tokenIsToken0}:${v.decimals}`;
}

type PageEntry = {page: DecodedPage; sealed: boolean; atMs: number};

const pageCache = new Map<string, PageEntry>();

function pageGet(key: string): DecodedPage | null {
  const e = pageCache.get(key);
  if (!e) return null;
  if (!e.sealed && Date.now() - e.atMs > OPEN_TTL_MS) return null;
  // Reinserted so eviction is least-recently-USED rather than oldest-fetched.
  // The newest page is read on every render too, so fetch order is the wrong
  // thing to evict on.
  pageCache.delete(key);
  pageCache.set(key, e);
  return e.page;
}

function pageSet(key: string, entry: PageEntry): void {
  pageCache.set(key, entry);
  while (pageCache.size > PAGE_CACHE_MAX) {
    const oldest = pageCache.keys().next().value;
    if (oldest === undefined) break;
    pageCache.delete(oldest);
  }
}

/// Resolved transactions, by lowercased hash.
///
/// ONLY SUCCESSES ARE KEPT. A hash that could not be resolved is not cached as
/// a negative: the failure is an endpoint blinking, not a fact about the
/// transaction, and remembering it would freeze that row's account blank for
/// the life of the process.
const txCache = new Map<string, TxParties>();

function txCacheSet(hash: string, parties: TxParties): void {
  txCache.set(hash, parties);
  while (txCache.size > TX_CACHE_MAX) {
    const oldest = txCache.keys().next().value;
    if (oldest === undefined) break;
    txCache.delete(oldest);
  }
}

/* -------------------------------- transport ------------------------------- */

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < RPC_TRIES; attempt++) {
    try {
      const res = await fetch(rpcUrl(), {
        method: "POST",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
        cache: "no-store",
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
      });
      const text = await res.text();
      // An Arc endpoint under load answers with an HTML error page, and
      // JSON.parse reports that as a syntax error at a character offset, which
      // is the least useful description of an outage available.
      if (!res.ok || text.trimStart().startsWith("<")) {
        throw new Error(`${method}: HTTP ${res.status}`);
      }
      const j = JSON.parse(text) as {result?: T; error?: {message?: string}};
      if (j.error) throw new Error(`${method}: ${j.error.message ?? "rpc error"}`);
      if (j.result === undefined) throw new Error(`${method}: no result`);
      return j.result;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Arc RPC unavailable");
}

/// A batch response body, read into results by `id`, or `null` meaning "this
/// answer is unusable, fall back to single calls".
///
/// 🔴 BATCHING IS NOT UNIFORMLY AVAILABLE ON THIS CHAIN, AND A REFUSAL HAS
/// AT LEAST TWO SHAPES. `rpc.arc-scan.org` accepts batches outright - measured,
/// twelve `eth_getTransactionByHash` in one round trip. The keyed Infura
/// endpoint the deployed app reads through refuses them, and refuses them as an
/// ARRAY OF PER-ENTRY ERRORS, every entry carrying `-32600 batch disabled for
/// this project` and every entry carrying `id: 0`:
///
///   [{"jsonrpc":"2.0","id":0,"error":{"code":-32600,"message":"batch disabled…"}},
///    {"jsonrpc":"2.0","id":0,"error":{"code":-32600,"message":"batch disabled…"}}]
///
/// THIS COMMENT USED TO SAY A REFUSAL IS A SINGLE OBJECT, AND THAT WAS A GUESS
/// WEARING THE CLOTHES OF A MEASUREMENT. What had actually been measured was
/// that arc-scan ACCEPTS batches; the single-object shape was inferred from a
/// `-32600` string quoted in lib/padStats.ts and never checked against the
/// endpoint that produces it. Worse, the local proxy written to "verify" the
/// fallback replied with that same invented shape, so the test confirmed the
/// guess against itself and the fallback passed while being unreachable in
/// production. Every account on every row rendered blank on the deployed app.
/// If a third shape turns up, add it here with the capture that proves it.
///
/// So the detection is not a shape at all, it is USABILITY: a batch that came
/// back with entries and yielded no usable result is a refusal, however it was
/// dressed. An empty array stays an honoured empty batch, and a batch where
/// only SOME entries failed keeps the ones that worked - those rows simply go
/// unresolved, which is the ordinary partial-failure path.
///
/// 🔴 RESULTS ARE MATCHED BY `id`, NEVER BY POSITION. JSON-RPC does not
/// promise a batch comes back in request order, and the failure if it does not
/// is the worst kind this table has: every row gets SOMEBODY ELSE'S trader, and
/// the page looks entirely normal. Infura's refusal ALSO shows why position is
/// unsafe - it answers `id: 0` on every entry, an id nothing was sent under.
export function readBatchAnswers(text: string): Map<number, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;

  const out = new Map<number, unknown>();
  for (const entry of parsed as {id?: unknown; result?: unknown; error?: unknown}[]) {
    // An entry that failed on its own is simply absent, which reaches the row as
    // an unknown account. A batch is not all-or-nothing here.
    if (typeof entry?.id !== "number" || entry.error || entry.result === undefined) continue;
    out.set(entry.id, entry.result);
  }
  // Entries came back and NONE of them was usable. Returning the empty map here
  // is what broke production: an empty Map is truthy, so the caller's
  // `if (answered)` guard fired, the sequential fallback was skipped, and the
  // refusal latch never flipped - so every chunk of every page repeated it.
  if (parsed.length > 0 && out.size === 0) return null;
  return out;
}

/// One JSON-RPC batch over the wire, ids assigned 1..n in request order.
async function rpcBatch(
  calls: readonly {method: string; params: unknown[]}[],
): Promise<Map<number, unknown> | null> {
  const body = calls.map((c, i) => ({jsonrpc: "2.0", id: i + 1, ...c}));
  try {
    const res = await fetch(rpcUrl(), {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
    });
    const text = await res.text();
    if (!res.ok || text.trimStart().startsWith("<")) return null;
    return readBatchAnswers(text);
  } catch {
    return null;
  }
}

type RawTx = {from?: string; to?: string | null};

const isAddress = (v: unknown): v is Address => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);

/// The submitter of each transaction, batched where the endpoint allows it.
///
/// DE-DUPLICATED BY HASH FIRST, which is not an optimisation so much as the
/// shape of the data: several logs share a transaction routinely - an aggregator
/// splitting one order across pools, a tax swap-back riding a user's trade - and
/// asking twice for the same hash spends a request to learn the same answer.
///
/// SEQUENTIAL ON THE FALLBACK PATH, deliberately. Arc's public RPC fails under
/// parallel fan-out: measured on this chain, `rpc.arc-scan.org` returned 35 of
/// 48 requests bad at concurrency 8. A fan-out here would turn a slow table into
/// a table of blanks.
///
/// A hash that could not be resolved is simply ABSENT from the map, and
/// `attachAccounts` leaves that row unknown. There is no error path for the
/// caller because there is nothing for it to do differently: the walk's own rows
/// are already correct, and the accounts are the part that degrades.
async function readTxParties(
  hashes: readonly string[],
  deadline: number,
): Promise<Map<string, TxParties>> {
  const out = new Map<string, TxParties>();
  const unique: string[] = [];
  for (const h of new Set(hashes.map((h) => h.toLowerCase()))) {
    // A mined transaction never changes, so a hit here is free and permanent.
    // On a page refreshing every 20 seconds, all but the newest few rows are
    // already known and this is what keeps the account lookups from being paid
    // for again on every render.
    const held = txCache.get(h);
    if (held) out.set(h, held);
    else unique.push(h);
  }

  const take = (hash: string, tx: RawTx | null | undefined) => {
    if (!tx || !isAddress(tx.from)) return;
    const parties: TxParties = {
      from: tx.from.toLowerCase() as Address,
      to: isAddress(tx.to) ? (tx.to.toLowerCase() as Address) : null,
    };
    out.set(hash, parties);
    txCacheSet(hash, parties);
  };

  let batchWorks = true;
  for (let i = 0; i < unique.length; i += TX_BATCH) {
    if (Date.now() > deadline) break;
    const chunk = unique.slice(i, i + TX_BATCH);

    if (batchWorks) {
      const answered = await rpcBatch(
        chunk.map((h) => ({method: "eth_getTransactionByHash", params: [h]})),
      );
      if (answered) {
        for (let k = 0; k < chunk.length; k++) take(chunk[k], answered.get(k + 1) as RawTx | undefined);
        continue;
      }
      // Latched off for the rest of this walk. Re-trying a batch per chunk
      // against an endpoint that has already refused one spends a round trip
      // each time to be told the same thing.
      batchWorks = false;
    }

    for (const h of chunk) {
      if (Date.now() > deadline) break;
      try {
        take(h, await rpc<RawTx | null>("eth_getTransactionByHash", [h]));
      } catch {
        // Left absent. The row renders with no account rather than a router.
      }
    }
  }
  return out;
}

/* ---------------------------------- walk ---------------------------------- */

/// The most recent trades in one launch's pool, newest first.
///
/// Returns `null` only when nothing at all could be established - the head block
/// could not be read, or the very first page failed. Anything else comes back as
/// a shorter list that SAYS how far back it looked, because this walk is
/// contiguous backwards from head and stops at its first failure: there is never
/// a hole in the middle, so a short answer is a true answer about a shorter span
/// rather than a silently incomplete one about a long span.
///
/// It stops as soon as it has `limit` rows, so an actively traded launch pays
/// one `eth_getLogs` and one batch. A quiet one is bounded by {MAX_PAGES}.
///
/// 🔴 PAGES AND TRANSACTIONS ARE CACHED, AND ON THIS PAGE THAT IS THE
/// DIFFERENCE BETWEEN A FEATURE AND AN OUTAGE. The token page carries
/// `<LiveRefresh seconds={20} />`, which re-runs the whole server render on a
/// timer. Uncached, a quiet launch re-walks all twelve pages and re-resolves
/// every transaction three times a minute, for every open tab, forever - and
/// the quiet launches are the expensive ones, because they are the ones that
/// never fill their limit early. This module was first written without a cache
/// on the reasoning that it usually reads a single page; that reasoning is true
/// for a BUSY pool and exactly inverted for a quiet one.
///
/// So it follows lib/priceSeries.ts: an absolute 9,000-block grid whose pages
/// are cacheable because their keys do not move, entries SEALED once they are
/// {REORG_MARGIN} behind head and kept forever after, and the one page that
/// still contains head held on a {OPEN_TTL_MS} TTL so a new trade appears
/// within one refresh. Sealing is decided on the UNCLAMPED top edge: sealing on
/// the clamped one would freeze a half-read page and silently truncate every
/// later walk over the same blocks.
export async function readRecentTrades(
  venue: TradeVenue,
  opts: {limit?: number} = {},
): Promise<TradeScan | null> {
  const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(opts.limit ?? DEFAULT_LIMIT)));
  const deadline = Date.now() + BUDGET_MS;

  let head: bigint;
  try {
    head = BigInt(await rpc<string>("eth_blockNumber", []));
  } catch {
    return null;
  }

  const trades: Trade[] = [];
  let signViolations = 0;
  let unidentified = 0;
  let pagesRead = 0;
  let reachedBack = head;

  // NO CURSOR, DELIBERATELY. There is no "load older": the caller asks for a
  // window and pages inside it. A cursor was built and removed, and the reason
  // is worth keeping for whoever adds one: it CANNOT be a bare block. The walk
  // stops the moment it has enough rows, usually part-way through a page, while
  // `reachedBackToBlock` is that page's lower EDGE - so resuming from the edge
  // silently skips every trade between the stopping point and it, and two
  // trades in one block need a log index to separate them. A resumption point
  // has to be the last ROW returned, not a block.
  const topPage = head / PAGE_BLOCKS;
  for (let i = 0; i < MAX_PAGES && trades.length < limit; i++) {
    if (Date.now() > deadline) break;
    const page = topPage - BigInt(i);
    if (page < 0n) break;
    const lo = page * PAGE_BLOCKS;
    // The grid's top edge sits in the future on the newest page and Arc refuses
    // the whole request rather than answering with what exists, so the range is
    // clamped to head.
    const hiGrid = lo + PAGE_BLOCKS - 1n;
    const hi = hiGrid > head ? head : hiGrid;

    const key = `${venueCacheKey(venue)}:${page}`;
    let decoded = pageGet(key);
    if (!decoded) {
      let logs: TradeLog[];
      try {
        logs = await rpc<TradeLog[]>("eth_getLogs", [tradeLogFilter(venue, lo, hi)]);
      } catch {
        // The first page failing with nothing in hand is a failure; a later one
        // is simply where the walk stopped, and `reachedBackToBlock` says so.
        // A failed page is never cached: caching it would turn one blink into a
        // permanently truncated table for this pool.
        if (pagesRead === 0) return null;
        break;
      }
      decoded = decodeTradePage(logs, venue);
      // Sorted BEFORE it is cached, so the ordering is paid for once rather
      // than on every render, and the cached page cannot be re-sorted in place
      // by a later caller.
      decoded.trades.sort(byNewestFirst);
      pageSet(key, {page: decoded, sealed: hiGrid + REORG_MARGIN <= head, atMs: Date.now()});
    }
    pagesRead++;
    reachedBack = lo;

    signViolations += decoded.signViolations;
    unidentified += decoded.unidentified;
    for (const t of decoded.trades) {
      if (trades.length >= limit) break;
      trades.push(t);
    }
    if (lo === 0n) break;
  }

  // Sorted once more over the whole accumulation. The pages already arrive
  // newest first and are each sorted before they are taken from, so this is
  // normally a no-op - it is here because "newest first" is a promise the TYPE
  // makes, and an endpoint that answered a slightly wider range than it was
  // asked for would otherwise break it silently.
  trades.sort(byNewestFirst);

  const parties = await readTxParties(
    trades.map((t) => t.txHash),
    Date.now() + ACCOUNTS_BUDGET_MS,
  );
  const withAccounts = attachAccounts(trades, parties, venue.selfAddresses);

  // Stopping early because the limit filled is the ONLY thing that leaves rows
  // unenumerated inside the span. A page that failed shortens the span instead,
  // and `reachedBackToBlock` already reports that honestly.
  const spanExhausted = withAccounts.length < limit;

  return {
    trades: withAccounts,
    headBlock: Number(head),
    reachedBackToBlock: Number(reachedBack),
    pagesRead,
    spanExhausted,
    spanLabel: spanLabelFor(Number(head - reachedBack)),
    signViolations,
    unidentified,
    accountsIncomplete: withAccounts.some((t) => t.accountSource === "unknown"),
  };
}

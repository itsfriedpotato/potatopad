import Link from "next/link";
import type {Metadata} from "next";
import {Suspense} from "react";

import {FeeClaimCard} from "@/components/FeeClaimCard";
import {PriceSeriesChart} from "@/components/PriceSeriesChart";
import {TokenAvatar} from "@/components/TokenAvatar";
import {formatCompactUsd, formatTokenPrice} from "@/lib/arc";
import {USD_DENOM, type Denomination} from "@/lib/denomination";
/// The same money formatter the Fees card prints with, so a dollar figure means
/// the same thing in both cards on this page - including the "<$0.01" floor,
/// which is what stops a real dividend rendering as "$0.00".
import {usd} from "@/lib/fees";
import {RANGES, buildPriceSeries, rangeFor} from "@/lib/priceSeries";
import {isUsdcQuote} from "@/lib/quoteListing";
import {readRecentTrades, type TradeVenue} from "@/lib/trades";
import {ChartRange} from "./ChartRange";
import {mergeParams, type TokenParams} from "@/lib/tokenParams";
import {LiveRefresh} from "@/components/LiveRefresh";
import {AddressPill, CopyAddress} from "./CopyAddress";
import {ChartLinks} from "@/components/ChartLinks";
import {NotListed} from "./NotListed";
import {panelFor} from "./PanelTabs";
import {PanelSwitch} from "./PanelSwitch";
import {SocialLinks} from "@/components/SocialLinks";
import {TaxAllocation} from "@/components/TaxAllocation";
import {readTokenSocials, type TokenSocials} from "@/lib/tokenSocials";
import {readToken, type TokenRead} from "./chain";
import {TradePanel} from "./TradePanel";
import {TradesTable} from "./TradesTable";

/* ------------------------------------------------------------------------- *
 * A token Argus launched.
 *
 * WHAT THIS FILE USED TO BE, because the shape of the fix follows from it: a
 * `const TOKEN` block, a `PRICE_SERIES` of 25 invented hourly prices, and a
 * header comment admitting both. The route is `[address]`, so those constants
 * were served under WHATEVER address a visitor typed. Requesting
 * /token/0x1111...1111, an address holding no code, returned a token called
 * "Forty Days", a $418,200 market cap, 1,247 holders, a 24h change and a full
 * price chart. The first thing an operator would have seen after paying to
 * launch was another token's invented numbers sitting under their own address.
 *
 * Every number below is now read from a contract at request time (see
 * ./chain.ts) or is absent and says so. The absences are not gaps to be filled
 * in later by whatever is cheapest; three of them are permanent facts about
 * this chain and are documented at the point where the missing thing would have
 * gone, so the next person to look does not "fix" them back into fiction.
 * ------------------------------------------------------------------------- */

const EXPLORER = "https://arc-scan.org";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

/// Whole tokens, from base units, so a reader can multiply the price by the
/// supply and check the market cap rather than taking it on faith.
function formatSupply(totalSupply: string, decimals: number): string | null {
  try {
    const whole = BigInt(totalSupply) / 10n ** BigInt(decimals);
    const n = Number(whole);
    // Past 1e15 the compact suffixes stop meaning anything and Number has lost
    // digits anyway, so print the exact figure.
    if (n >= 1e15) return whole.toLocaleString("en-US");
    if (n >= 1e12) return `${(n / 1e12).toFixed(n % 1e12 === 0 ? 0 : 1)}T`;
    if (n >= 1e9) return `${(n / 1e9).toFixed(n % 1e9 === 0 ? 0 : 1)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1)}M`;
    return whole.toLocaleString("en-US");
  } catch {
    return null;
  }
}

/// Written the way components/TokenIndex.tsx writes a fee, so no two pages on
/// this site can disagree about what a fee tier is called. Checked against
/// components/TokenIndex.tsx:854, which is the same expression character for
/// character.
const formatFee = (fee: number) => `${(fee / 10_000).toFixed(fee % 10_000 === 0 ? 0 : 2)}%`;

/**
 * Which side of its tax expiry this token is on, or that we cannot tell.
 *
 * currentTaxes() returns (0, 0) for TWO different reasons and the page has to
 * name the right one. The window may have passed; or the rates may simply be
 * zero while the window is still open, which is reachable both by launching at
 * zero (TaxConfig allows 0..1000 on either side) and by a creator calling
 * reduceTaxes(0, 0) early, since that setter is down-only.
 *
 * Deciding this needs the chain's clock, so nothing here is inferred from the
 * server's. "unknown" is a real answer and the caller must have a true sentence
 * for it rather than falling through to one side.
 *
 * An unread taxExpiry reports "unknown" even when the rates are nonzero and the
 * window is therefore demonstrably still open. That is deliberate slack, not an
 * oversight: the caller's nonzero branch says nothing about a window unless the
 * answer is "open", so it tolerates "unknown" without printing anything false.
 */
function taxWindow(
  taxExpiry: string | null,
  chainTime: string | null
): "none" | "open" | "closed" | "unknown" {
  if (taxExpiry === null) return "unknown";
  if (taxExpiry === "0") return "none";
  if (chainTime === null) return "unknown";
  try {
    return BigInt(chainTime) >= BigInt(taxExpiry) ? "closed" : "open";
  } catch {
    return "unknown";
  }
}

/* --------------------------------- pieces --------------------------------- */

function Eyebrow({children}: {children: React.ReactNode}) {
  return <span className="text-[10px] uppercase tracking-[0.09em] text-gold">{children}</span>;
}

/// min-w-0 and break-words on every stat, because of one of them: Supply
/// carries a creator-chosen ticker, and a grid item defaults to min-width:auto
/// and refuses to shrink below its longest unbreakable run.
/// `note` is a SECOND LINE, not a suffix, and that is the whole reason it
/// exists. "6.2M ARGUS - 0.62%" is one string, so at this column width it wrapped
/// wherever the characters happened to land: the separator ended a line and the
/// percentage began the next, which reads as a broken value rather than as two
/// facts. Given its own line it wraps on purpose, in quieter type, and the
/// figure above stays whole.
function Stat({
  label,
  value,
  note,
  note2,
}: {
  label: string;
  value: string;
  note?: string;
  note2?: string;
}) {
  return (
    <div className="min-w-0">
      <Eyebrow>{label}</Eyebrow>
      {/* text-cream, not text-bone. These are the figures the page exists to
          show and they were sitting at the same weight as the prose around
          them. cream is the higher-contrast token in BOTH themes rather than
          simply the lighter one - rgb(237,235,227) on the dark ground and
          rgb(22,22,26) on the light - so this reads as more emphasis either
          way round, which a literal would not. */}
      <p className="mt-1.5 break-words text-[19px] tabular-nums text-cream">{value}</p>
      {note ? <p className="mt-1 break-words text-[12px] tabular-nums text-muted">{note}</p> : null}
      {/* A SECOND line rather than a longer first one. The two qualify the
          figure in different currencies - a share of supply and a price - and
          run together with a separator they read as one compound fact. */}
      {note2 ? <p className="mt-0.5 break-words text-[12px] tabular-nums text-muted">{note2}</p> : null}
    </div>
  );
}

function Card({className = "", children}: {className?: string; children: React.ReactNode}) {
  return <section className={`rounded-card border border-line bg-card p-6 ${className}`}>{children}</section>;
}

/* ------------------------------- the price card ---------------------------- *
 * WHAT USED TO BE HERE, because the shape of the replacement follows from it: a
 * hardcoded box reading "no price history to chart / nothing indexes Arc, so the
 * only price we can show is the one in the pool at the moment you loaded this
 * page", left in place with a comment asking the next reader not to fill it with
 * fiction. That was true and is now stale. Nothing indexes Arc still, but the
 * pool indexes itself: every Uniswap v3 Swap log carries the sqrtPriceX96 the
 * pool held immediately after that trade, so walking the pool's own logs yields
 * prices that genuinely printed. The empty box and its comment are gone rather
 * than left sitting under a working chart contradicting it.
 *
 * FOUR STATES, not two, and the separations are the point. `unset` means the
 * token answered mainPool() and the answer was the zero address - we looked, and
 * there is no pool. `unreadable` means the read itself failed and says nothing
 * about the pool at all; printing "we did not manage to look" over a real
 * reading, or the reverse, is the defect ./chain.ts's discriminated union exists
 * to prevent, and collapsing them one level up would reintroduce it. A token
 * before graduate() reverts every transfer touching its pool, so no trade can
 * have happened and the twenty-page walk is skipped rather than run to confirm
 * an emptiness the contract guarantees. Only the fourth state charts.
 * -------------------------------------------------------------------------- */

/// The window is no longer one constant: a reader picks it, so it travels as a
/// {RANGES} entry from the URL down to the chart. The label still comes from
/// that single entry, so the card and the line still cannot disagree about
/// which range they are showing.

/// The card's heading, and it NAMES THE DENOMINATION rather than the card.
///
/// "Market cap" whenever the money on the chart is a cap, "Price" when the
/// supply was unreadable and the chart fell back. The eyebrow that used to sit
/// opposite it ("Replayed from swaps", "No pool", "Not open yet") is gone as
/// noise; nothing was lost with it, because each of the four states below
/// already opens with a heading that says the same thing in words.
///
/// No justify-between any more: with the eyebrow gone this row has one child,
/// and a flex container that distributes a single item is a leftover rather
/// than a layout.
function PriceHead({title, children}: {title: string; children?: React.ReactNode}) {
  // justify-between is BACK, and only because the row has two children again.
  // It was removed when the "Replayed from swaps" eyebrow was cut as noise and a
  // flex container distributing one item became a leftover. The range control is
  // not an eyebrow: it is the one thing on this card a reader can operate, so it
  // earns the position the eyebrow did not.
  //
  // items-end, not items-center: the heading is 19px display and the buttons are
  // 11px, and centring them leaves the small text floating off the heading's
  // baseline.
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <h2 className="font-display text-[19px] leading-none text-bone">{title}</h2>
      {children}
    </div>
  );
}

/// The supply the chart denominates its money in, or null.
///
/// NEVER SYNTHESISED. ./chain.ts fails the whole page when totalSupply cannot be
/// read, so in practice this is non-null on every rendered token, and the branch
/// is kept anyway because the alternative to keeping it is a market cap computed
/// from a supply nobody read - a fabricated number in the largest figure on the
/// card, which is the exact defect this route was rewritten to remove.
///
/// A supply of zero is refused as well as an unparseable one. It is arithmetically
/// fine and produces "$0" at every point, which is not a cap anyone can read a
/// chart from; falling back to the price says more.
function capSupply(read: Extract<TokenRead, {kind: "ok"}>): {totalSupply: string; decimals: number} | null {
  try {
    return BigInt(read.totalSupply) > 0n
      ? {totalSupply: read.totalSupply, decimals: read.decimals}
      : null;
  } catch {
    return null;
  }
}

/// Whether this launch's pool is quoted in Arc USDC.
///
/// 🔴 IT GATES THE HISTORIES AND NOTHING ELSE NOW. Three surfaces used to
/// withhold themselves on this question and all three have stopped, for two
/// different reasons that are worth keeping apart.
///
/// PRICE, MARKET CAP AND POOL DEPTH are composed through the quote's own dollar
/// price in ./chain.ts, so they are real dollars on every launch. Each is a
/// CURRENT quantity read at the same instant as the rate that converts it, which
/// is what makes converting it honest.
///
/// THE CHART AND THE TAPE are not that. Their points are quote amounts from
/// blocks spread over days, and today's rate says nothing about them. So they do
/// not convert at all: they DENOMINATE IN THE QUOTE, the unit the pool already
/// quoted them in, which needs no rate, and each says which unit that is. See
/// {denomFor}. This function is what tells them which case they are in.
///
/// THE TRADE PANEL NO LONGER ASKS. It used to, because it pinned USDC into its
/// pool key and would otherwise have routed a swap through a pool nobody opened.
/// It now builds the key from the launch's own quote, the same way ./chain.ts
/// does to price the page, and keeps a narrower refusal for a pairing it
/// genuinely cannot route.
///
/// One function rather than three comparisons, because a fourth surface that
/// forgets to ask is exactly how the same bug lands in four places, which this
/// page has already had happen with `launchStage`.
function quoteIsUsdc(read: Extract<TokenRead, {kind: "ok"}>): boolean {
  return isUsdcQuote(read.quoteAsset);
}

/// What the money on this launch's chart and tape is denominated in.
///
/// 🔴 THE ONE PLACE THE DECISION IS MADE, and it is made from the launch record
/// rather than from a figure's magnitude. A pool ratio is quote base units per
/// token base unit whichever assets the pool holds, so an ARGUS series and a
/// USDC series are numerically indistinguishable apart from being about 1e12
/// apart - which is not something a renderer may infer. Both surfaces take this
/// object, so they cannot disagree about what the reader is looking at.
///
/// `quoteDecimals` is READ off the asset by ./chain.ts and is never defaulted
/// here. Arc USDC's view is 6dp and ARGUS is 18dp, and a default of either
/// would print a figure a trillion out while looking entirely normal.
function denomFor(read: Extract<TokenRead, {kind: "ok"}>): Denomination {
  return quoteIsUsdc(read)
    ? USD_DENOM
    : {kind: "quote", symbol: quoteName(read), decimals: read.quoteDecimals};
}

/// What to call the quote in copy. The ticker where the asset answered one, and
/// a short address where it did not - never an empty string, which would render
/// as "trades against , not USDC".
function quoteName(read: Extract<TokenRead, {kind: "ok"}>): string {
  return read.quoteSymbol ?? `${read.quoteAsset.slice(0, 6)}...${read.quoteAsset.slice(-4)}`;
}

/// The same box the chart's own empty state uses, so the four states above and
/// the two the chart owns read as one card rather than as two designs.
function PriceNote({heading, children}: {heading: string; children: React.ReactNode}) {
  return (
    <div className="rounded-[8px] border border-line bg-nav px-5 py-6">
      <p className="text-[13px] text-bone">{heading}</p>
      <p className="mt-2 max-w-[62ch] text-[12px] leading-relaxed text-muted">{children}</p>
    </div>
  );
}

/// Twenty eth_getLogs on the render path, so it streams.
///
/// A Suspense boundary rather than a fetch-on-mount: the page is already server
/// rendered and already reads the chain server side, and moving this to the
/// client would mean shipping the pool address, the decimals and the whole
/// decode to the browser to obtain a picture the server can draw. What the
/// boundary buys is that the walk, measured at 411ms cold and 36ms against a
/// warm page cache, does not sit in front of the header price and the trade
/// panel. The fallback holds the card's height so nothing below it jumps.
async function PriceLine(props: {
  pool: string;
  /// Non-null on the v4 line. Its pool is a row in the singleton, so the walk
  /// filters the PoolManager by this id rather than reading a contract's logs.
  poolId?: `0x${string}` | null;
  tokenIsToken0: boolean;
  decimals: number;
  symbol: string;
  address: string;
  /// Null only when the supply was unreadable or zero; the chart then labels its
  /// money as a price instead of inventing a cap. See capSupply.
  supply: {totalSupply: string; decimals: number} | null;
  /// The chosen {RANGES} entry. Carries both the walk's depth and the words the
  /// chart prints for it, so the picture and its label come from one object.
  range: (typeof RANGES)[number];
  /// What the replayed prices ARE. The walk below reads the pool's own ratio,
  /// which is quote base units per token whatever the pool is paired against,
  /// so this is the only thing that tells an ARGUS line from a dollar one.
  denom: Denomination;
}) {
  // `usdcIsToken0`, and the negation is the whole reason this argument is named
  // for USDC rather than for the token. setMainPool has already checked the pool
  // is this token against native USDC, so the two sides are exhaustive and one
  // is exactly the other's complement. Passed backwards it would not throw, it
  // would draw 1/p, which is why the verification is that the chart's last point
  // equals the slot0 price printed in the header above it. On ARGUS they are the
  // same integer.
  //
  // 🔴 ON AN ALT-QUOTED LAUNCH THE ARGUMENT STILL MEANS "THE QUOTE SIDE", AND
  // THE NAME IS THE ONLY THING THAT IS WRONG. `usdcPerTokenX18` has no USDC term
  // in it: it is `(sqrtP/2^96)^2 * 10^tokenDecimals`, inverted or not depending
  // on which side the token sorted onto, which is quote base units per whole
  // token for any pair. So nothing here changes for BABYARGUS; the series it
  // produces is in ARGUS, and `denom` below is what says so.
  const series = await buildPriceSeries({
    pool: props.pool,
    // Non-null on the v4 line, where the pool is a row in the singleton and
    // there is no contract whose logs could be walked.
    poolId: props.poolId ?? null,
    usdcIsToken0: !props.tokenIsToken0,
    decimals: props.decimals,
    windowBlocks: props.range.blocks,
  });
  return (
    <PriceSeriesChart
      points={series.points}
      symbol={props.symbol}
      supply={props.supply ?? undefined}
      windowLabel={props.range.windowLabel}
      provenance="replay"
      breakAfter={series.breakAfter}
      pagesTotal={series.pagesTotal}
      pagesFailed={series.pagesFailed}
      denom={props.denom}
      explorerUrl={`https://gmgn.ai/arc/token/${props.address}`}
    />
  );
}

function PriceCard({
  read,
  range,
  query,
}: {
  read: Extract<TokenRead, {kind: "ok"}>;
  range: (typeof RANGES)[number];
  /// Threaded, not read from a hook: this route is server-rendered and the
  /// range control is a set of links, so the only thing that knows the current
  /// URL is the page. See {mergeParams} for why it must not be optional.
  query: TokenParams;
}) {
  const pool = read.poolRead;
  // One decision, used twice: it picks the heading AND the denomination the
  // chart labels its money in. Deriving the two separately is how a card ends up
  // headed "Market cap" over a per-token price.
  const supply = capSupply(read);
  const denom = denomFor(read);
  /// 🔴 THE HEADING NAMES THE UNIT, AND ON THIS PAGE THAT IS A CORRECTNESS
  /// REQUIREMENT RATHER THAN A LABEL.
  ///
  /// The header above this card prints a market cap in real DOLLARS, composed
  /// from the pool ratio and the quote's own dollar price read in the same
  /// request. This card now draws the same quantity in ARGUS. Two figures for
  /// one thing, a few inches apart, differing by a factor of five hundred - and
  /// under identical headings a reader would take it for a site that cannot add
  /// up, which is exactly the defect lib/dailyBars.ts was written for.
  ///
  /// So the words differ where the units differ. "Market cap" on every USDC
  /// launch, byte for byte as before, and "Market cap in ARGUS" on the one that
  /// is not.
  const title = `${supply ? "Market cap" : "Price"}${
    denom.kind === "quote" ? ` in ${denom.symbol}` : ""
  }`;

  if (pool.kind === "unreadable") {
    return (
      <>
        <PriceHead title={title} />
        <PriceNote heading="Could not read the pool">
          The pool read failed, so there is nothing to replay trades from. This says nothing about
          whether {read.symbol} has traded - only that we could not look just now.
        </PriceNote>
      </>
    );
  }

  if (pool.kind === "unset") {
    return (
      <>
        <PriceHead title={title} />
        <PriceNote heading="No pool to chart">
          {read.symbol} reports no main pool, so there is no market to read swaps from. A price line
          appears once the token has a pool and something trades in it.
        </PriceNote>
      </>
    );
  }

  /* 🔴 THIS IS WHERE "NO DOLLAR HISTORY" USED TO BE, AND WHAT MAKES REMOVING
     IT SAFE IS THAT NOTHING IS CONVERTED NOW.

     The refusal said: the figure above converts at today's ARGUS price, that
     rate cannot be applied to past blocks, so there is no dollar line to draw.
     Every word of that is still true, and no dollar line is drawn. What was
     wrong was treating "we cannot draw this in dollars" as "we cannot draw
     this".

     The pool quoted these swaps in ARGUS. `buildPriceSeries` replays that
     pool's own Swap logs and each point is the ratio the pool held after that
     trade, which is ARGUS per BABYARGUS and has always been - the dollar
     reading was the interpretation layered on top, not the measurement. So the
     series is drawn in the unit it was measured in, at no rate at all, and the
     card, the axis, the readout and the accessible name all say ARGUS.

     WHAT IS STILL REFUSED. A dollar history. It would need the quote's own
     price AT EACH BLOCK of the window, and nothing stores that: the ARGUS/USDC
     pool's logs would have to be walked over the same window and joined to
     these points block by block, doubling the getLogs cost and inventing a
     nearest-prior-swap rule for every point where ARGUS did not trade. Scaling
     this series by today's rate remains the one thing that must not happen,
     and it is not what any of the code below does. */

  // 🔴 `=== false`, NOT `!`. Three values, three meanings: true is
  // graduated, false is a v3 launch still on its curve where every transfer
  // touching the pool really does revert, and NULL is the v4 hooked line, which
  // has no such gate at all - its pool is live from the launch block. `!null` is
  // true, so the loose test put "nothing has traded yet" over a token that had
  // taken twenty-nine swaps, and disabled its Trade button.
  if (read.graduated === false) {
    return (
      <>
        <PriceHead title={title} />
        <PriceNote heading="Nothing has traded yet">
          Until the Portal graduates {read.symbol}, every transfer touching its pool reverts, so no
          swap can have happened and there is nothing to replay. The price above is the pool&apos;s
          opening price.
        </PriceNote>
      </>
    );
  }

  return (
    <>
      {/* The control sits ONLY here. The three branches above are "could not
          read the pool", "no pool" and "nothing has traded yet", and none of
          them has anything to range over - offering 6h/1d/7d beside "no pool"
          would be three buttons that all redraw the same sentence. */}
      <PriceHead title={title}>
        <ChartRange current={range.key} query={query} />
      </PriceHead>
      <Suspense
        // Keyed by the range so a change re-suspends and shows the reading
        // notice. Without it React keeps the resolved boundary mounted and the
        // old line sits there, unlabelled and wrong, for the whole of the walk.
        key={range.key}
        fallback={
          <div className="grid min-h-[233px] place-items-center rounded-[8px] border border-line bg-nav px-5 py-6">
            <p className="text-[13px] text-muted">Reading {read.symbol} trades from Arc&#8230;</p>
          </div>
        }
      >
        <PriceLine
          range={range}
          denom={denom}
          supply={supply}
          pool={pool.pool}
          poolId={pool.poolId ?? null}
          tokenIsToken0={pool.tokenIsToken0}
          decimals={read.decimals}
          symbol={read.symbol}
          address={read.address}
        />
      </Suspense>
    </>
  );
}

function OutLink({href, children}: {href: string; children: React.ReactNode}) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener"
       className={`inline-flex items-center gap-1 text-[12px] text-muted transition-colors hover:text-gold-hi ${FOCUS}`}>
      {children}
      <span aria-hidden>&#8599;</span>
    </a>
  );
}

/* ------------------------------- the tape --------------------------------- */

/// Rows on screen, and the window the walk asks for.
///
/// SIXTY ROWS FETCHED ONCE AND SLICED INTO SIX, rather than a page per walk.
/// A cursor was the alternative and was declined rather than overlooked: it
/// buys "older than anything on screen" over an unbounded history, and every
/// step of it is another twelve-page log walk on a page that re-renders every
/// twenty seconds. What a reader of one token wants is the recent tape. Sixty
/// rows cost the same single walk thirty did - it stops the moment its limit
/// fills - so rows 11 to 60 are already in hand before page 1 is drawn, and
/// stepping through them costs no chain read at all.
///
/// lib/trades.ts has since REMOVED the cursor it briefly carried, so there is
/// no `before` to reach for. It kept the reason a revived one could not be a
/// bare block: the walk stops part-way through a page while
/// `reachedBackToBlock` is that page's lower edge, so resuming from a block
/// skips every trade in between.
///
/// 🔴 THE WINDOW SITS UNDER A MEASURED CEILING, SO WIDENING IT IS NOT FREE. It
/// is one log walk, but it is also ONE ACCOUNT LOOKUP PER ROW, and the endpoint
/// this app deploys against refuses batches - so those are SEQUENTIAL round
/// trips under `ACCOUNTS_BUDGET_MS`. Measured cold at sixty: ~36ms each, 2.1s,
/// 53% of that budget, none unresolved. Fifty-six is under the figure that was
/// measured, so it inherits that headroom rather than needing its own. The
/// figures and the ceiling they imply live on that constant in lib/trades.ts,
/// which owns the budget. What lives HERE is the consequence: this is the number
/// somebody raises when they want a longer tape, and `MAX_LIMIT` would let them
/// reach 100, near 90% of the budget. Re-measure first.
///
/// 🔴 EIGHT ROWS IS A HEIGHT DECISION, AND THE HONEST ARITHMETIC IS NOT THE ONE
/// THIS COMMENT FIRST CARRIED. Measured on the running page rather than derived:
/// the panel is `200 + 44n` - tab bar 87, head 41, row 44, footer 72 - so eight
/// rows is 554px and ten would be 640px.
///
/// The figure it replaces was measured too, and it is SMALLER, not larger: the
/// old side-by-side Taxes/Fees row is 242px on $ARCASH and 413px on $GARC. An
/// earlier estimate of "~525px" was read off a screenshot at an unknown scale
/// and was simply wrong, which is why these numbers were taken off the DOM.
///
/// So the tabs do not shrink this page and no row count makes them: matching
/// 413px would need four rows, which is not a trade table. WHAT THEY BUY is that
/// the trades table is not ADDITIVE - a separate card below would put GARC at
/// 554 + 413 = 967px, and folding Taxes and Fees behind tabs spends their 413
/// twice over instead of once. Eight rows rather than ten is then simply the
/// smaller of the two offered heights, which is what the owner asked for.
///
/// Changing this changes the page's height; it is not only a paging preference.
const TRADE_PAGE_SIZE = 8;
const TRADE_PAGES = 7;
const TRADE_LIMIT = TRADE_PAGE_SIZE * TRADE_PAGES;

/// `?page=` as a 1-based index, falling back the way `rangeFor` and `panelFor`
/// do rather than throwing. The value is whatever a visitor typed, so anything
/// that is not a whole number inside the window reads as page 1.
///
/// THE UPPER BOUND HERE IS THE WINDOW, NOT THE TOKEN. How many pages a token
/// actually has is not known until the walk answers - twenty-three trades is
/// three pages, not six - so the clamp that keeps a reader off the end happens
/// after the fetch. See {TradesPanel}.
// NOT exported. Next validates the export surface of a `page.tsx` and a stray
// named export is a build error rather than a lint note.
function pageFor(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > TRADE_PAGES) return 1;
  return n;
}

/// One panel-width note, in the two shapes {TradesTable} already uses for its
/// own empty states, so the reasons a table is absent all read as one design.
function PanelNote({
  heading,
  tone = "bone",
  children,
}: {
  heading: string;
  /// `loss` is for "we could not look", never for "there is nothing here". The
  /// distinction is the same one the price card draws two cards above.
  tone?: "bone" | "loss";
  children: React.ReactNode;
}) {
  return (
    <div className="px-6 py-10 text-center">
      <p className={`text-[13px] ${tone === "loss" ? "text-loss" : "text-bone"}`}>{heading}</p>
      <p className="mx-auto mt-1.5 max-w-[46ch] text-[12px] leading-relaxed text-muted">{children}</p>
    </div>
  );
}

/// A step through the tape, or the same step greyed out.
///
/// A DISABLED LINK IS NOT A THING. An `<a>` without an href is not focusable
/// and an `aria-disabled` one still navigates, so the unavailable direction is
/// a `<span>`: nothing for a keyboard to land on and nothing to click.
function TradeStep({href, children}: {href: string | null; children: React.ReactNode}) {
  const shape =
    "rounded-[4px] border px-3 py-1.5 text-[12px] uppercase tracking-[0.07em] transition-colors duration-150";
  if (href === null) {
    return (
      <span aria-disabled className={`${shape} cursor-default border-line/60 text-hint`}>
        {children}
      </span>
    );
  }
  return (
    <Link
      href={href}
      // The panel sits mid-page, so without this a step answers by throwing the
      // reader back to the header they scrolled past - the same reason the tabs
      // and the range picker carry it.
      scroll={false}
      // Hovering a step must not speculatively fire a chain walk the reader
      // never asked for. Next prefetches on hover by default.
      prefetch={false}
      className={`${shape} border-line text-muted hover:border-gold-lo hover:text-gold-hi ${FOCUS}`}
    >
      {children}
    </Link>
  );
}

/// The tape's footer, and it counts NOTHING.
///
/// 🔴 "SHOWING 1-10", NOT "1-10 OF 137". There is no total and one cannot be
/// had at a price this page can pay: counting would mean enumerating every Swap
/// this pool has ever emitted, which is the twelve-page walk again with nothing
/// to stop it early - and the answer would still only be a count of the window
/// the walk reached, dressed up as a count of the token's history. So the footer
/// states the span it is showing, and Next stops being offered when the rows
/// run out. A number nobody can compute is worse than no number.
function TradesFooter({
  from,
  to,
  page,
  maxPage,
  query,
}: {
  from: number;
  to: number;
  page: number;
  maxPage: number;
  query: TokenParams;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-line px-6 py-4">
      {/* A plain hyphen, not an en dash. It is a range of row numbers, not
          typography, and this repo's copy keeps to plain punctuation. */}
      <p className="text-[12px] tabular-nums text-muted">
        Showing {from}-{to}
      </p>
      <div className="flex items-center gap-2">
        <TradeStep
          // Page 1 drops the key rather than writing `?page=1`. A parameter
          // carrying its own default is a second URL for one page, and every
          // link on this route merges from these params - so it would then be
          // threaded through the chart range and the tabs as well.
          href={page > 1 ? mergeParams(query, {page: page === 2 ? null : String(page - 1)}) : null}
        >
          Prev
        </TradeStep>
        <TradeStep href={page < maxPage ? mergeParams(query, {page: String(page + 1)}) : null}>
          Next
        </TradeStep>
      </div>
    </div>
  );
}

/// One page of the tape, read inside its own Suspense boundary.
///
/// ASYNC AND SEPARATE FROM THE PANEL SHELL, which is the whole of what the
/// boundary buys. Awaited up in {ArgusLaunch} the fallback would never render
/// and the header, the chart and the trade panel would all wait behind a
/// multi-page log walk. The tabs stay OUTSIDE it, so choosing a panel is never
/// a control that disappears while it answers.
async function TradesPanel({
  venue,
  symbol,
  decimals,
  denom,
  nowSec,
  page,
  query,
}: {
  venue: TradeVenue;
  symbol: string;
  decimals: number;
  /// What the quote leg of every row on this tape IS. The walk reads raw pool
  /// amounts, which are the quote's base units whatever the quote is, so this
  /// is the only thing separating an ARGUS row from a dollar one.
  denom: Denomination;
  nowSec: number;
  /// Straight off the URL and NOT yet clamped to this token. See below.
  page: number;
  query: TokenParams;
}) {
  // Null is a FAILED WALK and not an empty pool; `TradesTable` renders the two
  // apart and this must not collapse them on the way in.
  const raw = await readRecentTrades(venue, {limit: TRADE_LIMIT});

  // 🔴 THE PROTOCOL'S OWN SWAPS ARE NOT LISTED, AT THE OWNER'S CALL.
  //
  // A `viaKind` of "self" is a swap sent to this launch's own token or splitter:
  // the crank converting collected tax, which on a launch with a burn or
  // liquidity bucket spends USDC to buy the token back. It is a REAL swap and it
  // moves the price exactly like any other - which is why it was shown at first,
  // and why the tape's dollar figures are not a complete picture of volume
  // without it. But a reader scanning this column is asking who is trading, and
  // "the contract, with money it already took from you" is a different question
  // wearing the same row. Four of every ten GARC buys were the crank.
  //
  // FILTERED HERE RATHER THAN IN `lib/trades.ts`, deliberately: the walk reports
  // what the pool did, and this page decides what a reader is asked to look at.
  // A caller that wants the full tape - a volume figure, an audit - still gets
  // it from the same function.
  //
  // 🔴 THIS DEPENDS ON `selfAddresses` REACHING THE VENUE. Without it `viaKind`
  // is null on every row, nothing matches, and the crank rows come back
  // unlabelled and unfiltered. {TraderCell}'s "tax swap" rendering is kept as
  // the second line of defence for exactly that: if the filter ever silently
  // stops matching, the rows reappear NAMED rather than disguised as traders.
  const scan = raw && {...raw, trades: raw.trades.filter((t) => t.viaKind !== "self")};

  // 🔴 CLAMPED AGAINST WHAT WAS ACTUALLY READ. `?page=5` on a token with
  // twelve trades slices to an EMPTY array, and an empty array is exactly what
  // {TradesTable} renders as "we read back to block N and nothing has traded
  // through it" - a false sentence about a token whose first two pages are full
  // of trades. The reader lands on the last real page instead.
  const maxPage = scan ? Math.max(1, Math.ceil(scan.trades.length / TRADE_PAGE_SIZE)) : 1;
  const current = Math.min(page, maxPage);
  const from = (current - 1) * TRADE_PAGE_SIZE;
  const rows = scan ? scan.trades.slice(from, from + TRADE_PAGE_SIZE) : [];

  return (
    <>
      <TradesTable
        scan={
          scan && {
            ...scan,
            trades: rows,
            // NARROWED TO THE ROWS ON SCREEN, and only this one is. The banner
            // it drives explains the dashes in the Account column - "where one
            // is missing the row shows a dash" - so it is a statement about
            // what the reader can see. Carried whole it would print over ten
            // perfectly readable rows because row 57 failed.
            //
            // `signViolations` and `unidentified` are deliberately NOT narrowed
            // the same way: a bad decode discredits the whole read rather than
            // the row it was noticed on, which is what that banner says in so
            // many words.
            accountsIncomplete: rows.some((t) => t.accountSource === "unknown"),
          }
        }
        symbol={symbol}
        decimals={decimals}
        denom={denom}
        nowSec={nowSec}
      />
      {/* No footer under an empty or unread table. There is nothing to step
          through, and "Showing 1-0" beside two dead buttons is furniture. */}
      {rows.length > 0 && (
        <TradesFooter
          from={from + 1}
          to={from + rows.length}
          page={current}
          maxPage={maxPage}
          query={query}
        />
      )}
    </>
  );
}

/// What the tax has ACTUALLY delivered, under the shares that say where it goes.
///
/// WHY IT SITS DIRECTLY BELOW THE DONUT. The allocation above is a PLAN: fixed
/// at launch, unchangeable, and true of every trade that ever happens. It says
/// nothing about whether any of it has happened yet. A holder reading
/// "Dividends 50%" has no way to tell a launch paying out weekly from one whose
/// splitter has never been cranked, and that is the question the owner asked -
/// how much bought back, how much paid in dividends. Promise, then receipt, in
/// that order, in one card.
///
/// 🔴 A ROW ONLY EXISTS WHERE THE BUCKET DOES, AND ONLY WHERE IT WAS READ.
/// Three states are being kept apart and only one of them is a number:
///
///   - the launch has no such bucket (`burn`/`liquidity` at zero bps, or no
///     tracker at all). The row is absent, the same way {TaxAllocation} drops an
///     empty share rather than drawing it at 0%, because a launch that cannot
///     ever buy back is not a launch that has not bought back YET.
///   - the read did not land. Absent, never "$0.00". A dividend total that
///     failed to load and rendered as zero would tell every holder of a paying
///     token that they have been paid nothing.
///   - the bucket exists, was read, and is zero. THAT is a figure, and it prints.
///     It is the difference between "not started" and "not built", which is the
///     whole point of putting receipts under the plan.
function Delivered({
  burnBps,
  burned,
  burnedValue,
  payouts,
  symbol,
}: {
  burnBps: number;
  /// The formatted balance at the burn address, or null when nothing is there
  /// or the read failed. SAME NUMBER as the "Burned" tile in the stats row
  /// above, deliberately: it is one balance, and computing a second one is how
  /// two figures on one page end up disagreeing about the same tokens.
  burned: string | null;
  /// The burn in DOLLARS. See the note on the row that uses it.
  burnedValue: string | null;
  payouts: Extract<TokenRead, {kind: "ok"}>["payouts"];
  symbol: string;
}) {
  // 🔴 NO SUB-NOTES. Each row carried a second line - "held at the burn
  // address", "more has arrived and is waiting to settle" - and three of them
  // stacked turned a four-line block into eight, with the labels wrapping to
  // two and three lines around them. The figures are the point; the commentary
  // was answering questions nobody had asked yet.
  const rows: {label: string; value: string}[] = [];

  // 🔴 GATED ON THE DOLLAR FIGURE, NOT ONLY ON THE BURN. The row prints
  // money now, so a launch whose price could not be read has a real burn and no
  // way to say what it was worth. Dropping the row is the honest outcome; an
  // empty value beside a label is not.
  if (burnBps > 0 && burned && burnedValue) {
    rows.push({
      label: "Bought back and burned",
      // 🔴 DOLLARS HERE, TOKENS IN THE BURNED TILE. The tile above already
      // prints the token quantity, its share of supply and its value, so
      // repeating "11.5M ARK" in this row said nothing the reader had not just
      // read four inches higher. This block answers "what has this launch
      // DELIVERED", and every other row in it is money - a dollar figure is
      // what makes the three comparable.
      //
      // It also retires a truncation bug rather than papering over it. `burned`
      // formats to the string "0" for a balance under one whole token, and
      // $SQUIRREL, $JERRY and $CASH each hold 250,239,775 base units at the
      // burn address - dust, printed as a flat zero, stating a balance that is
      // not zero. In dollars that case has nowhere to hide.
      //
      // Null when the price could not be read, so the row is dropped rather
      // than showing a burn worth an unknown amount.
      value: burnedValue ?? "",
    });
  }

  if (payouts.dividendsPaidUsdc6 !== null) {
    // What has REACHED holders, not what the tracker has been handed.
    // `totalDeposited` runs ahead of `totalPaid` by whatever has not settled to
    // an account yet - $LOCK carries $25.64 of a $223.45 stream in that gap -
    // and this row is a receipt, so it reports the smaller, truer figure. The
    // deposited side is read in ./chain.ts and deliberately not shown: a second
    // number here needed a sentence to explain it, and the sub-notes came out.
    rows.push({
      label: "Dividends paid to holders",
      value: usd(BigInt(payouts.dividendsPaidUsdc6)),
    });
  }

  if (payouts.liquidityAddedUsdc6 !== null) {
    // The quote side only. The token leg that went in beside it is real and is
    // NOT summed with this one - dollars against 18dp of the launch token, which
    // is the 1e12 error - so it is left out of a one-line row rather than folded
    // into it. UNEXERCISED: every live launch reads `liquidityBps == 0`, so this
    // row has never rendered on Arc.
    rows.push({
      label: "Put back into liquidity",
      value: usd(BigInt(payouts.liquidityAddedUsdc6)),
    });
  }

  if (rows.length === 0) return null;

  return (
    <div className="mt-4 border-t border-line pt-4">
      <p className="text-[10px] uppercase tracking-[0.1em] text-muted">Delivered so far</p>
      {/* 🔴 ONE LINE EACH, AND THE LABEL TRUNCATES RATHER THAN WRAPS.
          "Dividends paid to holders" was breaking across three lines while its
          figure sat on the first, so the two stopped reading as a pair.
          `whitespace-nowrap` on the value and `truncate` on the label keeps
          every row one line tall and every figure on the same right edge,
          which is what makes a column of numbers scannable. */}
      <ul className="mt-3 space-y-2.5">
        {rows.map((r) => (
          <li key={r.label} className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className="min-w-0 truncate text-muted">{r.label}</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums text-bone">{r.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Shell({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 py-12">
      <h1 className="font-display text-[34px] leading-tight text-bone">{title}</h1>
      {children}
    </main>
  );
}

/* -------------------------------- metadata -------------------------------- */

// Next 16: route params arrive as a Promise, in generateMetadata as well as in
// the page. readToken is cache()d, so this and the render share one read pass.
export async function generateMetadata({params}: {params: Promise<{address: string}>}): Promise<Metadata> {
  const {address} = await params;
  const read = await readToken(address);

  // noindex on every miss. This route answers 200 for any well-formed address
  // because a page cannot set a 404 status while rendering its own body, and
  // notFound() would serve app/not-found.tsx, whose copy asserts the page does
  // not exist. That is a claim about the token and it must not be made here.
  // The cost is a soft 404 over an unbounded URL space, which is what noindex
  // is for. Titles differ per miss: "could not read" against a typo would be a
  // statement about a token nobody asked for.
  const robots = {index: false, follow: false};
  switch (read.kind) {
    case "bad-address":
      return {title: "Not an address", description: "That is not a contract address on Arc.", robots};
    case "unreadable":
      return {title: "Could not read this token", description: "The chain read failed.", robots};
    case "not-a-launch":
      return {
        title: "Not an Argus launch",
        description: "Argus Portal has no record of launching this token.",
        robots,
      };
    // No name and no price: the read stopped before either, on purpose. And
    // noindex, because partners link every Portal #6 launch here.
    case "unlisted":
      return {title: "Not listed", description: "This token is not listed on arguspad.io.", robots};
    default: {
      const symbol = read.symbol || "?";
      const name = read.name || symbol;
      return {
        // Plenty of tokens name themselves after their ticker, and
        // "Architects ($Architects)" reads as a bug rather than a title.
        title: `${name === symbol ? name : `${name} ($${symbol})`}`,
        description: `${name}, launched on Argus. Price, market cap, liquidity and taxes, read from Arc.`,
      };
    }
  }
}

/* ------------------------------ absent states ----------------------------- */

function NotAnAddress() {
  return (
    <Shell title="Not an address">
      <p className="mt-5 max-w-[68ch] text-[14px] leading-relaxed text-muted">
        That is not a contract address. An Arc address is 0x followed by 40 hexadecimal characters.
      </p>
      <p className="mt-10">
        {/* The board, not /launches. That route printed placeholder market
            caps and has been deleted; sending someone here off a malformed
            address to a page of invented figures was the worst version of this
            link. */}
        <Link href="/"
              className={`inline-block rounded-[6px] bg-gold px-[22px] py-[11px] text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi ${FOCUS}`}>
          Browse the board
        </Link>
      </p>
    </Shell>
  );
}

/// The read failed. NOT rendered as zeros, and this is the whole reason the
/// state exists: a page showing $0 market cap and no liquidity would be making
/// two confident measurements out of a network timeout.
function Unreadable({address}: {address: string}) {
  return (
    <Shell title="Could not read this token">
      <div className="mt-4">
        <CopyAddress address={address} />
      </div>
      <p className="mt-5 max-w-[68ch] text-[14px] leading-relaxed text-muted">
        We could not reach Arc to read this address, so there is nothing to show. This is a
        statement about our connection to the chain and about nothing else: it is not a finding
        that the token is missing, empty or worthless. Reloading is worth a try.
      </p>
      <p className="mt-6">
        <OutLink href={`${EXPLORER}/token/${address}`}>Look it up on Arcscan</OutLink>
      </p>
    </Shell>
  );
}

/// `launches(token).creator == 0`. That mapping is the Portal's own record and
/// the only authority on what Argus launched.
///
/// What is deliberately NOT here: any claim that the token does not exist, and
/// every word about locked LP, fee vaults or taxes. Those describe contracts we
/// deployed. Printing them beside somebody else's token would tell a visitor
/// that its liquidity can never be pulled, which we do not know and which is
/// unlikely to be true.
function NotAnArgusLaunch({address}: {address: string}) {
  return (
    <Shell title="Not an Argus launch">
      <div className="mt-4">
        <CopyAddress address={address} />
      </div>
      <p className="mt-5 max-w-[72ch] text-[14px] leading-relaxed text-muted">
        Argus Portal has no record of launching this token, so this page has nothing to say about
        it. That is a fact about our launch records rather than about the address, which may well
        hold a perfectly real token that started somewhere else.
      </p>
      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
        <Link href={`/arc-token/${address}`}
              className={`inline-block rounded-[6px] bg-gold px-[22px] py-[11px] text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi ${FOCUS}`}>
          See it as an Arc token
        </Link>
        <OutLink href={`${EXPLORER}/token/${address}`}>Arcscan</OutLink>
      </div>
    </Shell>
  );
}

/* ---------------------------------- page ---------------------------------- */

export default async function TokenPage({
  params,
  searchParams,
}: {
  params: Promise<{address: string}>;
  /// Every value here is whatever a visitor typed, so each reader falls back
  /// rather than throwing: `rangeFor` answers 1d for anything it does not know.
  searchParams: Promise<TokenParams>;
}) {
  const {address} = await params;
  const query = await searchParams;
  const range = rangeFor(query.range);
  const read = await readToken(address);

  if (read.kind === "bad-address") return <NotAnAddress />;
  if (read.kind === "unreadable") return <Unreadable address={address} />;
  if (read.kind === "not-a-launch") return <NotAnArgusLaunch address={read.address} />;
  // A launch paired against something other than Arc USDC: the note, the
  // address and an Arcscan link, and none of the page below. See {NotListed}.
  if (read.kind === "unlisted") return <NotListed address={read.address} />;

  // 🔴 AFTER THE GUARDS, NOT BESIDE THE MAIN READ. This is a LOG SEARCH
  // walking back from head in 10,000-block pages, and it is the slowest read on
  // the page by a wide margin. Starting it in parallel with `readToken` would
  // pay that cost on every bad address a stranger types into the URL, and on
  // every RPC hiccup, for a row that is decoration. Here it runs only for an
  // address already confirmed to be a launch.
  //
  // It never throws - see lib/tokenSocials.ts - so there is no branch below.
  const socials = await readTokenSocials(read.address);

  return <ArgusLaunch read={read} range={range} socials={socials} query={query} />;
}

function ArgusLaunch({
  read,
  range,
  socials,
  query,
}: {
  read: Extract<TokenRead, {kind: "ok"}>;
  range: (typeof RANGES)[number];
  socials: TokenSocials;
  /// The whole query, not just the range, because every link on this page has
  /// to carry the parameters it is not itself changing. See {mergeParams}.
  query: TokenParams;
}) {
  const symbol = read.symbol || "?";
  const name = read.name || symbol;
  const pool = read.poolRead.kind === "ok" ? read.poolRead : null;
  const supply = formatSupply(read.totalSupply, read.decimals);
  const tab = panelFor(query.tab);
  const tradePage = pageFor(query.page);
  /// The clock the tape's ages are measured against.
  ///
  /// THE CHAIN'S OWN CLOCK WHERE IT ANSWERED, not the server's. Every row's
  /// timestamp is a BLOCK timestamp, and `chainTime` comes off the same
  /// multicall as the price and the cap above, so the whole page describes one
  /// moment rather than two. The wall clock is the fallback and not the
  /// default - and it is a fallback rather than a null because `compactAge`
  /// would turn a NaN into a visible "NaNm" on every row.
  const chainNow = read.chainTime === null ? Number.NaN : Number(read.chainTime);
  const nowSec = Number.isFinite(chainNow) ? chainNow : Math.floor(Date.now() / 1000);
  /// THIS LAUNCH'S OWN MACHINERY, and the reason ./chain.ts returns a splitter
  /// at all.
  ///
  /// 🔴 THE TOKEN IS NOT ENOUGH. `lib/trades.ts` decides whether a row is
  /// somebody trading or a keeper cranking a tax swap-back by matching the
  /// transaction's `to` against these, and the two lines put their machinery in
  /// different places: measured live, $ARGUS's protocol rows go through the
  /// TOKEN and $LOCK's go through the SPLITTER. Passing only the token catches
  /// the first and misses the second - and $LOCK's machinery rows are all side
  /// BUY, so untagged the table shows a fee crank as several people buying it.
  const selfAddresses = read.splitter ? [read.address, read.splitter] : [read.address];
  /// Which pool the tape reads, and how. A DISCRIMINATED UNION rather than a
  /// bag of fields, so the v4 line cannot be handed a pool address: `pool` on
  /// that line is the singleton PoolManager, and asking it for one launch's
  /// Swap logs would return every v4 swap on Arc.
  ///
  /// `poolId` is the discriminator because it is present only on v4, and
  /// `decimals` comes from the TOKEN rather than the pool - `lib/trades.ts`
  /// takes no default for it, on purpose.
  const venue: TradeVenue | null = pool
    ? pool.poolId
      ? {
          kind: "v4",
          poolId: pool.poolId,
          tokenIsToken0: pool.tokenIsToken0,
          decimals: read.decimals,
          selfAddresses,
        }
      : {
          kind: "v3",
          pool: pool.pool,
          tokenIsToken0: pool.tokenIsToken0,
          decimals: read.decimals,
          selfAddresses,
        }
    : null;
  /// Null when the read failed OR when nothing has been burned; the two are
  /// told apart at the render site, which is the only place that difference
  /// can be shown honestly.
  // 🔴 DUST IS NOT ZERO, AND THIS TILE SAID IT WAS. `formatSupply`
  // truncates, so a token holding 250,239,775 base units at the burn address -
  // SQUIRREL, JERRY and CASH all do - rendered as "0 SQUIRREL": a buyback that
  // is happening, displayed as one that is not.
  //
  // It became urgent rather than cosmetic when the Delivered row below started
  // saying "under 1 SQUIRREL" for the same quantity. One wrong number is a bug;
  // two numbers on one page disagreeing about the same fact is a reason not to
  // believe either. The two now use the same treatment.
  //
  // `burnedRaw === "0"` stays the null case: a token that has genuinely burned
  // nothing has no burn to report, and that is different from having burned an
  // amount too small to print.
  const burned =
    read.burnedRaw === null || read.burnedRaw === "0"
      ? null
      : formatSupply(read.burnedRaw, read.decimals);
  /// The share of supply sitting at the burn address, as a string, or null.
  ///
  /// Computed from the RAW base units on both sides rather than from `burned`
  /// above. `formatSupply` truncates sub-token dust and compacts to one decimal
  /// past a million, so a percentage recovered from its output would be a
  /// percentage of a rounded number. These two are raw units at the same
  /// `decimals`, so the ratio is exact and needs no decimal conversion at all.
  ///
  /// Two decimal places, because the interesting values here are small: a burn
  /// of 0.6% of supply reads as "1%" at zero places and as nothing at all if it
  /// rounds to zero. Scaled by 10,000 rather than 100 so the division keeps
  /// those places before it leaves bigint.
  // Priced with the SAME priceUsdc6X18 the header renders from, so the burn's
  // dollar value and the market cap beside it cannot be computed under
  // different conventions. Floor division at each step, so a share of supply
  // can never price above the whole of it.
  const burnedValue =
    read.burnedRaw === null || read.burnedRaw === "0" || !pool?.priceUsdc6X18
      ? null
      : formatCompactUsd(
          (BigInt(read.burnedRaw) * BigInt(pool.priceUsdc6X18)) /
            10n ** BigInt(read.decimals) /
            10n ** 18n
        );

  const burnedPct =
    read.burnedRaw === null || read.burnedRaw === "0" || BigInt(read.totalSupply) === 0n
      ? null
      : (Number((BigInt(read.burnedRaw) * 10_000n) / BigInt(read.totalSupply)) / 100).toFixed(2);
  // 🔴 THE SHARE DECIDES THIS, AND THE TRACKER ONLY WHERE THERE IS NO SHARE
  // TO READ. Asking "is there a tracker" was the wrong question and it produced
  // a confident falsehood: the hooked line keeps no tracker in the Portal's
  // struct, so the field normalised to the zero address and EVERY hooked token
  // was told visitors it pays no holder dividends. $LOCK routes half its tax to
  // holders and said exactly that, while the board card beside it correctly
  // read "Dividends 50%" off the same chain.
  //
  // The fallback is for the v3 line, which does not read a share and does not
  // need to - its struct carries a real tracker, so presence is the answer
  // there. Null therefore means "not read", never "none".
  const hasDividends =
    read.dividendBps !== null
      ? read.dividendBps > 0
      : read.tracker !== "0x0000000000000000000000000000000000000000";
  const taxState = taxWindow(read.taxExpiry, read.chainTime);
  /// Whether anything is being charged RIGHT NOW, which is what the sentences
  /// about where the tax goes are in the present tense about.
  const taxed = read.buyTaxBps > 0 || read.sellTaxBps > 0;
  // The stats row the old page filled with market cap, 24h change, liquidity
  // and holders. Two of those four are gone for good and are documented at the
  // bottom of this card rather than replaced.
  const stats = [
    {
      label: "Price",
      // formatTokenPrice, never a formatter written for an 18dp value. This
      // scale is USDC-6dp-units per whole token times 1e18, so dollars are 1e24
      // down. The route's deleted PriceChart shipped a formatPrice that divided
      // by 1e18, and feeding this value to that one renders a $0.0025 token as
      // $2,515.01.
      value: pool?.priceUsdc6X18 ? formatTokenPrice(pool.priceUsdc6X18) : "Unavailable",
    },
    {
      label: "Liquidity",
      // 🔴 NULL IS NOT "UNAVAILABLE" HERE. On the v4 line this figure does
      // not exist to be read: the singleton PoolManager holds every pool on the
      // chain in one balance, so a per-pool USDC reserve is not a quantity
      // anyone can look up. "Unavailable" would claim we tried and failed. The
      // dash says there is nothing of this kind to show.
      value:
        pool == null
          ? "Unavailable"
          : pool.liquidityUsdc6 === null
            ? "-"
            : formatCompactUsd(BigInt(pool.liquidityUsdc6)),
    },
    // SUPPLY IS NOT HERE. Every Argus launch mints the same 1,000,000,000, so
    // the figure was the same on every token page and told a reader nothing they
    // could act on. It also stopped being needed the moment the headline became
    // a market cap rather than a price - a cap already contains the supply.
    //
    // The burn percentage below names its own denominator, so nothing on this
    // row now depends on the supply being printed beside it.
    {
      label: "Burned",
      // BESIDE SUPPLY, because that is the number it qualifies and a reader
      // comparing the two is doing the right arithmetic.
      //
      // It is a BALANCE, not a supply reduction. The processor's dispatch()
      // sends the burn leg to 0x…dEaD rather than calling burn(), so these
      // tokens are out of circulation and still inside totalSupply - which
      // means the market cap in the header counts every one of them. Saying
      // "burned" without saying that would let a reader subtract it twice.
      //
      // Null renders "Unavailable" rather than 0. A failed read and an
      // unburned token are different findings and only one of them is a
      // statement about this token.
      //
      // The percentage says "of supply", and it has to, because that is the
      // denominator that is true. It is NOT a share of anything destroyed -
      // nothing was - so a reader who subtracts it from the market cap above is
      // wrong, and the wording has to leave no room for that reading.
      // 🔴 DUST IS NOT ZERO, AND THIS TILE SAID IT WAS. `formatSupply`
      // truncates, so a token holding 250,239,775 base units at the burn
      // address - SQUIRREL, JERRY and CASH all do - rendered as "0 SQUIRREL":
      // a buyback that is happening, shown as one that is not.
      //
      // It stopped being cosmetic when the Delivered row started saying
      // "under 1 SQUIRREL" for that same quantity. One wrong number is a bug;
      // two numbers on one page disagreeing about one fact is a reason to
      // believe neither. Same treatment as that row now.
      //
      // The check is HERE and not on `burned` itself because two call sites
      // append the symbol to it - moving it up produced "under 1 SQUIRREL
      // SQUIRREL". A bare zero from `burnedRaw` stays "Unavailable"/none: a
      // token that burned nothing is not the same as one that burned too
      // little to print.
      value:
        burned === "0"
          ? `under 1 ${symbol}`
          : burned
            ? `${burned} ${symbol}`
            : read.burnedRaw === null
              ? "Unavailable"
              : `0 ${symbol}`,
      // "of supply", spelled out rather than left as a bare percentage. It is
      // the honest denominator and it is no longer inferable from the row, since
      // the supply figure that used to sit beside it is gone.
      note: burned && burnedPct !== null ? `${burnedPct}% of supply` : undefined,
      // THE SAME TOKENS IN DOLLARS, priced by this token's own pool.
      //
      // Worth having because a token count is not comparable to anything else
      // on the page: "23.3M ARGUS" cannot be read against the market cap two
      // stats away, and the dollar figure can. Priced through the header's own
      // price so the two cannot disagree about what this token is worth.
      //
      // It does NOT come off the market cap, and that is the reason the note
      // above it says "of supply" rather than "of market cap". These tokens sit
      // at an address; totalSupply never moved and the cap still counts them.
      note2: burnedValue ?? undefined,
    },
    // THE BOND MILESTONE, AND ONLY WHILE IT IS STILL AHEAD.
    //
    // "Reached" is a fact that stops being news the moment it is true, and it
    // was taking a fifth slot in a four-wide grid to say it - so a bonded token
    // wrapped one lonely stat onto a second row to report something that had
    // already happened. Dropped once bonded, the row is exactly four wide.
    //
    // Worth knowing rather than rediscovering: `bonded` and `graduated` are
    // DIFFERENT flags, and the banner above and the trade panel's notice are
    // both about `graduated`. So this line is the only place the token page
    // states the bond milestone, and after this a bonded token's page does not
    // mention bonding at all. That is the intent - the board card carries it,
    // through lib/board.ts mapping `graduated: bonded` - but it is a deliberate
    // silence rather than an oversight.
    ...(read.bonded
      ? []
      : [
          {
            label: "Bond milestone",
            // A PERCENTAGE, NOT TWO WORDS. "Not yet reached" is true of a token
            // that has moved 2% and of one sitting at 99%, and those are not the
            // same news. The figure is how far the price has travelled from the
            // opening tick toward the bond tick, computed in chain.ts with the
            // identical expression lib/board.ts uses so this page and the board
            // card cannot disagree about the same token.
            //
            // 100% WITHOUT `bonded` IS ITS OWN STATE, and it differs by line.
            // On the v3 line `bond()` is a crank the sweeper calls, so it is
            // "Ready to bond". On the v4 line (`read.splitter` set) the hook
            // latches the flag inside the crossing swap and there is NO bond()
            // to call, so this row only shows at 100% when the milestone was
            // never bound - the same "Past the milestone" the board card says.
            //
            // 🔴 NEVER A NOTE TELLING A HOLDER TO CALL bond(). It said "anyone
            // can call bond()" on POTATO, a Portal #4 launch whose Portal has
            // no bond() at all and whose hook had already latched it.
            value:
              read.boardingBps === null
                ? "Unavailable"
                : read.boardingBps >= 10_000
                  ? read.splitter
                    ? "Past the milestone"
                    : "Ready to bond"
                  : `${(read.boardingBps / 100).toFixed(read.boardingBps % 100 === 0 ? 0 : 1)}%`,
          },
        ]),
  ];

  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 py-12">
      {/* gap-x-5, down from 6. The header's own complaint was the two
          address rows below, but 24px between an 88px plate and a 34px
          headline was adding to it - the block read as three widely spaced
          things rather than one identity. gap-y stays large because that gap
          only applies once the row has WRAPPED onto a phone, where the plate
          and the text are genuinely separate blocks. */}
      <header className="flex flex-wrap items-start gap-x-5 gap-y-8">
        {/* A PLATE, not a bare disc. The avatar used to float against the page
            with nothing under it, which left the one round object on the page
            reading as something dropped on top rather than as part of the
            layout - every other block here is a squared card on the same
            surface. The box is that surface, at the same radius, border and
            fill the Price, Taxes and Fees cards use, so the header opens with
            the same vocabulary the rest of the page continues in.

            Square and fixed at 88, with the 64px disc centred inside it. Fixed
            rather than padded because `items-start` on the row means a box that
            sized to its content would shift if the avatar ever rendered at a
            different size, and `shrink-0` because the row wraps on a phone and
            a squeezed plate would go oval under a round mask.

            The address seeds the monogram tint rather than the symbol. Symbols
            are not unique and a creator picks their own. */}
        <div className="grid h-[88px] w-[88px] shrink-0 place-items-center rounded-card border border-line bg-card">
          <TokenAvatar src={read.logo} symbol={symbol} size={64} address={read.address} />
        </div>

        <div className="min-w-0">
          {/* break-words: the name is whatever the creator typed, and at 34px it
              does not take many characters to drag a phone into a sideways
              scroll. */}
          <h1 className="break-words font-display text-[34px] leading-none text-bone">
            {name}
            {name === symbol ? null : <span className="ml-3 text-muted">${symbol}</span>}
          </h1>
          {/* ONE ROW OF PILLS, and it replaces a two-row definition list.
              The `<dl>` gave each address an uppercase label in its own grid
              column, then a pill, then a separate "Arcscan" link, with gap-x-4
              between every part - so two facts took two full rows and most of
              the header's width, and the header read as mostly gutter.

              Each pill now carries the same four things in one control: what it
              is, the address, a copy, and the explorer link, sharing a border.
              The label lives inside the pill instead of in a column, which is
              what collapses the two rows into one.

              THE ADDRESS STAYS VISIBLE. The layout this was measured against
              collapses it to the word "Contract"; a page about one token can
              afford twelve characters, and it is the only thing here a reader
              can check against an explorer.

              The creator comes from the Portal's launches() mapping rather than
              from anything the token says about itself, which matters because a
              token cannot lie about a fact it is not the one being asked for.
              It is the second thing a reader wants after the contract: the same
              wallet's other launches are one click away, and that is the
              cheapest due diligence this page can point at.

              /address/ for the creator, not /token/: it is a wallet, and the
              explorer's token view of an EOA is an empty page.

              No zero-address branch on the creator. A launch whose creator is
              zero is not a launch, and this route returns "not-a-launch" long
              before here, so a guard would be dead code wearing the costume of
              caution. */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <AddressPill label="Contract" address={read.address} href={`${EXPLORER}/token/${read.address}`} />
            <AddressPill
              label="Creator"
              address={read.creator}
              href={`${EXPLORER}/address/${read.creator}`}
              what="creator wallet"
            />
          </div>

          {/* Third-party chart sites, directly under the contract they chart. */}
          <ChartLinks address={read.address} />

          {/* The creator's own links, under the addresses because that is what
              they are: another way to identify who is behind this, sitting with
              the contract and the wallet rather than in a section of its own.
              Renders nothing when none were given, which is the common case. */}
          <SocialLinks socials={socials} />
        </div>

        {/* MARKET CAP is the headline, and price moved down into the stats row.
            They swapped because they answer different questions and only one of
            them is the question a reader arrives with. "$97.6K" says how big
            this thing is; "$0.00009761" says almost nothing on its own, because
            a per-token price is only meaningful against a supply, and supply is
            a launch parameter a reader has not seen yet at this point on the
            page. Two tokens at the same price can be a hundred times apart in
            size.

            Fully diluted, as it was in the row: the live price against the
            entire supply, counting tokens that have never moved - and an Argus
            launch mints the whole supply into one position on day one, so that
            is most of them. */}
        <div className="ml-auto text-right">
          <Eyebrow>Market cap</Eyebrow>
          <p className="mt-1.5 text-[30px] leading-none tabular-nums text-bone">
            {pool?.marketCapUsdc6 ? formatCompactUsd(BigInt(pool.marketCapUsdc6)) : "Unavailable"}
          </p>
        </div>
      </header>

      {/* Trading is shut before ArgusPortal calls graduate(): the token reverts
          every transfer that touches its pool. Stated at the top rather than
          buried in the trade panel, because it changes what the price below
          means. In this Portal's lineage the two calls happen inside the launch
          transaction, so this banner is not expected to appear - which is
          exactly why it must not be assumed away. */}
      {read.graduated !== false ? null : (
        <p className="mt-8 rounded-[8px] border border-line bg-[var(--surface-2)] px-5 py-4 text-[13px] leading-relaxed text-muted">
          Trading is not open yet. Until the Portal graduates this token, every transfer touching
          its pool reverts, so the price beside it is the pool&apos;s opening price and nothing has
          traded at it.
        </p>
      )}

      <div className="mt-12 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* `min-w-0` HERE AND ON THE CARD BELOW, and neither is decoration. A
            grid item's automatic minimum size is min-width:auto, so an item
            refuses to shrink below the min-content width of what is inside it
            and overflows its track instead. The chart's readout row holds its
            time and its price on one line (see components/ChartCursor.tsx),
            which makes that min-content the sum of both, and without these two
            the column stretched to 337px inside a 288px track and pushed the
            document to 353 at a 320px viewport - a horizontal scrollbar on the
            token page. The truncate in ChartCursor does not prevent that on its
            own; these do. Delete either and it returns. */}
        <div className="grid min-w-0 gap-6">
          <Card className="min-w-0">
            {/* Renders nothing, and it is what makes the chart LIVE rather
                than a snapshot with an animation on it. Every figure on this
                page - the cap, the price, the chart, the fee pots - is read on
                the server at render, so without this the page a reader is
                looking at is however old the tab is. Twenty seconds, paused
                while the tab is hidden.

                The draw-on animation does NOT replay on these refreshes.
                `router.refresh` patches attributes on the same elements instead
                of remounting them, and a CSS animation does not restart when an
                attribute changes - so the line draws once, on arrival, and
                afterwards the tip simply glides to each new reading. */}
            <LiveRefresh seconds={20} />
            <PriceCard read={read} range={range} query={query} />
          </Card>

          <Card>
            {/* THE COLUMN COUNT FOLLOWS THE ROW. A fixed `sm:grid-cols-4` left a
                dead slot once Supply came out and the bond milestone dropped
                itself on a bonded token, and an empty quarter reads as a figure
                that failed to load rather than as one that was never there.
                Both class strings are written out in full because Tailwind
                scans source text - a computed `sm:grid-cols-${n}` is a class
                that never gets generated. */}
            <div
              className={`grid grid-cols-2 gap-x-6 gap-y-7 ${
                stats.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-4"
              }`}
            >
              {stats.map((s) => (
                <Stat key={s.label} label={s.label} value={s.value} note={s.note} note2={s.note2} />
              ))}
            </div>

          </Card>

          {/* ONE PANEL WHERE TWO CARDS WERE.
              Taxes and Fees sat side by side in a `sm:grid-cols-2`, which gave
              each of them half of a 736px column - and the tape that now leads
              this panel is a six-column table that does not fit in 356px. The
              three are one panel with three tabs instead, so the table gets the
              whole width and the two cards get more of it than they had.

              NO PADDING ON THE PANEL, and that is the load-bearing part rather
              than a preference: `p-6` here would cost the table 48px it needs
              for its Price and Account columns. The PARTS are padded - the
              header bar, each body, the footer - so the table's own rows can
              run to the panel's edges and pay for their gutters with
              `first:pl-6 last:pr-6`. */}
          <section className="rounded-card border border-line bg-card">
            {/* 🔴 ALL THREE PANELS ARE RENDERED AND THE CLIENT REVEALS ONE.
                These were a ternary on `tab`, so every click was a server round
                trip to produce markup this render could already have made. See
                {PanelSwitch}: the walk stays on the server, only the reveal
                moved. */}
            <PanelSwitch
              initial={tab}
              query={query}
              trades={
              venue === null ? (
                // The two reasons a pool is absent, kept apart here exactly as
                // the price card keeps them apart three cards above. Only one
                // of them is a statement about the token.
                read.poolRead.kind === "unset" ? (
                  <PanelNote heading="No pool to read trades from">
                    {symbol} reports no main pool, so there is no market whose swaps could be
                    listed. Trades appear here once the token has a pool and something trades in
                    it.
                  </PanelNote>
                ) : (
                  <PanelNote heading="Could not read the pool" tone="loss">
                    We could not read {symbol}&apos;s pool, so there is nowhere to read trades
                    from. Nothing here says there are none; we did not manage to look.
                  </PanelNote>
                )
              ) : (
                /* 🔴 THIS IS WHERE "NO DOLLAR TAPE" USED TO BE. The refusal
                   said every row here is priced in dollars and past trades
                   cannot be converted at today's quote price, so the tape is
                   not shown. The second half is still true and no row is
                   converted; the first half was the fixable part. {TradesTable}
                   is now quote-aware, which the old note named as the larger
                   change it was standing in for.

                   The legs were never wrong. `Trade.usdc6` is the QUOTE leg in
                   the quote's base units and `priceWad` is quote base units per
                   whole token - `priceWadFromLegs` has no USDC term in it - so
                   the table was holding ARGUS amounts and formatting them with
                   `formatUsd`, which divides by 1e6 and writes a "$". The fix
                   is the formatter and the column heading, not the walk. */
                <Suspense
                  // 🔴 NOTHING TIME-DERIVED IN THE KEY. `<LiveRefresh
                  // seconds={20} />` re-renders this page on a timer, and a key
                  // carrying a clock would be a new key every time - so the
                  // boundary would drop its resolved table and flash the
                  // reading notice three times a minute. Tab and page are the
                  // two things that genuinely change what is fetched.
                  key={`${tab}:${tradePage}`}
                  fallback={
                    // The route's own fallback box, down to the height, so the
                    // chart and the tape say "reading" in one voice and neither
                    // collapses the card it sits in while it waits.
                    <div className="p-6">
                      <div className="grid min-h-[233px] place-items-center rounded-[8px] border border-line bg-nav px-5 py-6">
                        <p className="text-[13px] text-muted">
                          Reading {symbol} trades from Arc&#8230;
                        </p>
                      </div>
                    </div>
                  }
                >
                  <TradesPanel
                    venue={venue}
                    symbol={symbol}
                    decimals={read.decimals}
                    denom={denomFor(read)}
                    nowSec={nowSec}
                    page={tradePage}
                    query={query}
                  />
                </Suspense>
              )
              }
              taxes={
              // The Taxes card's own markup, moved rather than rewritten. The
              // `p-6` it used to inherit from <Card> is restored here, because
              // the panel around it deliberately has none.
              <div className="p-6">
                <h2 className="font-display text-[19px] leading-none text-bone">Taxes</h2>
                <div className="mt-5 flex gap-10">
                  <div>
                    <Eyebrow>Buy</Eyebrow>
                    <p className="mt-1.5 text-[26px] leading-none tabular-nums text-bone">
                      {(read.buyTaxBps / 100).toFixed(read.buyTaxBps % 100 === 0 ? 0 : 2)}%
                    </p>
                  </div>
                  <div>
                    <Eyebrow>Sell</Eyebrow>
                    <p className="mt-1.5 text-[26px] leading-none tabular-nums text-bone">
                      {(read.sellTaxBps / 100).toFixed(read.sellTaxBps % 100 === 0 ? 0 : 2)}%
                    </p>
                  </div>
                </div>

                {/* A pair of zeros has two meanings and only a reading of the
                    chain's clock separates them. "The tax window has closed" was
                    printed here for ANY token with a taxExpiry set, which is a
                    false statement about one whose creator called reduceTaxes(0,0)
                    early - verified by rendering a token whose window closes in
                    2096. The fallback below is true in all three of the remaining
                    cases (window open, no window, clock unread), so nothing has to
                    guess to pick it. */}
                {read.buyTaxBps === 0 && read.sellTaxBps === 0 ? (
                  <p className="mt-6 text-[13px] leading-relaxed text-muted">
                    {taxState === "closed"
                      ? "The tax window has closed. This token now trades untaxed, and the rate can never be re-armed."
                      : "This token charges no tax on trades. An Argus launch's rates can only ever be lowered, so a zero here can never go back up."}
                  </p>
                ) : (
                  // Nothing. The two numbers above are the answer, and the
                  // sentence that used to sit here explained the ratchet a second
                  // time to a reader who has already met it on the board and in
                  // the docs. The zero case below still speaks, because there a
                  // pair of zeros genuinely is ambiguous.
                  null
                )}

                {/* 🔴 THE HEALTHY CASE NOW SAYS NOTHING, BECAUSE THE CHART BELOW
                    ALREADY SAYS IT. This read "Part of the tax reaches holders as
                    USDC dividends..." directly above a chart captioned "Where the
                    tax goes" carrying a Dividends row. Two statements of one fact,
                    and the prose was the weaker of them.

                    The other two branches STAY, because each carries something the
                    chart cannot: that the tax is currently zero so nothing new is
                    arriving, and that a launch has no holder share at all. The
                    chart drops empty rows, so "no dividends" reads there as an
                    absence rather than as a statement.

                    Present tense only while there is a tax to take a share of.
                    With both rates at zero the sentence describes a flow that has
                    stopped, and the configuration is the only part still true. */}
                {hasDividends ? (
                  taxed ? null : (
                    <p className="mt-3 text-[13px] leading-relaxed text-muted">
                      This launch was built to pay holders <span className="text-gold">USDC</span>{" "}
                      dividends through its{" "}
                      <OutLink href={`${EXPLORER}/address/${read.tracker}`}>dividend tracker</OutLink>.
                      No tax is being charged now, so nothing new is reaching it.
                    </p>
                  )
                ) : (
                  // Not silence. The old page told every visitor that holders are
                  // paid in USDC, which is only true of a launch that configured a
                  // holder share; this one did not, and leaving the sentence out
                  // would let the reader carry the assumption over from the docs.
                  // Worded without reference to a tax that may not be running.
                  <p className="mt-3 text-[13px] leading-relaxed text-muted">
                    This launch pays no holder dividends. It was configured without a holder share,
                    so nothing from its tax is ever routed to holders.
                  </p>
                )}

                {/* The breakdown, under the rates. (It used to say "in the empty
                    half of this card", which stopped being true when the card
                    became a full-width panel body.) The rates above say how much
                    a trade costs; this says who it reaches, which is the question
                    the rates immediately raise and the card did not answer.
                    Renders nothing on the v3 line, where the split lives on a
                    processor this page does not read. */}
                {read.allocation && <TaxAllocation allocation={read.allocation} />}

                {/* The receipts under the plan. Renders nothing at all on a
                    launch with no burn share, no tracker and no liquidity share,
                    which keeps the card exactly as it was for those. */}
                <Delivered
                  burnBps={read.allocation?.burn ?? 0}
                  burned={burned}
                  burnedValue={burnedValue}
                  payouts={read.payouts}
                  symbol={symbol}
                />
              </div>
              }
              fees={
              /* THE FEE CARD, MOVED AND NOT EDITED. It resolves its own locker
                 through the Portal and renders its own empty and unreadable
                 states, so it is safe anywhere.

                 `creatorPaid` is the one figure it cannot read for itself at a
                 sensible price: an eighteen-page `eth_getLogs` walk, summed on
                 the server with a per-process cache. Null when the walk did not
                 cover the launch's whole history, and the card then shows no
                 lifetime figure rather than a partial one.

                 THE WRAPPER FLATTENS ITS SHELL RATHER THAN THE CARD DOING IT.
                 The card carries its own `rounded-card border border-line
                 bg-card p-6`, because until now it WAS a card, sitting in the
                 two-column grid this panel replaced. Inside the panel that
                 shell draws a second border a few pixels inside the first. The
                 card is left exactly as it is - its props are fixed and it owns
                 its own states - so the doubled chrome comes off from out here
                 and its `p-6` is kept, as this body's padding. */
              /* 🔴 THE REFUSAL THAT STOOD HERE IS GONE, AND WHAT MAKES THAT
                 SAFE IS A READ RATHER THAN A JUDGEMENT. It said "{symbol} pays
                 its creator in {quote}, and this card reports fees in dollars
                 at six decimals", and both halves were a problem. The second
                 was TRUE of the card as it was - `claimableQuote6` and the
                 waiting pot are raw balances of whatever the splitter holds,
                 and both went through `usd()`, so 6,895 ARGUS printed as
                 $6,895,075,641,746,288.00. The card now reads the quote's own
                 `decimals()` and `symbol()` and prints the figure in its own
                 units, with a spot-composed dollar line beside it, so the
                 reason to withhold is gone.

                 The FIRST half was simply wrong about the launch, and that is
                 the part a refusal could never have fixed. BABYARGUS's splitter
                 reads `creatorBps() == 0` and `dividendBps() == 10000`: it pays
                 its creator NOTHING and every cent the allocation divides goes
                 to holders. A note in this panel asserting the opposite was a
                 claim about somebody's money made by the one surface that had
                 decided not to look. */
              <div className="[&>section]:rounded-none [&>section]:border-0">
                <FeeClaimCard
                  token={read.address}
                  symbol={symbol}
                  creatorPaid={read.creatorPaid}
                  creatorClaimed={read.creatorClaimed}
                  creatorProcessorClaimed={read.creatorProcessorClaimed}
                  claimsObservedAt={read.claimsObservedAt}
                  creatorTaxBps={read.allocation ? read.allocation.creator : null}
                />
              </div>
              }
            />
          </section>

          {/* The Pool card used to live here and showed, for every token, the
              pool address and fee tier under a sentence explaining that prices
              come from a Uniswap v3 pool. That is plumbing: true, and not what
              anyone opened the page to find out. The address is still one click
              away on the explorer.

              What survives is only the part that is load-bearing, and only when
              it applies. With no readable pool there is no price, no market cap
              and no liquidity anywhere above, and the reader is owed the reason
              - "the token reports no pool" and "we could not look" are
              different findings and the page knows which one it made. Removing
              this with the rest would leave three blank figures and no account
              of them. */}
          {pool ? null : (
            <Card>
              <h2 className="font-display text-[19px] leading-none text-bone">No pool</h2>
              {read.poolRead.kind === "unset" ? (
                // mainPool() ANSWERED, and its answer was the zero address. The
                // "we did not manage to look" line below is false about this
                // case: we looked, and the token told us there is no pool.
                <p className="mt-3 text-[13px] leading-relaxed text-muted">
                  This token has no pool set: the token itself reports its main pool as the zero
                  address. So there is nothing to price it against, and no price, market cap or
                  liquidity figure above. We did read it; there is simply nothing there to read
                  from.
                </p>
              ) : (
                // A pool the page could not read. Not zeros: "no liquidity" and
                // "we could not look" are different findings and only one of
                // them was made.
                <p className="mt-3 text-[13px] leading-relaxed text-muted">
                  We could not read this token&apos;s pool, so there is no price, no market cap and
                  no liquidity figure above, and no way to quote a trade. Nothing here says the
                  pool is empty; we did not manage to look.
                </p>
              )}
            </Card>
          )}
        </div>

        <aside className="lg:sticky lg:top-8">
          {/* 🔴 THE REFUSAL IS GONE BECAUSE THE PANEL NO LONGER PINS USDC, AND
              THIS SAYS WHAT MAKES THAT SAFE.
              The note here used to explain that `TradePanel` built its pool key
              with `poolIdFor(token, {fee, tickSpacing, hooks})`, whose `quote`
              defaults to Arc USDC - so on a launch quoted in anything else the
              key hashed to a pool nobody opened, every read answered zero, and a
              send would have put real money into a swap against the wrong asset.
              The panel now takes the launch's OWN quote and builds the key from
              it, which is the same thing ./chain.ts already does to price the
              page. Checked against the chain rather than reasoned about: the
              PoolManager's `Initialize` log for the id the panel builds names
              currency0 BABYARGUS, currency1 ARGUS, fee 10000, tickSpacing 200
              and the launch's hook, and the USDC-pinned id reads a zero price
              and zero liquidity.

              The panel keeps a refusal of its own for the one pairing it still
              cannot price - an alt quote with no hook, which is a record
              contradicting its own pool rather than a launch. See `unroutable`
              there. */}
          {pool ? (
            <TradePanel
              symbol={symbol}
              token={read.address}
              pool={pool.pool}
              // 🔴 NON-NULL PUTS THE PANEL ON THE v4 PATH, and without it
              // the panel treats `pool` as a pool contract - which on this line
              // is the singleton PoolManager, answering none of the getters it
              // asks for. Every v4 token page read "Could not read the pool"
              // and nobody could trade until this was passed.
              hook={pool.hook ?? null}
              fee={pool.fee}
              decimals={read.decimals}
              // 🔴 THE LAUNCH'S OWN QUOTE, AND IT IS ONE OF THE FIVE FIELDS OF
              // THE POOL KEY THE PANEL BUILDS. `quoteAsset` is word 10 of a
              // Portal #6 record and Arc USDC on every older line;
              // `quoteDecimals` was READ off the asset by the same pass that
              // priced it, never assumed, because ARGUS is 18dp against USDC's
              // 6dp view and the spend leg is sized by it.
              //
              // The symbol is resolved HERE rather than in the panel, through
              // the same {quoteName} the notes on this page use: the record's
              // ticker is nullable, a panel has to print something beside a
              // number, and a short address is the honest fallback. For Arc
              // USDC it is exactly "USDC", which is what keeps every string on
              // the USDC path byte-identical.
              quote={{
                address: read.quoteAsset,
                decimals: read.quoteDecimals,
                symbol: quoteName(read),
              }}
              buyTaxBps={read.buyTaxBps}
              sellTaxBps={read.sellTaxBps}
              // Null means the hooked line, which has no curve to graduate
              // from. The trade card only uses this to pick its copy, and
              // "not graduated" is the right copy for a pool that is simply
              // live - so null collapses to false HERE rather than widening
              // a prop that has one consumer.
              // Null means the v4 line, which has no graduation gate: trading
              // is open from the launch block. Collapsing it to FALSE - which
              // this line did - told the panel the token could not be traded and
              // greyed out the button on a live pool.
              graduated={read.graduated !== false}
            />
          ) : (
            <div className="rounded-card border border-line bg-card p-6">
              <h2 className="font-display text-[19px] leading-none text-bone">Trade</h2>
              <p className="mt-4 text-[13px] leading-relaxed text-muted">
                No pool to quote against, so there is nothing to price a trade from.
              </p>
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}

/**
 * WHEN EACH LAUNCH FIRST CROSSED $30,000, OUT OF ROWS THE BOARD HAS ALREADY READ.
 *
 * The crown used to go to the BIGGEST token over the $30,000 bar, and on this
 * pad that meant it never moved: every Argus launch has graduated, graduated
 * tokens could not contend, so the contender set was empty and the hero fell
 * back to the largest token of all time. $ARGUS at $2.1M, forever, under the
 * words "Largest on the board". A hero slot that cannot change is not a hero
 * slot, and the launches that needed the visibility - the ones just reaching
 * $30,000 - were exactly the ones it could never show.
 *
 * So the crown now goes to the token whose FIRST crossing of $30,000 is the most
 * RECENT, and this file answers the only hard question in that sentence: when did
 * each launch first cross.
 *
 * 🔴 THE ORDERING IS THE "ALREADY KINGED" FLAG, AND NOTHING ELSE MAY BE. A
 * token's first crossing is a fixed instant. Once a later token crosses, its
 * timestamp is permanently greater, so the earlier one can never return to the
 * top of this ordering: "never crown the same token twice" falls out of the sort
 * with no stored flag, no migration and nothing to drift. A second mutable flag
 * would be a second answer to the same question and the two would disagree the
 * first time one of them was written by a keeper that died half way.
 *
 * 🔴 THE THRESHOLD IS FIXED PER TOKEN, WHICH IS WHAT MAKES THAT GUARANTEE EXACT
 * RATHER THAN APPROXIMATE, and it was worth checking rather than assuming. The
 * bar is a MARKET CAP and the index stores a PRICE, so this file converts one to
 * the other through the token's supply - see {crossingPriceX18} - and a supply
 * that moved would move a token's computed crossing with it. It does not move:
 * `ArgusTaxProcessor.executeBurn` buys the token back and sends it to
 * `ArgusConstants.DEAD`, and no launch token on this pad has a `_burn` at all, so
 * `totalSupply()` is set once at launch and never changes. Board market caps
 * count the dead address's balance for the same reason. If a future launch line
 * ever burns for real, a token's computed crossing would drift LATER as supply
 * shrank, and later is the one direction that can put a dethroned token back on
 * top - so that line would have to store the crossing rather than derive it.
 *
 * WHERE THE HISTORY COMES FROM, AND WHY IT IS FREE. `argus_fills` holds one row
 * per swap with the price it executed at, written by tools/pnl-keeper walking
 * from each token's own DEPLOY BLOCK (`deployBlockOf` bisects for it), so the
 * index already covers every launch from its first trade. `lib/board/figures.ts`
 * pages that whole table on every home page render for the 24h columns. This
 * file folds the SAME rows a second way. No chain walk, no new request, no
 * migration, and the backfill is simply the history that is already there.
 *
 * 🔴 THIS USED TO SAY THE INDEX HOLDS USDC-QUOTED LAUNCHES ONLY, AND THAT THE
 * ARGUS-QUOTED LAUNCHES ON PORTAL #6 COULD THEREFORE NEVER WEAR THIS CROWN
 * HOWEVER LARGE THEY GOT. It was true, and it is fixed rather than worked around
 * here: `tools/pnl-keeper` now indexes every quote it can price, composing an
 * 18dp quote leg into the 6dp dollars this fold compares against, at a rate read
 * at the ROW'S OWN BLOCK. So a crossing recorded for an alt-quoted launch is a
 * crossing of thirty thousand REAL dollars, measured with the money that existed
 * when the trade happened, and it is comparable with every other row's.
 *
 * NOTHING IN THIS FILE CHANGED FOR THAT, WHICH IS THE POINT. `usdc6` and
 * `price_usdc6_x18` are dollars on every row, before and after, so this fold
 * never learns that a quote asset exists. What changes is only which tokens have
 * checkpoints, and `unrankable` is derived from exactly that - so the seven
 * ARGUS-quoted launches leave it by themselves on the first pass that walks them.
 *
 * A launch still comes back in {Crossings.unrankable} when the index cannot
 * speak for it at all, because "this token has not crossed $30,000" and "nothing
 * indexes this token" are different sentences and only one of them is about the
 * token.
 */
import {readBoardIndex, type IndexRead} from "@/lib/board/figures";
import {KING_FLOOR_USDC6, type BoardEntry, type Crossings} from "@/lib/board";
import {keeperHealth, type KeeperHealth, type TokenCheckpoint} from "@/lib/portfolio/fills";

/// The first crossings the board can be ranked by, or the reason there are none.
///
/// 🔴 `ok: false` IS NOT AN EMPTY MAP, for the reason `BoardFigures` gives one
/// level up: a store that cannot be reached answering "nothing has crossed"
/// would put the hero into its open-race state, which says something confident
/// and false about the board. The card has a separate state for "we cannot say",
/// and it can only render it if this type keeps the two apart.
export type BoardCrossings =
  | {
      ok: false;
      /// Safe to show. Never carries a Postgres message: those name tables,
      /// columns and constraints.
      reason: string;
    }
  | {
      ok: true;
      crossings: Crossings;
      /// From {keeperHealth} over the checkpoints of the tokens asked about.
      /// The crown is only ever as current as this: a stale index cannot have
      /// seen a crossing that happened after its last walked block, so the card
      /// must say "as of" rather than presenting the answer as live.
      health: KeeperHealth;
      /// ISO 8601 of the keeper's last finished run, or null if none ever has.
      asOf: string | null;
      /// 🔴 ROWS THE FOLD COULD NOT DATE, AND THEREFORE COULD NOT USE. A fill
      /// carries the block's own timestamp when the endpoint sent one, and both
      /// known Arc endpoints do, so this should be zero. When it is not, a
      /// token's recorded crossing can only be LATER than the truth, never
      /// earlier, because the undated row is skipped and a later dated one is
      /// taken instead. Counted rather than ignored so that direction of error
      /// is visible instead of being folded into a confident timestamp.
      undated: number;
    };

/// The price at which one launch is worth exactly $30,000.
///
/// The bar the owner set is a MARKET CAP and every row in the fills index is a
/// PRICE, so one has to become the other. Market cap is `supply * price` scaled
/// by the token's decimals, and supply is the same in both, so the conversion is
/// a ratio of the two figures the board row already carries and needs no supply
/// read at all:
///
///     cap  = supply * price  / 10^decimals / 10^18
///     p30  = price * FLOOR   / cap
///
/// DERIVED FROM THE ROW RATHER THAN FROM A SUPPLY READ deliberately. `BoardEntry`
/// does not carry `totalSupply` - it is read to price the row and thrown away -
/// so the alternative is an `eth_call` per launch on the home page render. It
/// also means this file never touches the market cap or price derivation, which
/// is a single place in lib/board.ts and not this one.
///
/// 🔴 ROUNDS UP, AND THE DIRECTION IS THE POINT. Integer division that floored
/// would put the bar a hair BELOW $30,000 and report a fill marginally under it
/// as a crossing, which is the one error that could crown a token that never
/// qualified. Rounding up can only ever delay a crossing by one price tick.
///
/// Null when the row cannot support the arithmetic at all: a zero or unpriced
/// market cap has no supply to recover, and dividing by it would produce a
/// threshold of zero, which every fill in history would clear.
export function crossingPriceX18(e: Pick<BoardEntry, "marketCapUsdc6" | "priceUsdc6X18">): bigint | null {
  let cap: bigint;
  let price: bigint;
  try {
    cap = BigInt(e.marketCapUsdc6);
    price = BigInt(e.priceUsdc6X18);
  } catch {
    return null;
  }
  if (cap <= 0n || price <= 0n) return null;
  return (KING_FLOOR_USDC6 * price + cap - 1n) / cap;
}

/// First crossings out of rows somebody else fetched.
///
/// PURE, AND TAKES `nowMs` RATHER THAN READING THE CLOCK, the same discipline
/// {foldFigures} follows and for the same reason: the staleness verdict is the
/// part most worth asserting and it is not assertable against `Date.now`.
/// Everything the crown claims is therefore provable from a literal, which
/// matters more here than usual because the production index cannot be read from
/// a development machine at all.
export function foldCrossings(
  read: IndexRead,
  entries: readonly BoardEntry[],
  nowMs: number,
): BoardCrossings {
  // The bar, per token, before any row is looked at. A launch whose row could
  // not be priced gets no threshold and therefore no crossing, which lands it in
  // `unrankable` below beside the unindexed ones: in both cases the honest
  // answer is that this launch cannot be ranked, not that it has not crossed.
  const bar = new Map<string, bigint>();
  for (const e of entries) {
    const p30 = crossingPriceX18(e);
    if (p30 !== null) bar.set(e.address.toLowerCase(), p30);
  }

  const cpByToken = new Map<string, TokenCheckpoint>();
  for (const cp of read.checkpoints) cpByToken.set(cp.token.toLowerCase(), cp);

  const first = new Map<string, number>();
  let undated = 0;

  for (const r of read.rows) {
    const token = r.token.toLowerCase();
    const p30 = bar.get(token);
    // Rows for launches that are not on this board. `readBoardIndex` filters by
    // token when the list is short enough and scans the whole table when it is
    // not, so this is load bearing above `MAX_FILTER_TOKENS` rather than a
    // belt-and-braces check.
    if (p30 === undefined) continue;
    // 🔴 THE FIRST FILL AT OR ABOVE THE BAR, NOT THE FIRST FILL OF A RUN ABOVE
    // IT. A token that crossed, fell back under and crossed again has ONE first
    // crossing and it is the earlier one. That is what makes the timestamp
    // immutable, and an implementation that tracked the current excursion would
    // hand the same token the crown twice.
    let price: bigint;
    try {
      price = BigInt(r.priceUsdc6X18);
    } catch {
      continue;
    }
    if (price < p30) continue;
    if (r.tsSec === null) {
      undated++;
      continue;
    }
    const held = first.get(token);
    if (held === undefined || r.tsSec < held) first.set(token, r.tsSec);
  }

  // 🔴 WHAT THIS INDEX CANNOT SPEAK FOR, NAMED RATHER THAN DROPPED. A launch
  // with no checkpoint has never been walked, so it has no rows, so the absence
  // of a crossing above says nothing at all about it. That used to be every
  // ARGUS-quoted launch on Portal #6 permanently, by the keeper's own design;
  // it is now only a launch the keeper has not REACHED yet, which the next pass
  // fixes. A launch whose board row could not be priced is here for a different
  // reason and the same consequence.
  //
  // Sorted so the list is stable across renders rather than following whatever
  // order the board happened to build.
  const unrankable = entries
    .map((e) => e.address.toLowerCase())
    .filter((a) => !cpByToken.has(a) || !bar.has(a))
    .sort();

  // Health over the checkpoints of the tokens ASKED ABOUT, which is what
  // `keeperHealth` folds to the lowest of: the crown is only as current as the
  // most neglected launch, because that is the one whose new crossing would be
  // missing.
  const mine: TokenCheckpoint[] = [];
  for (const e of entries) {
    const cp = cpByToken.get(e.address.toLowerCase());
    if (cp) mine.push(cp);
  }

  return {
    ok: true,
    crossings: {first, unrankable},
    health: keeperHealth(read.heartbeat, mine, nowMs),
    asOf: read.heartbeat?.lastRunFinishedAt ?? null,
    undated,
  };
}

/// The board's first crossings, or the reason there are none.
///
/// NEVER THROWS, exactly as `boardFigures` never throws: a hero that renders a
/// waiting card is a hero, and a hero that throws is a 500 on the front page.
export async function boardCrossings(
  entries: readonly BoardEntry[],
  nowMs: number = Date.now(),
): Promise<BoardCrossings> {
  try {
    const read = await readBoardIndex(entries.map((e) => e.address));
    return foldCrossings(read, entries, nowMs);
  } catch (e) {
    return {ok: false, reason: e instanceof Error ? e.message : String(e)};
  }
}

/// "3h ago", coarse, for the one line the card spends on when a crossing happened.
///
/// A THIRD COPY OF THIS SHAPE IN THE APP, and that is a deliberate choice rather
/// than an oversight. `launchAge` in lib/launchDates.ts takes a creation record
/// and `agoLabel` in lib/lastTrade.ts is reached through that module's own tape
/// types; importing either to format one integer would pull a module this file
/// has no other business with into the hero's render path. The shape is six
/// lines and the wording matches both, which is what actually matters to a
/// reader moving between the card and the board.
///
/// Coarse on purpose, for the reason lib/lastTrade.ts gives: the page is a
/// snapshot, so "43 seconds ago" claims a precision the render cannot keep.
export function agoLabel(thenSec: number, nowSec: number): string {
  const secs = Math.max(0, nowSec - thenSec);
  const d = Math.floor(secs / 86_400);
  if (d >= 1) return `${d}d ago`;
  const h = Math.floor(secs / 3_600);
  if (h >= 1) return `${h}h ago`;
  const m = Math.floor(secs / 60);
  return m >= 1 ? `${m}m ago` : "just now";
}

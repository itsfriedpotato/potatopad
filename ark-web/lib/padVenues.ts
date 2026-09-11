/// Where each launch's trades can be read, across two incompatible Uniswap
/// versions.
///
/// WHY THIS EXISTS AT ALL. Until 2026-09-07 the answer was one field: every
/// Argus launch had a Uniswap v3 pool, the launch record named its address, and
/// every figure on /stats was a fold over that address's Swap logs. The hooked
/// Portal broke the sentence in the middle. A v4 pool IS NOT A CONTRACT - no
/// address to filter logs by, no `slot0()` to call, no balance to read. A pool
/// is a `bytes32` id inside one shared PoolManager, and the id is the keccak of
/// five fields, one of which is the launch's own hook.
///
/// 🔴 THE FAILURE THIS MODULE IS THE ANSWER TO WAS SILENT. `lib/board.ts` has
/// nothing to put in `pool` for a v4 launch, so it puts the zero address.
/// /stats filtered those rows out - a zero address is not a pool, and asking an
/// endpoint for logs at 0x0 gets the whole page refused - and summed what was
/// left. Nothing errored. Volume, swaps, the daily chart and the graduation
/// count all quietly became "the two older Portals only" while wearing labels
/// that say "every launch". Measured the day this was written: the one hooked
/// launch had traded $1,755.50 across 32 swaps, and the pad's all-time swap
/// count read 3,660 where the truth was 3,692.
///
/// WHY THIS IS NOW ARITHMETIC AND NOT A CHAIN READ. It was three `eth_call`s -
/// a `splitterImpl()` probe to tell the two Portal shapes apart, a `launches`
/// read for the hook, then the Portal's own `poolIdFor` - because `BoardEntry`
/// carried a pool ADDRESS and nothing else. It now carries `poolId`, so all of
/// that collapses into reading a field. That is not merely cheaper, it is the
/// correctness argument: `readBoardWith` prices the hooked row THROUGH that
/// same id, so the market cap on this page and the volume beside it are now
/// guaranteed to describe the same pool. Two independent resolutions of "which
/// pool" is exactly the class of bug this page exists to stop.
///
/// The Portal-shape trap that made the row invisible in the first place has not
/// gone away, it has moved one file up: `lib/board.ts` still has to tell a
/// nine-word `launches` from a ten-word one by probing `splitterImpl()`, and
/// never by trying both, because viem decodes POSITIONALLY and the nine-output
/// decode SUCCEEDS against a ten-output return. Everything here rests on that
/// discrimination being right there.
import type {Address, Hex} from "viem";

/// Where one launch's swaps can be read, if anywhere.
///
/// THREE CASES AND NOT TWO, because "there is no pool" is a real answer that
/// must not be confused with "we could not find out". A launch whose record
/// carries the zero pool has nothing to walk and contributes nothing to a
/// total; a launch we could not classify would shorten every total if it were
/// treated the same way, which is why that case never reaches this type.
export type Venue =
  /// A Uniswap v3 pool contract. Logs are selected by its address.
  | {kind: "v3"; pool: Address}
  /// A Uniswap v4 pool: a row in the PoolManager singleton. Logs are selected
  /// by that singleton's address plus this id as topic 1.
  ///
  /// `bondTick` is the launch's OWN bond milestone, or null on the first hooked
  /// Portal, whose launches have none anywhere on chain. It rides along because
  /// it is the only thing separating a hooked launch that can bond from one
  /// that never could, and {canBond} is its one reader.
  | {kind: "v4"; poolId: Hex; bondTick: number | null}
  /// Launched, and there is no pool anywhere to read. Not reachable from the
  /// live chain today; the older Portal's record permits a zero pool, so it is
  /// stated rather than assumed away.
  | {kind: "none"};

/// Every launch classified, or nothing.
///
/// NEVER PARTIAL, and that is the whole contract of this module. Handing back a
/// map missing one launch would let the caller walk the rest and print a total
/// that is real, smaller than the truth, and indistinguishable from a correct
/// one - which is the failure that made the hooked launch invisible to begin
/// with. So an unclassifiable launch takes the whole answer down, and the
/// caller nulls every figure that depends on it.
export type Venues =
  | {kind: "resolved"; byToken: ReadonlyMap<string, Venue>}
  | {kind: "unreadable"};

/// One launch as this module needs to see it. Structurally a `BoardEntry`, but
/// written out so that nothing here depends on the rest of that type.
export type VenueRow = {
  address: Address;
  pool: Address;
  /// The v4 pool id, non-null ONLY on the hooked line. This is what
  /// discriminates: the two lines are mutually exclusive by construction in
  /// `lib/board.ts`, which fills in one or the other and never both.
  poolId: Hex | null;
  /// 6dp USDC per whole token scaled by 1e18, as a decimal string. Read only as
  /// a zero test, and only on the hooked line - see below.
  priceUsdc6X18: string;
  /// The launch's own bond milestone, or null when it recorded none. Read only
  /// on the hooked line, where it is what tells Portal #3's launches from #4,
  /// #5 and #6's. See the `v4` case of {Venue} and {canBond}.
  bondTick: number | null;
};

const isZeroAddress = (a: string) => /^0x0{40}$/i.test(a);

/**
 * Sort every launch onto the line its trades happen on.
 *
 * PURE, and that is a change worth noticing: this used to open three
 * `eth_call`s and could fail on any of them. The only failure left is a hooked
 * row naming a pool that has no price, which cannot be caused by an RPC
 * blinking.
 */
export function venuesFrom(rows: readonly VenueRow[]): Venues {
  const byToken = new Map<string, Venue>();
  for (const r of rows) {
    const key = r.address.toLowerCase();
    if (r.poolId === null) {
      // The older line, straight off the row: its launch record names a pool
      // contract and the board has already put that address on the entry.
      byToken.set(key, isZeroAddress(r.pool) ? {kind: "none"} : {kind: "v3", pool: r.pool});
      continue;
    }

    // 🔴 A POOL ID THAT NAMES NOTHING IS UNKNOWN, NOT EMPTY, and this is the one
    // guard that earns its place here. The id is derived in `lib/board.ts` from
    // the launch's hook plus the Portal's fee and tick spacing, and an id built
    // on a constant that has drifted is a perfectly well-formed `bytes32`
    // naming a pool that does not exist. `eth_getLogs` answers for it with an
    // empty array and NO ERROR, which is indistinguishable from a pool nobody
    // has traded - the wrong-but-plausible number this whole page refuses.
    //
    // The price catches it and costs nothing, because the board has already
    // read `StateView.getSlot0` on this very id: an uninitialized pool answers
    // that call SUCCESSFULLY with all zeros. An Argus launch opens and
    // initializes its pool inside the launch transaction, so a hooked row can
    // never legitimately read as unpriced.
    //
    // WHAT THIS OVER-REFUSES, stated rather than hidden: a token that has
    // fallen below 1e-18 USDC, where the price floors to zero through integer
    // division. That is a collapse of some thirteen orders of magnitude from
    // any real opening price, and such a launch contributes nothing measurable
    // to a dollar total anyway - so the cost of being wrong in that direction
    // is a page that declines rather than a page that is imperceptibly short.
    if (r.priceUsdc6X18 === "0") {
      console.error(
        `[padVenues] ${r.address} is on the hooked line but pool ${r.poolId} has no price. ` +
          `That id names no initialized pool, so its swaps cannot be found and no total ` +
          `may be stated. Check the fee and tick spacing lib/board.ts derives it from.`
      );
      return {kind: "unreadable"};
    }
    byToken.set(key, {kind: "v4", poolId: r.poolId, bondTick: r.bondTick});
  }
  return {kind: "resolved", byToken};
}

/// Whether a launch can ever carry a latched bond flag.
///
/// 🔴 IT IS A PROPERTY OF THE LINE **AND** OF THE LAUNCH, AND THIS FILE USED TO
/// SAY IT WAS THE LINE ALONE. The old text read "the hooked Portal has NO BOND
/// TICK AND NO FLAG - its launch record has nine fields and none of them is
/// `bonded`", and that described the FIRST hooked Portal only. Portals #4, #5
/// and #6 record a `tickBond` per launch, and their hooks latch a `bonded` flag
/// inside the swap that crosses it. So a hooked launch can bond, its flag is
/// real, and it lives on the HOOK rather than in the Portal's record.
///
/// The consequence of the old claim was visible on two pages at once: the
/// board's hero counted POTATO, whose hook says `bonded`, and /stats did not,
/// so one page load showed GRADUATED 3 above GRADUATED 2.
///
/// What is still true, and what the three cases below encode:
///   v3    always. That record carries a bond tick and the Portal latches it.
///   v4    only with a milestone. `bondTick` is null on the first hooked
///         Portal, whose launches have nothing to reach and can never latch.
///   none  a launch with no pool at all, which has nothing to bond into.
///
/// Counting a launch that could never latch into a graduation denominator is
/// how "2 of 54" gets printed for a pad where most launches were never eligible.
export const canBond = (v: Venue) => v.kind === "v3" || (v.kind === "v4" && v.bondTick !== null);

/// One launch as the graduation fold needs to see it: where it trades, plus
/// whether its flag is latched.
export type GraduationRow = VenueRow & {
  /// The latched flag, from wherever this launch's line keeps it. See
  /// `BoardEntry.graduated`, which `lib/board.ts` fills from the Portal on the
  /// older line and from the HOOK on the hooked one.
  graduated: boolean;
};

/// The bonding pair, as both surfaces that state it must state it.
export type Graduation = {
  /// Launches whose flag is latched, counted only among those that could
  /// latch. Null when the lines could not be told apart.
  graduated: number | null;
  /// The denominator, and the ONLY one `graduated` may be stated against.
  bondable: number | null;
};

/**
 * Count the pad's graduations, once, for everything that prints them.
 *
 * 🔴 IT EXISTS BECAUSE TWO SURFACES ANSWERED THIS SEPARATELY AND DISAGREED ON
 * ONE PAGE LOAD. The board's hero folded `entries.filter(e => e.graduated)`
 * inline, counting every line; /stats folded `canBond(venue) && e.graduated`,
 * counting one. When `lib/board.ts` started reading `bonded()` off each hook,
 * the first figure moved and the second could not, and a visitor could read
 * GRADUATED 3 and GRADUATED 2 without leaving the site. Neither number was
 * defensible on its own: one counted launches that can never bond, the other
 * refused to count a launch whose hook says it already has.
 *
 * So the fold lives here, beside {canBond}, and both callers hold the answer
 * rather than deriving one. A third surface that wants this figure calls this.
 *
 * NULL, NEVER A SHORTER COUNT. `venuesFrom` fails whole rather than returning a
 * partial map, and an unclassifiable launch takes BOTH figures to null with it.
 * A count that silently dropped the rows it could not classify would be smaller
 * than the truth and rendered with exactly the confidence of a correct one.
 *
 * PURE, so it costs nothing to call twice: it is a loop over rows the caller
 * already holds, and calling `venuesFrom` again is the same loop once more.
 * Paying that twice is what buys both surfaces the SAME answer by construction
 * rather than by two call sites agreeing to stay in step.
 *
 * ONE VISIBLE CONSEQUENCE OF THAT SECOND PASS: `venuesFrom` logs on its
 * unreadable path, so an unpriced hooked row prints that line twice on /stats,
 * which calls both functions, and now prints it on the board, which never
 * called `venuesFrom` at all before. No figure moves. Threading an
 * already-resolved map in to avoid it would hand this function a second way to
 * be called, which is the drift it exists to remove.
 */
export function graduationFrom(rows: readonly GraduationRow[]): Graduation {
  const venues = venuesFrom(rows);
  if (venues.kind !== "resolved") return {graduated: null, bondable: null};

  let graduated = 0;
  let bondable = 0;
  for (const r of rows) {
    const v = venues.byToken.get(r.address.toLowerCase());
    // Unreachable: `venuesFrom` resolved, so every row is in the map. Treated
    // as "cannot bond" rather than asserted, because the alternative is a throw
    // inside a figure that has a perfectly good way of saying it does not know.
    if (v === undefined || !canBond(v)) continue;
    bondable++;
    if (r.graduated) graduated++;
  }
  return {graduated, bondable};
}

/// Where each launch's trades actually happen, across two incompatible Uniswap
/// versions.
///
/// WHY A WHOLE MODULE FOR "WHICH POOL". Until 2026-09-07 the answer was one
/// field: every Argus launch had a Uniswap v3 pool, the launch record named its
/// address, and every figure on /stats was a fold over that address's Swap logs.
/// The hooked Portal broke the sentence in the middle. A v4 pool IS NOT A
/// CONTRACT - there is no address to filter logs by, no `slot0()` to call, and
/// no balance to read. A pool is a `bytes32` id inside one shared PoolManager,
/// and the id is the keccak of five fields, one of which is the launch's own
/// hook. So "which pool" stopped being a field and became a question that has to
/// be asked of the Portal.
///
/// 🔴 THE FAILURE THIS EXISTS TO PREVENT IS SILENT AND HAS ALREADY HAPPENED
/// TWICE IN THIS REPOSITORY. `lib/board.ts` sets `pool` to the zero address on
/// the hooked line, because there is nothing else it could honestly put there.
/// /stats then filtered those rows out - a zero address is not a pool, and
/// asking an endpoint for logs at 0x0 gets the whole page refused - and summed
/// what was left. Nothing errored. Volume, swaps, the daily chart and the
/// graduation count all quietly became "the two older Portals only" while
/// wearing labels that say "every launch". Measured on the day this was written,
/// the one hooked launch had traded $1,755 across 32 swaps inside a single
/// 9,000-block page, none of which reached the page.
///
/// HOW A LINE IS TOLD APART, AND WHY NOT BY TRYING BOTH. The two Portals expose
/// a function called `launches` that returns DIFFERENT STRUCTS - ten words on
/// the older line, nine on the hooked one - and viem decodes positionally, so
/// the nine-output decode SUCCEEDS against a ten-output return and hands back
/// the wrong fields with no error at all. "Whichever decodes" is therefore not a
/// discriminator, it is the bug. The discriminator is `splitterImpl()`, a getter
/// that exists only on the hooked Portal: verified live on 2026-09-07, it
/// answers 0x0bf404b3 on 0x7A17Ab01 and reverts on both 0xBed9880A and
/// 0x0F1C7Cb2. `lib/board.ts` tells its two shapes apart the same way, and there
/// must be exactly one answer to this question in the codebase.
///
/// WHY THE POOL ID COMES FROM THE PORTAL RATHER THAN FROM OUR OWN KECCAK.
/// `lib/v4.ts` can derive it - `poolIdFor(token, {fee, tickSpacing, hooks})` -
/// and it agrees with the chain today; that was checked before this was written.
/// It is still not what is used, because of how the derivation fails. A pool id
/// built from a fee or a tick spacing that has drifted from the Portal's
/// constants is a perfectly well-formed `bytes32` naming a pool that does not
/// exist, and `eth_getLogs` answers for it with an empty array and no error.
/// That is indistinguishable from a pool nobody has traded, which is the exact
/// wrong-but-plausible number this whole page refuses. The Portal's own
/// `poolIdFor(token, hook)` cannot drift from the key the Portal minted against,
/// so it is read rather than reproduced - the same rule that makes /stats take
/// orientation from the launch record instead of comparing addresses itself.
///
/// COST: two `eth_call`s, or three when a hooked Portal has launches. Through
/// Multicall3 each phase is one call whatever the token count. There are three
/// phases and not one because each needs the previous phase's answer: the shape
/// of `launches` is not known until the probe answers, and the hook is not known
/// until `launches` does.
///
/// 🔴 THIS DUPLICATES WORK `lib/board.ts` HAS ALREADY DONE. `readBoardWith`
/// probes the same Portals and derives the same pool id to read the hooked row's
/// price, then drops it: `BoardEntry` carries `pool` and no `poolId`. Asking for
/// that field has been sent to the owner of that file. When it lands, everything
/// below collapses into reading `e.poolId`, and this module should go away
/// rather than stay as a second answer to a question the board already answered.
import {parseAbi, type Address, type Hex} from "viem";

import {ARGUS_PORTALS} from "@/lib/arc";
import {hookedLaunchesAbi} from "@/lib/portals";
import {publicClient} from "@/lib/swap";

/// Where one launch's swaps can be read, if anywhere.
///
/// THREE CASES AND NOT TWO, because "there is no pool" is a real answer that
/// must not be confused with "we could not find out". A v3 launch whose record
/// carries the zero pool has nothing to walk and contributes nothing to a total;
/// a launch we failed to classify would shorten every total if it were treated
/// the same way, which is why that case never reaches this type - see `Venues`.
export type Venue =
  /// A Uniswap v3 pool contract. Logs are filtered by its address.
  | {kind: "v3"; pool: Address}
  /// A Uniswap v4 pool: a row in the PoolManager singleton. Logs are filtered by
  /// the PoolManager's address plus this id as topic 1.
  | {kind: "v4"; poolId: Hex}
  /// Launched, and there is no pool anywhere to read. Not reachable from the
  /// live chain today; the older Portal's record permits a zero pool, so it is
  /// stated rather than assumed away.
  | {kind: "none"};

/// Every launch classified, or nothing.
///
/// NEVER PARTIAL, and that is the whole contract of this module. Handing back a
/// map missing one launch would let the caller walk the rest and print a total
/// that is real, smaller than the truth, and indistinguishable from a correct
/// one - which is precisely the failure that made the hooked launch invisible in
/// the first place. So any read that did not come back takes the whole answer
/// down, and the caller nulls the figures that depend on it.
export type Venues =
  | {kind: "resolved"; byToken: ReadonlyMap<string, Venue>}
  | {kind: "unreadable"};

/// The `splitterImpl()` probe. Its RESULT is never used - only whether the call
/// reverted - so the return type is decoration on a question that is really "is
/// this the hooked Portal".
const probeAbi = parseAbi(["function splitterImpl() view returns (address)"]);

/// The Portal's own answer to "which pool did this launch mint into". Takes the
/// hook because the hook is the fifth field of the key: two Portals launching
/// the same token at the same fee would name two different pools, which is what
/// the hook in the key is for.
const poolIdAbi = parseAbi([
  "function poolIdFor(address token, address hook) view returns (bytes32)",
]);

const ZERO: Address = "0x0000000000000000000000000000000000000000";

const isZeroAddress = (a: string) => /^0x0{40}$/i.test(a);

/// The slice of a viem client this needs. Narrow for the same reason
/// `BoardReader` is: the interesting halves of this module - a Portal that will
/// not answer, a token on a Portal that is not the newest - cannot be produced
/// from the live chain while each Portal holds exactly one launch, so they have
/// to be reachable from a test that hands in its own reader.
export type VenueReader = Pick<ReturnType<typeof publicClient>, "multicall">;

/// One launch as this module needs to see it. Structurally a `BoardEntry`, but
/// written out so that nothing here depends on the rest of that type: the board
/// is where these rows come from today and it should not be the only place they
/// could ever come from.
export type VenueRow = {address: Address; pool: Address};

/**
 * Classify every launch into the venue its trades can be read from.
 *
 * NEVER THROWS. The caller is a server component that has to render an honest
 * "could not read it" rather than a stack trace, so every failure is the
 * `unreadable` branch of the return value.
 *
 * `portals` is a TEST SEAM with a default and not a knob - every caller in the
 * app omits it.
 */
export async function resolveVenues(
  pc: VenueReader,
  rows: readonly VenueRow[],
  portals: readonly Address[] = ARGUS_PORTALS
): Promise<Venues> {
  if (rows.length === 0) return {kind: "resolved", byToken: new Map()};
  if (portals.length === 0) return {kind: "unreadable"};

  // ── PHASE 1: WHICH PORTALS SPEAK THE HOOKED SHAPE ────────────────────────
  //
  // A per-entry failure here is an ORDINARY answer and means "not hooked":
  // through Multicall3's `aggregate3` a sub-call that reverts comes back as
  // `failure` while the aggregate itself succeeds, which is the separation
  // lib/portals.ts measured against Arc on 2026-09-03 and this depends on. If
  // the aggregate itself fails, nothing was asked and NO Portal's shape is
  // known - so that is a throw, caught below, and not a list of hookless
  // Portals.
  let probes;
  try {
    probes = await pc.multicall({
      allowFailure: true,
      contracts: portals.map((address) => ({
        address,
        abi: probeAbi,
        functionName: "splitterImpl" as const,
      })),
    });
  } catch {
    return {kind: "unreadable"};
  }

  const hookedPortals = portals.filter((_, i) => probes[i]?.status === "success");

  // No hooked Portal in the list, so every launch is on the older line and its
  // pool address is already in the row. Nothing further to ask.
  if (hookedPortals.length === 0) return {kind: "resolved", byToken: fromPools(rows)};

  // ── PHASE 2: WHICH LAUNCHES BELONG TO A HOOKED PORTAL ────────────────────
  //
  // Asked only of the Portals the probe confirmed, which is what keeps the
  // nine-word decode off the ten-word Portals where it would succeed and lie.
  // A token the Portal never launched answers `success` with an all-zero
  // struct - the same existence test the Portal's own views use - so `creator`
  // is the flag, not the status.
  //
  // Unlike the probe, a `failure` here is NOT ordinary. `launches` is a mapping
  // getter on a Portal we have just confirmed is a Portal; it cannot revert, so
  // a failure means the read did not happen, and a launch whose line we do not
  // know is a launch that would silently vanish from every total.
  let records;
  try {
    records = await pc.multicall({
      allowFailure: true,
      contracts: hookedPortals.flatMap((portal) =>
        rows.map((r) => ({
          address: portal,
          // Imported rather than transcribed. The nine-output shape existing in
          // two files that could drift is how the wrong field ends up where the
          // hook belongs, silently, in only one of them.
          abi: hookedLaunchesAbi,
          functionName: "launches" as const,
          args: [r.address] as const,
        }))
      ),
    });
  } catch {
    return {kind: "unreadable"};
  }

  /// Launches a hooked Portal claims, with the hook needed to name their pool.
  const claimed: {portal: Address; token: Address; hook: Address}[] = [];
  for (let p = 0; p < hookedPortals.length; p++) {
    for (let t = 0; t < rows.length; t++) {
      const res = records[p * rows.length + t];
      if (res?.status !== "success") return {kind: "unreadable"};
      const [creator, , , , hook] = res.result as unknown as readonly [
        Address,
        number,
        boolean,
        Address,
        Address,
        ...unknown[],
      ];
      if (creator === ZERO) continue;
      claimed.push({portal: hookedPortals[p], token: rows[t].address, hook});
    }
  }

  // Two Portals claiming one token is impossible on-chain - each Portal mints
  // through its own factory, so an address lives in exactly one mapping - which
  // is why it is written down rather than swallowed. It means a Portal in the
  // list is not the contract we think it is, and the pool id below would then be
  // read off the wrong Portal.
  const seen = new Set<string>();
  for (const c of claimed) {
    const key = c.token.toLowerCase();
    if (seen.has(key)) {
      console.error(
        `[padVenues] ${c.token} is claimed by more than one hooked Portal. ` +
          `This is impossible with genuine ArgusV4HookedPortals; check ARGUS_PORTALS.`
      );
      return {kind: "unreadable"};
    }
    seen.add(key);
  }

  // ── PHASE 3: THE POOL EACH HOOKED LAUNCH MINTED INTO ─────────────────────
  //
  // See the header for why this is read instead of hashed here. A `failure`
  // takes everything down for the same reason as phase 2: an unnamed pool is a
  // launch that would be walked as though it had never traded.
  let ids;
  try {
    ids = await pc.multicall({
      allowFailure: true,
      contracts: claimed.map((c) => ({
        address: c.portal,
        abi: poolIdAbi,
        functionName: "poolIdFor" as const,
        args: [c.token, c.hook] as const,
      })),
    });
  } catch {
    return {kind: "unreadable"};
  }

  const byToken = new Map<string, Venue>(fromPools(rows));
  for (let i = 0; i < claimed.length; i++) {
    const res = ids[i];
    if (res?.status !== "success") return {kind: "unreadable"};
    const poolId = res.result as Hex;
    // An all-zero id names no pool and would be walked as a quiet one. The
    // Portal cannot return it for a launch it has recorded, so it means the
    // contract answering is not the Portal we think it is.
    if (/^0x0{64}$/i.test(poolId)) return {kind: "unreadable"};

    const key = claimed[i].token.toLowerCase();
    // The board handed us a pool ADDRESS for a launch the hooked Portal claims.
    // Both cannot be true, and the reads disagreeing about which line a launch
    // is on is worth a line in the log wherever it happens.
    const row = rows.find((r) => r.address.toLowerCase() === key);
    if (row && !isZeroAddress(row.pool)) {
      console.error(
        `[padVenues] ${claimed[i].token} carries pool ${row.pool} and is also claimed ` +
          `by hooked Portal ${claimed[i].portal}. Taking the hooked venue.`
      );
    }
    byToken.set(key, {kind: "v4", poolId});
  }

  return {kind: "resolved", byToken};
}

/// The older line, straight off the row: its launch record already names a pool
/// contract, and `lib/board.ts` has already put it on the entry.
function fromPools(rows: readonly VenueRow[]): Map<string, Venue> {
  const out = new Map<string, Venue>();
  for (const r of rows) {
    out.set(
      r.address.toLowerCase(),
      isZeroAddress(r.pool) ? {kind: "none"} : {kind: "v3", pool: r.pool}
    );
  }
  return out;
}

/// Whether a launch can ever carry the Portal's bond flag.
///
/// IT IS A PROPERTY OF THE LINE, NOT OF THE LAUNCH, which is why it is answered
/// from the venue rather than read off a token. The older Portal opens a
/// single-sided position, records a bond tick, and latches `bonded` when the
/// price crosses it. The hooked Portal has NO BOND TICK AND NO FLAG - its launch
/// record has nine fields and none of them is `bonded` - because that line does
/// not have a curve to finish. `lib/board.ts` therefore reports `graduated:
/// false` for every hooked row, and that false is a placeholder for a question
/// the chain was never asked, not an answer.
///
/// Counting those rows into a graduation denominator is how "1 of 3" gets
/// printed for a pad where only 2 launches could ever be anything else.
export const canBond = (v: Venue) => v.kind === "v3";

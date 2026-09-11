import {parseAbi, type Address} from "viem";

import {ARGUS_PORTALS} from "@/lib/arc";
import {portal7ProbeAbi} from "@/lib/portal7";
import {USDC_6} from "@/lib/v4";

/* ------------------------------------------------------------------------- *
 * Which Portal, if any, launched a given token.
 *
 * A token belongs to EXACTLY ONE Portal. Each Portal deploys its tokens through
 * its own factory and records them in its own `launches` mapping, so a token
 * address appears in one mapping and reads back as an all-zero struct in every
 * other. There is nothing to merge and nothing to average; the only question is
 * which Portal answers, and this module is the one place that asks it. The token
 * page and the fee-claim card both call it, so they cannot end up disagreeing
 * about which Portal owns a token - and therefore cannot disagree about which
 * fee locker holds a creator's money.
 *
 * WHY ONE MULTICALL RATHER THAN A LOOP. Asking each Portal in turn and stopping
 * at the first that knows the token is the obvious shape, and it is worse in
 * both directions: it costs one `eth_call` per Portal until something claims the
 * token - so the miss case, which is every address a stranger types into the
 * URL, costs the most - and it can never see a second Portal claiming a token
 * the first already claimed. Through Multicall3 the whole fan-out is ONE
 * `eth_call` whatever the Portal count, which is exactly what the single-Portal
 * code cost, and every answer arrives so the impossible case is at least
 * visible.
 *
 * THE DISTINCTION THIS MODULE EXISTS TO PRESERVE. "No Portal knows this token"
 * and "we could not ask every Portal" are different facts and only the first is
 * a claim about the token. Verified against Arc on 2026-09-03 rather than
 * assumed, because everything below rests on it: through `aggregate3`, a Portal
 * that has never seen a token answers `success` with a zero creator, while an
 * address holding no code - a mistyped Portal, a Portal not deployed on this
 * chain - answers `failure`, as does a contract that is not a Portal at all. So
 * the two are cleanly separable, and a misconfigured address can never be read
 * as a Portal that has simply launched nothing.
 * ------------------------------------------------------------------------- */

/// The Portal's `launches` mapping getter, defined ONCE for every caller.
///
/// It used to be transcribed into three files. The first five fields pack into a
/// single storage slot and viem decodes a multi-output function POSITIONALLY
/// whether or not the outputs are named, so these are indices rather than keys:
/// creator is 0, bonded is 4, pool is 5, processor is 6, tracker is 7, locker is
/// 8. A reordering in one copy and not the others would hand `processor` back
/// where `locker` belongs, silently, and only on the file that drifted.
const launchesAbi = parseAbi([
  "function launches(address) view returns (address creator, int24 tickStart, int24 tickBond, bool tokenIsToken0, bool bonded, address pool, address processor, address tracker, address locker, uint256 positionId)",
]);

/// The HOOKED line's `launches`, which is a different function with the same
/// name. NINE outputs, not ten, and only the first two are in the same place.
///
/// 🔴 A PORTAL OF THE WRONG SHAPE DOES NOT ERROR, IT VANISHES. viem
/// decodes positionally, so asking a hooked Portal for the ten-output shape
/// fails the decode, the multicall entry comes back `status: "failure"`, and the
/// caller drops the row. That is exactly what happened: the first token launched
/// on the hooked line was invisible on the board, with no error anywhere, while
/// the two older tokens rendered normally. Both shapes are now asked for and
/// whichever answers is the one that Portal speaks.
/// The BONDED hooked line's `launches`. TEN outputs like the legacy shape, and
/// entirely different types - which is why the two cannot be told apart by
/// trying both decodes.
///
/// 🔴 THIS IS THE THIRD SHAPE AND THE FIRST ONE THAT IS AMBIGUOUS. The
/// nine-output hooked record could at least be distinguished by width: ten
/// output slots cannot be filled from nine words, so the legacy decode failed
/// honestly. This one has the same width as legacy and differs only in TYPES,
/// and every type in both is static - so BOTH decodes succeed against either
/// return and hand back plausible garbage. `locker` would be read from
/// `tickBond`'s slot.
///
/// So the line is decided by `LAUNCH_STRUCT_WORDS()`, a constant this Portal
/// declares and the older two revert on. Confirmed against the live chain, not
/// read from source.
export const bondedLaunchesAbi = parseAbi([
  "function launches(address) view returns (address creator, int24 tickStart, bool tokenIsToken0, address locker, address hook, address splitter, uint16 buyTaxBps, uint16 sellTaxBps, uint256 positionId, int24 tickBond)",
]);

export const hookedLaunchesAbi = parseAbi([
  "function launches(address) view returns (address creator, int24 tickStart, bool tokenIsToken0, address locker, address hook, address splitter, uint16 buyTaxBps, uint16 sellTaxBps, uint256 positionId)",
]);

/// PORTAL #6's `launches`, the FOURTH shape. ELEVEN outputs: the bonded
/// shape's ten in the same order, then `quoteAsset`, because a #6 launch names
/// the quote it trades against instead of inheriting one the Portal pinned in
/// its constructor.
///
/// 🔴 WIDTH SETTLES ONLY ONE DIRECTION, WHICH IS WHY THE DISCRIMINATOR SETTLES
/// BOTH. Measured against viem 2.56 rather than argued: this decode FAILS
/// against a ten-word return (position out of bounds), so a bonded record can
/// never be misread as an eleven-word one. The other direction is the silent
/// one. The ten-output bonded decode SUCCEEDS against an eleven-word return by
/// reading words 0-9 and ignoring the rest, so a #6 record picked by "whichever
/// decodes" renders with every field right except the one that says what the
/// launch is priced in. `LAUNCH_STRUCT_WORDS()` answering 11 is what selects
/// this shape, and nothing else does.
export const quotedLaunchesAbi = parseAbi([
  "function launches(address) view returns (address creator, int24 tickStart, bool tokenIsToken0, address locker, address hook, address splitter, uint16 buyTaxBps, uint16 sellTaxBps, uint256 positionId, int24 tickBond, address quoteAsset)",
]);

/// The discriminator, defined ONCE for the three things that ask it: this
/// lookup, the board and the create page. The bonded Portals (#4, #5) answer
/// 10, Portal #6 answers 11, and the three older Portals REVERT because they
/// predate it.
export const structWordsAbi = parseAbi(["function LAUNCH_STRUCT_WORDS() view returns (uint8)"]);

/// Which `launches` shape a Portal speaks, from its own `LAUNCH_STRUCT_WORDS()`.
///
///   undeclared  the call reverted, passed in as null: one of the three older
///               Portals, which the caller tells apart by other means. NOT a
///               claim that the Portal is broken.
///   bonded      10, #4 and #5: `bondedLaunchesAbi`.
///   quoted      11, #6: `quotedLaunchesAbi`.
///   unknown     any other width: a Portal newer than this site. REFUSED
///               rather than decoded with the nearest shape, because the
///               nearest shape is exactly how an eleven-word record would lose
///               its quote.
export type RecordShape = "undeclared" | "bonded" | "quoted" | "unknown";

export function recordShape(words: number | null): RecordShape {
  if (words === null) return "undeclared";
  if (words === 10) return "bonded";
  if (words === 11) return "quoted";
  return "unknown";
}

/// How many reads each Portal gets in one lookup, in ONE place so the builder,
/// the consumer and the test doubles cannot drift apart: the four `launches`
/// shapes, the discriminator, then Portal #7's `registry()`. Exported so a
/// double imports it rather than keeping its own copy - see the note at the
/// consumer for what a stride disagreement does.
///
/// 🔴 SIX, NOT FIVE, SINCE PORTAL #7, and the sixth read is the only thing
/// that separates #7 from #6. Both declare ELEVEN words and both return the
/// same eleven fields, so `LAUNCH_STRUCT_WORDS()` cannot tell them apart and a
/// #7 record decodes perfectly as a #6 one - which is fine for every field in
/// it and wrong about the one thing that is NOT in it: what the launch pays out
/// in. `registry()` answers on #7 and reverts on #6.
///
/// It costs no extra round trip: it rides the multicall that was already being
/// made. At 152 calldata bytes a Portal - four `launches(address)` at 36, and
/// the two no-argument probes at 4 - SEVEN Portals cross viem's 1,024-byte
/// chunk and the call splits in two, sent in parallel. Those are separate
/// `eth_call`s, NOT a JSON-RPC batch, which Arc's endpoints refuse outright.
export const LAUNCH_READS_PER_PORTAL = 6;

export const portalsAbi = parseAbi([
  "function tokenCount() view returns (uint256)",
  "function allTokens(uint256) view returns (address)",
  "function launches(address) view returns (address creator, int24 tickStart, int24 tickBond, bool tokenIsToken0, bool bonded, address pool, address processor, address tracker, address locker, uint256 positionId)",
]);

const ZERO: Address = "0x0000000000000000000000000000000000000000";

/// The ten words of a launch record, positionally.
export type LaunchRecord = readonly [
  Address,
  number,
  number,
  boolean,
  boolean,
  Address,
  Address,
  Address,
  Address,
  bigint,
];

/// What only the hooked lines record, carried out of `resolveLaunch` beside
/// the normalised record. See {LaunchLookup}'s `hooked`.
export type HookedExtras = {
  hook: Address;
  splitter: Address;
  buyTaxBps: number;
  sellTaxBps: number;
  /// What the launch trades against, and one of the five fields of its pool
  /// key, so a wrong one names a pool that does not exist. WORD 11 of a #6
  /// record. On #3 to #5 it is USDC's 6dp view, because those Portals PIN it in
  /// their constructors: a chain fact there too, just not a per-launch one.
  ///
  /// 🔴 THE PAIRING, NEVER THE PAYOUT, AND ON PORTAL #7 THEY DIFFER. #7 pays
  /// out in USDC for a quote that is not keep-listed while the pool still
  /// trades against that quote, so word 10 answers "what is this token priced
  /// in" and says nothing about what its creator and holders are paid in. It is
  /// not in the record and not in `TokenCreated`: the token page reads the
  /// tracker's `payoutAsset()` and the create page asks the registry's
  /// `payoutAssetFor`. The splitter's `converts()` is the same fact a third way,
  /// and nothing here reads it.
  quoteAsset: Address;
  /// The quote-route registry this launch's Portal was built against, and
  /// therefore WHICH PORTAL LINE launched it: non-null means Portal #7, null
  /// means #3 to #6. See {LAUNCH_READS_PER_PORTAL} for why it is asked.
  registry: Address | null;
};

export type LaunchLookup =
  /// A Portal claims this token, and `portal` is which one.
  | {
      kind: "found";
      portal: Address;
      launch: LaunchRecord;
      /// 🔴 WHICH LINE LAUNCHED IT, and the fields only that line has.
      /// `launch` is normalised to the ten-field legacy shape so existing
      /// callers keep working, but normalising LOSES things: the hooked record
      /// carries its hook, its splitter and its two tax legs, and the hooked
      /// TOKEN has no `currentTaxes()`, `graduated()` or `mainPool()` to read
      /// them back from. A page that needs the tax rate for a hooked launch can
      /// only get it from here.
      ///
      /// `null` on the legacy line, where the token answers for itself.
      hooked: HookedExtras | null;
    }
  /// EVERY Portal answered, and none of them has ever launched this token. This
  /// is the only branch that is a claim about the token itself.
  | {kind: "none"}
  /// At least one Portal could not be asked, and none of the ones that did
  /// answer claims the token. NOT folded into `none`: a token launched through
  /// the Portal we failed to reach is indistinguishable from a token that does
  /// not exist, and reporting the second would tell a creator their launch is
  /// not a launch because an RPC blinked.
  | {kind: "unreadable"};

/// The narrow slice of a viem public client this needs, so a test can hand it a
/// fake without standing up a chain. `multicall` is typed loosely on purpose:
/// pinning viem's full generic signature here would make the fake impossible to
/// write, which is the same as having no test.
/// 🔴 THE SEAM CARRIES EVERY SHAPE AND THE DISCRIMINATOR, because the lines
/// answer the same function name with different output tuples and one lookup
/// asks for all of them, plus `LAUNCH_STRUCT_WORDS()` to say which is real. The
/// result is typed as the union too: a hooked answer is nine, ten or eleven
/// values, normalised to the ten-field record by `resolveLaunch` before any
/// caller sees it, and the discriminator's answer is a number.
export type LaunchReader = {
  multicall(args: {
    allowFailure: true;
    contracts: readonly (
      | {
          address: Address;
          abi:
            | typeof launchesAbi
            | typeof bondedLaunchesAbi
            | typeof hookedLaunchesAbi
            | typeof quotedLaunchesAbi;
          functionName: "launches";
          args: readonly [Address];
        }
      | {address: Address; abi: typeof structWordsAbi; functionName: "LAUNCH_STRUCT_WORDS"}
      | {address: Address; abi: typeof portal7ProbeAbi; functionName: "registry"}
    )[];
  }): Promise<
    readonly (
      | {status: "success"; result: LaunchRecord | readonly unknown[] | number | Address}
      | {status: "failure"; error: unknown}
    )[]
  >;
};

/// A bonded or #6 record, normalised to the ten-field legacy shape callers
/// read, with the real `tickBond` in slot 2 where the milestone is looked for.
/// `bonded` stays false because the flag is NOT in either struct - it lives on
/// the hook, and nothing here reads the hook. Words 0-9 are the same fields in
/// the same order on both lines, which is what lets one function serve both.
function fromBonded(b: readonly unknown[]): LaunchRecord {
  return [b[0], b[1], b[9], b[2], false, ZERO, ZERO, ZERO, b[3], b[8]] as unknown as LaunchRecord;
}

/// The hooked-line fields the normalised record has no slot for. Words 4-7 are
/// the same fields on all three hooked shapes.
function extrasOf(
  r: readonly unknown[],
  quoteAsset: Address,
  registry: Address | null
): HookedExtras {
  return {
    hook: r[4] as Address,
    splitter: r[5] as Address,
    buyTaxBps: Number(r[6]),
    sellTaxBps: Number(r[7]),
    quoteAsset,
    registry,
  };
}

/// Portal #7's `registry()` answer, or null for every Portal that reverts on it.
///
/// A ZERO ADDRESS IS NOT AN ANSWER. #7's registry is an immutable checked for
/// code in its constructor, so a zero here is a contract that is not the Portal
/// this site thinks it is - read as "not #7" rather than carried as an address
/// nothing can be read from.
function registryOf(answer: {status: "success"; result: unknown} | {status: "failure"} | undefined): Address | null {
  if (answer?.status !== "success") return null;
  const value = answer.result;
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value)) return null;
  return value.toLowerCase() === ZERO ? null : (value as Address);
}

/**
 * Ask every Portal about one token.
 *
 * NEVER THROWS. Its callers are a server component that must still render an
 * honest "could not read it" state and a client card that must never tell a
 * creator their fees do not exist, so a failure is a return value here, not an
 * exception.
 *
 * `portals` is a parameter with a default rather than a closed-over constant,
 * and it is a TEST SEAM, not a knob: every caller in the app omits it. Exactly
 * one Portal has ever been deployed, so the entire reason this function exists -
 * a token living on a Portal that is not the newest - cannot be reached from the
 * real list until the day it ships, which is the day it must already work.
 */
export async function resolveLaunch(
  pc: LaunchReader,
  token: Address,
  portals: readonly Address[] = ARGUS_PORTALS
): Promise<LaunchLookup> {
  if (portals.length === 0) return {kind: "unreadable"};

  let answers;
  try {
    // 🔴 BOTH SHAPES, ASKED OF EVERY PORTAL. The hooked line's `launches`
    // returns NINE outputs to the older line's TEN, under the same name, and
    // this function decoded only the ten. The hooked record failed the decode,
    // the Portal that actually launched the token was recorded as "unreadable",
    // and the token's own page told the holders of a live, trading coin that we
    // could not read it - which is the exact failure this function was written
    // to prevent, arriving through a shape rather than through a missing Portal.
    //
    // Asked as a PAIR rather than discriminated by a probe, because unlike the
    // board this is a single-token lookup where the extra call is one `eth_call`
    // and the ordering below makes the ambiguity harmless: the ten-output decode
    // is preferred, and the nine-output one is consulted only where the ten
    // failed. A Portal cannot be both.
    answers = await pc.multicall({
      allowFailure: true,
      //
      // 🔴 AND THE DISCRIMINATOR RIDES THE SAME CALL. Portal #6's record is
      // eleven words and the bonded one is ten, and a ten-output decode of the
      // eleven-word record SUCCEEDS with the quote silently dropped, so the
      // ordering below cannot tell those two apart. `LAUNCH_STRUCT_WORDS()`
      // can, and asking it here adds no round trip because it rides the same
      // multicall. That multicall stays ONE `eth_call` only up to viem's
      // default chunk of 1,024 calldata bytes: at 148 bytes a Portal - four
      // `launches(address)` at 36 and this probe at 4 - that is six Portals,
      // and a seventh splits it into two calls, sent in parallel.
      contracts: portals.flatMap((address) => [
        {address, abi: launchesAbi, functionName: "launches" as const, args: [token] as const},
        {address, abi: bondedLaunchesAbi, functionName: "launches" as const, args: [token] as const},
        {
          address,
          abi: hookedLaunchesAbi,
          functionName: "launches" as const,
          args: [token] as const,
        },
        {address, abi: quotedLaunchesAbi, functionName: "launches" as const, args: [token] as const},
        {address, abi: structWordsAbi, functionName: "LAUNCH_STRUCT_WORDS" as const},
        // 🔴 PORTAL #7's DISCRIMINATOR, AND IT IS A SEPARATE QUESTION FROM THE
        // WIDTH. #6 and #7 both answer 11; only this one reverts on #6. See
        // {LAUNCH_READS_PER_PORTAL}.
        {address, abi: portal7ProbeAbi, functionName: "registry" as const},
      ]),
    });
  } catch {
    // The multicall itself failed, so nothing was asked. Every Portal is
    // unknown, which is not evidence about the token.
    return {kind: "unreadable"};
  }

  let unreadable = false;
  const claimants: {portal: Address; launch: LaunchRecord; hooked: HookedExtras | null}[] = [];
  portals.forEach((portal, i) => {
    let hookedExtras: HookedExtras | null = null;
    // 🔴 FIVE ANSWERS PER PORTAL, AND `LAUNCH_READS_PER_PORTAL` IS WHY THIS
    // READS FROM A CONSTANT RATHER THAN A TYPED LITERAL. A builder above and a
    // consumer here disagreeing about the stride has broken this codebase FOUR
    // separate times, and it never throws: viem decodes multicall results
    // POSITIONALLY, so an off-by-one stride hands back a different Portal's
    // answer, fully decoded and entirely wrong.
    const at = i * LAUNCH_READS_PER_PORTAL;
    const flat = answers[at];
    const bonded = answers[at + 1];
    const hooked = answers[at + 2];
    const quoted = answers[at + 3];
    const words = answers[at + 4];
    /// Non-null only on Portal #7. Read BEFORE the shape branches, because
    /// every one of them carries it: a #7 launch is found the same way a #6 one
    /// is, and the only difference is what it pays out in.
    const registry = registryOf(answers[at + 5]);

    // 🔴 A PORTAL THAT DECLARES ITS WIDTH IS READ AT THAT WIDTH AND AT NO
    // OTHER. The decode ordering further down exists because the three older
    // Portals cannot say what they are. The bonded Portals and #6 can, so for
    // them the answer is taken rather than inferred.
    const shape = recordShape(words?.status === "success" ? Number(words.result) : null);
    if (shape === "unknown") {
      // A Portal newer than this site. Its record is not decoded with the
      // nearest shape - see {recordShape} - and a Portal we cannot read is
      // `unreadable`, never `none`.
      console.error(
        `[portals] ${portal} declares a ${String(words?.status === "success" ? words.result : "?")}-word ` +
          `launch record, which this site cannot decode. Treated as unreadable.`
      );
      unreadable = true;
      return;
    }
    if (shape === "bonded" || shape === "quoted") {
      const answer = shape === "quoted" ? quoted : bonded;
      // DECLARED A WIDTH AND FAILED ITS OWN DECODE. That is a contradiction
      // about the Portal, not a "no" about the token, so it is `unreadable` -
      // and it is NOT retried at a narrower width, which would succeed and hand
      // back a record with its tail missing.
      if (answer?.status !== "success") {
        unreadable = true;
        return;
      }
      const r = answer.result as unknown as readonly unknown[];
      // Answered, and never launched this token: the all-zero struct. A real
      // "no", and distinct from the failure above.
      if (r[0] === ZERO) return;
      claimants.push({
        portal,
        launch: fromBonded(r),
        hooked: extrasOf(r, shape === "quoted" ? (r[10] as Address) : USDC_6, registry),
      });
      return;
    }

    // UNDECLARED: the three older Portals, read EXACTLY as they were before the
    // discriminator was asked, so #1 to #3 cannot notice this change.
    //
    // Neither shape answered, so this Portal was not asked successfully at all.
    // NOT evidence about the token - see the note on the `unreadable` branch.
    if (
      flat?.status !== "success" &&
      bonded?.status !== "success" &&
      hooked?.status !== "success"
    ) {
      unreadable = true;
      return;
    }

    // creator is the struct's existence flag: a token the Portal never launched
    // reads back as an all-zero struct, and the Portal's own views use the same
    // test. The TEN-output decode is preferred where it succeeded; a Portal
    // speaks one shape, so the two cannot both be a real claim.
    // creator is the struct's existence flag: a token the Portal never launched
    // reads back as an all-zero struct, and the Portal's own views use the same
    // test. A Portal speaks exactly ONE shape, so at most one of these is a
    // real claim - the ordering below decides which is believed when more than
    // one decode happens to succeed.
    //
    // 🔴 THE ORDER IS LOAD-BEARING AND THE BONDED SHAPE MUST PRECEDE THE
    // HOOKED ONE. The hooked ABI is NINE outputs and the bonded return is TEN
    // words, and a nine-output decode of a ten-word return SUCCEEDS - it reads
    // words 0-8 and ignores the tenth. That is not hypothetical: it is what was
    // happening, and it is why `tickBond` normalised to 0 and the token page
    // printed "Unavailable" for a launch whose bond tick is recorded on chain.
    // Asking the bonded shape second means the tenth word is read wherever it
    // exists, and the nine-output decode is reached only by the older hooked
    // Portal, whose return genuinely has nine words.
    //
    // The LEGACY shape stays first because it is also ten outputs, so the
    // bonded ABI would decode a legacy record without complaint and hand back a
    // `locker` read out of `tickBond`'s slot - plausible, wrong, and silent.
    // Against the older nine-word Portal the bonded decode FAILS rather than
    // guessing, which is what makes it a discriminator and not a coin flip.
    const claim =
      flat?.status === "success" && (flat.result as unknown as readonly unknown[])[0] !== ZERO
        ? (flat.result as unknown as LaunchRecord)
        : bonded?.status === "success" &&
            (bonded.result as unknown as readonly unknown[])[0] !== ZERO
          ? (() => {
              const b = bonded.result as unknown as readonly unknown[];
              // The PINNED quote: only a Portal that declared no width reaches
              // this branch, and every hooked Portal before #6 quotes USDC's
              // 6dp view. See {fromBonded} for the normalisation.
              hookedExtras = extrasOf(b, USDC_6, registry);
              return fromBonded(b);
            })()
          : hooked?.status === "success" &&
              (hooked.result as unknown as readonly unknown[])[0] !== ZERO
            ? // 🔴 NORMALISED TO THE TEN-FIELD SHAPE THE CALLERS READ. The
              // hooked record is creator, tickStart, tokenIsToken0, locker,
              // hook, splitter, buyTaxBps, sellTaxBps, positionId - so `locker`
              // is at 3 where callers look for it at 8, and there is no `pool`,
              // `processor`, `tracker`, `tickBond` or `bonded` at all. Mapping
              // it here rather than at each call site means a caller reading
              // `launch[8]` for the locker keeps working; the fields this line
              // does not have are zeroed, which every consumer already treats
              // as absent.
              (() => {
                const h = hooked.result as unknown as readonly [
                  Address, number, boolean, Address, Address, Address, number, number, bigint,
                ];
                hookedExtras = extrasOf(h, USDC_6, registry);
                return [
                  h[0], h[1], 0, h[2], false, ZERO, ZERO, ZERO, h[3], h[8],
                ] as unknown as LaunchRecord;
              })()
            : null;

    if (claim) claimants.push({portal, launch: claim, hooked: hookedExtras});
  });

  if (claimants.length > 1) {
    // On-chain this cannot happen - each Portal mints through its own factory,
    // so an address lives in one mapping - which is exactly why it is not
    // swallowed. Two claimants means a Portal in the list is not the contract we
    // think it is, and averaging or silently preferring one would hide that.
    // The newest is taken so the page still renders, and the contradiction is
    // written down where an operator reading logs will find it.
    console.error(
      `[portals] ${token} is claimed by ${claimants.length} Portals: ` +
        `${claimants.map((c) => c.portal).join(", ")}. Taking the newest. ` +
        `This is impossible with genuine ArkPortals; check ARGUS_PORTALS.`
    );
  }

  if (claimants.length > 0) return {kind: "found", ...claimants[0]};
  return unreadable ? {kind: "unreadable"} : {kind: "none"};
}

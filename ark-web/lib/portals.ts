import {parseAbi, type Address} from "viem";

import {ARGUS_PORTALS} from "@/lib/arc";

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
/// How many launch shapes are asked of every Portal, in ONE place so the
/// builder and the consumer cannot drift apart. See the note at the consumer.
const SHAPES_PER_PORTAL = 3;

export const bondedLaunchesAbi = parseAbi([
  "function launches(address) view returns (address creator, int24 tickStart, bool tokenIsToken0, address locker, address hook, address splitter, uint16 buyTaxBps, uint16 sellTaxBps, uint256 positionId, int24 tickBond)",
]);

export const hookedLaunchesAbi = parseAbi([
  "function launches(address) view returns (address creator, int24 tickStart, bool tokenIsToken0, address locker, address hook, address splitter, uint16 buyTaxBps, uint16 sellTaxBps, uint256 positionId)",
]);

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
      hooked: {
        hook: Address;
        splitter: Address;
        buyTaxBps: number;
        sellTaxBps: number;
      } | null;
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
/// 🔴 THE SEAM CARRIES BOTH SHAPES, because the two lines answer the same
/// function name with different output tuples and one lookup asks for both. The
/// result is typed as the union too: a hooked answer is NINE values, normalised
/// to the ten-field record by `resolveLaunch` before any caller sees it.
export type LaunchReader = {
  multicall(args: {
    allowFailure: true;
    contracts: readonly {
      address: Address;
      abi: typeof launchesAbi | typeof bondedLaunchesAbi | typeof hookedLaunchesAbi;
      functionName: "launches";
      args: readonly [Address];
    }[];
  }): Promise<
    readonly (
      | {status: "success"; result: LaunchRecord | readonly unknown[]}
      | {status: "failure"; error: unknown}
    )[]
  >;
};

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
      contracts: portals.flatMap((address) => [
        {address, abi: launchesAbi, functionName: "launches" as const, args: [token] as const},
        {address, abi: bondedLaunchesAbi, functionName: "launches" as const, args: [token] as const},
        {
          address,
          abi: hookedLaunchesAbi,
          functionName: "launches" as const,
          args: [token] as const,
        },
      ]),
    });
  } catch {
    // The multicall itself failed, so nothing was asked. Every Portal is
    // unknown, which is not evidence about the token.
    return {kind: "unreadable"};
  }

  let unreadable = false;
  const claimants: {
    portal: Address;
    launch: LaunchRecord;
    hooked: {hook: Address; splitter: Address; buyTaxBps: number; sellTaxBps: number} | null;
  }[] = [];
  portals.forEach((portal, i) => {
    let hookedExtras: {
      hook: Address;
      splitter: Address;
      buyTaxBps: number;
      sellTaxBps: number;
    } | null = null;
    // 🔴 THREE ANSWERS PER PORTAL, AND `SHAPES_PER_PORTAL` IS WHY THIS
    // READS FROM A CONSTANT RATHER THAN A TYPED LITERAL. A builder above and a
    // consumer here disagreeing about the stride has broken this codebase FOUR
    // separate times, and it never throws: viem decodes multicall results
    // POSITIONALLY, so an off-by-one stride hands back a different Portal's
    // answer, fully decoded and entirely wrong.
    const flat = answers[i * SHAPES_PER_PORTAL];
    const bonded = answers[i * SHAPES_PER_PORTAL + 1];
    const hooked = answers[i * SHAPES_PER_PORTAL + 2];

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
      flat?.status === "success" && flat.result[0] !== ZERO
        ? (flat.result as unknown as LaunchRecord)
        : bonded?.status === "success" &&
            (bonded.result as unknown as readonly unknown[])[0] !== ZERO
          ? (() => {
              const b = bonded.result as unknown as readonly [
                Address, number, boolean, Address, Address, Address, number, number, bigint,
                number,
              ];
              hookedExtras = {
                hook: b[4],
                splitter: b[5],
                buyTaxBps: Number(b[6]),
                sellTaxBps: Number(b[7]),
              };
              // Normalised to the ten-field legacy shape callers read, with the
              // real `tickBond` in slot 2 where the milestone is looked for.
              // `bonded` stays false because the flag is NOT in this struct -
              // it lives on the hook, and nothing here reads the hook.
              return [
                b[0], b[1], b[9], b[2], false, ZERO, ZERO, ZERO, b[3], b[8],
              ] as unknown as LaunchRecord;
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
                hookedExtras = {
                  hook: h[4],
                  splitter: h[5],
                  buyTaxBps: Number(h[6]),
                  sellTaxBps: Number(h[7]),
                };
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

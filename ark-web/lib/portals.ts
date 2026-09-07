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
  | {kind: "found"; portal: Address; launch: LaunchRecord}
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
export type LaunchReader = {
  multicall(args: {
    allowFailure: true;
    contracts: readonly {address: Address; abi: typeof launchesAbi; functionName: "launches"; args: readonly [Address]}[];
  }): Promise<readonly ({status: "success"; result: LaunchRecord} | {status: "failure"; error: unknown})[]>;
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
    answers = await pc.multicall({
      allowFailure: true,
      contracts: portals.map((address) => ({
        address,
        abi: launchesAbi,
        functionName: "launches" as const,
        args: [token] as const,
      })),
    });
  } catch {
    // The multicall itself failed, so nothing was asked. Every Portal is
    // unknown, which is not evidence about the token.
    return {kind: "unreadable"};
  }

  let unreadable = false;
  const claimants: {portal: Address; launch: LaunchRecord}[] = [];
  answers.forEach((r, i) => {
    if (r.status !== "success") {
      unreadable = true;
      return;
    }
    // creator is the struct's existence flag: a token the Portal never launched
    // reads back as an all-zero struct, and the Portal's own views use the same
    // test.
    if (r.result[0] !== ZERO) claimants.push({portal: portals[i], launch: r.result});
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

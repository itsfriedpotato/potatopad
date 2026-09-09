import {parseAbi, type Address} from "viem";

import {ARC, toUsdc6} from "@/lib/arc";
import {publicClient} from "@/lib/swap";

/* ------------------------------------------------------------------------- *
 * What one address holds, across a list of tokens somebody else chose.
 *
 * A portfolio is one `balanceOf` per token. Sent one at a time that is a round
 * trip per launch against an endpoint that meters `eth_call` separately from
 * everything else and has been observed refusing it outright (lib/rpc.ts carries
 * a trace_call fallback for exactly that), so the reads are batched through
 * Multicall3 - configured on the chain itself in lib/arc.ts, which is why viem's
 * own `multicall` does the aggregation here rather than this file hand-rolling
 * `aggregate3` the way app/api/holders/route.ts still does.
 *
 * `allowFailure` PER CALL, and it is the load-bearing choice in the file. The
 * token list is somebody else's - every address a Portal ever launched, and
 * eventually anything a page cares to ask about - so it contains contracts that
 * revert on `balanceOf`, answer a non-uint, or hold no code at all. Under plain
 * `aggregate` one of those reverts the whole batch and the portfolio shows
 * NOTHING: a page that says "you hold nothing" because one stranger's token is
 * malformed is worse than a page that says nothing at all.
 *
 * THE DISTINCTION THIS MODULE EXISTS TO PRESERVE, and the one place the
 * reference implementation this was lifted from collapses it. Three facts wear
 * the same shape here - "you hold none of this", "this contract will not answer
 * balanceOf", and "we never got to ask" - and only the first is a claim about
 * the owner's money. So a zero that was ANSWERED is recorded as a zero, and a
 * token that did not answer is absent from the map and NAMED in `unreadable`.
 * The reference dropped both on the floor with a `bal > 0n` filter, which is
 * fine while the only consumer is a list of holdings and wrong the moment
 * anything totals them or says how many tokens it checked.
 * ------------------------------------------------------------------------- */

const balanceAbi = parseAbi(["function balanceOf(address) view returns (uint256)"]);

/// How many reads per request.
///
/// Bounded by the node's `eth_call` gas cap rather than by anything we control:
/// each entry is a real external call into somebody else's contract, and a batch
/// large enough to exceed the cap fails WHOLESALE rather than partially. 150 is
/// the figure the reference implementation settled on against these same
/// endpoints.
///
/// It is not only a throughput knob, it is the BLAST RADIUS. A rejected batch
/// costs its whole chunk - those tokens become `unreadable` and every other
/// chunk still answers - so this number is also the answer to "how much of the
/// portfolio does one bad request take with it". Exported because a test that
/// hardcodes its own 150 agrees with this one only until somebody changes one of
/// them.
export const BALANCE_CHUNK = 150;

/// The slice of a viem public client this needs. Narrow on purpose, the same way
/// `BoardReader` is: it is what lets a test drive the failure paths - a chunk
/// that rejects, a token that reverts - without a chain, and those paths are the
/// half of this file that a live read will not exercise on demand.
export type BalanceReader = Pick<ReturnType<typeof publicClient>, "multicall" | "getBalance">;

/// One entry of a `multicall({allowFailure: true})` result, as viem hands it
/// back. Typed loosely on `result` because the fold below refuses to trust it
/// anyway - see {foldBalances}.
export type BalanceAnswer =
  | {status: "success"; result: unknown}
  | {status: "failure"; error?: unknown};

export type BalanceSweep = {
  /// Lowercased token address -> balance in that token's RAW base units.
  ///
  /// ONLY the tokens that answered, and A ZERO IN HERE IS A REAL ANSWER: the
  /// owner holds none of that token. Absent means something else entirely, and
  /// what it means is in `unreadable`.
  ///
  /// RAW, not dollars, and not scaled to the token's decimals. That is what
  /// `pricedUsdc6(entry, raw)` in lib/board.ts takes, and converting here would
  /// mean two conversion conventions for one number.
  answered: Map<string, bigint>;
  /// Tokens that could not be asked, or that answered something that was not a
  /// balance. NEVER folded into a zero in `answered`: "this contract does not
  /// answer balanceOf" is not a statement about anybody's holdings, and a page
  /// that prints it as one is lying about somebody's money.
  ///
  /// It is also how a page says how much of the list it actually checked, which
  /// is the only thing that makes a short portfolio honest.
  unreadable: readonly Address[];
  /// The owner's own USDC, in the 6dp units every other figure on this pad uses.
  ///
  /// Null when it could not be read - never zero. Following lib/wallet.tsx: "a
  /// failed read is not a statement that the account is empty, and printing
  /// $0.00 for one is a lie about somebody's money."
  nativeUsdc6: bigint | null;
};

/// Split a token list into batches of at most `size`.
///
/// Separate and exported because the boundaries are where this goes wrong and
/// they are invisible from the outside: an off-by-one produces a portfolio that
/// is right for 149 tokens and silently short for 151, which no assertion about
/// the happy path catches.
///
/// No empty trailing batch. lib/board.ts skips a phase whose `contracts` array
/// is empty for a reason - viem has no cause to treat a zero-length multicall as
/// a no-op, so an empty batch is a wasted round trip asking nothing.
export function chunkTokens(
  tokens: readonly Address[],
  size: number = BALANCE_CHUNK
): Address[][] {
  // A size that is not a usable batch length is a caller's bug, and every way of
  // being one is worse than a batch of one. Below 1 the loop never terminates -
  // a hung page. NaN, which is what `Number(somethingMissing)` produces, is the
  // quieter half: `i += NaN` makes the FIRST comparison false, so the list comes
  // back as one empty batch and the sweep answers about nothing at all, with
  // `unreadable` empty - the exact silent nothing this module exists to prevent.
  // Written `>= 1` rather than `< 1` because NaN fails every comparison, so only
  // the positive form catches it.
  const step = size >= 1 ? Math.floor(size) : 1;
  const out: Address[][] = [];
  for (let i = 0; i < tokens.length; i += step) out.push(tokens.slice(i, i + step));
  return out;
}

/// Turn one batch's answers into balances, and name what did not answer.
///
/// PURE, and the reason the rest of this file is thin. Everything that can be
/// wrong here is wrong about a value rather than about the chain: a reverting
/// token, a token answering a non-uint, a truncated response. None of those need
/// an RPC to reproduce and all of them have to behave the same way.
///
/// 🔴 `answers === null` MEANS THE BATCH ITSELF NEVER LANDED, and every
/// token in it is `unreadable`. That is the case the caller's catch hands in,
/// and routing it through the same function is what guarantees a rejected chunk
/// reports its tokens rather than dropping them: a `continue` in the caller -
/// which is what the reference implementation does - loses the whole chunk with
/// nothing said, and the portfolio comes out short and confident.
///
/// A SUCCESS IS NOT TAKEN ON THE STATUS ALONE. `typeof result === "bigint"`
/// is checked too, which folds together every way a "successful" read can still
/// not be a balance: an empty return that decodes to nothing, a token whose
/// `balanceOf` returns a string or a struct, an answer array shorter than the
/// batch that would otherwise land `undefined` in a bigint-typed map and blow up
/// two layers away at the first arithmetic.
export function foldBalances(
  tokens: readonly Address[],
  answers: readonly BalanceAnswer[] | null
): {answered: Map<string, bigint>; unreadable: Address[]} {
  const answered = new Map<string, bigint>();
  const unreadable: Address[] = [];

  tokens.forEach((token, i) => {
    // Indexed rather than zipped, so an answer array SHORTER than the batch
    // leaves its tail undefined and therefore unreadable. A truncated response
    // must shorten the portfolio visibly, not quietly.
    const a = answers?.[i];
    if (a?.status === "success" && typeof a.result === "bigint") {
      answered.set(token.toLowerCase(), a.result);
      return;
    }
    unreadable.push(token);
  });

  return {answered, unreadable};
}

/// `balanceOf(owner)` across many tokens, plus the owner's own USDC.
///
/// THE TOKEN LIST IS INJECTED AND THIS FILE NEVER FETCHES IT. On this pad the
/// authoritative universe is the Portals' own launches - `readBoard()` in
/// lib/board.ts, which is a chain read rather than the stale, liquidity-gated
/// JSON the reference implementation discovered tokens from. But `readBoard()`
/// caps at {MAX_ROWS} rows, newest-first, so a portfolio built on it silently
/// omits holdings in anything older than the newest 60 launches - the same cap
/// that made a profile page wrong. A caller wanting the whole picture passes the
/// tokens from `readAllLaunches()`. Deciding that here would bake the choice
/// into a function that has no way to state it.
///
/// NEVER THROWS. Every failure is a value: a chunk that rejects becomes
/// `unreadable` tokens, a native read that rejects becomes a null balance. A
/// portfolio is somebody looking at their own money, and an exception there
/// renders an error page over holdings that are mostly readable.
export async function balancesOf(
  pc: BalanceReader,
  owner: Address,
  tokens: readonly Address[]
): Promise<BalanceSweep> {
  // 🔴 `eth_getBalance`, NOT `balanceOf` ON THE 6dp VIEW, and it is not a
  // style preference. On Arc the gas token IS USDC: the native 18dp balance and
  // the ERC-20 view at 0x3600... are ONE balance exactly 1e12 apart. `balanceOf`
  // is an `eth_call`, which Arc meters separately and has been seen refusing
  // while every other method answered (measured 2026-09-02; see lib/wallet.tsx,
  // which reads the same figure the same way). `eth_getBalance` is not on that
  // budget and returns the same number.
  //
  // Started before the batches rather than awaited in front of them, so the one
  // cheap read does not sit in front of the expensive ones. `.then(_, _)`
  // attaches the rejection handler at once, so a failing endpoint cannot raise
  // an unhandled rejection while the chunks are in flight.
  const native = pc
    .getBalance({address: owner})
    .then((native18) => toUsdc6(native18))
    .catch(() => null);

  const answered = new Map<string, bigint>();
  const unreadable: Address[] = [];

  for (const chunk of chunkTokens(dedupe(tokens))) {
    let answers: readonly BalanceAnswer[] | null;
    try {
      answers = (await pc.multicall({
        allowFailure: true,
        contracts: chunk.map((token) => ({
          address: token,
          abi: balanceAbi,
          functionName: "balanceOf" as const,
          args: [owner] as const,
        })),
      })) as readonly BalanceAnswer[];
    } catch {
      // The batch never landed. Null, NOT a skip: `foldBalances` turns it into
      // this chunk's tokens being reported as unreadable, and the other chunks
      // still answer. Losing them silently is how a portfolio comes out short
      // and confident.
      answers = null;
    }
    const folded = foldBalances(chunk, answers);
    folded.answered.forEach((raw, key) => answered.set(key, raw));
    unreadable.push(...folded.unreadable);
  }

  return {answered, unreadable, nativeUsdc6: await native};
}

/// The token list, minus the two things that must never be swept.
///
/// 🔴 THE USDC ERC-20 VIEW IS THE SAME BALANCE AS `nativeUsdc6`, AT A
/// DIFFERENT SCALE. 0x3600... is a 6dp window onto the native 18dp balance, one
/// balance exactly 1e12 apart, so sweeping it puts the owner's cash in the map
/// as a RAW figure AND in `nativeUsdc6` as a 6dp one - a portfolio that totals
/// both counts the same money twice, and the scale error is the one this repo
/// has paid for repeatedly. It is dropped rather than reported unreadable,
/// because it was not unreadable: it is answered, in the field that carries it.
///
/// Duplicates go too. Two entries for one token cost two external calls to
/// overwrite one map key, and a token appearing twice in `unreadable` would
/// overstate how much of the list went unchecked.
function dedupe(tokens: readonly Address[]): Address[] {
  const seen = new Set<string>();
  const out: Address[] = [];
  for (const token of tokens) {
    const key = token.toLowerCase();
    if (key === ARC.USDC.toLowerCase() || seen.has(key)) continue;
    seen.add(key);
    out.push(token);
  }
  return out;
}

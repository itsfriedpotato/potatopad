import type {Address} from "viem";

import {pricedUsdc6, type BoardEntry} from "@/lib/board";
import type {BalanceSweep} from "@/lib/portfolio/balances";

/* ------------------------------------------------------------------------- *
 * What a wallet holds, priced, out of a sweep somebody else performed.
 *
 * PURE, and split from the sweep for the reason every fold in this codebase is
 * split from its read: the arithmetic is where a portfolio goes wrong and none
 * of it needs a chain. A token whose contract never answered, a balance of
 * exactly zero, a token the board could price and one it could not - all four
 * are value-shaped problems, and all four have to behave the same way on every
 * render.
 *
 * 🔴 THE TOTAL IS NULL RATHER THAN SHORT. Cash is read separately from tokens
 * (`eth_getBalance` against a multicall) and either can fail on its own, so a
 * sum is only a sum when both halves arrived. A total that quietly drops the
 * cash leg is not a smaller number, it is a WRONG one, and it is wrong in the
 * direction a reader cannot detect: nothing on screen looks unusual about
 * $412.00 when the truth was $557.00. So the page gets a null and says which
 * half it lost.
 *
 * The token subtotal is NOT null under the same argument, and the difference is
 * that its failures are countable. `unreadable` says exactly how many contracts
 * declined to answer, so the subtotal is a floor with its own error bar printed
 * beside it, rather than a figure pretending to be complete.
 * ------------------------------------------------------------------------- */

export type Holding = {
  entry: BoardEntry;
  /// The balance in the token's own base units, exactly as the chain gave it.
  raw: bigint;
  /// The same balance in the 6dp USDC units every other figure on this pad uses.
  valueUsdc6: bigint;
};

export type Portfolio = {
  /// Non-zero holdings, most valuable first.
  ///
  /// A ZERO IS DROPPED, and it is dropped because it was ANSWERED. Every wallet
  /// holds none of nearly every launch; listing those rows would bury the four
  /// that matter under sixty that say nothing. What is not dropped is the fact
  /// that we asked - see `checked` - so a short list stays distinguishable from
  /// a short read.
  holdings: Holding[];
  /// The owner's own USDC, in 6dp. NULL, NEVER ZERO, when it could not be read:
  /// on Arc the gas token IS USDC, so this is the wallet's cash balance and
  /// printing $0.00 for a failed read is a lie about somebody's money.
  cashUsdc6: bigint | null;
  /// The launches, summed. A FLOOR when `unreadable` is non-zero.
  tokensUsdc6: bigint;
  /// Cash plus tokens, or null when the cash never arrived. See the note above.
  totalUsdc6: bigint | null;
  /// How many token contracts answered `balanceOf`, and how many did not. Both,
  /// because "you hold four things" means something different out of 62 asked
  /// than out of 62 asked with 20 unanswered.
  checked: number;
  unreadable: number;
};

/// Fold a sweep and the board that priced it into one portfolio.
///
/// The sweep is keyed by LOWERCASED address and the board's entries are
/// checksummed, which is the join that silently returns nothing if either side
/// forgets - so the lookup lowercases here rather than trusting the caller to
/// have done it.
///
/// A token in the sweep with no board entry is skipped rather than priced at
/// zero: the board is what knows the price, and a holding we cannot price is not
/// a holding worth nothing. Today the caller builds the token list FROM the
/// board so the case cannot arise; it is written for the day the list comes from
/// somewhere else, which is the day a `?? 0n` would start quietly zeroing real
/// money.
export function foldPortfolio(sweep: BalanceSweep, entries: readonly BoardEntry[]): Portfolio {
  const holdings: Holding[] = [];

  for (const entry of entries) {
    const raw = sweep.answered.get(entry.address.toLowerCase());
    if (raw === undefined || raw === 0n) continue;
    holdings.push({entry, raw, valueUsdc6: pricedUsdc6(entry, raw)});
  }

  // Value first, then symbol, so two dust rows worth the same 0.00 do not swap
  // places between renders. bigint subtraction cannot go into `sort`, which
  // wants a number and would round two large values to the same one.
  holdings.sort((a, b) =>
    a.valueUsdc6 === b.valueUsdc6
      ? a.entry.symbol.localeCompare(b.entry.symbol)
      : a.valueUsdc6 > b.valueUsdc6
        ? -1
        : 1
  );

  const tokensUsdc6 = holdings.reduce((sum, h) => sum + h.valueUsdc6, 0n);

  return {
    holdings,
    cashUsdc6: sweep.nativeUsdc6,
    tokensUsdc6,
    totalUsdc6: sweep.nativeUsdc6 === null ? null : sweep.nativeUsdc6 + tokensUsdc6,
    checked: sweep.answered.size,
    unreadable: sweep.unreadable.length,
  };
}

/// The addresses to sweep, out of a board.
///
/// Trivial, and here rather than inline at the call site so the page cannot
/// accidentally hand `balancesOf` a capped list: the argument for
/// {readAllLaunches} over `readBoard` is exactly that a portfolio built on the
/// newest 60 launches is silently short, and a one-line `.map` at the call site
/// is where that guarantee gets lost in a refactor.
export function sweepableTokens(entries: readonly BoardEntry[]): Address[] {
  return entries.map((e) => e.address);
}

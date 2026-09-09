/// Tests for a portfolio's three different kinds of nothing.
///
/// "You hold none of this", "this contract will not answer balanceOf" and "we
/// never got to ask" all arrive here as an absent number, and only the first is
/// a claim about somebody's money. The reference implementation this was lifted
/// from collapsed all three into "not in the map"; these pin them apart, because
/// the moment a page totals holdings or says how many tokens it checked, the
/// difference is the difference between a short portfolio and a wrong one.
///
/// NOTHING HERE OPENS A SOCKET. Every case worth testing is a value rather than
/// a chain: a token that reverts, a token answering something that is not a
/// uint, a batch that never lands, a truncated response. A live read cannot be
/// asked to produce any of them on demand, which is the whole argument for the
/// fold being a pure function the driver calls rather than a loop inside it.
import assert from "node:assert/strict";
import {describe, it} from "node:test";
import type {Address} from "viem";

import {ARC, toNative18, toUsdc6} from "../arc.js";
import {
  balancesOf,
  chunkTokens,
  foldBalances,
  BALANCE_CHUNK,
  type BalanceAnswer,
  type BalanceReader,
} from "./balances.js";

const OWNER = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4" as Address;

/// Token n, so a case can name the exact address it expects back.
const token = (n: number): Address =>
  `0x${BigInt(n).toString(16).padStart(40, "0")}` as Address;

/// A list of `n` distinct tokens, for the boundary cases.
const tokens = (n: number): Address[] => Array.from({length: n}, (_, i) => token(i + 1));

const answered = (result: unknown): BalanceAnswer => ({status: "success", result});
const reverted: BalanceAnswer = {status: "failure", error: new Error("execution reverted")};

describe("folding one batch of answers into balances", () => {
  it("keeps a balance under the lowercased token address", () => {
    const {answered: map} = foldBalances([token(1)], [answered(42n)]);
    assert.equal(map.get(token(1).toLowerCase()), 42n);
  });

  it("records an answered ZERO as a zero, because that is a real answer", () => {
    // The line the reference dropped with `if (bal > 0n)`. A token the owner
    // genuinely holds none of ANSWERED, and a caller that wants only holdings
    // filters it - but a caller counting how much of the list it managed to
    // check must not see it as a gap.
    const {answered: map, unreadable} = foldBalances([token(1)], [answered(0n)]);
    assert.equal(map.get(token(1).toLowerCase()), 0n);
    assert.equal(map.has(token(1).toLowerCase()), true);
    assert.deepEqual(unreadable, []);
  });

  it("🔴 leaves a REVERTING token out of the map entirely, never at zero", () => {
    // The whole reason `allowFailure` is on. A chain-wide list contains tokens
    // that revert on balanceOf, and recording one as a zero balance is a
    // statement about the owner's holdings that nothing supports.
    const bad = token(2);
    const {answered: map, unreadable} = foldBalances([token(1), bad], [answered(7n), reverted]);
    assert.equal(map.has(bad.toLowerCase()), false, "a revert is not a balance");
    assert.equal(map.get(bad.toLowerCase()), undefined);
    assert.notEqual(map.get(bad.toLowerCase()), 0n);
    assert.deepEqual(unreadable, [bad], "and it must be NAMED, or the gap is invisible");
    assert.equal(map.get(token(1).toLowerCase()), 7n, "one bad token takes nothing with it");
  });

  it("treats a success that is not a uint as unreadable rather than trusting it", () => {
    // A "successful" read can still fail to be a balance: an empty return, a
    // token whose balanceOf answers a string or a struct. Taking the status
    // alone would land `undefined` in a bigint-typed map and throw two layers
    // away, at the first piece of arithmetic.
    const {answered: map, unreadable} = foldBalances(
      [token(1), token(2), token(3)],
      [answered("0x"), answered(undefined), answered({not: "a balance"})],
    );
    assert.equal(map.size, 0);
    assert.deepEqual(unreadable, [token(1), token(2), token(3)]);
  });

  it("reports EVERY token of a batch that never landed, rather than skipping it", () => {
    // `null` is what the driver's catch hands in. A `continue` there - which is
    // what the reference does - loses the whole chunk with nothing said, and the
    // portfolio comes out short and confident.
    const batch = tokens(3);
    const {answered: map, unreadable} = foldBalances(batch, null);
    assert.equal(map.size, 0);
    assert.deepEqual(unreadable, batch);
  });

  it("counts the tail of a TRUNCATED response as unreadable, not as absent", () => {
    // A response shorter than the batch is a malformed answer, and zipping the
    // two would silently drop the tokens that fell off the end.
    const {answered: map, unreadable} = foldBalances(tokens(3), [answered(1n)]);
    assert.deepEqual([...map.keys()], [token(1).toLowerCase()]);
    assert.deepEqual(unreadable, [token(2), token(3)]);
  });

  it("says nothing at all about an empty batch", () => {
    const {answered: map, unreadable} = foldBalances([], []);
    assert.equal(map.size, 0);
    assert.deepEqual(unreadable, []);
  });
});

describe("chunking, where an off-by-one is invisible until the list grows", () => {
  const shape = (n: number, size?: number) => chunkTokens(tokens(n), size).map((c) => c.length);

  it("puts an exactly-full list in ONE batch, with no empty batch after it", () => {
    // The boundary. An empty trailing batch is a round trip that asks nothing,
    // which lib/board.ts skips phases specifically to avoid.
    assert.deepEqual(shape(BALANCE_CHUNK), [BALANCE_CHUNK]);
    assert.deepEqual(shape(BALANCE_CHUNK - 1), [BALANCE_CHUNK - 1]);
    assert.deepEqual(shape(BALANCE_CHUNK + 1), [BALANCE_CHUNK, 1]);
    assert.deepEqual(shape(BALANCE_CHUNK * 2), [BALANCE_CHUNK, BALANCE_CHUNK]);
    assert.deepEqual(shape(BALANCE_CHUNK * 2 + 1), [BALANCE_CHUNK, BALANCE_CHUNK, 1]);
  });

  it("asks nothing for an empty list", () => {
    assert.deepEqual(chunkTokens([]), []);
  });

  it("loses no token and reorders none of them", () => {
    // The property that matters more than the batch sizes: the batches
    // reassemble into exactly the list that went in.
    const list = tokens(BALANCE_CHUNK * 2 + 7);
    assert.deepEqual(chunkTokens(list).flat(), list);
  });

  it("refuses to hang on a non-positive size", () => {
    // A caller's bug, and the loop it would otherwise produce never terminates.
    // A page frozen forever is a far worse way to find out than a batch of one.
    assert.deepEqual(shape(3, 0), [1, 1, 1]);
    assert.deepEqual(shape(3, -5), [1, 1, 1]);
  });

  it("🔴 does not swallow the whole list when the size is NaN", () => {
    // The QUIETER half of the same caller bug, and the one a `< 1` guard misses:
    // NaN fails every comparison, so it slips past "below one" and `i += NaN`
    // makes the first loop test false. The list comes back as ONE EMPTY BATCH -
    // the sweep then reports no balances and no gaps either, which reads on
    // screen as "you hold nothing" for somebody whose tokens were never asked
    // about. `Number(process.env.SOMETHING_UNSET)` is NaN, so this is a config
    // typo away rather than hypothetical.
    assert.deepEqual(shape(3, Number.NaN), [1, 1, 1]);
    assert.deepEqual(chunkTokens(tokens(3), Number.NaN).flat(), tokens(3), "no token is dropped");
  });

  it("terminates on an infinite size, in one batch", () => {
    // The other end of the same guard: `Infinity` is a legitimate way to say "do
    // not chunk", and it must not become a batch of one per token.
    assert.deepEqual(shape(3, Number.POSITIVE_INFINITY), [3]);
  });
});

/* -------------------------------------------------------------------------- */

/// A client that answers `balanceOf` from a table and `getBalance` with one
/// number, and RECORDS what it was asked - which is the only way to assert that
/// something was never asked for at all.
function reader(opts: {
  balances?: Record<string, bigint | "revert">;
  rejectBatch?: (n: number) => boolean;
  native?: bigint | "fail";
}): BalanceReader & {asked: () => Address[]} {
  const asked: Address[] = [];
  let batch = -1;
  const impl = {
    asked: () => asked,
    async getBalance() {
      if (opts.native === "fail" || opts.native === undefined) {
        throw new Error("the endpoint refused eth_getBalance");
      }
      return opts.native;
    },
    async multicall({contracts}: {contracts: readonly {address: Address}[]}) {
      batch += 1;
      // The batch never lands. Not one entry failing - the whole request.
      if (opts.rejectBatch?.(batch)) throw new Error("batch exceeded the eth_call gas cap");
      return contracts.map((c) => {
        asked.push(c.address);
        const v = opts.balances?.[c.address.toLowerCase()];
        if (v === undefined || v === "revert") return reverted;
        return answered(v);
      });
    },
  };
  // viem's client types are generic over the ABI at every call site, which a
  // hand-written fake cannot satisfy without re-deriving them.
  return impl as unknown as BalanceReader & {asked: () => Address[]};
}

describe("sweeping one owner's balances", () => {
  it("loses only the batch that failed, and names what it lost", () => {
    // The blast radius {BALANCE_CHUNK} defines. One oversized or refused request
    // must cost its own tokens and nothing else - the alternative is a portfolio
    // that shows nothing because one request out of four was unlucky.
    const list = tokens(BALANCE_CHUNK + 1);
    const last = list[BALANCE_CHUNK]!;
    return balancesOf(reader({balances: {[last.toLowerCase()]: 5n}, rejectBatch: (n) => n === 0}), OWNER, list).then(
      (sweep) => {
        assert.equal(sweep.answered.get(last.toLowerCase()), 5n);
        assert.equal(sweep.unreadable.length, BALANCE_CHUNK);
        assert.equal(
          sweep.unreadable.includes(last),
          false,
          "the batch that answered must not be reported as a gap",
        );
      },
    );
  });

  it("keeps a reverting token out of the holdings and in the gaps", async () => {
    const good = token(1);
    const bad = token(2);
    const sweep = await balancesOf(
      reader({balances: {[good.toLowerCase()]: 9n, [bad.toLowerCase()]: "revert"}}),
      OWNER,
      [good, bad],
    );
    assert.equal(sweep.answered.get(good.toLowerCase()), 9n);
    assert.equal(sweep.answered.has(bad.toLowerCase()), false);
    assert.deepEqual(sweep.unreadable, [bad]);
  });

  it("reports the native balance in 6dp, and never the raw 18dp figure", () => {
    // 🔴 ONE BALANCE, TWO SCALES, EXACTLY 1e12 APART. On Arc the gas token
    // IS USDC. Reporting the native number unconverted overstates the owner's
    // cash by a factor of a trillion, and it looks entirely plausible on screen.
    const native18 = 1_234_567_891_234_567_890_123n;
    return balancesOf(reader({native: native18}), OWNER, []).then((sweep) => {
      assert.equal(sweep.nativeUsdc6, 1_234_567_891n, "$1,234.567891");
      assert.notEqual(sweep.nativeUsdc6, native18);
    });
  });

  it("reports a native balance it could not read as null, never as zero", async () => {
    // lib/wallet.tsx: "a failed read is not a statement that the account is
    // empty, and printing $0.00 for one is a lie about somebody's money."
    const sweep = await balancesOf(reader({native: "fail"}), OWNER, []);
    assert.equal(sweep.nativeUsdc6, null);
    assert.notEqual(sweep.nativeUsdc6, 0n);
  });

  it("🔴 never sweeps the USDC ERC-20 view, which is the native balance again", async () => {
    // 0x3600... is a 6dp window onto the same balance `nativeUsdc6` carries.
    // Sweeping it puts the owner's cash in the map as a raw figure AND in the
    // native field as a 6dp one, and anything totalling both counts it twice.
    const usdc = ARC.USDC as Address;
    const other = token(1);
    const client = reader({native: 5_000_000_000_000_000_000n, balances: {[other.toLowerCase()]: 1n}});
    const sweep = await balancesOf(client, OWNER, [usdc, other]);
    assert.deepEqual(client.asked(), [other], "it must not be asked for at all");
    assert.equal(sweep.answered.has(usdc.toLowerCase()), false);
    assert.equal(
      sweep.unreadable.includes(usdc),
      false,
      "and it is not a gap either - it is answered, in nativeUsdc6",
    );
    assert.equal(sweep.nativeUsdc6, 5_000_000n);
  });

  it("asks about a token listed twice only once", async () => {
    // Two entries for one token are two external calls to overwrite one map key,
    // and the token would appear twice in `unreadable`, overstating how much of
    // the list went unchecked.
    const dup = token(1);
    const client = reader({balances: {}});
    const sweep = await balancesOf(client, OWNER, [dup, dup, dup]);
    assert.deepEqual(client.asked(), [dup]);
    assert.deepEqual(sweep.unreadable, [dup]);
  });

  it("says nothing rather than throwing when it was handed no tokens", async () => {
    const sweep = await balancesOf(reader({native: 0n}), OWNER, []);
    assert.equal(sweep.answered.size, 0);
    assert.deepEqual(sweep.unreadable, []);
    // A genuine zero from a genuine read. Distinct from the null above.
    assert.equal(sweep.nativeUsdc6, 0n);
  });
});

describe("the 6dp / 18dp scale, which this repo has paid for repeatedly", () => {
  it("converts in the direction its name says", () => {
    // Asserted separately in each direction rather than only as a round trip: a
    // pair of no-op functions round-trips perfectly and is wrong by 1e12 in
    // every actual use.
    assert.equal(toUsdc6(2_000_000_000_000_000_000n), 2_000_000n, "2 USDC at 18dp is 2 USDC at 6dp");
    assert.equal(toNative18(2_000_000n), 2_000_000_000_000_000_000n);
  });

  it("FLOORS going down, so the trip back is not the number that set out", () => {
    // The direction that loses information, and the reason a portfolio must
    // carry the 6dp figure rather than recomputing it from a rounded one.
    const dust = 1_500_000_000_000n + 999n;
    assert.equal(toUsdc6(dust), 1n);
    assert.notEqual(toNative18(toUsdc6(dust)), dust);
    // Sub-micro-dollar dust is a real zero at 6dp, and it is still not nothing.
    assert.equal(toUsdc6(999_999_999_999n), 0n);
  });
});

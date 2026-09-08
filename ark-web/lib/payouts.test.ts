import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {toEventSelector} from "viem";

import {
  CLAIMED_TOPIC,
  PAGE_BLOCKS,
  PAID_TOPIC,
  PRINCIPAL_ADDED_TOPIC,
  planPages,
  portalFloor,
  sumByCurrency,
  sumPrincipal,
  type LogRow,
} from "./payouts";

/* --------------------------------------------------------------------------- *
 * The arithmetic behind "how much has this launch actually paid".
 *
 * WHAT THIS FILE IS DEFENDING. The figure `lib/payouts.ts` produces is a sum
 * over eighteen `eth_getLogs` pages and rising, and EVERY way of getting it
 * wrong produces a plausible dollar amount rather than an error:
 *
 *   - a page boundary that overlaps counts a payment twice
 *   - a page boundary that gaps drops one
 *   - a currency test that is backwards adds an 18dp token amount into a 6dp
 *     dollar total, which is the 1e12 error this codebase names in five files
 *   - a topic typed by hand matches nothing at all and returns a confident zero
 *
 * None of those can be seen by looking at the card. They can be seen here.
 *
 * NO NETWORK. Everything below is a pure function fed rows shaped like the ones
 * `eth_getLogs` returns; the rows in the currency tests are the REAL amounts off
 * $LOCK's splitter, read on 2026-09-08, so the expected total is a figure that
 * was measured rather than invented.
 * --------------------------------------------------------------------------- */

const USDC = "0x3600000000000000000000000000000000000000";
const LOCK = "0x7c21679715476d5e6d64be0cf868e21787f35e29";

const topicFor = (a: string) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
const word = (n: bigint) => n.toString(16).padStart(64, "0");

let nextTx = 0;
function paidRow(currency: string, amount: bigint, tx?: string): LogRow {
  return {
    topics: [PAID_TOPIC, topicFor("0x00000000000000000000000000000000000000ff"), topicFor(currency)],
    data: "0x" + word(amount),
    // A distinct hash per row unless the caller pins one, so the default is the
    // one-payment-per-row case and a shared hash has to be asked for.
    transactionHash: tx ?? "0x" + (++nextTx).toString(16).padStart(64, "0"),
  };
}

/* ---------------------------------- topics -------------------------------- */

describe("event topics", () => {
  /// The constants are hardcoded because this module has no ABI to hash at
  /// runtime, and a hardcoded topic that matches nothing returns ZERO rather
  /// than an error - the failure mode `lib/launchDates.ts` documents having
  /// shipped. This recomputes them from the signatures.
  it("are the keccak of the signatures they claim to be", () => {
    assert.equal(PAID_TOPIC, toEventSelector("Paid(address,address,uint256)"));
    assert.equal(CLAIMED_TOPIC, toEventSelector("Claimed(address,address,uint256)"));
    assert.equal(
      PRINCIPAL_ADDED_TOPIC,
      toEventSelector("PrincipalAdded(uint128,uint128,uint256,uint256)")
    );
  });

  it("keeps Paid and Claimed distinct, because both are summed together", () => {
    assert.notEqual(PAID_TOPIC, CLAIMED_TOPIC);
  });

  /// 🔴 THE HAZARD, WRITTEN DOWN AS AN ASSERTION. `ArgusV4RewardTracker`
  /// declares `Paid(address indexed user, address indexed destination, uint256)`
  /// - identical types, therefore an identical topic0, with `destination` where
  /// the splitter puts `currency`. The only thing separating a creator's tax
  /// total from a tracker's dividend payouts is the `address` filter on every
  /// request. If this ever stops being true, the reason for that filter has
  /// changed and somebody needs to know.
  it("collides with the reward tracker's own Paid, which is why every filter is address-pinned", () => {
    assert.equal(PAID_TOPIC, toEventSelector("Paid(address,address,uint256)"));
  });
});

/* --------------------------------- paging --------------------------------- */

describe("planPages", () => {
  it("stays inside Arc's 10,000-block eth_getLogs cap", () => {
    assert.ok(PAGE_BLOCKS <= 10_000n, "a page must fit inside the request cap");
    for (const [lo, hi] of planPages(0n, 100_000n)) {
      assert.ok(hi - lo + 1n <= 10_000n, `page ${lo}-${hi} spans more than the cap`);
    }
  });

  it("covers the span exactly once - no gap, no overlap", () => {
    const pages = planPages(1_000n, 40_000n);
    assert.equal(pages[0][0], 1_000n);
    assert.equal(pages[pages.length - 1][1], 40_000n);
    for (let i = 1; i < pages.length; i++) {
      // Contiguous. A `+2` here drops a block and a `+0` counts one twice, and
      // either renders as a believable dollar figure.
      assert.equal(pages[i][0], pages[i - 1][1] + 1n, "pages must abut exactly");
    }
  });

  it("clamps the final page to the head rather than asking past it", () => {
    const pages = planPages(0n, 5n);
    assert.deepEqual(pages, [[0n, 5n]]);
  });

  it("returns nothing when there is nothing new to walk", () => {
    // The warm case: coveredTo is already the head, so `coveredTo + 1 > head`.
    assert.deepEqual(planPages(101n, 100n), []);
  });

  it("walks a single block span", () => {
    assert.deepEqual(planPages(7n, 7n), [[7n, 7n]]);
  });
});

/* -------------------------------- currency -------------------------------- */

describe("sumByCurrency", () => {
  /// The twelve `Paid` amounts $LOCK's splitter emitted for its creator between
  /// blocks 19,714,022 and 19,814,569, read off the chain on 2026-09-08. They
  /// total 197,803,814 six-decimal units - $197.803814 - which is also what that
  /// launch's reward tracker reports as `totalDeposited`, the 50/50 creator and
  /// dividend split of the same stream.
  const LOCK_CREATOR_PAYMENTS = [
    18_754_735n, 18_726_423n, 18_698_568n, 18_673_256n, 18_918_690n, 18_898_027n,
    18_910_896n, 18_538_119n, 18_627_863n, 14_250_129n, 5_711_122n, 9_095_986n,
  ];

  it("sums the real payment history of a live launch", () => {
    const sums = sumByCurrency(
      LOCK_CREATOR_PAYMENTS.map((a) => paidRow(USDC, a)),
      USDC
    );
    assert.equal(sums.quote6, 197_803_814n);
    assert.equal(sums.token18, 0n);
    // Twelve distinct transactions, one per crank, all paying in USDC only.
    assert.equal(sums.payments, 12);
  });

  /// 🔴 THE TRUNCATION THIS WHOLE MODULE EXISTS TO PREVENT, AS A TEST. A
  /// walk that starts at the last two pages of the splitter's life sees the last
  /// two payments and reports $14.807108 - a number with nothing wrong with its
  /// appearance, and a fourteenth of the truth. It is recorded here so that the
  /// gap between a short walk and a whole one is a fact in the suite rather than
  /// a paragraph in a comment.
  it("shows what a short walk costs: the last two rows are 7% of the total", () => {
    const short = sumByCurrency(
      LOCK_CREATOR_PAYMENTS.slice(-2).map((a) => paidRow(USDC, a)),
      USDC
    );
    assert.equal(short.quote6, 14_807_108n);
    assert.ok(short.quote6 * 10n < 197_803_814n);
  });

  it("keeps the 6dp quote leg and the 18dp token leg in separate buckets", () => {
    // Adding these would be the 1e12 error: one whole token counted as a
    // million dollars.
    const sums = sumByCurrency([paidRow(USDC, 5_000_000n), paidRow(LOCK, 10n ** 18n)], USDC);
    assert.equal(sums.quote6, 5_000_000n);
    assert.equal(sums.token18, 10n ** 18n);
  });

  it("matches the currency case-insensitively", () => {
    // `eth_getLogs` returns lowercase topics and ARC.USDC is checksum-cased.
    const sums = sumByCurrency([paidRow(USDC.toLowerCase(), 7n)], USDC.toUpperCase());
    assert.equal(sums.quote6, 7n);
  });

  it("skips a row with no currency or no data rather than counting it as zero", () => {
    const sums = sumByCurrency(
      [{topics: [PAID_TOPIC], data: "0x" + word(9n)}, {topics: [PAID_TOPIC, "0x0", topicFor(USDC)], data: "0x"}],
      USDC
    );
    assert.equal(sums.quote6, 0n);
    assert.equal(sums.token18, 0n);
  });

  it("reads only the first data word, so an event with extra words cannot inflate a total", () => {
    const sums = sumByCurrency(
      [{topics: [PAID_TOPIC, topicFor(USDC), topicFor(USDC)], data: "0x" + word(3n) + word(999n)}],
      USDC
    );
    assert.equal(sums.quote6, 3n);
  });

  it("counts a crank that paid BOTH currencies as one payment, not two", () => {
    // 🔴 MEASURED, NOT IMAGINED. The treasury on $LOCK's
    // splitter is paid in USDC and in LOCK by the same crank, and its real
    // history on 2026-09-08 is 26 `Paid` rows across 13 transactions. Counting
    // rows would tell that reader they had been paid twice as often as they
    // were.
    const sums = sumByCurrency(
      [paidRow(USDC, 5n, "0xaa"), paidRow(LOCK, 7n, "0xaa"), paidRow(USDC, 9n, "0xbb")],
      USDC
    );
    assert.equal(sums.payments, 2);
    assert.equal(sums.quote6, 14n);
    assert.equal(sums.token18, 7n);
  });

  it("matches transaction hashes case-insensitively", () => {
    const sums = sumByCurrency([paidRow(USDC, 1n, "0xAB"), paidRow(USDC, 1n, "0xab")], USDC);
    assert.equal(sums.payments, 1);
  });

  it("counts an untagged row as its own payment rather than dropping it", () => {
    // Over-counting how OFTEN somebody was paid is a smaller lie than losing
    // the money, so a row with no hash still contributes its amount.
    const sums = sumByCurrency([{topics: [PAID_TOPIC, topicFor(USDC), topicFor(USDC)], data: "0x" + word(4n)}], USDC);
    assert.equal(sums.payments, 1);
    assert.equal(sums.quote6, 4n);
  });

  it("is zero on an empty page, and zero is a real answer", () => {
    // The distinction the caller draws: this is "read it, found nothing", which
    // is different from the null a partial walk returns.
    assert.deepEqual(sumByCurrency([], USDC), {quote6: 0n, token18: 0n, payments: 0});
  });
});

/* -------------------------------- principal ------------------------------- */

describe("sumPrincipal", () => {
  const row = (before: bigint, after: bigint, quote6: bigint, token18: bigint): LogRow => ({
    topics: [PRINCIPAL_ADDED_TOPIC],
    data: "0x" + word(before) + word(after) + word(quote6) + word(token18),
  });

  it("counts the amounts of a mint that actually grew the position", () => {
    const sums = sumPrincipal([row(100n, 150n, 4_000_000n, 2n * 10n ** 18n)]);
    assert.equal(sums.quote6, 4_000_000n);
    assert.equal(sums.token18, 2n * 10n ** 18n);
  });

  /// The measured delta is the whole reason the LOCKER's event is read rather
  /// than the splitter's `PrincipalDelivered` self-report. A row claiming to
  /// have delivered money into a position whose liquidity did not move is a row
  /// whose amounts describe nothing.
  it("ignores a row whose liquidity did not move, however it accounts for itself", () => {
    const nil = {quote6: 0n, token18: 0n, payments: 0};
    assert.deepEqual(sumPrincipal([row(100n, 100n, 4_000_000n, 5n)]), nil);
    assert.deepEqual(sumPrincipal([row(100n, 99n, 4_000_000n, 5n)]), nil);
  });

  it("adds several mints", () => {
    const sums = sumPrincipal([row(0n, 10n, 1n, 2n), row(10n, 20n, 3n, 4n)]);
    assert.deepEqual(sums, {quote6: 4n, token18: 6n, payments: 2});
  });

  it("skips a truncated event rather than decoding garbage out of it", () => {
    assert.deepEqual(sumPrincipal([{topics: [PRINCIPAL_ADDED_TOPIC], data: "0x" + word(1n)}]), {
      quote6: 0n,
      token18: 0n,
      payments: 0,
    });
  });
});

/* ---------------------------------- floor --------------------------------- */

describe("portalFloor", () => {
  /// Every live Portal needs one, because a walk with no floor reports nothing
  /// at all - which is the right answer, and a silent one. A Portal added to
  /// `DEPLOYED_PORTALS` without a block here would quietly turn the lifetime
  /// figure off for every token it launched.
  it("knows the bonded hooked Portal, which is where every new launch goes", () => {
    assert.equal(portalFloor("0xa36c443A797771Df82533B8B4A86F0AFfd970862"), 19_690_658n);
  });

  it("is case-insensitive, because a Portal address arrives checksummed", () => {
    assert.equal(
      portalFloor("0xa36c443a797771df82533b8b4a86f0affd970862"),
      portalFloor("0xa36c443A797771Df82533B8B4A86F0AFfd970862")
    );
  });

  it("answers null for an address it does not know, rather than a guess", () => {
    assert.equal(portalFloor("0x0000000000000000000000000000000000000001"), null);
  });
});

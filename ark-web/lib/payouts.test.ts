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
const ARGUS = "0xeCe5cA8bf9220718E5727754026757512212cb3c";
/// A stand-in for a launch quoted in ARGUS, like BABYARGUS.
const BABY = "0xbab1000000000000000000000000000000000001";

/// $LOCK's splitter: quoted in USDC, paying USDC and LOCK.
const ON_USDC = {quote: USDC, token: LOCK};
/// A Portal #6 launch quoted in ARGUS.
const ON_ARGUS = {quote: ARGUS, token: BABY};
const NOTHING = {usdc6: 0n, quoteRaw: 0n, token18: 0n, unrecognized: 0, payments: 0};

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
      ON_USDC
    );
    assert.equal(sums.usdc6, 197_803_814n);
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
      ON_USDC
    );
    assert.equal(short.usdc6, 14_807_108n);
    assert.ok(short.usdc6 * 10n < 197_803_814n);
  });

  it("keeps the 6dp quote leg and the 18dp token leg in separate buckets", () => {
    // Adding these would be the 1e12 error: one whole token counted as a
    // million dollars.
    const sums = sumByCurrency([paidRow(USDC, 5_000_000n), paidRow(LOCK, 10n ** 18n)], ON_USDC);
    assert.equal(sums.usdc6, 5_000_000n);
    assert.equal(sums.token18, 10n ** 18n);
  });

  it("matches the currency case-insensitively", () => {
    // `eth_getLogs` returns lowercase topics, while ARC.USDC and a launch
    // record's quote and token come back checksum-cased.
    const sums = sumByCurrency([paidRow(USDC.toLowerCase(), 7n), paidRow(ARGUS.toLowerCase(), 8n)], {
      quote: ARGUS.toUpperCase().replace("0X", "0x"),
      token: LOCK.toUpperCase().replace("0X", "0x"),
    });
    assert.equal(sums.usdc6, 7n);
    assert.equal(sums.quoteRaw, 8n);
  });

  it("skips a row with no currency or no data rather than counting it as zero", () => {
    const sums = sumByCurrency(
      [{topics: [PAID_TOPIC], data: "0x" + word(9n)}, {topics: [PAID_TOPIC, "0x0", topicFor(USDC)], data: "0x"}],
      ON_USDC
    );
    assert.equal(sums.usdc6, 0n);
    assert.equal(sums.token18, 0n);
  });

  it("reads only the first data word, so an event with extra words cannot inflate a total", () => {
    const sums = sumByCurrency(
      [{topics: [PAID_TOPIC, topicFor(USDC), topicFor(USDC)], data: "0x" + word(3n) + word(999n)}],
      ON_USDC
    );
    assert.equal(sums.usdc6, 3n);
  });

  it("counts a crank that paid BOTH currencies as one payment, not two", () => {
    // 🔴 MEASURED, NOT IMAGINED. The treasury on $LOCK's
    // splitter is paid in USDC and in LOCK by the same crank, and its real
    // history on 2026-09-08 is 26 `Paid` rows across 13 transactions. Counting
    // rows would tell that reader they had been paid twice as often as they
    // were.
    const sums = sumByCurrency(
      [paidRow(USDC, 5n, "0xaa"), paidRow(LOCK, 7n, "0xaa"), paidRow(USDC, 9n, "0xbb")],
      ON_USDC
    );
    assert.equal(sums.payments, 2);
    assert.equal(sums.usdc6, 14n);
    assert.equal(sums.token18, 7n);
  });

  it("matches transaction hashes case-insensitively", () => {
    const sums = sumByCurrency([paidRow(USDC, 1n, "0xAB"), paidRow(USDC, 1n, "0xab")], ON_USDC);
    assert.equal(sums.payments, 1);
  });

  it("counts an untagged row as its own payment rather than dropping it", () => {
    // Over-counting how OFTEN somebody was paid is a smaller lie than losing
    // the money, so a row with no hash still contributes its amount.
    const sums = sumByCurrency([{topics: [PAID_TOPIC, topicFor(USDC), topicFor(USDC)], data: "0x" + word(4n)}], ON_USDC);
    assert.equal(sums.payments, 1);
    assert.equal(sums.usdc6, 4n);
  });

  it("is zero on an empty page, and zero is a real answer", () => {
    // The distinction the caller draws: this is "read it, found nothing", which
    // is different from the null a partial walk returns.
    assert.deepEqual(sumByCurrency([], ON_USDC), NOTHING);
  });
});

describe("sumByCurrency, three currencies", () => {
  /// 5,723.58 ARGUS: the creator share the BABYARGUS fee-path simulation
  /// accrued and `claim` paid (SPEC_QUOTE_AUTO_ADMISSION.md 8.1).
  const ARGUS_PAID = 5_723_580_000_000_000_000_000n;

  it("puts a Portal #6 ARGUS launch's quote leg in ARGUS, never in the token or in dollars", () => {
    const sums = sumByCurrency([paidRow(ARGUS, ARGUS_PAID), paidRow(BABY, 10n ** 18n)], ON_ARGUS);
    assert.equal(sums.quoteRaw, ARGUS_PAID);
    assert.equal(sums.token18, 10n ** 18n);
    assert.equal(sums.usdc6, 0n);
  });

  it("is the bug it replaces: the old rule summed ARGUS into the token's bucket", () => {
    // "Anything that is not the quote is the token", with USDC as the quote,
    // which is what readPaidTo passed for every launch.
    const oldRule = (rows: LogRow[]) =>
      rows.reduce((n, r) => ("0x" + r.topics![2].slice(26) === USDC ? n : n + BigInt(r.data!.slice(0, 66))), 0n);
    assert.equal(oldRule([paidRow(ARGUS, ARGUS_PAID)]), ARGUS_PAID, "ARGUS counted as the launched token");
    assert.equal(sumByCurrency([paidRow(ARGUS, ARGUS_PAID)], ON_ARGUS).token18, 0n);
  });

  it("keeps Portal #7's USDC, the ARGUS quote and the token apart on one launch", () => {
    // A launch quoted in ARGUS whose splitter converts to USDC, plus a stale
    // route's in-kind ARGUS payout and a token leg, in one crank and another.
    const sums = sumByCurrency(
      [
        paidRow(USDC, 12_500_000n, "0x01"),
        paidRow(ARGUS, ARGUS_PAID, "0x02"),
        paidRow(BABY, 3n * 10n ** 18n, "0x02"),
      ],
      ON_ARGUS
    );
    assert.deepEqual(sums, {usdc6: 12_500_000n, quoteRaw: ARGUS_PAID, token18: 3n * 10n ** 18n, unrecognized: 0, payments: 2});
  });

  it("counts a currency it cannot name and sums it nowhere", () => {
    const stranger = "0x4444444444444444444444444444444444444444";
    const sums = sumByCurrency([paidRow(stranger, 99n), paidRow(USDC, 1n)], ON_USDC);
    assert.equal(sums.unrecognized, 1);
    assert.equal(sums.usdc6, 1n);
    assert.equal(sums.token18, 0n, "not folded into the token, the way the old rule did");
    assert.equal(sums.quoteRaw, 0n);
  });

  it("puts USDC in dollars even when a launch names USDC as its quote", () => {
    const sums = sumByCurrency([paidRow(USDC, 5n)], ON_USDC);
    assert.equal(sums.usdc6, 5n);
    assert.equal(sums.quoteRaw, 0n, "a USDC launch has no second quote bucket");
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
    assert.equal(sums.usdc6, 4_000_000n);
    assert.equal(sums.token18, 2n * 10n ** 18n);
  });

  /// The measured delta is the whole reason the LOCKER's event is read rather
  /// than the splitter's `PrincipalDelivered` self-report. A row claiming to
  /// have delivered money into a position whose liquidity did not move is a row
  /// whose amounts describe nothing.
  it("ignores a row whose liquidity did not move, however it accounts for itself", () => {
    assert.deepEqual(sumPrincipal([row(100n, 100n, 4_000_000n, 5n)]), NOTHING);
    assert.deepEqual(sumPrincipal([row(100n, 99n, 4_000_000n, 5n)]), NOTHING);
  });

  it("adds several mints", () => {
    const sums = sumPrincipal([row(0n, 10n, 1n, 2n), row(10n, 20n, 3n, 4n)]);
    assert.deepEqual(sums, {...NOTHING, usdc6: 4n, token18: 6n, payments: 2});
  });

  it("skips a truncated event rather than decoding garbage out of it", () => {
    assert.deepEqual(sumPrincipal([{topics: [PRINCIPAL_ADDED_TOPIC], data: "0x" + word(1n)}]), NOTHING);
  });

  it("keeps the quote leg in the quote's own units when the quote is not USDC", () => {
    const sums = sumPrincipal([row(0n, 10n, 410_670_000_000_000_000_000n, 2n)], ARGUS);
    assert.equal(sums.quoteRaw, 410_670_000_000_000_000_000n, "410.67 ARGUS, the simulated principal add");
    assert.equal(sums.usdc6, 0n);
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

// Release A separates actual withdrawals from older automatic pushes.
it('withdrawal totals exclude automatic Paid, preserve all asset scales and refuse malformed evidence',async()=>{
 const {sumClaimWithdrawals,CLAIMED_TOPIC,PAID_TOPIC}=await import('./payouts');
 const {toEventSelector}=await import('viem');
 const quote='0x'+'1'.repeat(40),token='0x'+'2'.repeat(40);
 const word=(n:bigint)=>'0x'+n.toString(16).padStart(64,'0');
 const row=(topic:string,currency:string,n:bigint)=>({topics:[topic,word(0n),'0x'+currency.slice(2).padStart(64,'0')],data:word(n),transactionHash:'tx'});
 const sums=sumClaimWithdrawals([row(PAID_TOPIC,quote,100n),row(CLAIMED_TOPIC,quote,7n),row(CLAIMED_TOPIC,token,9n)],{quote,token,splitter:true});
 assert.equal(sums.quoteRaw,7n);assert.equal(sums.token18,9n);assert.equal(sums.payments,1);
 assert.equal(sumClaimWithdrawals([{topics:[CLAIMED_TOPIC],data:'0x'}],{quote,token,splitter:true}).unrecognized,1);
 const legacy=sumClaimWithdrawals([{topics:[toEventSelector('QuoteClaimed(address,uint256)')],data:word(1000000000001n)}],{quote,token,splitter:false});
 assert.equal(legacy.nativeUsdc18,1000000000001n,'native sub-micro-USDC precision is preserved');
});

/// PRICING A QUOTE ASSET AT A BLOCK, AND NEVER AT HEAD.
///
/// 🔴 WHAT THIS SUITE IS ACTUALLY DEFENDING. `argus_fills.usdc6` is dollars, and
/// seven Portal #6 launches trade against 18dp ARGUS, so their quote leg has to
/// be composed rather than stored. The rate that composes it is the only place a
/// dishonest number can enter: read at head and applied to a three-week-old
/// fill, it is "converting history at today's rate", and that is not a rounding
/// difference here. Measured on chain 2026-09-13, ARGUS was $0.00047 at block
/// 20,258,435 and $0.00194 at block 20,683,668 - a factor of 4.1 across the span
/// these launches live in.
///
/// THE FIXTURES ARE REAL LOGS, CAPTURED FROM `rpc.arc-scan.org` ON 2026-09-13,
/// and they were chosen for one property that no synthetic pair would have had:
/// the BABYARGUS swap and one of the ARGUS swaps pricing it are in the SAME
/// BLOCK and the SAME TRANSACTION - somebody bought ARGUS at log 17 and spent it
/// on BABYARGUS at log 22. So the block-wide log ordering this module searches on
/// is exercised by something that really happened rather than by a case invented
/// to fit the code.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {USDC_QUOTE} from "../../lib/quotePricing";
import {decodeTradePage, priceWadFromLegs, type TradeLog, type TradeVenue} from "../../lib/trades";
import {
  PoolQuoteResolver,
  composeQuoteLeg,
  quotePriceAt,
  sortQuotePoints,
  usdcResolver,
  type QuotePoint,
} from "./quoteSeries";

const ARGUS = "0xece5ca8bf9220718e5727754026757512212cb3c" as const;
const ARGUS_POOL = "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02" as const;

/// ARGUS's own v3 pool. 🔴 `tokenIsToken0` IS FALSE, READ FROM ARGUS'S LAUNCH
/// RECORD (word 3) AND NOT GUESSED: ARGUS sorts ABOVE Arc USDC. Flipped, the
/// decoder takes the dollar leg for the ARGUS leg and every price below moves by
/// the square of the error without throwing.
const ARGUS_VENUE: TradeVenue = {
  kind: "v3",
  pool: ARGUS_POOL,
  tokenIsToken0: false,
  decimals: 18,
};

/// ARGUS sold at block 20,675,338, log 13. $0.0021256887 per ARGUS.
const ARGUS_EARLIER: TradeLog = {
  address: ARGUS_POOL,
  topics: [
    "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
    "0x00000000000000000000000053bf6b0684ec7ef91e1387da3d1a1769bc5a6f77",
    "0x000000000000000000000000919c548ea8a779e0e551ef35f6aba65565b140a7",
  ],
  data:
    "0x" +
    "fffffffffffffffffffffffffffffffffffffffffffffffffffffffff9f52be2" +
    "000000000000000000000000000000000000000000000a1940452c5c31075235" +
    "000000000000000000000000000000000149799717967b6917f812f73565b026" +
    "0000000000000000000000000000000000000000000000001c1a7b8b4e123806" +
    "000000000000000000000000000000000000000000000000000000000005276d",
  blockNumber: "0x13b7b0a",
  blockTimestamp: "0x6aa6c930",
  transactionHash: "0x88a66eb2892f0df3f636bb3b28a5bbca647458363819c34886ba1b9e8a76f14a",
  logIndex: "0xd",
};

/// ARGUS bought at block 20,675,349, log 17, in the SAME TRANSACTION as the
/// BABYARGUS swap below. $0.0021682051 per ARGUS.
const ARGUS_SAME_BLOCK: TradeLog = {
  address: ARGUS_POOL,
  topics: [
    "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
    "0x00000000000000000000000053bf6b0684ec7ef91e1387da3d1a1769bc5a6f77",
    "0x000000000000000000000000919c548ea8a779e0e551ef35f6aba65565b140a7",
  ],
  data:
    "0x" +
    "00000000000000000000000000000000000000000000000000000000046cf710" +
    "fffffffffffffffffffffffffffffffffffffffffffff8bf94575c3470b9e5c0" +
    "00000000000000000000000000000000149378894c956040bd73c892c834aa70" +
    "0000000000000000000000000000000000000000000000001c1a7b8b4e123806" +
    "000000000000000000000000000000000000000000000000000000000005275e",
  blockNumber: "0x13b7b15",
  blockTimestamp: "0x6aa6c935",
  transactionHash: "0x49cffb12ea907cb51f895694724a2a05eec74fbb8814d2bab9be97c0553ffa09",
  logIndex: "0x11",
};

/// BABYARGUS bought at block 20,675,349, log 22, paying 33,902.465 ARGUS.
/// Emitted by the v4 PoolManager singleton, so the POOL is topic 1.
const BABY_BUY: TradeLog = {
  address: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
  topics: [
    "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
    "0x814b3c9f4dcdba75ff7eb014c45ca9f27a448113e14af3b326bd2c6be099d8c7",
    "0x0000000000000000000000004fca4a51ab4f23a7447b3284fbd7d73289a89fb1",
  ],
  data:
    "0x" +
    "00000000000000000000000000000000000000000003a9250a458bce38a7cfa2" +
    "fffffffffffffffffffffffffffffffffffffffffffff8d224c720671dadcc69" +
    "0000000000000000000000000000000000000000165a43c7d90fa97731a1d894" +
    "0000000000000000000000000000000000000000003cd593d187f6918ca8617a" +
    "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff4180" +
    "0000000000000000000000000000000000000000000000000000000000002710",
  blockNumber: "0x13b7b15",
  blockTimestamp: "0x6aa6c935",
  transactionHash: "0x49cffb12ea907cb51f895694724a2a05eec74fbb8814d2bab9be97c0553ffa09",
  logIndex: "0x16",
};

/// BABYARGUS's own pool. `tokenIsToken0` true, from its Portal #6 record.
const BABY_VENUE: TradeVenue = {
  kind: "v4",
  poolId: "0x814b3c9f4dcdba75ff7eb014c45ca9f27a448113e14af3b326bd2c6be099d8c7",
  tokenIsToken0: true,
  decimals: 18,
};

const point = (block: number, logIndex: number, price: bigint): QuotePoint => ({
  block,
  logIndex,
  priceUsdc6X18: price,
});

describe("the quote price series", () => {
  it("orders by block and then by log index, and de-duplicates a re-walked page", () => {
    // The keeper re-walks any window it was killed inside, so the same points
    // arrive again on every restart. Without the de-duplication the series would
    // grow without bound across a week-long `--loop`.
    const sorted = sortQuotePoints([
      point(200, 1, 3n),
      point(100, 9, 1n),
      point(100, 2, 2n),
      point(100, 9, 1n),
      point(200, 1, 3n),
    ]);
    assert.deepEqual(
      sorted.map((p) => [p.block, p.logIndex]),
      [
        [100, 2],
        [100, 9],
        [200, 1],
      ],
    );
  });

  it("takes the last observation AT OR BEFORE a position, never the nearest", () => {
    // 🔴 THE NEAREST POINT CAN BE IN THE FUTURE OF THE ROW BEING PRICED, which is
    // a rate nobody could have known - the same defect as pricing at head, just
    // smaller and harder to see.
    const s = sortQuotePoints([point(100, 5, 10n), point(300, 5, 30n)]);
    assert.equal(quotePriceAt(s, 299, 0)?.block, 100, "a row just before 300 is priced at 100");
    assert.equal(quotePriceAt(s, 300, 5)?.block, 300);
    assert.equal(quotePriceAt(s, 1_000, 0)?.block, 300);
  });

  it("separates two positions inside one block by log index", () => {
    const s = sortQuotePoints([point(100, 5, 10n), point(100, 20, 99n)]);
    assert.equal(quotePriceAt(s, 100, 4), null, "nothing precedes log 5 in that block");
    assert.equal(quotePriceAt(s, 100, 5)?.priceUsdc6X18, 10n);
    assert.equal(quotePriceAt(s, 100, 19)?.priceUsdc6X18, 10n);
    assert.equal(quotePriceAt(s, 100, 20)?.priceUsdc6X18, 99n);
  });

  it("returns null when nothing precedes the row, rather than the earliest point", () => {
    const s = sortQuotePoints([point(500, 0, 7n)]);
    assert.equal(quotePriceAt(s, 499, 99), null);
    assert.equal(quotePriceAt([], 1, 1), null);
  });
});

describe("the USDC resolver", () => {
  it("answers at every block, costs no request, and composes as the identity", async () => {
    const r = usdcResolver();
    // No `readLogs` is passed at all, so `cover` over the whole chain cannot
    // reach an endpoint: the constructor takes none. That absence IS the
    // assertion, and it is what keeps ~194 launches free of a price series.
    await r.cover(0n, 10_000_000n);
    // It answers at every block, including ones no walk ever touched.
    assert.ok(r.at(0, 0));
    assert.ok(r.at(99_000_000, 0));
    const at = r.at(1, 0);
    assert.ok(at);
    assert.equal(at.quote.decimals, 6);
    assert.equal(at.quote.priceUsdc6X18, 10n ** 24n);
    // The rate's block IS the row's own block, because a dollar is a dollar at
    // every block: there is nothing here to be stale about.
    assert.equal(at.block, 1);
    assert.equal(composeQuoteLeg(123_456_789n, at.quote), 123_456_789n);
    assert.equal(USDC_QUOTE.priceUsdc6X18, at.quote.priceUsdc6X18);
  });
});

describe("a pooled quote, against real captured logs", () => {
  /// A log reader driven from a fixture, so the walk is exercised with no
  /// network. It records what was asked for, because the request COUNT is half
  /// of what makes the seed strategy defensible.
  const reader = (byRange: readonly {lo: bigint; hi: bigint; logs: TradeLog[]}[]) => {
    const asked: {lo: bigint; hi: bigint}[] = [];
    const read = async (filter: unknown) => {
      const f = filter as {fromBlock: string; toBlock: string};
      const lo = BigInt(f.fromBlock);
      const hi = BigInt(f.toBlock);
      asked.push({lo, hi});
      const hit = byRange.find((r) => r.lo <= lo && hi <= r.hi);
      return hit ? hit.logs.filter((l) => BigInt(l.blockNumber) >= lo && BigInt(l.blockNumber) <= hi) : [];
    };
    return {read, asked};
  };

  const WHOLE_CHAIN = [
    {lo: 0n, hi: 30_000_000n, logs: [ARGUS_EARLIER, ARGUS_SAME_BLOCK]},
  ];

  it("prices a real BABYARGUS fill at the ARGUS swap in its own block and transaction", async () => {
    const {read} = reader(WHOLE_CHAIN);
    const r = new PoolQuoteResolver({
      asset: ARGUS,
      symbol: "ARGUS",
      venue: ARGUS_VENUE,
      readLogs: read,
      floor: 18_800_000n,
    });
    await r.cover(20_675_349n, 20_675_400n);
    assert.equal(r.observations, 2);

    const baby = decodeTradePage([BABY_BUY], BABY_VENUE).trades[0];
    assert.equal(baby.block, 20_675_349);
    assert.equal(baby.logIndex, 22);
    assert.equal(baby.side, "buy");
    // 🔴 THE QUOTE LEG IS 18dp ARGUS WEI AND NOT DOLLARS, whatever the field is
    // called. 33,902.465 ARGUS.
    assert.equal(baby.usdc6, 33_902_465_484_945_173_394_327n);

    const at = r.at(baby.block, baby.logIndex);
    assert.ok(at, "an ARGUS swap at log 17 precedes this one at log 22");
    // The SAME-BLOCK observation wins over the earlier one at block 20,675,338.
    assert.equal(at.block, 20_675_349);
    assert.equal(at.quote.priceUsdc6X18, 2_168_205_142_267_365_553_763n);
    assert.equal(at.quote.decimals, 18, "read from ARGUS's own launch, never assumed to be 6");

    const usdc6 = composeQuoteLeg(baby.usdc6, at.quote);
    assert.equal(usdc6, 73_507_499n, "$73.507499");
    assert.equal(priceWadFromLegs(usdc6, baby.token18, 18), 16_609_834_725_003_859_754n);
  });

  it("would price the same fill differently at a rate from one block earlier", async () => {
    // The point of storing `quote_price_block`: two honest-looking dollar figures
    // for one fill, and only the row itself can say which rate produced it.
    const earlier = decodeTradePage([ARGUS_EARLIER], ARGUS_VENUE).trades[0];
    const sameBlock = decodeTradePage([ARGUS_SAME_BLOCK], ARGUS_VENUE).trades[0];
    assert.notEqual(earlier.priceWad, sameBlock.priceWad);

    const leg = 33_902_465_484_945_173_394_327n;
    const atEarlier = composeQuoteLeg(leg, {
      address: ARGUS,
      symbol: "ARGUS",
      decimals: 18,
      priceUsdc6X18: earlier.priceWad,
    });
    assert.equal(atEarlier, 72_066_089n, "$72.066089 eleven blocks earlier, against $73.507499");
  });

  it("refuses rather than reaching forward when nothing precedes the row", async () => {
    const {read} = reader(WHOLE_CHAIN);
    const r = new PoolQuoteResolver({
      asset: ARGUS,
      symbol: "ARGUS",
      venue: ARGUS_VENUE,
      readLogs: read,
      floor: 18_800_000n,
    });
    await r.cover(20_675_349n, 20_675_400n);
    // A row before the first observation has no honest price. The later points
    // are RIGHT THERE and are not used: a rate from the future is exactly the
    // error this module exists to refuse, one step smaller.
    assert.equal(r.at(20_675_000, 0), null);
    assert.equal(r.at(20_675_338, 12), null, "one log before the first observation");
    assert.ok(r.at(20_675_338, 13), "and the observation itself does price it");
  });

  it("seeds BACKWARD so a recent launch does not walk the quote from its deployment", async () => {
    // The seven ARGUS-quoted launches are recent Portal #6 tokens and the ARGUS
    // pool's first swap is at 18,819,901 - 1.44M blocks earlier. Walking forward
    // from there would be about 131 `eth_getLogs` on every process start.
    const {read, asked} = reader(WHOLE_CHAIN);
    const r = new PoolQuoteResolver({
      asset: ARGUS,
      symbol: "ARGUS",
      venue: ARGUS_VENUE,
      readLogs: read,
      floor: 18_800_000n,
    });
    await r.cover(20_675_349n, 20_675_349n);
    assert.equal(asked.length, 1, "one page found an observation at or before the window");
    assert.ok(asked[0].lo > 20_600_000n, "and it walked back from the window, not up from 18.8M");
    assert.ok(r.at(20_675_349, 22));
  });

  it("extends rather than re-walks on a second pass, which is what a --loop costs", async () => {
    const {read, asked} = reader(WHOLE_CHAIN);
    const r = new PoolQuoteResolver({
      asset: ARGUS,
      symbol: "ARGUS",
      venue: ARGUS_VENUE,
      readLogs: read,
      floor: 18_800_000n,
    });
    await r.cover(20_675_349n, 20_675_400n);
    const first = asked.length;
    await r.cover(20_675_401n, 20_680_000n);
    assert.equal(asked.length, first + 1, "one page forward, not the span again");
    // And a window already covered costs nothing at all.
    await r.cover(20_675_349n, 20_675_400n);
    assert.equal(asked.length, first + 1);
  });

  it("walks the gap when the next launch's window starts far past what is covered", async () => {
    // 🔴 THE REGRESSION THIS EXISTS FOR. The keeper walks its launches in board
    // order against ONE shared quote series, so the second alt-quoted launch
    // routinely asks for a window far above where the first one stopped -
    // `--windows`, a refused `eth_getLogs`, or simply a newer token all leave
    // `coveredHi` low. Resuming at `wantLo` instead of at `coveredHi + 1` leaves
    // those blocks unwalked while the covered span claims them, and the seed does
    // NOT catch it: `hasPointAtOrBefore` is satisfied by the first point, which
    // sits below the hole. The row would then be priced from the last observation
    // before the gap, and the checkpoint advances past it forever.
    const {read, asked} = reader(WHOLE_CHAIN);
    const r = new PoolQuoteResolver({
      asset: ARGUS,
      symbol: "ARGUS",
      venue: ARGUS_VENUE,
      readLogs: read,
      floor: 18_800_000n,
    });
    await r.cover(20_675_349n, 20_675_400n);
    assert.ok(r.observations > 0, "there are points, so the seed will be skipped next time");

    // A later launch, 25,000 blocks past the top of what is covered.
    await r.cover(20_700_000n, 20_700_500n);

    const spans = [...asked].sort((a, b) => (a.lo < b.lo ? -1 : a.lo > b.lo ? 1 : 0));
    for (let i = 1; i < spans.length; i++) {
      assert.equal(
        spans[i].lo,
        spans[i - 1].hi + 1n,
        `unwalked blocks ${spans[i - 1].hi + 1n}..${spans[i].lo - 1n}`,
      );
    }
    assert.equal(spans[spans.length - 1].hi, 20_700_500n, "and the walk reached the window asked for");
  });

  it("stops on a refused page rather than carrying the last price over the hole", async () => {
    // 🔴 SAME DISCIPLINE AS A REFUSED LOG WINDOW IN THE KEEPER'S OWN WALK. A page
    // silently skipped here does not surface as an error, it surfaces as the last
    // price before the hole applied to every row after it.
    const r = new PoolQuoteResolver({
      asset: ARGUS,
      symbol: "ARGUS",
      venue: ARGUS_VENUE,
      readLogs: async () => {
        throw new Error("HTTP 429");
      },
      floor: 18_800_000n,
    });
    await assert.rejects(() => r.cover(20_675_349n, 20_675_400n), /429/);
  });
});

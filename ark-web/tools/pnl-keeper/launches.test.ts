/// WHICH LAUNCHES THE PnL KEEPER MAY INDEX, and what it must still refuse.
///
/// 🔴 THIS SUITE USED TO PROVE "USDC-QUOTED ONLY" AND NOW PROVES SOMETHING
/// NARROWER, AND THE DIFFERENCE MATTERS MORE THAN THE HEADLINE. The keeper runs
/// in PRODUCTION and what it writes into `argus_fills.usdc6` is a 6dp DOLLAR
/// figure. A pair quoted in an 18dp token has an 18dp quote leg, and that leg
/// written into that column is a cost basis roughly a trillion times too large
/// that upserts cleanly onto `fillKey` with no error anywhere. The old rule
/// stopped that by refusing the launch. The new rule stops it by COMPOSING the
/// leg into dollars through a rate measured at the row's own block, and by
/// refusing wherever that composition cannot be made honestly.
///
/// So every one of the six refusals this file used to assert survives as an
/// assertion about the new behaviour, and three of them are still refusals:
///   - a row with NO quote asset is still refused, and is still never read as
///     USDC (that default IS the hazard, arriving by a different door);
///   - a non-USDC quote is still refused when the STORE cannot record where the
///     dollars came from;
///   - naming a launch with `--token` still cannot get it past either.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {describe, it} from "node:test";
import {fileURLToPath} from "node:url";

import type {BoardEntry} from "../../lib/board";
import {USDC_QUOTE, type QuoteUsd} from "../../lib/quotePricing";
import {priceWadFromLegs} from "../../lib/trades";
import {composeQuoteLeg} from "./quoteSeries";
import {hasQuoteAsset, indexableLaunches, quotedInUsdc} from "./launches";

const HERE = dirname(fileURLToPath(import.meta.url));

const USDC = "0x3600000000000000000000000000000000000000";
const ARGUS = "0xeCe5cA8bf9220718E5727754026757512212cb3c";
const USDC_PAIR = "0x7a70000000000000000000000000000000000001";
const ARGUS_PAIR = "0x7a70000000000000000000000000000000000002";

/// A board row with only the fields this rule reads filled in honestly.
const row = (address: string, quoteAsset: string | undefined): BoardEntry =>
  ({
    address,
    symbol: address.slice(-4),
    decimals: 18,
    quoteAsset,
    marketCapUsdc6: "0",
    priceUsdc6X18: "0",
    poolId: `0x${"ab".repeat(32)}`,
    pool: "0x0000000000000000000000000000000000000000",
    tokenIsToken0: true,
  }) as unknown as BoardEntry;

const BOARD = [row(USDC_PAIR, USDC), row(ARGUS_PAIR, ARGUS)];
const addresses = (rows: readonly BoardEntry[]) => rows.map((e) => e.address);
const skippedAddresses = (rows: readonly {entry: BoardEntry}[]) => rows.map((s) => s.entry.address);

/// A store that has had the migration run. The other case is its own test.
const MIGRATED = {quoteProvenance: true} as const;
const UNMIGRATED = {quoteProvenance: false} as const;

describe("the keeper indexes every quote it can price at the row's own block", () => {
  // WAS: "skips a non-USDC pair on the default path, and says it skipped it".
  // It was protecting against an alt-quoted row reaching the walk implicitly,
  // because the walk would have written its 18dp leg as dollars. The walk can
  // now compose that leg, so the row is WANTED - and the "says so" half of the
  // protection survives below, on the cases that are still refused.
  it("takes a non-USDC pair on the default path once the store can record provenance", () => {
    const {wanted, skipped} = indexableLaunches(BOARD, [], MIGRATED);
    assert.deepEqual(addresses(wanted), [USDC_PAIR, ARGUS_PAIR]);
    assert.deepEqual(skipped, []);
  });

  // WAS: "skips a non-USDC pair named by --token, so naming it cannot get it
  // past". It was protecting the rule's position AFTER the `--token` selection,
  // so that naming a launch could not route around it. That is still exactly
  // what is asserted; what is being routed around is now the PROVENANCE
  // requirement rather than the quote asset.
  it("still applies the rule after --token, so naming a launch cannot route around it", () => {
    const named = indexableLaunches(BOARD, [ARGUS_PAIR], UNMIGRATED);
    assert.deepEqual(addresses(named.wanted), []);
    assert.deepEqual(skippedAddresses(named.skipped), [ARGUS_PAIR]);
    assert.match(named.skipped[0].reason, /provenance columns/);

    // And the same launch, named the same way, indexes once the columns exist.
    const migrated = indexableLaunches(BOARD, [ARGUS_PAIR], MIGRATED);
    assert.deepEqual(addresses(migrated.wanted), [ARGUS_PAIR]);
  });

  // WAS: "still indexes the USDC pair when --token names both". It was
  // protecting the PER-ROW nature of the refusal: one bad row must not withhold
  // the run. Unchanged in meaning, and it now guards the more dangerous
  // direction - an unmigrated store must still index the ~194 USDC launches
  // rather than failing the whole pass.
  it("withholds only the row it must: a USDC pair indexes beside a withheld one", () => {
    const {wanted, skipped} = indexableLaunches(BOARD, [USDC_PAIR, ARGUS_PAIR], UNMIGRATED);
    assert.deepEqual(addresses(wanted), [USDC_PAIR]);
    assert.deepEqual(skippedAddresses(skipped), [ARGUS_PAIR]);
  });

  // WAS: "treats a row with no quote as NOT USDC". 🔴 THIS ONE STAYS A REFUSAL
  // AND MUST NEVER BE LOOSENED. It is the test most at risk from "we support
  // every quote now": a row that lost its quote has an unknown second leg, and
  // reading absent as USDC would write an 18dp amount into a 6dp dollar column,
  // which is the original hazard exactly.
  it("refuses a row with no quote asset, and NEVER reads absent as USDC", () => {
    const lost = row("0x7a70000000000000000000000000000000000003", undefined);
    assert.equal(hasQuoteAsset(lost), false);
    assert.equal(quotedInUsdc(lost), false);

    // Refused on the migrated store too: this is not about what can be stored.
    for (const opts of [MIGRATED, UNMIGRATED]) {
      const {wanted, skipped} = indexableLaunches([lost], [], opts);
      assert.deepEqual(addresses(wanted), []);
      assert.equal(skipped.length, 1);
      assert.match(skipped[0].reason, /names no quote asset/);
    }

    // A quote that is not an address is the same thing wearing a string.
    const junk = row("0x7a70000000000000000000000000000000000004", "USDC");
    assert.equal(hasQuoteAsset(junk), false);
    assert.deepEqual(indexableLaunches([junk], [], MIGRATED).wanted, []);
  });

  // WAS: "reads the quote case-insensitively". It was protecting against a
  // checksummed quote missing a lowercase comparison, which would have sent a
  // USDC launch down the refusal path. It now protects the other direction too:
  // a checksummed USDC quote must take the free identity path rather than be
  // sent looking for a price series that does not exist.
  it("reads the quote case-insensitively, both ways", () => {
    assert.equal(quotedInUsdc(row(USDC_PAIR, USDC.toUpperCase().replace("0X", "0x"))), true);
    assert.equal(quotedInUsdc(row(ARGUS_PAIR, ARGUS.toLowerCase())), false);
    assert.equal(hasQuoteAsset(row(ARGUS_PAIR, ARGUS.toUpperCase().replace("0X", "0x"))), true);
  });

  // WAS: "selects through this module on every path, and refuses again where it
  // writes". It was protecting against a future edit adding an inline filter
  // that `--token` could be routed around. That protection is kept verbatim, and
  // the invariant it reasserts at the write is the new one.
  it("selects through this module on every path, and refuses again where it writes", () => {
    // Held in the keeper's own source, because index.ts runs `main()` on import.
    const source = readFileSync(join(HERE, "index.ts"), "utf8");
    const has = (re: RegExp) => re.test(source);

    assert.ok(
      has(/indexableLaunches\(board\.entries,\s*args\.tokens,\s*\{quoteProvenance/),
      "`wanted` must come from indexableLaunches, and must carry what the store can hold",
    );
    assert.ok(!has(/board\.entries\.filter\(/), "a second, inline selection would bypass the rule");
    assert.ok(
      has(/const provenance = await store\.quoteProvenance\(\)/),
      "the store must be ASKED whether it can record provenance, never assumed",
    );
    assert.ok(
      has(/async function walkToken\([\s\S]*?if \(!hasQuoteAsset\(e\)\)[\s\S]*?const venue = venueFor\(e\);/),
      "walkToken must refuse a row with no quote before it reads anything",
    );
    assert.ok(
      has(/async function walkToken\([\s\S]*?const quoted = resolverFor\([\s\S]*?const venue = venueFor\(e\);/),
      "walkToken must resolve a way to price the quote before it reads anything",
    );

    // 🔴 THE NEW INVARIANT: NO ROW IS WRITTEN WITHOUT A RATE FROM ITS OWN BLOCK.
    // `at` is consulted per row, a null ends the pass, and the refusal sits
    // BEFORE `store.writeFills` so a window is never half written.
    assert.ok(
      has(/const at = resolver\.at\(t\.block,\s*t\.logIndex\);[\s\S]{0,200}?if \(!at\)/),
      "every row must be priced at its own block and log index",
    );
    assert.ok(
      has(/if \(unpriced\) \{[\s\S]*?break;\s*\}[\s\S]*?await store\.writeFills\(rows\)/),
      "an unpriced row must end the pass before anything from the window is written",
    );
    assert.ok(
      !has(/resolver\.at\(\s*Number\(safeHead\)|resolver\.at\(\s*Number\(head\)/),
      "nothing may price a historical row at head",
    );
  });
});

/// 🔴 THE HALF OF THIS CHANGE NOBODY WOULD NOTICE BREAKING.
///
/// About 194 of the pad's launches are quoted in USDC and they must index
/// EXACTLY as before. That is provable rather than assertable, because the new
/// path is the old one composed through {USDC_QUOTE}, and `USDC_QUOTE` is
/// `{decimals: 6, priceUsdc6X18: 1e24}` - so the composition is
/// `raw * 1e24 / 1e6 / 1e18`, which is `raw`.
describe("a USDC-quoted row composes to itself, exactly", () => {
  it("is the identity on the quote leg, at every magnitude", () => {
    // 0 and 1 are the boundaries; the last is a 30-digit leg, far past
    // Number.MAX_SAFE_INTEGER and past anything a real pool has moved.
    for (const raw of [0n, 1n, 999_999n, 1_000_000n, 33_902_465_484_945_173_394_327n, 10n ** 30n - 1n]) {
      assert.equal(composeQuoteLeg(raw, USDC_QUOTE), raw, `identity failed at ${raw}`);
    }
  });

  it("leaves the price field bit-for-bit what the old keeper stored", () => {
    // What `fillFrom` used to write was `t.priceWad`, and lib/trades.ts builds
    // that as `priceWadFromLegs(legs.quoteAmount, legs.tokenAmount, decimals)`.
    // What it writes now is `priceWadFromLegs(composeQuoteLeg(leg, quote), ...)`.
    // On USDC the composition is the identity above, so the two expressions are
    // the same expression.
    const cases: readonly [bigint, bigint, number][] = [
      [37_810_000n, 19_519_495_927_224_779_401_687n, 18],
      [1n, 10n ** 18n, 18],
      [123_456_789n, 987_654_321_000_000_000_000n, 18],
      [0n, 10n ** 18n, 18],
      [5_000_000n, 0n, 18],
      [42_000_000n, 4_200_000_000n, 6],
    ];
    for (const [leg, tokenRaw, decimals] of cases) {
      const before = priceWadFromLegs(leg, tokenRaw, decimals);
      const after = priceWadFromLegs(composeQuoteLeg(leg, USDC_QUOTE), tokenRaw, decimals);
      assert.equal(after, before, `price drifted for leg ${leg}`);
    }
  });

  it("records the quote on a USDC row without changing a figure", () => {
    // The provenance of a USDC row is real rather than filler: the raw leg IS
    // the dollar figure, the rate IS one dollar, and both are true at every
    // block - which is why the USDC resolver needs no read and no series.
    assert.equal(USDC_QUOTE.decimals, 6);
    assert.equal(USDC_QUOTE.priceUsdc6X18, 10n ** 24n);
    assert.equal(USDC_QUOTE.address.toLowerCase(), USDC);
  });
});

/// 🔴 THE TEST THE OLD SUITE COULD NOT HAVE WRITTEN, because the old suite's
/// whole job was to make sure this case never reached the walk.
describe("an 18dp quote leg never reaches the 6dp column", () => {
  const ARGUS_QUOTE: QuoteUsd = {
    address: ARGUS as `0x${string}`,
    symbol: "ARGUS",
    decimals: 18,
    // Measured on chain 2026-09-13: ARGUS's own pool at block 20,675,349, log 17.
    priceUsdc6X18: 2_168_205_142_267_365_553_763n,
  };

  it("composes a real ARGUS leg into dollars instead of storing it raw", () => {
    // The quote leg of a real BABYARGUS swap: block 20,675,349, log 22.
    const leg = 33_902_465_484_945_173_394_327n;
    const usdc6 = composeQuoteLeg(leg, ARGUS_QUOTE);

    assert.notEqual(usdc6, leg, "the raw leg must never be the stored dollar figure");
    assert.equal(usdc6, 73_507_499n, "$73.507499, composed at that block's ARGUS price");

    // The number the old column would have held had the refusal been dropped
    // without this composition: $33,902,465,484,945,172. The ratio is the whole
    // reason the refusal existed.
    assert.equal(leg / usdc6, 461_210_977_739_089n);
  });

  it("derives the price from the composed amount, so the row multiplies out", () => {
    const leg = 33_902_465_484_945_173_394_327n;
    const tokenRaw = 4_425_540_664_131_016_421_003_170n;
    const usdc6 = composeQuoteLeg(leg, ARGUS_QUOTE);
    const price = priceWadFromLegs(usdc6, tokenRaw, 18);

    assert.equal(price, 16_609_834_725_003_859_754n);
    // The audit a reader does by eye: size times price is the dollars. Integer
    // division truncates, so it lands within one 6dp unit rather than exactly.
    const impliedUsdc6 = (tokenRaw * price) / 10n ** 18n / 10n ** 18n;
    assert.ok(usdc6 - impliedUsdc6 <= 1n && impliedUsdc6 <= usdc6, `${impliedUsdc6} vs ${usdc6}`);
  });

  it("would be off by a factor of 1e12 if the quote's decimals were assumed", () => {
    // ARGUS is 18dp and Arc USDC's view is 6dp. Reading the quote's decimals
    // rather than assuming them is the difference between $73.51 and $73.5
    // trillion, which is the same 1e12 that has already mispriced a pool here.
    const leg = 33_902_465_484_945_173_394_327n;
    assert.equal(composeQuoteLeg(leg, ARGUS_QUOTE), 73_507_499n, "$73.507499");
    assert.equal(
      composeQuoteLeg(leg, {...ARGUS_QUOTE, decimals: 6}),
      73_507_499_999_999_999_999n,
      "$73,507,499,999,999.99 - the same figure with 1e12 painted on it",
    );
  });
});

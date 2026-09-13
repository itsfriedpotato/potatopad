/// Pricing a launch whose pool is quoted in something other than Arc USDC.
///
/// 🔴 WHAT THESE PIN. Every figure below came off Arc mainnet on 2026-09-13,
/// and they are fed in as FIXED sqrtPriceX96 values rather than read, so the
/// assertions are about the arithmetic and not about today's price. The live
/// pools move within the hour; the composition does not.
///
///   ARGUS  0xece5ca8b, launched on the FIRST Portal (the v3 line), quoted in
///          USDC, currency1 in its pool, 18 decimals.
///   BABY   0xe4894ec0, BABYARGUS, launch index 1 on Portal #6, quoted in
///          ARGUS, currency0 in its v4 pool, 18 decimals, 1e27 supply.
///
/// The claim being tested is the one the board and the token page both rest
/// on: USD per BABYARGUS = (ARGUS per BABYARGUS) x (USD per ARGUS), with the
/// quote's own 18 decimals divided out rather than assumed to be 6.
import assert from "node:assert/strict";
import {describe, it} from "node:test";
import type {Abi, AbiFunction, Address} from "viem";

import {
  composeUsdc6X18,
  quoteRawPerTokenX18,
  readQuoteUsd,
  USDC_QUOTE,
  type QuoteUsd,
} from "./quotePricing";
import {USDC_6} from "./v4";

/* ------------------------------ measured state ----------------------------- */

const ARGUS = "0xeCe5cA8bf9220718E5727754026757512212cb3c" as Address;
const ARGUS_POOL = "0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02" as Address;
/// ARGUS/USDC on the v3 line. ARGUS is currency1 here, so the ratio inverts.
const ARGUS_SQRT = 1872089146275842376426969219746870234n;
/// 1791.04 six-dp units per whole ARGUS, which is $0.001791.
const ARGUS_USD_X18 = 1791043429016021220446n;

const BABY = "0xe4894ec09505ab0fcf357005df4866f1d90ae489" as Address;
/// BABYARGUS/ARGUS in the v4 singleton. BABY sorts BELOW ARGUS (0xe48 < 0xece)
/// so it is currency0 and the ratio does not invert.
const BABY_SQRT = 6490342711844463592431602400n;
/// 0.006710827750284597 ARGUS per BABYARGUS, in ARGUS BASE units at 1e18.
const BABY_IN_ARGUS_X18 = 6710827750284598145827137662583942n;
/// $0.000012019383945405598 per BABYARGUS.
const BABY_USD_X18 = 12019383945405598039n;

describe("the raw ratio, which is the half that has no quote decimals in it", () => {
  it("reads a token0 pool as quote base units per whole token", () => {
    assert.equal(quoteRawPerTokenX18(BABY_SQRT, true, 18), BABY_IN_ARGUS_X18);
  });

  it("inverts for a token1 pool, which is where the price would come out as 1/p", () => {
    // ARGUS is currency1 against USDC. Passing `true` here does not throw, it
    // returns a different, plausible number, which is why the orientation is
    // taken from the launch record rather than guessed.
    assert.equal(quoteRawPerTokenX18(ARGUS_SQRT, false, 18), ARGUS_USD_X18);
    assert.notEqual(quoteRawPerTokenX18(ARGUS_SQRT, true, 18), ARGUS_USD_X18);
  });

  it("is zero for a pool that was never initialized, rather than dividing by it", () => {
    assert.equal(quoteRawPerTokenX18(0n, true, 18), 0n);
    assert.equal(quoteRawPerTokenX18(0n, false, 18), 0n);
  });
});

describe("composing the quote leg into dollars", () => {
  it("🔴 prices BABYARGUS through ARGUS", () => {
    // THE WHOLE TASK, IN ONE ASSERTION. The pool says 0.0067 ARGUS per
    // BABYARGUS; ARGUS is $0.001791; so BABYARGUS is $0.0000120194. Read as 6dp
    // USDC instead - which is what the site did before it declined to show this
    // launch at all - the same ratio reads about $6.7bn a token.
    assert.equal(composeUsdc6X18(BABY_IN_ARGUS_X18, {
      address: ARGUS,
      symbol: "ARGUS",
      decimals: 18,
      priceUsdc6X18: ARGUS_USD_X18,
    }), BABY_USD_X18);
  });

  it("gives a market cap a person can check against the ARGUS one", () => {
    // 1e27 supply. In dollars: $12,019.38. In ARGUS: 6.71e6 ARGUS at $0.001791,
    // which is $12,019 - the same figure reached without dollars at any point,
    // which is what makes it a check rather than a restatement.
    const supply = 10n ** 27n;
    const cap = (supply * BABY_USD_X18) / 10n ** 18n / 10n ** 18n;
    assert.equal(cap, 12_019_383_945n);
  });

  it("🔴 is the IDENTITY for a USDC-quoted launch, so every other row is untouched", () => {
    // This is why the board can compose unconditionally instead of branching:
    // for Arc USDC the second factor is exactly one dollar in this scale, and
    // the arithmetic returns its input. If this ever stops holding, every
    // figure on the site moves at once.
    assert.equal(composeUsdc6X18(ARGUS_USD_X18, USDC_QUOTE), ARGUS_USD_X18);
    assert.equal(composeUsdc6X18(1n, USDC_QUOTE), 1n);
    assert.equal(composeUsdc6X18(BABY_IN_ARGUS_X18, USDC_QUOTE), BABY_IN_ARGUS_X18);
  });

  it("🔴 divides by the QUOTE's decimals, not by six", () => {
    // The 1e12 error this repo has already paid for once. ARGUS is an 18dp
    // ERC-20 and USDC's view is 6dp, so treating the quote as 6dp overstates
    // the price by a million million.
    const asIfSixDp = composeUsdc6X18(BABY_IN_ARGUS_X18, {
      address: ARGUS,
      symbol: "ARGUS",
      decimals: 6,
      priceUsdc6X18: ARGUS_USD_X18,
    });
    assert.equal(asIfSixDp / BABY_USD_X18, 10n ** 12n);
  });

  it("refuses to produce a figure out of a missing one", () => {
    const noPrice: QuoteUsd = {address: ARGUS, symbol: "ARGUS", decimals: 18, priceUsdc6X18: 0n};
    assert.equal(composeUsdc6X18(BABY_IN_ARGUS_X18, noPrice), 0n);
    assert.equal(composeUsdc6X18(0n, USDC_QUOTE), 0n);
  });
});

/* --------------------------------- the read -------------------------------- */

const P1 = "0x1111111111111111111111111111111111111111" as Address;
const P6 = "0x6666666666666666666666666666666666666666" as Address;
const CREATOR = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const HOOK = "0x1b3399f62a01506143e7317adfe2250633aee044" as Address;
const SPLITTER = "0xda419d518f16fb2482212156f55277f9efa891b6" as Address;
const LOCKER = "0xc5420ea1a0f0f5e0daf9bc60e9e8e67f952ea5d6" as Address;
/// An ERC-20 no Portal on this pad ever launched.
const STRANGER = "0x5723a9e00000000000000000000000000000000a" as Address;

/// Which `launches` shape a caller asked for, from the ABI it passed.
///
/// The four shapes share a name and differ in their outputs, and the real
/// failure they cause - a ten-output decode succeeding against an eleven-word
/// return with the quote silently dropped - is a viem behaviour rather than a
/// shape of this double. So the double answers the shape that was asked for and
/// fails the rest, which is what a Portal speaking exactly one shape looks like
/// from outside.
function shapeAsked(abi: unknown): "legacy" | "bonded" | "hooked" | "quoted" {
  const fn = (abi as Abi).find(
    (e): e is AbiFunction => e.type === "function" && e.name === "launches"
  );
  const outs = fn?.outputs ?? [];
  if (outs.length === 9) return "hooked";
  if (outs.length === 11) return "quoted";
  return outs[2]?.type === "int24" ? "legacy" : "bonded";
}

type Launch = {shape: "legacy" | "quoted"; record: readonly unknown[]};
type PortalFixture = {words: number | null; launches: Record<string, Launch>};

/// A v3 record: creator, tickStart, tickBond, tokenIsToken0, bonded, pool,
/// processor, tracker, locker, positionId. ARGUS's own, off Portal #1.
const argusRecord: Launch = {
  shape: "legacy",
  record: [CREATOR, 403_400, 372_200, false, true, ARGUS_POOL, CREATOR, ZERO, LOCKER, 6978n],
};

/// An eleven-word #6 record: the bonded ten, then the quote.
const quotedRecord = (quote: Address, tokenIsToken0: boolean): Launch => ({
  shape: "quoted",
  record: [CREATOR, -52_200, tokenIsToken0, LOCKER, HOOK, SPLITTER, 100, 100, 262n, -23_400, quote],
});

const CHAIN: Record<string, PortalFixture> = {
  [P6.toLowerCase()]: {
    words: 11,
    launches: {
      [BABY.toLowerCase()]: quotedRecord(ARGUS, true),
      // A launch quoted in an asset nobody launched, which is what the site
      // must refuse rather than price.
      ["0x7a70000000000000000000000000000000000009"]: quotedRecord(STRANGER, true),
    },
  },
  [P1.toLowerCase()]: {words: null, launches: {[ARGUS.toLowerCase()]: argusRecord}},
};

type Call = {address: Address; abi: unknown; functionName: string; args?: readonly unknown[]};

/// Enough of a chain to run {readQuoteUsd} against, and no more. Counts its own
/// calls, because "USDC costs no read" is a claim about call COUNT and is not
/// observable from the answer.
function fakeChain() {
  const calls: string[][] = [];
  const reader = {
    async multicall({contracts}: {contracts: readonly Call[]}) {
      calls.push(contracts.map((c) => c.functionName));
      return contracts.map((c) => {
        const fail = {status: "failure" as const, error: new Error("reverted")};
        const ok = (result: unknown) => ({status: "success" as const, result});
        const portal = CHAIN[c.address.toLowerCase()];
        switch (c.functionName) {
          case "LAUNCH_STRUCT_WORDS":
            return portal?.words == null ? fail : ok(portal.words);
          // Portal #7 only. These fixtures are older Portals, so it reverts.
          case "registry":
            return fail;
          case "launches": {
            const found = portal?.launches[String(c.args?.[0]).toLowerCase()];
            if (!portal) return fail;
            // An unknown token is an all-zero struct, not a revert: that is the
            // distinction resolveLaunch is built on.
            if (!found) return ok([ZERO, 0, 0, false, false, ZERO, ZERO, ZERO, ZERO, 0n]);
            return shapeAsked(c.abi) === found.shape ? ok(found.record) : fail;
          }
          case "decimals":
            return c.address.toLowerCase() === ARGUS.toLowerCase() ? ok(18) : fail;
          case "symbol":
            return c.address.toLowerCase() === ARGUS.toLowerCase() ? ok("ARGUS") : fail;
          case "slot0":
            return c.address.toLowerCase() === ARGUS_POOL.toLowerCase()
              ? ok([ARGUS_SQRT, 339_576, 0, 1, 1, 0, true])
              : ok([0n, 0, 0, 0, 0, 0, false]);
          default:
            return fail;
        }
      });
    },
  };
  return {reader: reader as never, calls};
}

describe("readQuoteUsd", () => {
  it("🔴 answers Arc USDC without a single call", async () => {
    // The board re-runs three times a minute per open tab and every launch but
    // one is quoted in USDC. A round trip to re-learn that a dollar is a dollar
    // would be paid on all of them.
    const {reader, calls} = fakeChain();
    const out = await readQuoteUsd(reader, [USDC_6, USDC_6], [P6, P1]);
    assert.equal(calls.length, 0);
    assert.deepEqual(out.get(USDC_6.toLowerCase()), USDC_QUOTE);
  });

  it("prices ARGUS out of its own launch, at its own decimals", async () => {
    const {reader} = fakeChain();
    const out = await readQuoteUsd(reader, [ARGUS], [P6, P1]);
    const q = out.get(ARGUS.toLowerCase());
    assert.equal(q?.decimals, 18, "read from the token, never assumed to be 6");
    assert.equal(q?.symbol, "ARGUS");
    assert.equal(q?.priceUsdc6X18, ARGUS_USD_X18);
  });

  it("deduplicates, so a hundred launches against one quote cost one lookup", async () => {
    const {reader, calls} = fakeChain();
    await readQuoteUsd(reader, [ARGUS, ARGUS, USDC_6, ARGUS], [P6, P1]);
    // The Portal fan-out, then decimals/symbol/pool. Twice, not eight times.
    assert.equal(calls.length, 2);
  });

  it("🔴 returns null for a quote no Portal launched, rather than a number", async () => {
    // The honest refusal. Nothing here knows which pool a stranger's token
    // trades in, at what fee, against what - so picking one would be inventing
    // a price source rather than reusing ours.
    const {reader} = fakeChain();
    const out = await readQuoteUsd(reader, [STRANGER], [P6, P1]);
    assert.equal(out.get(STRANGER.toLowerCase()), null);
  });

  it("🔴 does not chain: a quote that is itself not USDC-quoted comes back null", async () => {
    // BABYARGUS is quoted in ARGUS. A launch quoted in BABYARGUS would need two
    // hops, and nothing bounds the chain - A quoted in B quoted in A is a pair
    // of ordinary launches. One level, then null.
    const {reader} = fakeChain();
    const out = await readQuoteUsd(reader, [BABY], [P6, P1]);
    assert.equal(out.get(BABY.toLowerCase()), null);
  });

  it("keys by lowercased address, because a record comes back checksummed", async () => {
    const {reader} = fakeChain();
    const out = await readQuoteUsd(reader, [ARGUS.toUpperCase().replace("0X", "0x") as Address], [P6, P1]);
    assert.ok(out.get(ARGUS.toLowerCase()));
  });
});

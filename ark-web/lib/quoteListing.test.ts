/// Which launches get a token page, and what a non-USDC one renders.
///
/// 🔴 THIS FILE USED TO ASSERT THE OPPOSITE OF WHAT IT ASSERTS NOW, AND THE
/// REASON IS WORTH KEEPING. The old rule was that a launch paired against
/// anything but Arc USDC came back `unlisted` on a production build, because
/// every panel on the page read the quote leg as USDC's 6dp view and there was
/// no honest figure to print. Portal #6's governance has since approved ARGUS
/// as a quote and BABYARGUS trades against it, so "hide it" stopped being the
/// honest answer and "show it at the USDC reading" was never one: that reading
/// is the ARGUS amount with a dollar sign on it.
///
/// lib/quotePricing.ts is what changed. The quote asset is itself priced, out
/// of the same path that prices every other row, so the page can compose a real
/// dollar figure. What survives from the old rule is the refusal where it is
/// still true: a quote that cannot be priced at all still comes back `unlisted`
/// before anything else is read.
///
/// A USDC launch must take EXACTLY the path it took, which is the first thing
/// below and the thing most of the pad depends on.
import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {decodeFunctionResult, encodeAbiParameters, type Abi, type AbiParameter, type Address} from "viem";

import {NotListed} from "../app/token/[address]/NotListed";
import {readTokenWith} from "../app/token/[address]/chain";
import {bondedLaunchesAbi, quotedLaunchesAbi} from "./portals";
import {isUsdcQuote, listedOnSite} from "./quoteListing";
import {USDC_QUOTE} from "./quotePricing";
import {USDC_6} from "./v4";

const ARGUS = "0xeCe5cA8bf9220718E5727754026757512212cb3c" as Address;
const ARGUS_POOL = "0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02" as Address;
const ARGUS_SQRT = 1872089146275842376426969219746870234n;
const P1 = "0x1111111111111111111111111111111111111111" as Address;
const P6 = "0x6666666666666666666666666666666666666666" as Address;
const P5 = "0x5555555555555555555555555555555555555555" as Address;
/// BABYARGUS, its real address, because the pool id below is the real one.
const TOKEN = "0xe4894ec09505ab0fcf357005df4866f1d90ae489" as Address;
const CREATOR = "0x854758f27011ece0df1e50d22735ec93e4387dd3" as Address;
const LOCKER = "0xc5420ea1a0f0f5e0daf9bc60e9e8e67f952ea5d6" as Address;
const HOOK = "0x1b3399f62a01506143e7317adfe2250633aee044" as Address;
const SPLITTER = "0xda419d518f16fb2482212156f55277f9efa891b6" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
/// An ERC-20 no Portal on this pad launched, so nothing can price it.
const STRANGER = "0x5723a9e00000000000000000000000000000000a" as Address;

/// keccak(abi.encode(PoolKey)) for BABYARGUS/ARGUS at fee 10000, spacing 200,
/// with BABYARGUS's hook. MEASURED, and pinned here rather than rebuilt, so the
/// double answers only the pool that was actually asked for: if the page ever
/// stops putting the launch's own QUOTE into the key it names a different pool,
/// this read comes back unanswered, and the price disappears rather than going
/// quietly wrong.
const BABY_POOL_ID = "0x814b3c9f4dcdba75ff7eb014c45ca9f27a448113e14af3b326bd2c6be099d8c7";
const BABY_SQRT = 6490342711844463592431602400n;
/// $0.000012019383945405598 a token, composed through ARGUS at $0.001791.
const BABY_USD_X18 = 12019383945405598039n;
const BABY_SUPPLY = 10n ** 27n;

describe("which quotes the site lists", () => {
  it("lists Arc USDC whatever the quote lookup said, because it needs no lookup", () => {
    assert.equal(listedOnSite(USDC_6, null), true);
    assert.equal(listedOnSite(USDC_6.toUpperCase().replace("0X", "0x") as Address, null), true);
    assert.equal(isUsdcQuote(ARGUS.toLowerCase()), false);
  });

  it("🔴 lists another quote exactly when that quote's own dollar price was read", () => {
    // The gate is a measurement now, not a build flag, so it cannot differ
    // between a developer's machine and production.
    assert.equal(listedOnSite(ARGUS, null), false);
    assert.equal(
      listedOnSite(ARGUS, {address: ARGUS, symbol: "ARGUS", decimals: 18, priceUsdc6X18: 1n}),
      true
    );
  });
});

/* -------------------------------------------------------------------------- */

/// What #6 and #5 really return, so the double encodes a record at its true
/// width and decodes it at whatever width the caller asked for, as viem does.
const ELEVEN = quotedLaunchesAbi[0].outputs;
const TEN = bondedLaunchesAbi[0].outputs;
const eleven = (quote: Address) =>
  [CREATOR, -52_200, true, LOCKER, HOOK, SPLITTER, 100, 100, 262n, -23_400, quote] as const;
const ten = () => [CREATOR, -52_200, true, LOCKER, HOOK, SPLITTER, 100, 100, 262n, -23_400] as const;

type ChainPortal = {
  declares: number;
  returns: readonly AbiParameter[];
  record: readonly unknown[];
  /// The one token this Portal launched. Every other address reads back as the
  /// all-zero struct, which is what a real Portal answers and what keeps two
  /// fixtures from both claiming the same token.
  claims: Address;
};
type Call = {address: Address; abi: unknown; functionName: string; args?: readonly unknown[]};

/// A reader that answers the Portal lookups, the quote's own price, and the
/// token's reads, and records every multicall's function names so a test can
/// assert what was and was not asked.
///
/// `token` is optional: without it the token's own reads all fail, which is the
/// old path and lands on `unreadable`. That is what the gate tests want, so
/// that a change letting a refused launch read on shows up as a call count.
function chainReader(
  chain: Record<string, ChainPortal>,
  opts: {token?: boolean} = {}
) {
  const calls: string[][] = [];
  const fail = {status: "failure" as const, error: new Error("execution reverted")};
  const ok = (result: unknown) => ({status: "success" as const, result});
  const reader = {
    chain: {contracts: {multicall3: {address: "0xcA11bde05977b3631167028862bE2a173976CA11"}}},
    async multicall({contracts}: {contracts: readonly Call[]}) {
      calls.push(contracts.map((c) => c.functionName));
      return contracts.map((c) => {
        const at = c.address.toLowerCase();
        switch (c.functionName) {
          case "LAUNCH_STRUCT_WORDS": {
            const p = chain[at];
            // Portal #1 declares nothing: it predates the discriminator.
            return p && p.declares > 0 ? ok(p.declares) : fail;
          }
          // Portal #6 has no `registry()`; Portal #7 does, and that is the only
          // thing separating them. These fixtures are #6 and older.
          case "registry":
            return fail;
          case "launches": {
            // ARGUS's own launch, on the v3 line, which is what makes it
            // priceable. Answered only for the legacy ten-output decode.
            if (String(c.args?.[0]).toLowerCase() === ARGUS.toLowerCase()) {
              if (at !== P1.toLowerCase()) return ok(zeroLegacy);
              return legacyAsked(c.abi)
                ? ok([CREATOR, 403_400, 372_200, false, true, ARGUS_POOL, CREATOR, ZERO, LOCKER, 6978n])
                : fail;
            }
            const p = chain[at];
            if (!p) return fail;
            if (String(c.args?.[0]).toLowerCase() !== p.claims.toLowerCase()) return ok(zeroWide);
            const data = encodeAbiParameters(p.returns, p.record as never);
            try {
              return ok(decodeFunctionResult({abi: c.abi as Abi, functionName: "launches", data}));
            } catch (error) {
              return {status: "failure" as const, error};
            }
          }
          case "decimals":
            if (at === ARGUS.toLowerCase()) return ok(18);
            return opts.token ? ok(18) : fail;
          case "symbol":
            if (at === ARGUS.toLowerCase()) return ok("ARGUS");
            return opts.token ? ok("BABYARGUS") : fail;
          case "slot0":
            return at === ARGUS_POOL.toLowerCase()
              ? ok([ARGUS_SQRT, 339_576, 0, 1, 1, 0, true])
              : fail;
          case "name":
            return opts.token ? ok("Baby Argus") : fail;
          case "totalSupply":
            return opts.token ? ok(BABY_SUPPLY) : fail;
          case "balanceOf":
            return opts.token ? ok(0n) : fail;
          case "getCurrentBlockTimestamp":
            return opts.token ? ok(1_757_000_000n) : fail;
          case "getSlot0":
            // ONLY the pool the launch's own quote names. See BABY_POOL_ID.
            return opts.token && String(c.args?.[0]).toLowerCase() === BABY_POOL_ID
              ? ok([BABY_SQRT, -50_043, 0, 10_000])
              : fail;
          default:
            return fail;
        }
      });
    },
  };
  return {reader: reader as never, calls};
}

/// The all-zero struct a Portal answers for a token it never launched. A real
/// "no", and distinct from a revert.
const zeroLegacy = [ZERO, 0, 0, false, false, ZERO, ZERO, ZERO, ZERO, 0n];
/// The same "no", wide enough for any of the four shapes. Only word 0 is read
/// to decide it, so the tail's types do not matter.
const zeroWide = [...zeroLegacy, ZERO];

/// The legacy ten-output shape, told from the bonded ten by its third output.
function legacyAsked(abi: unknown): boolean {
  const fn = (abi as Abi).find((e) => e.type === "function" && e.name === "launches");
  const outs = fn && "outputs" in fn ? fn.outputs : [];
  return outs.length === 10 && outs[2]?.type === "int24";
}

const P6_ONLY = (quote: Address) => ({
  [P6.toLowerCase()]: {declares: 11, returns: ELEVEN, record: eleven(quote), claims: TOKEN},
});
/// Portal #1 carries ARGUS's own launch, on the v3 line, which is what makes
/// ARGUS priceable and therefore what makes a launch quoted in it listable.
const WITH_ARGUS = (quote: Address) => ({
  ...P6_ONLY(quote),
  [P1.toLowerCase()]: {declares: 0, returns: TEN, record: ten(), claims: ARGUS},
});

describe("a launch quoted in an approved asset the site can price", () => {
  it("🔴 renders, with its price COMPOSED through the quote", async () => {
    const {reader} = chainReader(WITH_ARGUS(ARGUS), {token: true});
    const read = await readTokenWith(reader, TOKEN, {portals: [P6, P1]});
    assert.equal(read.kind, "ok");
    if (read.kind !== "ok") return;
    assert.equal(read.quoteAsset.toLowerCase(), ARGUS.toLowerCase());
    assert.equal(read.quoteSymbol, "ARGUS");
    assert.equal(read.poolRead.kind, "ok");
    if (read.poolRead.kind !== "ok") return;
    // THE FIGURE. Not the raw ARGUS ratio, which would read about $6.7bn a
    // token, and not null, which is what the page returned before.
    assert.equal(read.poolRead.priceUsdc6X18, BABY_USD_X18.toString());
    assert.equal(read.poolRead.marketCapUsdc6, "12019383945", "$12,019.38");
    assert.equal(read.poolRead.poolId, BABY_POOL_ID);
  });

  it("withholds the pool's quote reserve, which is a raw amount and not dollars", async () => {
    // A price is a ratio and converts; a BALANCE is in the quote's own units at
    // the quote's own decimals, and this field is named and formatted as 6dp
    // dollars all the way to the screen.
    const {reader} = chainReader(WITH_ARGUS(ARGUS), {token: true});
    const read = await readTokenWith(reader, TOKEN, {portals: [P6, P1]});
    assert.equal(read.kind, "ok");
    if (read.kind !== "ok" || read.poolRead.kind !== "ok") return;
    assert.equal(read.poolRead.liquidityUsdc6, null);
    assert.equal(read.payouts.dividendsPaidUsdc6, null);
    assert.equal(read.creatorPaid, null);
  });
});

describe("a launch quoted in something nothing can price", () => {
  it("comes back unlisted, with the quote, and reads no token after the lookup", async () => {
    const {reader, calls} = chainReader(WITH_ARGUS(STRANGER), {token: true});
    const read = await readTokenWith(reader, TOKEN, {portals: [P6, P1]});
    assert.equal(read.kind, "unlisted");
    if (read.kind !== "unlisted") return;
    assert.equal(read.address, TOKEN.toLowerCase());
    assert.equal(read.quoteAsset.toLowerCase(), STRANGER.toLowerCase());
    // Nothing a panel could price or trade with rides along.
    assert.deepEqual(Object.keys(read).sort(), ["address", "kind", "quoteAsset"]);
    // THE CONTENT OF THIS TEST. The launch lookup, then the quote's own lookup,
    // and then nothing: no token read, no pool read, no log walk for a page
    // that will show a note.
    assert.equal(calls.length, 2);
    assert.ok(
      calls.every((c) => c.every((f) => ["launches", "LAUNCH_STRUCT_WORDS", "registry"].includes(f))),
      JSON.stringify(calls)
    );
  });
});

describe("the token page's read, for a USDC launch, is unchanged", () => {
  /// The eleven token reads the page has always made, in order.
  const TOKEN_READS = [
    "name",
    "symbol",
    "decimals",
    "totalSupply",
    "currentTaxes",
    "graduated",
    "mainPool",
    "logo",
    "taxExpiry",
    "balanceOf",
    "getCurrentBlockTimestamp",
  ];

  it("🔴 goes straight on to the token's own reads, with NO quote lookup", async () => {
    // The cost claim. Arc USDC short-circuits inside readQuoteUsd, so 147 of
    // Portal #6's 148 launches pay exactly what they paid before.
    const {reader, calls} = chainReader(P6_ONLY(USDC_6));
    const read = await readTokenWith(reader, TOKEN, {portals: [P6]});
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], TOKEN_READS);
    assert.equal(read.kind, "unreadable", "the double fails the token reads, so the old path lands here");
  });

  it("goes straight on for a #5 launch too, whose Portal pins USDC", async () => {
    const {reader, calls} = chainReader({
      [P5.toLowerCase()]: {declares: 10, returns: TEN, record: ten(), claims: TOKEN},
    });
    const read = await readTokenWith(reader, TOKEN, {portals: [P5]});
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], TOKEN_READS);
    assert.equal(read.kind, "unreadable");
  });

  it("carries Arc USDC as its quote, priced at the identity", async () => {
    assert.equal(USDC_QUOTE.decimals, 6);
    assert.equal(USDC_QUOTE.priceUsdc6X18, 10n ** 24n, "one dollar in the price scale");
  });
});

describe("what the page shows instead", () => {
  const html = renderToStaticMarkup(createElement(NotListed, {address: TOKEN}));

  it("says the token is not listed, with its address and an Arcscan link", () => {
    assert.match(html, /This token is not listed on arguspad\.io\./);
    assert.ok(html.includes(`href="https://arc-scan.org/token/${TOKEN}"`), html);
    assert.ok(html.includes(TOKEN), "the full address rides the copy control");
  });

  it("prices nothing and trades nothing", () => {
    // The words each of those panels leads with. None of them may appear.
    for (const word of ["$", "Buy", "Sell", "Trade", "Market cap", "Price", "Liquidity", "Fees", "Claim"]) {
      assert.ok(!html.includes(word), `the note must not carry "${word}"`);
    }
  });

  it("keeps to plain punctuation", () => {
    const dashes = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
    assert.ok(!dashes.test(html), "no en or em dashes in copy");
  });
});

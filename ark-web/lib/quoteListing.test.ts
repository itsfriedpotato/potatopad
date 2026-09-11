/// A launch paired against anything but Arc USDC gets no token page.
///
/// Portal #6 can launch against other quotes, partners link every #6 launch to
/// /token/<address>, and every panel on that page reads the quote leg as 6dp
/// USDC. So on a production build such a launch must come back from the chain
/// read as `unlisted` BEFORE anything is priced, and the page must render the
/// note and nothing else. A USDC launch must take exactly the path it took.
///
/// The components that must not render (the trade panel, the chart, the trades
/// table, the fee card) take fields that exist only on the `ok` read, so an
/// `unlisted` read cannot be handed to them and still typecheck. What this file
/// adds is that the read stops before any of their data is even fetched, and
/// what the page shows instead.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {describe, it} from "node:test";
import {fileURLToPath} from "node:url";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {decodeFunctionResult, encodeAbiParameters, type Abi, type AbiParameter, type Address} from "viem";

import {NotListed} from "../app/token/[address]/NotListed";
import {readTokenWith} from "../app/token/[address]/chain";
import {bondedLaunchesAbi, quotedLaunchesAbi} from "./portals";
import {ALT_QUOTES_ENABLED, altQuotesOn, isUsdcQuote, listedOnSite} from "./quoteListing";
import {USDC_6} from "./v4";

const HERE = dirname(fileURLToPath(import.meta.url));

const ARGUS = "0xeCe5cA8bf9220718E5727754026757512212cb3c" as Address;
const P6 = "0x6666666666666666666666666666666666666666" as Address;
const P5 = "0x5555555555555555555555555555555555555555" as Address;
const TOKEN = "0x7a70000000000000000000000000000000000006" as Address;
const CREATOR = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4" as Address;
const LOCKER = "0x10c4e510c4e510c4e510c4e510c4e510c4e510c4" as Address;
const HOOK = "0x0000000000000000000000000000000000002044" as Address;
const SPLITTER = "0x5b11770000000000000000000000000000000001" as Address;

describe("which quotes the site lists", () => {
  it("turns the local switch on for exactly \"1\" and for nothing else", () => {
    assert.equal(altQuotesOn("1"), true);
    for (const raw of [undefined, "", "0", "true", "yes", " 1", "1 ", "01"]) {
      assert.equal(altQuotesOn(raw), false, JSON.stringify(raw));
    }
  });

  it("is off in this process, so the page tests below are the production path", () => {
    assert.equal(ALT_QUOTES_ENABLED, false);
  });

  it("lists Arc USDC always, and anything else only with the switch on", () => {
    assert.equal(listedOnSite(USDC_6, false), true);
    assert.equal(listedOnSite(USDC_6.toUpperCase().replace("0X", "0x") as Address, false), true);
    assert.equal(listedOnSite(ARGUS, false), false);
    assert.equal(listedOnSite(ARGUS, true), true);
    assert.equal(isUsdcQuote(ARGUS.toLowerCase()), false);
  });

  it("cannot be switched on by a Railway build: the Dockerfile declares no build arg for it", () => {
    // `next build` inlines NEXT_PUBLIC_* from the BUILD environment, and Railway
    // hands a service variable to a Docker build only through a declared ARG.
    const dockerfile = readFileSync(join(HERE, "..", "Dockerfile"), "utf8");
    assert.doesNotMatch(dockerfile, /^\s*(ARG|ENV)\s+NEXT_PUBLIC_ALT_QUOTES/m);
  });
});

/* -------------------------------------------------------------------------- */

/// What #6 and #5 really return, so the double encodes a record at its true
/// width and decodes it at whatever width the caller asked for, as viem does.
const ELEVEN = quotedLaunchesAbi[0].outputs;
const TEN = bondedLaunchesAbi[0].outputs;
const eleven = (quote: Address) =>
  [CREATOR, -405_400, true, LOCKER, HOOK, SPLITTER, 100, 300, 7n, -376_400, quote] as const;
const ten = () => [CREATOR, -405_400, true, LOCKER, HOOK, SPLITTER, 100, 300, 7n, -376_400] as const;

type ChainPortal = {declares: number; returns: readonly AbiParameter[]; record: readonly unknown[]};
type Call = {address: Address; abi: unknown; functionName: string; args?: readonly unknown[]};

/// A reader that answers `resolveLaunch` from `chain`, then records every later
/// multicall and fails it. A read that stops at the guard asks exactly once; a
/// read that goes on reaches the token's own reads, which is the old path.
function chainReader(chain: Record<string, ChainPortal>) {
  const calls: string[][] = [];
  const reader = {
    chain: {contracts: {multicall3: {address: "0xcA11bde05977b3631167028862bE2a173976CA11"}}},
    async multicall({contracts}: {contracts: readonly Call[]}) {
      calls.push(contracts.map((c) => c.functionName));
      if (calls.length > 1) throw new Error("the double answers the Portal lookup only");
      return contracts.map((c) => {
        const p = chain[c.address.toLowerCase()];
        if (c.functionName === "LAUNCH_STRUCT_WORDS") return {status: "success", result: p.declares};
        // Portal #6 has no `registry()`; Portal #7 does, and that is the only
        // thing separating them. These fixtures are #6, so it reverts.
        if (c.functionName === "registry") {
          return {status: "failure", error: new Error("execution reverted")};
        }
        const data = encodeAbiParameters(p.returns, p.record as never);
        try {
          return {
            status: "success",
            result: decodeFunctionResult({abi: c.abi as Abi, functionName: "launches", data}),
          };
        } catch (error) {
          return {status: "failure", error};
        }
      });
    },
  };
  return {reader: reader as never, calls};
}

const onP6 = (quote: Address) => chainReader({[P6.toLowerCase()]: {declares: 11, returns: ELEVEN, record: eleven(quote)}});

describe("the token page's read, for a launch quoted in something other than USDC", () => {
  it("comes back unlisted, with the quote, and reads nothing after the Portal lookup", async () => {
    const {reader, calls} = onP6(ARGUS);
    const read = await readTokenWith(reader, TOKEN, {portals: [P6], altQuotes: false});
    assert.equal(read.kind, "unlisted");
    if (read.kind !== "unlisted") return;
    assert.equal(read.address, TOKEN.toLowerCase());
    assert.equal(read.quoteAsset.toLowerCase(), ARGUS.toLowerCase());
    // Nothing a panel could price or trade with rides along.
    assert.deepEqual(Object.keys(read).sort(), ["address", "kind", "quoteAsset"]);
    // THE CONTENT OF THIS TEST. One multicall, the Portal lookup: no token
    // read, no pool read, no log walk for a launch the page will not show.
    assert.equal(calls.length, 1);
    assert.ok(
      calls[0].every(
        (f) => f === "launches" || f === "LAUNCH_STRUCT_WORDS" || f === "registry"
      ),
      calls[0].join(",")
    );
  });

  it("is unlisted by default, because the switch is off in a production build", async () => {
    const {reader} = onP6(ARGUS);
    const read = await readTokenWith(reader, TOKEN, {portals: [P6]});
    assert.equal(read.kind, "unlisted");
  });

  it("reads on as it always did with the local switch on", async () => {
    const {reader, calls} = onP6(ARGUS);
    const read = await readTokenWith(reader, TOKEN, {portals: [P6], altQuotes: true});
    assert.equal(calls.length, 2);
    assert.equal(read.kind, "unreadable", "the double fails the token reads, so the old path lands here");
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

  it("goes straight on to the token's own reads on #6", async () => {
    const {reader, calls} = onP6(USDC_6);
    const read = await readTokenWith(reader, TOKEN, {portals: [P6], altQuotes: false});
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], TOKEN_READS);
    assert.equal(read.kind, "unreadable", "the double fails the token reads, so the old path lands here");
  });

  it("goes straight on for a #5 launch too, whose Portal pins USDC", async () => {
    const {reader, calls} = chainReader({[P5.toLowerCase()]: {declares: 10, returns: TEN, record: ten()}});
    const read = await readTokenWith(reader, TOKEN, {portals: [P5], altQuotes: false});
    assert.deepEqual(calls[1], TOKEN_READS);
    assert.equal(read.kind, "unreadable");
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

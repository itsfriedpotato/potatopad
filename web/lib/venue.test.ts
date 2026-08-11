import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { toEventSelector } from "viem";
import { keepInRouterRecipient, poolPriceAbi, slipstreamSwapRouterAbi } from "./venue";

// These guard a MONEY path. The sell flow parks its output in the router and then
// unwraps it to native ETH, and the sentinel that means "park it" differs between
// the two router generations. Getting it wrong breaks every sell on one venue.
test("keepInRouterRecipient uses each router's own sentinel", () => {
  // up. ships the ORIGINAL SwapRouter: address(0) means "send it to me".
  assert.equal(
    keepInRouterRecipient("slipstream"),
    "0x0000000000000000000000000000000000000000",
  );
  // Uniswap here is SwapRouter02, whose Constants.ADDRESS_THIS is address(2).
  assert.equal(
    keepInRouterRecipient("univ3"),
    "0x0000000000000000000000000000000000000002",
  );
  // The two must never coincide; that is the whole point of the helper.
  assert.notEqual(keepInRouterRecipient("univ3"), keepInRouterRecipient("slipstream"));
});

test("up.'s exactInputSingle struct is keyed by tickSpacing, not fee", () => {
  const params = slipstreamSwapRouterAbi.find(
    (e) => e.type === "function" && e.name === "exactInputSingle",
  );
  assert.ok(params, "exactInputSingle missing from the up. router ABI");
  const fields = (params as { inputs: readonly { components?: readonly { name: string }[] }[] })
    .inputs[0].components!.map((c) => c.name);
  // Field ORDER is consensus-critical: it decides the selector, and this exact
  // ordering was verified byte for byte against a real up. buy transaction
  // (0xfefaee6c…f66fcc, selector 0xa026383e).
  assert.deepEqual(fields, [
    "tokenIn",
    "tokenOut",
    "tickSpacing",
    "recipient",
    "deadline",
    "amountIn",
    "amountOutMinimum",
    "sqrtPriceLimitX96",
  ]);
});

test("poolPriceAbi stays at two fields so it decodes both venues", () => {
  const slot0 = poolPriceAbi.find((e) => e.name === "slot0");
  assert.ok(slot0);
  // Six fields reverts on every Uniswap pool (feeProtocol is not a bool); seven
  // reverts on every up. pool. Two is the only shape that reads both, because a
  // static tuple decode ignores trailing words.
  assert.equal(slot0!.outputs.length, 2);
  assert.deepEqual(slot0!.outputs.map((o) => o.name), ["sqrtPriceX96", "tick"]);
});

/**
 * The ONE venue difference that turned out not to exist.
 *
 * Four separate log scanners hardcode a Uniswap V3 `Swap` signature and none of
 * them branch on venue: lib/buys.ts, lib/tokenFeed.ts, lib/migrated/detect.ts and
 * app/api/trades/route.ts. If Slipstream's event differed in ANY parameter, its
 * topic0 would differ, every up. pool would be invisible to Recent buys, the
 * activity panel AND migrated detection, and nothing would error.
 *
 * It does not differ. Verified live on Robinhood (chainId 4663) against up.'s
 * busiest pool, UP/WETH 1% at 0x23d641feccd207e8794c593e8240444a0674c4ba: its
 * swap logs carry topic0 0xc42079f9…cca67 with 3 topics and 5 data words, which
 * is byte for byte Uniswap V3's `Swap`. So the shared signature is CORRECT for
 * both venues and must not be "fixed" into a venue branch.
 *
 * This test reads the real strings out of the scanners rather than restating
 * them, so a future edit to any one of them fails here instead of silently
 * blinding one venue.
 */
test("both venues emit the same Swap event, so one signature scans both", () => {
  const SWAP_TOPIC0 =
    "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";

  const sources = [
    "./buys.ts",
    "./tokenFeed.ts",
    "./migrated/detect.ts",
    "../app/api/trades/route.ts",
  ];

  for (const rel of sources) {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    const sig = src.match(/"(event Swap\([^"]*\))"/)?.[1];
    assert.ok(sig, `no Swap event signature found in ${rel}`);
    assert.equal(
      toEventSelector(sig!.replace(/^event /, "")),
      SWAP_TOPIC0,
      `${rel} scans for a Swap topic0 that no live pool emits`,
    );
  }
});

/// The PnL keeper indexes USDC-quoted launches and nothing else.
///
/// It runs in PRODUCTION, and what it writes is a 6dp dollar figure per fill.
/// A pair quoted in an 18dp token has an 18dp quote leg, so the one thing this
/// file must prove is that such a leg can never reach the walk - not by
/// default, not by `--token`, and not if the board ever stops leaving those
/// rows out itself.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {describe, it} from "node:test";
import {fileURLToPath} from "node:url";

import type {BoardEntry} from "../../lib/board";
import {indexableLaunches, quotedInUsdc} from "./launches";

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

describe("the keeper indexes USDC-quoted launches only", () => {
  it("skips a non-USDC pair on the default path, and says it skipped it", () => {
    const {wanted, skipped} = indexableLaunches(BOARD, []);
    assert.deepEqual(addresses(wanted), [USDC_PAIR]);
    assert.deepEqual(addresses(skipped), [ARGUS_PAIR]);
  });

  it("skips a non-USDC pair named by --token, so naming it cannot get it past", () => {
    const {wanted, skipped} = indexableLaunches(BOARD, [ARGUS_PAIR]);
    assert.deepEqual(addresses(wanted), []);
    assert.deepEqual(addresses(skipped), [ARGUS_PAIR]);
  });

  it("still indexes the USDC pair when --token names both", () => {
    const {wanted, skipped} = indexableLaunches(BOARD, [USDC_PAIR, ARGUS_PAIR]);
    assert.deepEqual(addresses(wanted), [USDC_PAIR]);
    assert.deepEqual(addresses(skipped), [ARGUS_PAIR]);
  });

  it("treats a row with no quote as NOT USDC", () => {
    const lost = row("0x7a70000000000000000000000000000000000003", undefined);
    assert.equal(quotedInUsdc(lost), false);
    assert.deepEqual(addresses(indexableLaunches([lost], []).wanted), []);
  });

  it("reads the quote case-insensitively", () => {
    assert.equal(quotedInUsdc(row(USDC_PAIR, USDC.toUpperCase().replace("0X", "0x"))), true);
    assert.equal(quotedInUsdc(row(ARGUS_PAIR, ARGUS.toLowerCase())), false);
  });

  it("selects through this module on every path, and refuses again where it writes", () => {
    // Held in the keeper's own source, because index.ts runs on import: `wanted`
    // comes out of `indexableLaunches` rather than a filter written inline that
    // a later edit could route `--token` around, and `walkToken` refuses a
    // non-USDC row before it reads or writes anything.
    const source = readFileSync(join(HERE, "index.ts"), "utf8");
    const has = (re: RegExp) => re.test(source);
    assert.ok(has(/indexableLaunches\(board\.entries,\s*args\.tokens\)/), "`wanted` must come from indexableLaunches");
    assert.ok(!has(/board\.entries\.filter\(/), "a second, inline selection would bypass the rule");
    assert.ok(
      has(/async function walkToken\([\s\S]*?if \(!quotedInUsdc\(e\)\)[\s\S]*?const venue = venueFor\(e\);/),
      "walkToken must refuse a non-USDC row before it reads anything"
    );
  });
});

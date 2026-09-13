/// Portal #7, tested before it exists on chain.
///
/// WHY A FIXTURE AND FAKES RATHER THAN A FORK, the same reason `portal6.test.ts`
/// gives: #7 has no address yet. What CAN be pinned is everything the site
/// derives from the contract's shape - the calldata the create page builds, the
/// read that tells #7 from #6, the third claim bucket, and the hook-salt reads -
/// and each is checked against `lib/fixtures/ArgusV4Portal7.abi.json` and its two
/// companions, which are SUBSETS OF THE FORGE ARTIFACTS rather than second
/// hand-written ABIs. Two hand-written copies agreeing is evidence about nothing
/// but each other.
///
/// 🔴 THE ONE THING THIS FILE IS REALLY ABOUT. Portal #6 and Portal #7 return
/// the SAME ELEVEN WORDS and both answer `LAUNCH_STRUCT_WORDS()` with 11, so
/// every decode succeeds against either and nothing throws. A #7 launch read as
/// a #6 one renders perfectly and is wrong about exactly one thing: what it pays
/// its creator, its treasury and its holders in. `registry()` is the only thing
/// that separates them, so half the assertions below are about the SAME reads
/// answering differently for the two Portals.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {describe, it} from "node:test";
import {fileURLToPath} from "node:url";
import {
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  parseAbi,
  toEventSelector,
  toFunctionSelector,
  type Abi,
  type AbiFunction,
  type AbiParameter,
  type Address,
  type Hex,
} from "viem";

import {readBoardWith, type BoardReader} from "./board.js";
import {claimParkedButton, feeFigures, paidFigures, parkedRows, type CreatorPayout, type LockerView} from "./fees.js";
import {SELECTORS} from "./hookSalt/portal-reads.mjs";
import {PAID_TOPIC, sumByCurrency} from "./payouts.js";
import {
  EXPECT_CONVERT,
  expectConvertFor,
  payoutNote,
  portal7LaunchBatch,
  portal7LaunchParams,
  portal7LaunchAbi,
} from "./portal7.js";
import {quotedLaunchesAbi, recordShape, resolveLaunch, type LaunchReader} from "./portals.js";
import {USDC_QUOTE} from "./quotePricing.js";
import {LAUNCH_QUOTE, quotedLaunchAbi, quotedLaunchParams} from "./quotedLaunch.js";
import {USDC_6} from "./v4.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) =>
  JSON.parse(readFileSync(join(HERE, "fixtures", `${name}.abi.json`), "utf8")) as {
    commit: string;
    methodIdentifiers: Record<string, string>;
    abi: Abi;
  };

const PORTAL7_ABI = fixture("ArgusV4Portal7");
const SPLITTER7_ABI = fixture("ArgusV4HookedSplitter7");
const REGISTRY_ABI = fixture("ArgusQuoteRouteRegistry");

function compiled(f: {abi: Abi}, name: string): AbiFunction {
  const fn = f.abi.find((x): x is AbiFunction => x.type === "function" && x.name === name);
  if (!fn) throw new Error(`the fixture has no ${name}; regenerate it from the forge artifact`);
  return fn;
}

const typed = (ps: readonly AbiParameter[]) => ps.map((p) => `${p.type} ${p.name}`);

const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const P7 = "0x7777777777777777777777777777777777777777" as Address;
const P6 = "0x6666666666666666666666666666666666666666" as Address;
const REGISTRY = "0x9e9157a9e9157a9e9157a9e9157a9e9157a9e915" as Address;
const TOKEN = "0x7a70000000000000000000000000000000000007" as Address;
const CREATOR = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4" as Address;
const LOCKER = "0x10c4e510c4e510c4e510c4e510c4e510c4e510c4" as Address;
const HOOK = "0x0000000000000000000000000000000000002044" as Address;
const SPLITTER = "0x5b11770000000000000000000000000000000001" as Address;
/// ARGUS, a real quote that is not USDC: the case where the pairing and the
/// payout asset differ on #7.
const ARGUS = "0xece5ca8bf9220718e5727754026757512212cb3c" as Address;

const TICK_START = -405_400;
const TICK_BOND = -376_400;

const ELEVEN = quotedLaunchesAbi[0].outputs;
const eleven = (creator: Address, quote: Address) =>
  [creator, TICK_START, true, LOCKER, HOOK, SPLITTER, 100, 300, 7n, TICK_BOND, quote] as const;
const ZEROS = [ZERO, 0, false, ZERO, ZERO, ZERO, 0, 0, 0n, 0, ZERO] as const;

/* ------------------------------- the double ------------------------------- */

type Call = {address: Address; abi: unknown; functionName: string; args?: readonly unknown[]};
type Portal = {
  /// What `LAUNCH_STRUCT_WORDS()` answers. ELEVEN on both #6 and #7.
  declares: number;
  /// What `registry()` answers, or null where it reverts - which is #6 and
  /// every Portal before it.
  registry: Address | null;
  records: Record<string, readonly unknown[]>;
};

/// A reader over Portals that answer like the chain: the record is encoded at
/// its true width and decoded with whatever ABI the caller ASKED for, so a
/// decode that cannot succeed fails here too.
function reader(chain: Record<string, Portal>): LaunchReader {
  return {
    async multicall({contracts}: {contracts: readonly Call[]}) {
      return contracts.map((c) => {
        const p = chain[c.address.toLowerCase()];
        if (c.functionName === "LAUNCH_STRUCT_WORDS") {
          return {status: "success" as const, result: p.declares};
        }
        if (c.functionName === "registry") {
          return p.registry === null
            ? {status: "failure" as const, error: new Error("execution reverted")}
            : {status: "success" as const, result: p.registry};
        }
        const token = String(c.args?.[0]).toLowerCase();
        const data = encodeAbiParameters(ELEVEN, (p.records[token] ?? ZEROS) as never);
        try {
          return {
            status: "success" as const,
            result: decodeFunctionResult({abi: c.abi as Abi, functionName: "launches", data}) as readonly unknown[],
          };
        } catch (error) {
          return {status: "failure" as const, error};
        }
      });
    },
  } as unknown as LaunchReader;
}

const portal7 = (records: Record<string, readonly unknown[]> = {}): Portal => ({
  declares: 11,
  registry: REGISTRY,
  records,
});
const portal6 = (records: Record<string, readonly unknown[]> = {}): Portal => ({
  declares: 11,
  registry: null,
  records,
});

/* -------------------------------------------------------------------------- */

describe("Portal #7 is told from #6 by registry(), never by the record", () => {
  it("reads a #7 launch and carries its registry", async () => {
    const found = await resolveLaunch(
      reader({[P7]: portal7({[TOKEN]: eleven(CREATOR, ARGUS)}), [P6]: portal6()}),
      TOKEN,
      [P7, P6]
    );
    assert.equal(found.kind, "found");
    if (found.kind !== "found") return;
    assert.equal(found.portal, P7);
    assert.equal(found.hooked?.registry?.toLowerCase(), REGISTRY);
  });

  it("leaves a #6 launch with no registry, so the two are not confused", async () => {
    // The control, and the one that matters: #6 answers the SAME width and the
    // SAME eleven fields. If this ever comes back non-null, every #6 launch
    // would be read as a #7 one and the fee card would ask its splitter for a
    // bucket that splitter does not have.
    const found = await resolveLaunch(
      reader({[P6]: portal6({[TOKEN]: eleven(CREATOR, USDC_6)})}),
      TOKEN,
      [P6]
    );
    assert.equal(found.kind, "found");
    if (found.kind !== "found") return;
    assert.equal(found.hooked?.registry, null);
  });

  it("decodes a #7 record exactly as a #6 one: the width cannot separate them", async () => {
    // Both answer 11 and both take the "quoted" shape. This is the fact that
    // makes `registry()` necessary rather than a nicety.
    assert.equal(recordShape(11), "quoted");
    const found = await resolveLaunch(
      reader({[P7]: portal7({[TOKEN]: eleven(CREATOR, ARGUS)})}),
      TOKEN,
      [P7]
    );
    if (found.kind !== "found") return assert.fail("not found");
    // The hook is word 4, which is where the board and the token page read the
    // bonded flag from. The locker is word 3 and lands in slot 8 of the
    // normalised record, and the milestone in slot 2 - all exactly as on #6.
    assert.equal(found.hooked?.hook.toLowerCase(), HOOK);
    assert.equal(found.hooked?.splitter.toLowerCase(), SPLITTER);
    assert.equal(found.launch[2], TICK_BOND);
    assert.equal(String(found.launch[8]).toLowerCase(), LOCKER);
    assert.deepEqual([found.hooked?.buyTaxBps, found.hooked?.sellTaxBps], [100, 300]);
  });

  it("takes word 10 as the PAIRING quote on #7, which is not the payout asset", async () => {
    // The launch pays out in USDC - it is not keep-listed - while the pool
    // still trades against ARGUS. Word 10 answers the pool question only.
    const found = await resolveLaunch(
      reader({[P7]: portal7({[TOKEN]: eleven(CREATOR, ARGUS)})}),
      TOKEN,
      [P7]
    );
    if (found.kind !== "found") return assert.fail("not found");
    assert.equal(found.hooked?.quoteAsset.toLowerCase(), ARGUS);
  });
});

describe("the board needs no Portal #7 branch", () => {
  it("asks a #7 Portal exactly what it asks #6, and never registry()", async () => {
    // 🔴 THE BOARD HAS ITS OWN DISCRIMINATOR AND ITS OWN STRIDE, separate from
    // `resolveLaunch`'s: `tokenCount`, `splitterImpl` and
    // `LAUNCH_STRUCT_WORDS`, three reads per Portal. #7 answers all three
    // exactly as #6 does - 11 words, a splitter implementation - so the board
    // needs no #7 branch at all, and this pins that rather than assuming it. A
    // future edit that teaches the board about #7 shows up here as a fourth
    // read, and a stride mismatch in that file has silently dropped a whole
    // Portal's tokens from the board before.
    const asked: string[] = [];
    let launchOutputs = -1;
    const ok = (result: unknown) => ({status: "success" as const, result});
    const fail = (why: string) => ({status: "failure" as const, error: new Error(why)});
    const board = await readBoardWith(
      {
        async multicall({contracts}: {contracts: readonly Call[]}) {
          return contracts.map((c) => {
            asked.push(c.functionName);
            switch (c.functionName) {
              case "tokenCount":
                return ok(1n);
              // #7 is hooked, exactly as #6 is.
              case "splitterImpl":
                return ok(SPLITTER);
              case "LAUNCH_STRUCT_WORDS":
                return ok(11);
              case "allTokens":
                return ok(TOKEN);
              case "launches": {
                // Which width the board CHOSE, which is the whole question.
                const fn = (c.abi as readonly AbiFunction[]).find((x) => x.name === "launches");
                launchOutputs = fn?.outputs.length ?? -1;
                const data = encodeAbiParameters(ELEVEN, eleven(CREATOR, USDC_6) as never);
                return ok(decodeFunctionResult({abi: c.abi as Abi, functionName: "launches", data}));
              }
              case "name":
                return ok("Seven");
              case "symbol":
                return ok("SVN");
              case "decimals":
                return ok(18);
              case "totalSupply":
                return ok(1_000_000_000n * 10n ** 18n);
              case "getSlot0":
                return ok([79228162514264337593543950336n, TICK_START + 2_000, 0, 0]);
              case "logo":
                return ok("");
              // The hooked token carries both tax legs in the record itself.
              case "currentTaxes":
                return fail("function does not exist");
              case "creatorBps":
                return ok(10_000);
              case "dividendBps":
              case "burnBps":
                return ok(0);
              // Asked of the HOOK, not the Portal: on a v4 line the bond flag is
              // the hook's. #7's hook answers it exactly as #6's does.
              case "bonded":
                return ok(true);
              default:
                return fail(`unexpected read: ${c.functionName}`);
            }
          });
        },
        async readContract(args: {functionName: string}) {
          throw new Error(`readContract(${args.functionName}): the board reads through multicall only`);
        },
      } as unknown as BoardReader,
      [P7]
    );

    assert.deepEqual(
      asked.slice(0, 3),
      ["tokenCount", "splitterImpl", "LAUNCH_STRUCT_WORDS"],
      "a fourth phase-1 read means the board grew a #7 branch"
    );
    assert.ok(!asked.includes("registry"), "the board must not pay for a read it has no use for");
    assert.equal(launchOutputs, 11, "#7 is decoded at eleven words, chosen by its own declaration");
    assert.deepEqual(
      board?.entries.map((e) => e.address.toLowerCase()),
      [TOKEN]
    );
    assert.deepEqual(board?.unreadable, []);
    const row = board!.entries[0];
    assert.deepEqual([row.buyTaxBps, row.sellTaxBps], [100, 300]);
    assert.equal(row.graduated, true, "the bond flag comes off the hook on #7 as on #6");
    assert.notEqual(row.boardingBps, null, "word 9 is a real tickBond on #7 too");
  });

  it("emits the same TokenCreated the create page already decodes", () => {
    // The create page reads the launched token's address out of this log with
    // `portalAbi`, which carries #6's declaration. A #7 event with the same name
    // and different parameters would not throw - it would decode whichever
    // fields happened to line up - so the topics are compared instead.
    const topic = (f: {abi: Abi}) =>
      toEventSelector(f.abi.find((x) => x.type === "event" && x.name === "TokenCreated") as never);
    assert.equal(topic(PORTAL7_ABI), topic(fixture("ArgusV4Portal6")));
  });
});

describe("Portal #7's launch encodes as the compiled Portal decodes it", () => {
  const BASE = {
    name: "Seven",
    symbol: "SVN",
    totalSupply: 1_000_000_000n * 10n ** 18n,
    startFdvUsdc6: 2_500n * 10n ** 6n,
    bondFdvUsdc6: 45_000n * 10n ** 6n,
    buyTaxBps: 100,
    sellTaxBps: 300,
    creatorBps: 5_000,
    burnBps: 2_000,
    dividendBps: 2_000,
    liquidityBps: 1_000,
  } as const;
  const META = {
    imageURI: "ipfs://bafy",
    website: "https://argus.example",
    twitter: "argus",
    telegram: "argus",
    description: "seven",
  } as const;
  const SALT = `0x${"11".repeat(32)}` as Hex;
  const HOOK_SALT = `0x${"22".repeat(32)}` as Hex;
  const DEV_BUY = 12_345_678n;

  it("is byte-identical to an encode through the forge artifact's ABI", () => {
    const args = [
      portal7LaunchParams(BASE, DEV_BUY, LAUNCH_QUOTE, EXPECT_CONVERT.QUOTE),
      META,
      SALT,
      HOOK_SALT,
    ] as const;
    const ours = encodeFunctionData({abi: portal7LaunchAbi, functionName: "launch", args});
    const theirs = encodeFunctionData({abi: PORTAL7_ABI.abi, functionName: "launch", args});
    assert.equal(ours, theirs);
    assert.equal(ours.slice(0, 10), `0x${PORTAL7_ABI.methodIdentifiers[
      "launch((string,string,uint256,uint256,uint256,uint16,uint16,uint16,uint16,uint16,uint16,uint256,address,uint8),(string,string,string,string,string),bytes32,bytes32)"
    ]}`);
  });

  it("has the compiled field order, with expectConvert appended fourteenth", () => {
    /// The struct's fields. `AbiParameter` only carries `components` on the
    /// tuple members of the union, and both of these ARE tuples - `launch`
    /// takes two structs - so this narrows rather than asserts something new.
    const fields = (fn: AbiFunction) =>
      typed((fn.inputs[0] as {components?: readonly AbiParameter[]}).components ?? []);

    const want = fields(compiled(PORTAL7_ABI, "launch"));
    assert.equal(want.length, 14);
    assert.equal(want[13], "uint8 expectConvert");
    // #6's thirteen are the first thirteen of #7's fourteen, which is what lets
    // the create page build ONE params object and append to it.
    const six = fields(
      quotedLaunchAbi.find((x) => x.type === "function" && x.name === "launch") as AbiFunction
    );
    assert.deepEqual(want.slice(0, 13), six);
  });

  it("does not share #6's selector, so neither encoding can reach the other Portal", () => {
    const seven = encodeFunctionData({
      abi: portal7LaunchAbi,
      functionName: "launch",
      args: [portal7LaunchParams(BASE, 0n, LAUNCH_QUOTE, EXPECT_CONVERT.QUOTE), META, SALT, HOOK_SALT],
    });
    const six = encodeFunctionData({
      abi: quotedLaunchAbi,
      functionName: "launch",
      args: [quotedLaunchParams(BASE, 0n, LAUNCH_QUOTE), META, SALT, HOOK_SALT],
    });
    assert.notEqual(seven.slice(0, 10), six.slice(0, 10));
    // #6's own selector is unchanged by everything in this file.
    assert.equal(six.slice(0, 10), "0x67e33d78");
  });

  it("is not payable, so the dev buy cannot ride msg.value", () => {
    assert.equal(compiled(PORTAL7_ABI, "launch").stateMutability, "nonpayable");
  });

  it("puts the approval before the launch in the batch, both from one dev buy", () => {
    const calls = portal7LaunchBatch({
      portal: P7,
      quote: LAUNCH_QUOTE,
      devBuy: DEV_BUY,
      params: BASE,
      meta: META,
      salt: SALT,
      hookSalt: HOOK_SALT,
      expectConvert: EXPECT_CONVERT.QUOTE,
    });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].to, LAUNCH_QUOTE);
    assert.equal(calls[0].data.slice(0, 10), "0x095ea7b3");
    assert.equal(calls[1].to, P7);
    // The launch in the batch is the SAME encoding as the single transaction,
    // dev buy included: a batch that approved one amount and launched another
    // would revert on the second call.
    assert.equal(
      calls[1].data,
      encodeFunctionData({
        abi: portal7LaunchAbi,
        functionName: "launch",
        args: [portal7LaunchParams(BASE, DEV_BUY, LAUNCH_QUOTE, EXPECT_CONVERT.QUOTE), META, SALT, HOOK_SALT],
      })
    );
  });
});

describe("expectConvert says what the page showed, and a USDC launch says QUOTE", () => {
  it("is 1 for a USDC launch, never 2", () => {
    // 🔴 THE TRAP (review A, N-1). `2` means CONVERTED, not "pays dollars".
    // On the default quote the payout IS the quote, so `2` reverts
    // PayoutAssetChanged(0x3600) - an error naming USDC on a launch that pays
    // USDC. A page that mapped "pays USDC" to 2 would brick every USDC launch.
    const value = expectConvertFor({quote: LAUNCH_QUOTE, payoutAsset: LAUNCH_QUOTE});
    assert.equal(value, EXPECT_CONVERT.QUOTE);
    assert.equal(value, 1);
  });

  it("is 1 for a keep-listed quote, which pays out in itself", () => {
    assert.equal(expectConvertFor({quote: ARGUS, payoutAsset: ARGUS}), EXPECT_CONVERT.QUOTE);
  });

  it("is 2 only when the quote converts to USDC", () => {
    assert.equal(expectConvertFor({quote: ARGUS, payoutAsset: USDC_6}), EXPECT_CONVERT.USDC);
  });

  it("is never 0 and never above 2", () => {
    // 0 opts out of the protection the field exists for, and above 2 now
    // reverts ExpectConvertOutOfRange rather than reading as 0 - so an encoding
    // slip fails loudly instead of silently disabling the check.
    for (const pair of [
      {quote: LAUNCH_QUOTE, payoutAsset: LAUNCH_QUOTE},
      {quote: ARGUS, payoutAsset: ARGUS},
      {quote: ARGUS, payoutAsset: USDC_6},
    ]) {
      const v = expectConvertFor(pair);
      assert.ok(v === 1 || v === 2, `expectConvert must be 1 or 2, got ${v}`);
    }
    assert.ok(PORTAL7_ABI.abi.some((x) => x.type === "error" && x.name === "ExpectConvertOutOfRange"));
    assert.ok(PORTAL7_ABI.abi.some((x) => x.type === "error" && x.name === "PayoutAssetChanged"));
  });

  it("names the launch's currencies in the line the page shows", () => {
    assert.match(payoutNote({quoteSymbol: "USDC", payoutSymbol: "USDC"}), /pay out in USDC/);
    assert.match(payoutNote({quoteSymbol: "ARGUS", payoutSymbol: "USDC"}), /convert to USDC/);
  });

  it("declares every error the page names, so a refusal is a sentence not a selector", () => {
    // The refusals a creator can actually meet on #7: a quote whose route or
    // keeper is not set yet, and a keep-list flip between page load and signing.
    const declared = new Set<string>(
      portal7LaunchAbi.filter((x) => x.type === "error").map((x) => x.name)
    );
    for (const name of ["PayoutAssetChanged", "QuoteNotConvertible", "NoRoute", "NoKeeper", "TierDisabled"]) {
      assert.ok(declared.has(name), `${name} must be decodable by the create page`);
    }
  });
});

describe("the hook-salt reads Portal #7 answers", () => {
  it("are the SAME four selectors #6 answers, so the miner needs no #7 branch", () => {
    // The hook's init code carries the launch's quote on both Portals, so the
    // quoted forms serve both. What changes between them is the SPLITTER the
    // Portal predicts - which is why the salt is mined against `predictSplitter`
    // and `hookInitCodeHash` READ FROM THE PORTAL rather than rebuilt here.
    const mi = PORTAL7_ABI.methodIdentifiers;
    assert.equal(SELECTORS.hookInitCodeHashQuoted, `0x${mi["hookInitCodeHash(address,uint16,uint16,address)"]}`);
    assert.equal(SELECTORS.predictHookQuoted, `0x${mi["predictHook(address,bytes32,bytes32,uint16,uint16,address)"]}`);
    assert.equal(SELECTORS.predictSplitter, `0x${mi["predictSplitter(address,bytes32)"]}`);
    assert.equal(SELECTORS.hookCreate2Salt, `0x${mi["hookCreate2Salt(address,bytes32)"]}`);
  });

  it("leave #5's forms off #7, so asking the wrong Portal reverts instead of answering", () => {
    const on7 = new Set(Object.values(PORTAL7_ABI.methodIdentifiers).map((s) => `0x${s}`));
    assert.ok(!on7.has(SELECTORS.hookInitCodeHash), "#5's three-argument hash must not exist on #7");
    assert.ok(!on7.has(SELECTORS.predictHook), "#5's five-argument predictHook must not exist on #7");
  });

  it("answers registry(), which is what the site probes", () => {
    assert.equal(
      `0x${PORTAL7_ABI.methodIdentifiers["registry()"]}`,
      toFunctionSelector("function registry()")
    );
  });
});

describe("the registry reads the create page makes", () => {
  it("asks payoutAssetFor, the same question the Portal asks itself", () => {
    assert.equal(
      `0x${REGISTRY_ABI.methodIdentifiers["payoutAssetFor(address)"]}`,
      toFunctionSelector("function payoutAssetFor(address)")
    );
    assert.deepEqual(typed(compiled(REGISTRY_ABI, "payoutAssetFor").outputs), ["address "]);
  });
});

describe("the fee card's third bucket", () => {
  const base: LockerView = {
    locker: LOCKER,
    creator: CREATOR,
    treasury: ZERO,
    treasuryBps: 1000,
    positionBound: true,
    pendingKnown: true,
    pendingQuoteRaw: 0n,
    pendingTokenRaw18: 0n,
    parkedCreatorQuoteRaw: 0n,
    parkedTreasuryQuoteRaw: 0n,
    parkedCreatorToken18: null,
    parkedCreatorUsdc6: null,
    parkedTreasuryUsdc6: null,
    splitter: SPLITTER,
    claimOnly: true,
    processor: null,
    parkedTaxCreatorNative18: null,
    // The waiting pot is NOT read in these cases, so the reader stays shut:
    // waitingPot returns {kind: "none"} on a false waitingSupported, which is
    // what every assertion below already expects.
    waitingSupported: false,
    waitingQuoteRaw: null,
    waitingTokenRaw18: null,
    splitCreatorBps: null,
    splitDividendBps: null,
    rangeBound: null,
    // Arc USDC. A #7 launch quoted in anything else has its creator's share
    // SOLD and credited to `claimableUsdc6`, which is the bucket every
    // assertion below is about and is dollars whatever the quote was - so the
    // quote here is USDC and these tests stay a statement about that bucket
    // rather than about the alt-quote rendering.
    quoteAsset: USDC_6,
    quote: {symbol: "USDC", decimals: 6},
    quotePriceUsdc6X18: USDC_QUOTE.priceUsdc6X18,
  };

  /// The quote slice {paidFigures} needs, which for these is `base` itself.
  const USDC_QUOTE_VIEW = {
    quoteAsset: base.quoteAsset,
    quote: base.quote,
    quotePriceUsdc6X18: base.quotePriceUsdc6X18,
  };

  it("is read off the splitter as claimableUsdc6, which #6 does not have", () => {
    assert.ok(SPLITTER7_ABI.methodIdentifiers["claimableUsdc6(address)"]);
    assert.ok(SPLITTER7_ABI.methodIdentifiers["converts()"]);
  });

  it("returns three words from claim, with #6's first two in place", () => {
    // The selector is #6's and the third value is APPENDED, so a caller
    // decoding two words still reads the first two correctly - which is what
    // the card's claim probe does.
    assert.deepEqual(typed(compiled(SPLITTER7_ABI, "claim").outputs), [
      "uint256 amountUsdc6",
      "uint256 amount18",
      "uint256 usdcOut6",
    ]);
  });

  it("shows the creator's USDC as dollars, at SIX decimals and not native eighteen", () => {
    // $1.25, which read as native 18dp would be $0.00 and read the other way
    // would be $1,250,000.00.
    const figures = feeFigures({...base, parkedCreatorUsdc6: 1_250_000n}, null);
    assert.equal(figures.parkedCreatorUsdc, "$1.25");
  });

  it("shows a row for it, on a launch whose quote bucket is empty", () => {
    // The converted case: the splitter SOLD the quote, so `claimableQuote6` is
    // zero and all the money is in the USDC bucket. A card reading only the
    // first two buckets would say nothing is waiting.
    const rows = parkedRows({...base, parkedCreatorUsdc6: 4_340_000n}, false);
    assert.equal(rows.show, true);
    assert.equal(rows.creatorUsdc, true);
    assert.equal(rows.creator, false, "the quote bucket is empty and must not draw a $0.00 row");
  });

  it("hides the creator's USDC row when the lifetime block already carries it", () => {
    const rows = parkedRows({...base, parkedCreatorUsdc6: 4_340_000n}, true);
    assert.equal(rows.creatorUsdc, false, "the same balance must not appear twice on one card");
  });

  it("offers the claim when USDC is the only thing waiting", () => {
    // `claim(account)` pays all three legs and reverts only when every one is
    // zero, so a gate that ignored this bucket would hide the button from the
    // one creator whose money is actually there.
    const btn = claimParkedButton({
      splitter: SPLITTER,
      creator: CREATOR,
      account: CREATOR,
      parkedQuoteRaw: 0n,
      parkedToken18: 0n,
      parkedUsdc6: 4_340_000n,
      busy: null,
    });
    assert.equal(btn.show, true);
    assert.equal(btn.disabled, false);
  });

  it("still hides it when every bucket is empty", () => {
    const btn = claimParkedButton({
      splitter: SPLITTER,
      creator: CREATOR,
      account: CREATOR,
      parkedQuoteRaw: 0n,
      parkedToken18: 0n,
      parkedUsdc6: 0n,
      busy: null,
    });
    assert.equal(btn.show, false);
  });

  it("says what is waiting in USDC beside the lifetime tile", () => {
    const payout: CreatorPayout = {
      paidUsdc6: 31_650_000n,
      paidQuoteRaw: 0n,
      paidQuote: null,
      paidToken18: 0n,
      payments: 1,
      parkedQuoteRaw: 0n,
      parkedUsdc6: 4_340_000n,
      parkedToken18: 0n,
      creatorBps: 5_000,
      claimOnly: true,
    };
    assert.equal(paidFigures(payout, USDC_QUOTE_VIEW).parkedUsdc, "$4.34");
    // And nothing is claimed about USDC when there is none, so #6's card is
    // exactly what it was.
    assert.equal(paidFigures({...payout, parkedUsdc6: null}, USDC_QUOTE_VIEW).parkedUsdc, "");
  });
});

describe("a Portal #7 payout is summed in the currency it names", () => {
  const row = (currency: Address, amount: bigint, tx = "0xaa") => ({
    topics: [PAID_TOPIC, `0x${CREATOR.slice(2).padStart(64, "0")}`, `0x${currency.slice(2).padStart(64, "0")}`],
    data: `0x${amount.toString(16).padStart(64, "0")}`,
    transactionHash: tx,
  });

  it("counts a USDC payment on an ARGUS-paired launch as USDC, not as the token", () => {
    // 🔴 REVIEW A, L-3, WITH THE FORK RUN'S OWN FIGURE. Portal #7's fork test
    // paid the treasury 4.34 USDC on a launch quoted in ARGUS. The old rule -
    // "anything that is not the quote is the launched token" - put those
    // 4,340,000 units in an 18-decimal bucket, where they render as
    // 0.00000000000434 tokens and the USDC goes missing from every total.
    const sums = sumByCurrency([row(USDC_6, 4_340_000n)], {quote: ARGUS, token: TOKEN});
    assert.equal(sums.usdc6, 4_340_000n);
    assert.equal(sums.token18, 0n);
    assert.equal(sums.quoteRaw, 0n);
    assert.equal(sums.unrecognized, 0);
  });

  it("keeps all three currencies of one #7 launch apart", () => {
    // USDC from a conversion, ARGUS from the seven-day in-kind fallback, and
    // the token itself: three buckets, no arithmetic between them.
    const sums = sumByCurrency(
      [
        row(USDC_6, 4_340_000n, "0x01"),
        row(ARGUS, 21_096_380_000_000_000_000_000n, "0x02"),
        row(TOKEN, 3n * 10n ** 18n, "0x02"),
      ],
      {quote: ARGUS, token: TOKEN}
    );
    assert.equal(sums.usdc6, 4_340_000n);
    assert.equal(sums.quoteRaw, 21_096_380_000_000_000_000_000n);
    assert.equal(sums.token18, 3n * 10n ** 18n);
    assert.equal(sums.payments, 2);
  });

  it("leaves a USDC-quoted launch exactly as Portal #6 had it", () => {
    // The invariance control: on a USDC launch the quote IS USDC, so the whole
    // quote leg is dollars and there is no second bucket.
    const sums = sumByCurrency([row(USDC_6, 197_803_814n)], {quote: USDC_6, token: TOKEN});
    assert.equal(sums.usdc6, 197_803_814n);
    assert.equal(sums.quoteRaw, 0n);
  });
});

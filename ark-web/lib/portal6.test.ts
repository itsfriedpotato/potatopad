/// Portal #6, tested before it exists on chain.
///
/// WHY A FIXTURE AND FAKES RATHER THAN A FORK. Portal #6 has no address yet, so
/// nothing here can ask Arc. What CAN be pinned is everything the site derives
/// from the contract's shape: the calldata the create page builds for `launch`,
/// the width the board and the token page decode `launches` at, and the two
/// hook-salt reads whose signatures changed. Each is checked against
/// `lib/fixtures/ArgusV4Portal6.abi.json`, a subset of the forge artifact for
/// `ArgusV4Portal6` at 763b8fd, and not against a second hand-written ABI: two
/// hand-written copies agreeing is evidence about nothing but each other.
///
/// THE MULTICALL DOUBLES ENCODE AND DECODE. `portals.test.ts` hands records
/// back as arrays, which is right for what it tests and useless here: the whole
/// question on this line is which decodes SUCCEED against which widths, and
/// only viem can answer it. So each double ABI-encodes the record a Portal
/// really returns and decodes it with whatever ABI the caller asked for, which
/// is what `multicall({allowFailure: true})` does with an `eth_call` result.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {describe, it} from "node:test";
import {fileURLToPath} from "node:url";
import {
  AtomicReadyWalletRejectedUpgradeError,
  AtomicityNotSupportedError,
  BaseError,
  UserRejectedRequestError,
  decodeFunctionData,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  parseAbi,
  toFunctionSelector,
  type Abi,
  type AbiFunction,
  type AbiParameter,
  type Address,
  type Hex,
} from "viem";

import {readBoardWith, type BoardReader} from "./board.js";
import {SELECTORS} from "./hookSalt/portal-reads.mjs";
import {
  LAUNCH_READS_PER_PORTAL,
  bondedLaunchesAbi,
  portalsAbi,
  quotedLaunchesAbi,
  recordShape,
  resolveLaunch,
  type LaunchReader,
} from "./portals.js";
import {arc} from "./arc.js";
import {
  LAUNCH_QUOTE,
  approvalShortfall,
  atomicSupportOn,
  batchOutcome,
  devBuyPath,
  isRejection,
  quoteTokenAbi,
  quotedLaunchAbi,
  quotedLaunchBatch,
  quotedLaunchParams,
} from "./quotedLaunch.js";
import {USDC_6, V4_POOL_FEE, V4_TICK_SPACING, poolIdFor} from "./v4.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(HERE, "fixtures", "ArgusV4Portal6.abi.json"), "utf8")) as {
  commit: string;
  methodIdentifiers: Record<string, string>;
  abi: Abi;
};

/// One function out of the compiled ABI. Throws rather than returning
/// undefined, so a fixture missing the entry fails as exactly that.
function compiled(name: string): AbiFunction {
  const fn = FIXTURE.abi.find((x): x is AbiFunction => x.type === "function" && x.name === name);
  if (!fn) throw new Error(`the fixture has no ${name}; regenerate it from the forge artifact`);
  return fn;
}

const typed = (ps: readonly AbiParameter[]) => ps.map((p) => `${p.type} ${p.name}`);

const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const P6 = "0x6666666666666666666666666666666666666666" as Address;
const P5 = "0x5555555555555555555555555555555555555555" as Address;
const P1 = "0x1111111111111111111111111111111111111111" as Address;
const TOKEN = "0x7a70000000000000000000000000000000000006" as Address;
const TOKEN5 = "0x7a70000000000000000000000000000000000005" as Address;
const CREATOR = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4" as Address;
const LOCKER = "0x10c4e510c4e510c4e510c4e510c4e510c4e510c4" as Address;
const HOOK = "0x0000000000000000000000000000000000002044" as Address;
const SPLITTER = "0x5b11770000000000000000000000000000000001" as Address;
const POOL = "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02" as Address;
/// A quote that is NOT USDC, so a test can tell word 11 from the default.
const OTHER_QUOTE = "0x4444444444444444444444444444444444444444" as Address;

const TICK_START = -405_400;
const TICK_BOND = -376_400;

/// What each shape's `launches` really returns, so a double can encode a
/// Portal's record at its TRUE width whatever the caller decodes it at.
const OUT = {
  eleven: quotedLaunchesAbi[0].outputs,
  ten: bondedLaunchesAbi[0].outputs,
  legacy: portalsAbi.find((x) => x.name === "launches")!.outputs,
};

/// Eleven words, as #6 records them.
const eleven = (creator: Address, quote: Address = USDC_6) =>
  [creator, TICK_START, true, LOCKER, HOOK, SPLITTER, 100, 300, 7n, TICK_BOND, quote] as const;
/// Ten words, as #4 and #5 record them: the first ten of the above.
const ten = (creator: Address) =>
  [creator, TICK_START, true, LOCKER, HOOK, SPLITTER, 100, 300, 7n, TICK_BOND] as const;
/// The legacy ten, as the Portal that launched ARGUS records them.
const legacy = (creator: Address) =>
  [creator, -100, 100, false, false, POOL, ZERO, ZERO, LOCKER, 1n] as const;

/// What a Portal answers for a token it never launched: the all-zero struct,
/// at its own width.
const ZEROS = {
  eleven: [ZERO, 0, false, ZERO, ZERO, ZERO, 0, 0, 0n, 0, ZERO],
  ten: [ZERO, 0, false, ZERO, ZERO, ZERO, 0, 0, 0n, 0],
  legacy: [ZERO, 0, 0, false, false, ZERO, ZERO, ZERO, ZERO, 0n],
} as const;

/// One Portal as the chain has it: what it DECLARES through
/// `LAUNCH_STRUCT_WORDS()` (null reverts), what its `launches` really RETURNS,
/// and the tokens it launched.
type ChainPortal = {
  declares: number | null;
  returns: readonly AbiParameter[];
  records: Record<string, readonly unknown[]>;
  zero: readonly unknown[];
};

const portal6 = (records: Record<string, readonly unknown[]> = {}, declares: number | null = 11): ChainPortal => ({
  declares,
  returns: OUT.eleven,
  records,
  zero: ZEROS.eleven,
});
const portal5 = (records: Record<string, readonly unknown[]> = {}): ChainPortal => ({
  declares: 10,
  returns: OUT.ten,
  records,
  zero: ZEROS.ten,
});
const portal1 = (records: Record<string, readonly unknown[]> = {}): ChainPortal => ({
  declares: null,
  returns: OUT.legacy,
  records,
  zero: ZEROS.legacy,
});

type Call = {address: Address; abi: unknown; functionName: string; args?: readonly unknown[]};
type Answer =
  | {status: "success"; result: readonly unknown[] | number}
  | {status: "failure"; error: unknown};

/// One entry of a multicall, answered the way viem answers it: the record is
/// encoded at the Portal's true width and decoded with the ABI that was ASKED
/// for, so a decode that cannot succeed against that width fails here too.
function answer(p: ChainPortal, c: Call): Answer {
  if (c.functionName === "LAUNCH_STRUCT_WORDS") {
    return p.declares === null
      ? {status: "failure", error: new Error("execution reverted")}
      : {status: "success", result: p.declares};
  }
  // 🔴 PORTAL #6 REVERTS ON `registry()`, AND SAYING SO EXPLICITLY IS WHAT
  // MAKES THE #7 TESTS MEAN ANYTHING. Every Portal in this file is #6 or older,
  // so none of them has it; without this branch the call would fall through to
  // the `launches` decode below and fail for an unrelated reason, which is a
  // double that cannot say no on purpose. `lib/portal7.test.ts` owns the Portal
  // that DOES answer it.
  if (c.functionName === "registry") {
    return {status: "failure", error: new Error("execution reverted")};
  }
  const token = String(c.args?.[0]).toLowerCase();
  const data = encodeAbiParameters(p.returns, (p.records[token] ?? p.zero) as never);
  try {
    return {
      status: "success",
      result: decodeFunctionResult({abi: c.abi as Abi, functionName: "launches", data}) as readonly unknown[],
    };
  } catch (error) {
    return {status: "failure", error};
  }
}

function lookupReader(chain: Record<string, ChainPortal>): LaunchReader & {asked: () => number} {
  let asked = 0;
  return {
    asked: () => asked,
    async multicall({contracts}) {
      asked = contracts.length;
      return contracts.map((c) => answer(chain[c.address.toLowerCase()], c));
    },
  };
}

/// Capture `console.error` for the length of `fn`, because two of the refusals
/// below are only visible in the log and a test that did not read it would pass
/// over a silent one.
async function capturingErrors(fn: (errors: string[]) => Promise<void>) {
  const errors: string[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => void errors.push(a.map(String).join(" "));
  try {
    await fn(errors);
  } finally {
    console.error = original;
  }
}

/* -------------------------------------------------------------------------- */

describe("Portal #6's record is eleven words, and only the discriminator says so", () => {
  it("is the compiled `launches`, word for word", () => {
    const want = typed(compiled("launches").outputs);
    assert.deepEqual(typed(quotedLaunchesAbi[0].outputs), want);
    assert.equal(want.length, 11);
    assert.equal(want[10], "address quoteAsset");
    // What the shared decode rests on: words 0-9 of #6's record ARE the bonded
    // ten, so the board and the token page read both with one set of indices.
    assert.deepEqual(
      typed(bondedLaunchesAbi[0].outputs),
      want.slice(0, 10),
      "the bonded ten must be the first ten of #6's eleven, or one index set reads two different fields"
    );
  });

  it("answers the discriminator the site asks", () => {
    assert.equal(
      `0x${FIXTURE.methodIdentifiers["LAUNCH_STRUCT_WORDS()"]}`,
      toFunctionSelector("function LAUNCH_STRUCT_WORDS()")
    );
  });

  it("cannot be misread as eleven when it is ten: the wide decode fails", () => {
    const data = encodeAbiParameters(OUT.ten, ten(CREATOR));
    assert.throws(() => decodeFunctionResult({abi: quotedLaunchesAbi, functionName: "launches", data}));
  });

  it("CAN be misread as ten when it is eleven, which is why width alone never decides", () => {
    // The silent direction, measured. If viem ever starts refusing this, the
    // discriminator is still right, but the note on `quotedLaunchesAbi` is stale.
    const data = encodeAbiParameters(OUT.eleven, eleven(CREATOR, OTHER_QUOTE));
    const r = decodeFunctionResult({abi: bondedLaunchesAbi, functionName: "launches", data});
    assert.equal(r.length, 10, "the ten-output decode read ten words and dropped the quote");
  });

  it("maps each declared width to one shape, and refuses every other", () => {
    assert.equal(recordShape(null), "undeclared");
    assert.equal(recordShape(10), "bonded");
    assert.equal(recordShape(11), "quoted");
    for (const w of [0, 9, 12, 255]) assert.equal(recordShape(w), "unknown");
  });
});

describe("resolveLaunch reads Portal #6", () => {
  it("reads a #6 record at eleven words, taking the quote from word 11", async () => {
    const reader = lookupReader({[P6]: portal6({[TOKEN]: eleven(CREATOR, OTHER_QUOTE)}), [P5]: portal5()});
    const found = await resolveLaunch(reader, TOKEN, [P6, P5]);
    assert.equal(found.kind, "found");
    if (found.kind !== "found") return;
    assert.equal(found.portal, P6);
    assert.equal(
      found.hooked?.quoteAsset.toLowerCase(),
      OTHER_QUOTE,
      "the quote must be word 11 of the record, not the USDC default"
    );
    assert.equal(found.launch[2], TICK_BOND, "tickBond is word 9 and lands in the normalised milestone slot");
    assert.equal(found.launch[3], true);
    assert.equal(String(found.launch[8]).toLowerCase(), LOCKER, "the locker is word 3 and lands in slot 8");
    assert.equal(found.hooked?.hook.toLowerCase(), HOOK);
    assert.equal(found.hooked?.splitter.toLowerCase(), SPLITTER);
    assert.deepEqual([found.hooked?.buyTaxBps, found.hooked?.sellTaxBps], [100, 300]);
  });

  it("reads a #5 record at ten words and never reaches for an eleventh", async () => {
    const reader = lookupReader({[P6]: portal6(), [P5]: portal5({[TOKEN5]: ten(CREATOR)})});
    const found = await resolveLaunch(reader, TOKEN5, [P6, P5]);
    assert.equal(found.kind, "found");
    if (found.kind !== "found") return;
    assert.equal(found.portal, P5);
    assert.equal(
      found.hooked?.quoteAsset.toLowerCase(),
      USDC_6.toLowerCase(),
      "#5 pins USDC in its constructor; there is no word 11 to read"
    );
    assert.equal(found.launch[2], TICK_BOND);
  });

  it("says unreadable when a Portal declares eleven words and returns ten", async () => {
    // The contradiction. Retrying at ten would SUCCEED and produce a record with
    // no quote in it, so the Portal is reported as unreadable - not as a claim,
    // and not as a Portal that said no.
    const liar: ChainPortal = {declares: 11, returns: OUT.ten, records: {[TOKEN]: ten(CREATOR)}, zero: ZEROS.ten};
    const found = await resolveLaunch(lookupReader({[P6]: liar}), TOKEN, [P6]);
    assert.equal(found.kind, "unreadable");
  });

  it("says unreadable for a width this site has not been taught, and says so in the log", async () => {
    await capturingErrors(async (errors) => {
      const found = await resolveLaunch(lookupReader({[P6]: portal6({[TOKEN]: eleven(CREATOR)}, 12)}), TOKEN, [P6]);
      assert.equal(found.kind, "unreadable", "a twelve-word Portal must not be read with the nearest shape");
      assert.ok(errors.some((e) => e.includes(P6) && e.includes("12-word")), "the log must name the Portal");
    });
  });

  it("takes #6's all-zero answer as a no, so an older Portal's claim still stands", async () => {
    const reader = lookupReader({[P6]: portal6(), [P1]: portal1({[TOKEN]: legacy(CREATOR)})});
    const found = await resolveLaunch(reader, TOKEN, [P6, P1]);
    assert.equal(found.kind, "found");
    if (found.kind !== "found") return;
    assert.equal(found.portal, P1);
    assert.equal(found.hooked, null, "the legacy Portal is still read as legacy");
  });

  it("says none when #6 is the only Portal and never launched the token", async () => {
    const found = await resolveLaunch(lookupReader({[P6]: portal6()}), TOKEN, [P6]);
    assert.equal(found.kind, "none");
  });

  it("asks every Portal in ONE multicall, LAUNCH_READS_PER_PORTAL reads each", async () => {
    const reader = lookupReader({[P6]: portal6(), [P5]: portal5(), [P1]: portal1()});
    await resolveLaunch(reader, TOKEN, [P6, P5, P1]);
    assert.equal(reader.asked(), 3 * LAUNCH_READS_PER_PORTAL);
  });
});

/* -------------------------------------------------------------------------- */

type BoardPortal = ChainPortal & {tokens: readonly Address[]; hooked: boolean};

/// The board's reader over the same Portals. `onLaunches` is told, per Portal,
/// how many outputs the ABI the board CHOSE for its `launches` has, which is
/// the choice this file exists to pin.
/// `latched` names the hooks whose `bonded()` answers true; omitted, the hook
/// has no such getter at all, as on the first hooked Portal.
function boardReader(
  chain: Record<string, BoardPortal>,
  onLaunches?: (portal: string, outputs: number) => void,
  latched?: ReadonlySet<string>
) {
  const ok = (result: unknown) => ({status: "success" as const, result});
  const fail = (why: string) => ({status: "failure" as const, error: new Error(why)});
  const impl = {
    async multicall({contracts}: {contracts: readonly Call[]}) {
      return contracts.map((c) => {
        const p = chain[c.address.toLowerCase()];
        switch (c.functionName) {
          case "tokenCount":
            return ok(BigInt(p.tokens.length));
          case "splitterImpl":
            return p.hooked ? ok(SPLITTER) : fail("function does not exist");
          case "LAUNCH_STRUCT_WORDS":
            return answer(p, c);
          case "allTokens":
            return ok(p.tokens[Number(c.args?.[0])]);
          case "launches": {
            const fn = (c.abi as readonly AbiFunction[]).find((x) => x.name === "launches");
            onLaunches?.(c.address.toLowerCase(), fn?.outputs.length ?? -1);
            return answer(p, c);
          }
          case "name":
            return ok("Six");
          case "symbol":
            return ok("SIX");
          case "decimals":
            return ok(18);
          case "totalSupply":
            return ok(1_000_000_000n * 10n ** 18n);
          // v4's price, through StateView by pool id, a little above the
          // opening tick so the curve percentage has something to measure.
          case "getSlot0":
            return ok([79228162514264337593543950336n, TICK_START + 2_000, 0, 0]);
          case "logo":
            return ok("");
          // The hooked token has no `currentTaxes()`; the record carries both legs.
          case "currentTaxes":
            return fail("function does not exist");
          case "creatorBps":
            return ok(10_000);
          case "dividendBps":
          case "burnBps":
            return ok(0);
          // Asked of the HOOK, not the Portal, which is why `p` is not used.
          case "bonded":
            return latched ? ok(latched.has(c.address.toLowerCase())) : fail("function does not exist");
          default:
            return fail(`unexpected read: ${c.functionName}`);
        }
      });
    },
    async readContract(args: {functionName: string}) {
      throw new Error(`readContract(${args.functionName}): the board reads through multicall only`);
    },
  };
  // viem's client types are generic over the ABI at every call site, which a
  // hand-written double cannot satisfy. The shape is asserted by the tests.
  return impl as unknown as BoardReader;
}

describe("the board reads the v4 bond flag off the hook", () => {
  // POTATO (Portal #4): the hook latched `bonded` inside the swap that crossed
  // $45k, and the board kept calling it unbonded, because every hooked row was
  // built with `bonded: false` and nothing asked the hook.
  const chain = () => ({[P6]: {...portal6({[TOKEN]: eleven(CREATOR)}), tokens: [TOKEN], hooked: true}});

  it("calls a launch bonded when its hook says so, whatever the price is doing", async () => {
    const board = await readBoardWith(boardReader(chain(), undefined, new Set([HOOK.toLowerCase()])), [P6]);
    assert.equal(board?.entries[0]?.graduated, true);
  });

  it("leaves it unbonded when the hook says not yet", async () => {
    const board = await readBoardWith(boardReader(chain(), undefined, new Set()), [P6]);
    assert.equal(board?.entries[0]?.graduated, false);
  });

  it("leaves it unbonded, and still lists it, when the hook has no bonded() at all", async () => {
    const board = await readBoardWith(boardReader(chain()), [P6]);
    assert.equal(board?.entries.length, 1, "a hook without the getter must not drop the row");
    assert.equal(board?.entries[0]?.graduated, false);
  });
});

describe("the board reads Portal #6", () => {
  it("decodes #6 at eleven words and #5 at ten, each by its own declaration", async () => {
    const widths: Record<string, number> = {};
    const board = await readBoardWith(
      boardReader(
        {
          [P6]: {...portal6({[TOKEN]: eleven(CREATOR)}), tokens: [TOKEN], hooked: true},
          [P5]: {...portal5({[TOKEN5]: ten(CREATOR)}), tokens: [TOKEN5], hooked: true},
        },
        (portal, outputs) => void (widths[portal] = outputs)
      ),
      [P6, P5]
    );
    assert.deepEqual(widths, {[P6]: 11, [P5]: 10}, "the ABI is chosen by the declared width, not by what decodes");
    assert.deepEqual(
      board?.entries.map((e) => e.address.toLowerCase()),
      [TOKEN, TOKEN5]
    );
    assert.deepEqual(board?.unreadable, []);

    const six = board!.entries[0];
    assert.equal(
      six.poolId,
      poolIdFor(TOKEN, {fee: V4_POOL_FEE, tickSpacing: V4_TICK_SPACING, hooks: HOOK, quote: USDC_6}).id,
      "the pool id is built from the record's own hook and quote"
    );
    assert.deepEqual([six.buyTaxBps, six.sellTaxBps], [100, 300]);
    assert.notEqual(six.boardingBps, null, "#6 records a real tickBond at word 9, and the card measures against it");
  });

  it("leaves out a #6 launch quoted in anything but USDC, rather than pricing it as USDC", async () => {
    await capturingErrors(async (errors) => {
      const board = await readBoardWith(
        boardReader({[P6]: {...portal6({[TOKEN]: eleven(CREATOR, OTHER_QUOTE)}), tokens: [TOKEN], hooked: true}}),
        [P6]
      );
      assert.deepEqual(board?.entries, []);
      assert.deepEqual(board?.unreadable, [], "the Portal answered; one launch on it has no USD price");
      assert.ok(errors.some((e) => e.toLowerCase().includes(OTHER_QUOTE)), "the log must name the quote");
      // 🔴 COUNTED, THOUGH IT IS NOT PRICED, AND IT USED TO BE NEITHER. The
      // launch is real and the Portal reports it, so a figure that COUNTS
      // launches has to include it; only the figures denominated in dollars may
      // leave it out. /stats printed 54 on a pad of 55 for exactly this row.
      assert.equal(board?.reported, 1, "the Portal reports it whatever it is quoted in");
      assert.deepEqual(
        board?.unpriced.map((a) => a.toLowerCase()),
        [TOKEN.toLowerCase()],
        "the unpriced launch is NAMED, not merely dropped"
      );
      assert.equal(board?.omitted, 0, "nothing failed here, so nothing is missing unaccountably");
    });
  });

  it("names a Portal that declares an unknown width, and decodes none of its records", async () => {
    const widths: Record<string, number> = {};
    const board = await readBoardWith(
      boardReader(
        {
          [P6]: {...portal6({[TOKEN]: eleven(CREATOR)}, 12), tokens: [TOKEN], hooked: true},
          [P5]: {...portal5({[TOKEN5]: ten(CREATOR)}), tokens: [TOKEN5], hooked: true},
        },
        (portal, outputs) => void (widths[portal] = outputs)
      ),
      [P6, P5]
    );
    assert.deepEqual(board?.unreadable, [P6]);
    assert.deepEqual(
      board?.entries.map((e) => e.address.toLowerCase()),
      [TOKEN5]
    );
    assert.equal(widths[P6], undefined, "no record of an unknown-width Portal may be decoded at all");
  });
});

/* -------------------------------------------------------------------------- */

/// One launch, shared by the encoding tests and the batch tests below it.
const BASE = {
  name: "Six",
  symbol: "SIX",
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
  description: "six",
} as const;
const SALT = `0x${"11".repeat(32)}` as Hex;
const HOOK_SALT = `0x${"22".repeat(32)}` as Hex;
/// $12.345678, in USDC's own six decimals.
const DEV_BUY = 12_345_678n;

describe("Portal #6's launch encodes as the compiled Portal decodes it", () => {
  it("is byte-identical to an encode through the forge artifact's ABI", () => {
    const args = [quotedLaunchParams(BASE, DEV_BUY, LAUNCH_QUOTE), META, SALT, HOOK_SALT] as const;
    const ours = encodeFunctionData({abi: quotedLaunchAbi, functionName: "launch", args});
    const theirs = encodeFunctionData({abi: FIXTURE.abi, functionName: "launch", args});
    assert.equal(ours, theirs);
    assert.equal(ours.slice(0, 10), "0x67e33d78");
  });

  it("puts the dev buy and the quote where the Portal reads them", () => {
    const data = encodeFunctionData({
      abi: quotedLaunchAbi,
      functionName: "launch",
      args: [quotedLaunchParams(BASE, DEV_BUY, LAUNCH_QUOTE), META, SALT, HOOK_SALT],
    });
    const {args} = decodeFunctionData({abi: FIXTURE.abi, data});
    const p = args?.[0] as {devBuyQuote: bigint; quoteAsset: Address; bondFdvUsdc6: bigint; liquidityBps: number};
    assert.equal(p.devBuyQuote, DEV_BUY);
    assert.equal(p.quoteAsset.toLowerCase(), "0x3600000000000000000000000000000000000000");
    assert.equal(p.bondFdvUsdc6, 45_000n * 10n ** 6n);
    assert.equal(p.liquidityBps, 1_000);
  });

  it("is not payable, so the dev buy cannot ride msg.value", () => {
    assert.equal(compiled("launch").stateMutability, "nonpayable");
    const ours = quotedLaunchAbi.find((x) => x.type === "function" && x.name === "launch");
    assert.equal(ours?.type === "function" ? ours.stateMutability : null, "nonpayable");
  });

  it("goes red on a struct in the wrong order, so the match above is not a formality", () => {
    // The control. Swap the two appended fields and the selector moves, which
    // is what makes the byte comparison a check on field ORDER and not merely
    // on field names.
    const drifted = parseAbi([
      "struct M { string imageURI; string website; string twitter; string telegram; string description; }",
      "struct P { string name; string symbol; uint256 totalSupply; uint256 startFdvUsdc6; uint256 bondFdvUsdc6; uint16 buyTaxBps; uint16 sellTaxBps; uint16 creatorBps; uint16 burnBps; uint16 dividendBps; uint16 liquidityBps; address quoteAsset; uint256 devBuyQuote; }",
      "function launch(P p, M meta, bytes32 salt, bytes32 hookSalt) returns (address)",
    ]);
    assert.notEqual(toFunctionSelector(drifted[0]), "0x67e33d78");
  });
});

describe("the hook-salt reads Portal #6 answers", () => {
  it("are pinned to #6's compiled selectors", () => {
    const mi = FIXTURE.methodIdentifiers;
    assert.equal(SELECTORS.hookInitCodeHashQuoted, `0x${mi["hookInitCodeHash(address,uint16,uint16,address)"]}`);
    assert.equal(
      SELECTORS.predictHookQuoted,
      `0x${mi["predictHook(address,bytes32,bytes32,uint16,uint16,address)"]}`
    );
    // Unchanged on #6, so these two serve both Portals.
    assert.equal(SELECTORS.predictSplitter, `0x${mi["predictSplitter(address,bytes32)"]}`);
    assert.equal(SELECTORS.hookCreate2Salt, `0x${mi["hookCreate2Salt(address,bytes32)"]}`);
  });

  it("leave #5's forms off #6, so asking the wrong Portal reverts instead of answering", () => {
    const on6 = new Set(Object.values(FIXTURE.methodIdentifiers).map((s) => `0x${s}`));
    assert.ok(!on6.has(SELECTORS.hookInitCodeHash), "#5's three-argument hash must not exist on #6");
    assert.ok(!on6.has(SELECTORS.predictHook), "#5's five-argument predictHook must not exist on #6");
  });
});

describe("the dev buy's approval", () => {
  it("is asked for only when the allowance does not cover the dev buy", () => {
    assert.equal(approvalShortfall(0n, 5_000_000n), true);
    assert.equal(approvalShortfall(4_999_999n, 5_000_000n), true);
    assert.equal(
      approvalShortfall(5_000_000n, 5_000_000n),
      false,
      "a retry after a launch that never landed must not be asked twice"
    );
    assert.equal(approvalShortfall(10n ** 30n, 5_000_000n), false);
  });

  it("is never asked for on a launch with no dev buy", () => {
    assert.equal(approvalShortfall(0n, 0n), false);
  });

  it("names Arc USDC's 6dp view as the quote", () => {
    assert.equal(LAUNCH_QUOTE.toLowerCase(), "0x3600000000000000000000000000000000000000");
  });

  it("sends the standard approve and decodes no return, so a no-return token cannot fail it", () => {
    const approve = quoteTokenAbi.find((x) => x.name === "approve")!;
    assert.equal(toFunctionSelector(approve), "0x095ea7b3");
    assert.equal(approve.outputs.length, 0);
  });

  it("reads the balance off the standard balanceOf, before anything is signed", () => {
    const balanceOf = quoteTokenAbi.find((x) => x.name === "balanceOf")!;
    assert.equal(toFunctionSelector(balanceOf), "0x70a08231");
  });
});

/* -------------------------------------------------------------------------- */

/// The owner's ruling on #6's dev buy: approve then launch, bundled into ONE
/// confirmation where the wallet can send the two atomically (EIP-5792), two
/// transactions where it cannot, and no approval at all where none is needed.
/// `devBuyPath` is the only place that choice is made, so it is tested here
/// against every input the create page can hand it.
describe("the dev buy's path", () => {
  const WALLETS = ["supported", "ready", "unsupported"] as const;

  it("is a plain launch when there is no dev buy, whatever the wallet can do", () => {
    for (const atomic of WALLETS) {
      assert.equal(devBuyPath({devBuy: 0n, allowance: 0n, atomic}), "launch", atomic);
    }
  });

  it("is a plain launch when the allowance already covers the dev buy, whatever the wallet can do", () => {
    for (const atomic of WALLETS) {
      assert.equal(devBuyPath({devBuy: DEV_BUY, allowance: DEV_BUY, atomic}), "launch", atomic);
      assert.equal(devBuyPath({devBuy: DEV_BUY, allowance: 10n ** 30n, atomic}), "launch", atomic);
    }
  });

  it("is one batch when the allowance is short and the wallet can send atomically, now or after an upgrade", () => {
    assert.equal(devBuyPath({devBuy: DEV_BUY, allowance: 0n, atomic: "supported"}), "batch");
    assert.equal(devBuyPath({devBuy: DEV_BUY, allowance: DEV_BUY - 1n, atomic: "ready"}), "batch");
  });

  it("is two transactions when the allowance is short and the wallet cannot batch", () => {
    assert.equal(devBuyPath({devBuy: DEV_BUY, allowance: 0n, atomic: "unsupported"}), "approve-then-launch");
    assert.equal(
      devBuyPath({devBuy: DEV_BUY, allowance: DEV_BUY - 1n, atomic: "unsupported"}),
      "approve-then-launch"
    );
  });

  it("follows what the wallet answered, the way the create page chains the two", () => {
    const choose = (answer: unknown) =>
      devBuyPath({devBuy: DEV_BUY, allowance: 0n, atomic: atomicSupportOn(answer, arc.id)});
    assert.equal(choose({"0x13b2": {atomic: {status: "supported"}}}), "batch");
    assert.equal(choose({"0x0": {atomic: {status: "ready"}}}), "batch");
    assert.equal(choose({"0x1": {atomic: {status: "supported"}}}), "approve-then-launch");
    // The page hands over null for a wallet that threw or never answered.
    assert.equal(choose(null), "approve-then-launch");
  });

  it("covers the whole brief: capability yes, no or absent, allowance short or enough, dev buy zero", () => {
    const ANSWERS = {
      yes: {"0x13b2": {atomic: {status: "supported"}}},
      no: {"0x13b2": {atomic: {status: "unsupported"}}},
      absent: null,
    } as const;
    for (const [said, answer] of Object.entries(ANSWERS)) {
      const atomic = atomicSupportOn(answer, arc.id);
      // No dev buy: no approve and no batch, whatever the wallet said.
      assert.equal(devBuyPath({devBuy: 0n, allowance: 0n, atomic}), "launch", `${said}, no dev buy`);
      // Allowance enough. This is also the retry after an approval that landed
      // and a launch that was rejected: the approve is skipped.
      assert.equal(devBuyPath({devBuy: DEV_BUY, allowance: DEV_BUY, atomic}), "launch", `${said}, allowance enough`);
      // Allowance short: one batch where the wallet said yes, two steps otherwise.
      assert.equal(
        devBuyPath({devBuy: DEV_BUY, allowance: DEV_BUY - 1n, atomic}),
        said === "yes" ? "batch" : "approve-then-launch",
        `${said}, allowance short`
      );
    }
  });
});

describe("reading a wallet's atomic support on Arc", () => {
  it("is asked about chain 5042", () => {
    assert.equal(arc.id, 5042);
  });

  it("reads EIP-5792 v2's status under Arc's id, in hex from the wallet or decimal from viem", () => {
    for (const status of ["supported", "ready", "unsupported"] as const) {
      assert.equal(atomicSupportOn({"0x13b2": {atomic: {status}}}, arc.id), status);
      assert.equal(atomicSupportOn({5042: {atomic: {status}}}, arc.id), status);
    }
  });

  it("falls back to the all-chain 0x0 entry, and Arc's own entry wins over it", () => {
    assert.equal(atomicSupportOn({"0x0": {atomic: {status: "supported"}}}, arc.id), "supported");
    assert.equal(
      atomicSupportOn({"0x0": {atomic: {status: "supported"}}, "0x13b2": {atomic: {status: "unsupported"}}}, arc.id),
      "unsupported"
    );
    assert.equal(
      atomicSupportOn({"0x0": {atomic: {status: "unsupported"}}, "0x13b2": {atomic: {status: "ready"}}}, arc.id),
      "ready"
    );
    // An Arc entry that says nothing about atomicity does not override 0x0.
    assert.equal(
      atomicSupportOn({"0x0": {atomic: {status: "supported"}}, "0x13b2": {paymasterService: {supported: true}}}, arc.id),
      "supported"
    );
  });

  it("reads nothing into another chain's support", () => {
    assert.equal(
      atomicSupportOn({"0x1": {atomic: {status: "supported"}}, "0x2105": {atomic: {status: "supported"}}}, arc.id),
      "unsupported"
    );
  });

  it("reads the pre-v2 atomicBatch spelling", () => {
    assert.equal(atomicSupportOn({"0x13b2": {atomicBatch: {supported: true}}}, arc.id), "supported");
    assert.equal(atomicSupportOn({"0x13b2": {atomicBatch: {supported: false}}}, arc.id), "unsupported");
  });

  it("reads anything it cannot parse as unsupported", () => {
    const answers: unknown[] = [
      null,
      undefined,
      "0x13b2",
      5042,
      [],
      {},
      {"0x13b2": null},
      {"0x13b2": {atomic: "supported"}},
      {"0x13b2": {atomic: {status: "yes"}}},
      {"": {atomic: {status: "supported"}}},
    ];
    for (const answer of answers) {
      assert.equal(atomicSupportOn(answer, arc.id), "unsupported", JSON.stringify(answer) ?? String(answer));
    }
  });
});

describe("the one-confirmation batch", () => {
  const PORTAL = "0x00000000000000000000000000000000000000a6" as Address;
  const batch = quotedLaunchBatch({
    portal: PORTAL,
    quote: LAUNCH_QUOTE,
    devBuy: DEV_BUY,
    params: BASE,
    meta: META,
    salt: SALT,
    hookSalt: HOOK_SALT,
  });

  it("is two calls, the approval first, because the launch spends it", () => {
    assert.equal(batch.length, 2);
    assert.equal(batch[0].to, LAUNCH_QUOTE);
    assert.equal(batch[1].to, PORTAL);
  });

  it("approves exactly the dev buy, with the Portal as the spender", () => {
    const {functionName, args} = decodeFunctionData({abi: quoteTokenAbi, data: batch[0].data});
    assert.equal(functionName, "approve");
    assert.equal((args[0] as Address).toLowerCase(), PORTAL);
    assert.equal(args[1], DEV_BUY);
  });

  it("launches with the dev buy it approved, as the compiled Portal decodes it", () => {
    const {functionName, args} = decodeFunctionData({abi: FIXTURE.abi, data: batch[1].data});
    assert.equal(functionName, "launch");
    const p = args?.[0] as {devBuyQuote: bigint; quoteAsset: Address};
    assert.equal(p.devBuyQuote, DEV_BUY);
    assert.equal(p.quoteAsset.toLowerCase(), LAUNCH_QUOTE.toLowerCase());
  });

  it("sends the launch calldata the two-transaction path sends", () => {
    const alone = encodeFunctionData({
      abi: quotedLaunchAbi,
      functionName: "launch",
      args: [quotedLaunchParams(BASE, DEV_BUY, LAUNCH_QUOTE), META, SALT, HOOK_SALT],
    });
    assert.equal(batch[1].data, alone);
  });

  it("carries no value on either call, because #6 is not payable", () => {
    for (const call of batch) assert.ok(!("value" in call));
  });
});

describe("a finished batch", () => {
  const H1 = `0x${"a1".repeat(32)}` as Hex;
  const H2 = `0x${"a2".repeat(32)}` as Hex;
  const LOG = {address: LAUNCH_QUOTE, data: "0x" as Hex, topics: [`0x${"b1".repeat(32)}` as Hex]};

  it("is a launch on 200, with the last receipt's hash and every receipt's logs", () => {
    const out = batchOutcome({
      statusCode: 200,
      receipts: [
        {transactionHash: H1, status: "success", logs: [LOG]},
        {transactionHash: H2, status: "success", logs: [LOG, LOG]},
      ],
    });
    assert.equal(out.kind, "launched");
    assert.equal(out.kind === "launched" ? out.hash : null, H2);
    assert.equal(out.kind === "launched" ? out.logs.length : null, 3);
  });

  it("is a launch with no hash when the wallet reports success without receipts", () => {
    assert.deepEqual(batchOutcome({statusCode: 200}), {kind: "launched", hash: null, logs: []});
  });

  it("is not a launch when a 200's own receipts say reverted", () => {
    const out = batchOutcome({statusCode: 200, receipts: [{transactionHash: H1, status: "reverted", logs: []}]});
    assert.equal(out.kind, "unknown");
  });

  it("is a failure with nothing applied on 4xx and 5xx", () => {
    for (const statusCode of [400, 500]) {
      assert.equal(batchOutcome({statusCode}).kind, "failed", String(statusCode));
    }
  });

  it("is an approval without a launch on 6xx, never a launch", () => {
    assert.equal(batchOutcome({statusCode: 600}).kind, "approvedOnly");
    const withReceipt = batchOutcome({
      statusCode: 600,
      receipts: [{transactionHash: H1, status: "success", logs: [LOG]}],
    });
    assert.equal(withReceipt.kind, "approvedOnly");
  });

  it("claims nothing when the wait timed out, the batch is pending, or the code is not EIP-5792's", () => {
    for (const status of [null, undefined, {}, {statusCode: 100}, {statusCode: 300}, {statusCode: 700}]) {
      assert.equal(batchOutcome(status).kind, "unknown", JSON.stringify(status) ?? "undefined");
    }
  });
});

describe("a creator's no", () => {
  it("is 4001, however deep viem wrapped it", () => {
    const no = new UserRejectedRequestError(new Error("User denied"));
    assert.equal(isRejection(no), true);
    assert.equal(isRejection(new BaseError("wallet_sendCalls failed", {cause: no})), true);
    assert.equal(isRejection({code: 4001, message: "User rejected"}), true);
  });

  it("is not the wallet refusing the batch, so those fall back to two transactions", () => {
    assert.equal(isRejection(new AtomicityNotSupportedError(new Error("x"))), false);
    assert.equal(isRejection(new AtomicReadyWalletRejectedUpgradeError(new Error("x"))), false);
    assert.equal(isRejection(new Error("the method wallet_sendCalls does not exist")), false);
    assert.equal(isRejection({code: -32601}), false);
  });
});
